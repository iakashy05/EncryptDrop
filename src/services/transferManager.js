/**
 * EncryptDrop High-Speed P2P Transfer Manager
 * Hardware-accelerated native WebRTC DTLS streaming.
 * Handles zero-zip direct folder/file streaming (File System Access API with RAM Blob fallback),
 * event-driven backpressure, Quick Share-style transfer approval, pause/resume, and SHA-256 verification.
 */
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex } from '@noble/hashes/utils';
import { sanitizeRelativePath } from './fileSystem.js';
import { playCompleteChime, triggerHapticSuccess } from './audioHaptics.js';

export const CHUNK_SIZE = 60 * 1024; // 60KB (61,440 bytes + 40-byte header = 61,480 bytes < 65,535 SCTP MTU)
const FILE_ID_HEADER_SIZE = 36;       // Fixed 36-byte header size for fileId
const IS_MOBILE = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');

// Rebuild display and save metadata from the same path. Never copy arbitrary
// peer fields (such as local transfer state or download URLs) into the UI.
export function readManifest(packet) {
  if (!Array.isArray(packet.files) || !packet.files.length || typeof packet.batchId !== 'string') return null;
  const ids = new Set();
  const files = [];
  let totalSize = 0;
  for (const raw of packet.files) {
    if (!raw || typeof raw.fileId !== 'string' || !/^[a-zA-Z0-9_-]{1,36}$/.test(raw.fileId) ||
        ids.has(raw.fileId) || !Number.isSafeInteger(raw.size) || raw.size < 0 ||
        raw.totalChunks !== Math.max(1, Math.ceil(raw.size / CHUNK_SIZE)) ||
        raw.totalChunks > 0xffffffff || typeof raw.name !== 'string') return null;
    const parts = sanitizeRelativePath(raw.path || raw.name);
    if (parts.at(-1) !== raw.name || parts.length > 128) return null;
    ids.add(raw.fileId);
    totalSize += raw.size;
    files.push({fileId:raw.fileId, size:raw.size, name:raw.name, path:parts.join('/'),
      type: typeof raw.type === 'string' ? raw.type : '', totalChunks:raw.totalChunks});
  }
  if (!Number.isSafeInteger(totalSize) || totalSize !== packet.totalSize) return null;
  return { batchId:packet.batchId, receipts:packet.receipts === true, files, totalSize };
}


export class TransferManager {
  constructor(webrtcManager) {
    this.webrtc = webrtcManager;

    // Bi-directional transfer state maps
    this.outgoingTransfers = new Map(); // fileId -> { fileObject, name, path, size, isPaused, isCanceled, currentChunk, sentBytes }
    this.incomingTransfers = new Map(); // fileId -> { name, size, type, path, chunks: [], receivedBytes, isPaused, isCanceled }

    this.pendingOutgoingBatches = new Map(); // batchId -> manifest
    this.pendingIncomingBatch = null;
    this.lastProgressEmit = new Map(); // Throttle map: fileId -> timestamp

    this.callbacks = {};
    this._bindEvents();
  }

  _bindEvents() {
    if (!this.webrtc) return;

    this.webrtc.on('message', async (data) => {
      try {
        if (typeof data === 'string') {
          const packet = JSON.parse(data);
          await this._handleControlPacket(packet);
        } else if (data instanceof ArrayBuffer) {
          this._handleBinaryChunk(data);
        }
      } catch (err) {
        console.error('[TransferManager] Error processing packet:', err);
      }
    });
  }

  /**
   * Parse dropped or selected FileList / Folders into a standardized manifest array.
   * Preserves nested folder relative paths without zipping so files stream straight from disk.
   */
  async buildFolderManifest(fileList) {
    const manifest = [];
    const filesArray = Array.from(fileList);

    for (let i = 0; i < filesArray.length; i++) {
      const file = filesArray[i];
      const rawPath = file.webkitRelativePath || file.name;
      const sanitizedSegments = sanitizeRelativePath(rawPath);
      const relativePath = sanitizedSegments.join('/');
      const safeName = sanitizedSegments[sanitizedSegments.length - 1];
      const fileId = `f_${Date.now().toString(36)}_${i}_${Math.random().toString(36).substring(2, 8)}`;
      const totalChunks = Math.ceil(file.size / CHUNK_SIZE) || 1;

      manifest.push({
        fileId,
        name: safeName,
        path: relativePath,
        size: file.size,
        type: file.type || 'application/octet-stream',
        totalChunks,
        fileObject: file
      });
    }
    return manifest;
  }

  /**
   * Request to send files (AirDrop / Quick Share style approval handshake).
   */
  async requestSendFiles(fileList) {
    if (!this.webrtc) {
      throw new Error('WebRTC not initialized');
    }

    const manifest = await this.buildFolderManifest(fileList);
    const batchId = `batch_${Date.now()}`;
    const totalSize = manifest.reduce((acc, f) => acc + f.size, 0);

    for (const item of manifest) {
      this.outgoingTransfers.set(item.fileId, {
        ...item,
        isPaused: false,
        isCanceled: false,
        currentChunk: 0,
        sentBytes: 0
      });
    }

    // Send request packet to receiver
    this.pendingOutgoingBatches.set(batchId, manifest);
    try {
      this.webrtc.send(JSON.stringify({
        type: 'TRANSFER_REQUEST',
        receipts: true,
        batchId,
        files: manifest.map(({ fileObject, ...meta }) => meta),
        totalSize
      }));
    } catch (error) {
      this.pendingOutgoingBatches.delete(batchId);
      for (const item of manifest) this.outgoingTransfers.delete(item.fileId);
      throw error;
    }

    this._emitEvent('waiting-approval', {
      batchId,
      files: manifest,
      totalSize
    });

    return batchId;
  }

  /**
   * Receiver accepts incoming transfer request.
   * @param {string} batchId
   * @param {Map<string, FileSystemWritableFileStream>|null} writableMap
   */
  acceptTransfer(batchId, writableMap = null) {
    if (!this.pendingIncomingBatch || this.pendingIncomingBatch.batchId !== batchId) return;

    for (const meta of this.pendingIncomingBatch.files) {
      const writable = writableMap ? writableMap.get(meta.fileId) || null : null;
      this.incomingTransfers.set(meta.fileId, {
        ...meta,
        writable,
        hash: this.pendingIncomingBatch.receipts ? sha256.create() : null,
        writeQueue: Promise.resolve(),
        savedToDisk: false,
        chunks: [],
        receivedChunkIndices: new Set(),
        receivedChunksCount: 0,
        receivedBytes: 0,
        isPaused: false,
        isCanceled: false,
        isCompleted: false
      });
    }

    if (this.webrtc) {
      this.webrtc.send(JSON.stringify({
        type: 'TRANSFER_RESPONSE',
        batchId,
        receipts: true,
        accepted: true
      }));
    }

    this._emitEvent('batch-start', this.pendingIncomingBatch.files);
    this.pendingIncomingBatch = null;
  }

  /**
   * Receiver declines incoming transfer request.
   */
  rejectTransfer(batchId) {
    if (this.webrtc) {
      this.webrtc.send(JSON.stringify({
        type: 'TRANSFER_RESPONSE',
        batchId,
        accepted: false
      }));
    }
    this.pendingIncomingBatch = null;
    this._emitEvent('request-declined', { batchId });
  }

  /**
   * Stream a single file chunk by chunk with 2MB block disk prefetching and event-driven backpressure.
   */
  async streamFile(fileId, startChunkIndex = 0) {
    const transfer = this.outgoingTransfers.get(fileId);
    if (!transfer || transfer.isCanceled || !transfer.fileObject) return;

    if (transfer.streaming || transfer.sent || !transfer.totalChunks) return;
    transfer.streaming = true;
    try {
      await this._streamChunks(fileId, transfer, startChunkIndex);
    } catch {
      this.cancelTransfer(fileId, false, 'Sending failed');
      this._notify({ type: 'CANCEL', fileId });
    } finally {
      transfer.streaming = false;
    }
  }

  // Ordered WebRTC retains queued chunks across an ICE restart. Wait for the
  // receiving side to process all earlier packets before releasing the pump.
  interrupt() {
    if (this.blocked) return;
    this.blocked = new Promise(resolve => { this.release = resolve; });
  }

  reconnect() {
    if (!this.blocked) return;
    if (!this.peerSupportsRecovery) return this.releaseQueue();
    this.checkpoint = (this.checkpoint || 0) + 1;
    this._notify({ type: 'CHECKPOINT', id: this.checkpoint });
  }

  releaseQueue() {
    this.release?.();
    this.blocked = null;
    this.release = null;
  }

  interruptedFiles() {
    return [...this.outgoingTransfers.values()]
      .filter(t => !t.isCompleted && !t.isCanceled)
      .map(t => t.fileObject);
  }

  async _streamChunks(fileId, transfer, startChunkIndex) {
    const file = transfer.fileObject;
    transfer.currentChunk = startChunkIndex;

    // Must be an exact multiple of CHUNK_SIZE so block boundaries never skip bytes.
    // Use smaller prefetch block on mobile to reduce memory pressure.
    const BLOCK_SIZE = (IS_MOBILE ? 16 : 32) * CHUNK_SIZE;

    while (transfer.currentChunk < transfer.totalChunks) {
      if (transfer.isPaused || transfer.isCanceled) {
        console.log(`[TransferManager] Streaming ${transfer.isPaused ? 'PAUSED' : 'CANCELED'} for ${fileId}`);
        break;
      }

      // 1. Read a 2MB block from disk into RAM in ONE single fast read
      const currentByteOffset = transfer.currentChunk * CHUNK_SIZE;
      const blockEnd = Math.min(currentByteOffset + BLOCK_SIZE, file.size);
      const blockSlice = file.slice ? file.slice(currentByteOffset, blockEnd) : new Blob([]);
      const blockBuffer = await blockSlice.arrayBuffer();

      // 2. Stream 60KB chunks from in-memory ArrayBuffer at maximum line rate
      if (file.size && !blockBuffer.byteLength) throw new Error('File read interrupted');
      let blockOffset = 0;
      while ((file.size === 0 || blockOffset < blockBuffer.byteLength) && transfer.currentChunk < transfer.totalChunks) {
        if (transfer.isPaused || transfer.isCanceled) break;

        if (this.blocked) await this.blocked;
        // Wait only when WebRTC buffer hits 8MB ceiling, draining to 1MB
        while (this.webrtc && !transfer.isCanceled && !transfer.isPaused && this.webrtc.isBufferFull()) {
          await this.webrtc.waitForBufferLow();
          if (this.blocked) await this.blocked;
        }

        if (transfer.isPaused || transfer.isCanceled) break;
        const chunkIndex = transfer.currentChunk;
        const chunkSize = Math.min(CHUNK_SIZE, blockBuffer.byteLength - blockOffset);
        const rawChunk = blockBuffer.slice(blockOffset, blockOffset + chunkSize);

        const packetBuffer = this._packChunkData(fileId, chunkIndex, rawChunk);
        if (this.webrtc) {
          this.webrtc.send(packetBuffer);
          transfer.hash?.update(new Uint8Array(rawChunk));
        }

        blockOffset += chunkSize;
        transfer.sentBytes += chunkSize;
        transfer.currentChunk++;

        this._emitThrottledProgress(fileId, transfer, 'upload');
      }
    }

    if (transfer.currentChunk < transfer.totalChunks || transfer.isCanceled) return;
    transfer.sent = true;
    if (!transfer.receipts) {
      if (transfer.hash) this._notify({ type: 'FILE_HASH', fileId, hash: bytesToHex(transfer.hash.digest()) });
      this.cancelTransfer(fileId, false, 'Sent without receipt • update other device');
      return;
    }
    this._emitEvent('stage', { fileId, stage: 'Confirming delivery' });
    transfer.timer = setTimeout(() => this.cancelTransfer(fileId, false, 'Delivery unconfirmed'), 120000);
    this.webrtc.send(JSON.stringify({ type: 'FILE_HASH', fileId, hash: bytesToHex(transfer.hash.digest()) }));
  }

  /**
   * Pack binary metadata header with raw chunk into a single ArrayBuffer.
   */
  _packChunkData(fileId, chunkIndex, rawBuffer) {
    const encoder = new TextEncoder();
    const safeId = fileId.substring(0, FILE_ID_HEADER_SIZE).padEnd(FILE_ID_HEADER_SIZE, ' ');
    const idBytes = encoder.encode(safeId);

    const indexBytes = new Uint8Array(4);
    const dataView = new DataView(indexBytes.buffer);
    dataView.setUint32(0, chunkIndex, false); // Big Endian uint32

    const packed = new Uint8Array(FILE_ID_HEADER_SIZE + 4 + rawBuffer.byteLength);
    packed.set(idBytes, 0);
    packed.set(indexBytes, FILE_ID_HEADER_SIZE);
    packed.set(new Uint8Array(rawBuffer), FILE_ID_HEADER_SIZE + 4);
    return packed.buffer;
  }

  /**
   * Unpack binary chunk data packet.
   */
  _unpackChunkData(packedBuffer) {
    const view = new Uint8Array(packedBuffer);
    const decoder = new TextDecoder();
    const fileId = decoder.decode(view.subarray(0, FILE_ID_HEADER_SIZE)).trim();

    const dataView = new DataView(packedBuffer, FILE_ID_HEADER_SIZE, 4);
    const chunkIndex = dataView.getUint32(0, false);

    const rawBuffer = packedBuffer.slice(FILE_ID_HEADER_SIZE + 4);

    return { fileId, chunkIndex, rawBuffer };
  }

  /**
   * Handle incoming WebRTC control packets.
   */
  async _handleControlPacket(packet) {
    switch (packet.type) {
      case 'TRANSFER_REQUEST': {
        const batch = readManifest(packet);
        if (!batch || this.pendingIncomingBatch || batch.files.some(f =>
            this.incomingTransfers.has(f.fileId) || this.outgoingTransfers.has(f.fileId))) {
          this._notify({ type: 'TRANSFER_RESPONSE', batchId: packet.batchId, accepted: false });
          return;
        }
        this.pendingIncomingBatch = batch;
        this._emitEvent('incoming-request', batch);
        break;
      }

      case 'TRANSFER_RESPONSE':
        if (!this.pendingOutgoingBatches.has(packet.batchId)) return;
        if (packet.accepted) {
          this._emitEvent('transfer-accepted', { batchId: packet.batchId });
          const manifest = this.pendingOutgoingBatches.get(packet.batchId);
          if (manifest) {
            this.pendingOutgoingBatches.delete(packet.batchId);
            for (const item of manifest) {
              const outgoing = this.outgoingTransfers.get(item.fileId);
              if (!outgoing || outgoing.isCanceled) continue;
              outgoing.hash = sha256.create();
              outgoing.receipts = packet.receipts;
              this._emitEvent('stage', { fileId: item.fileId, stage: null });
              await this.streamFile(item.fileId);
            }
          }
        } else {
          const manifest = this.pendingOutgoingBatches.get(packet.batchId);
          if (manifest) {
            for (const item of manifest) {
              const outgoing = this.outgoingTransfers.get(item.fileId);
              if (outgoing) outgoing.isCanceled = true;
              this._emitEvent('transfer-canceled', { fileId: item.fileId, reason: 'Declined by recipient' });
            }
            this.pendingOutgoingBatches.delete(packet.batchId);
          }
          this._emitEvent('transfer-rejected', { batchId: packet.batchId });
        }
        break;

      case 'FILE_HASH':
        if (this.incomingTransfers.get(packet.fileId)?.hash) {
          await this._finalizeFileDownload(packet.fileId, packet.hash);
        }
        break;
      case 'RECEIPT': {
        const { fileId, result } = packet;
        const transfer = this.outgoingTransfers.get(fileId);
        if (!transfer || transfer.isCanceled || transfer.isCompleted) break;
        if (result === 'failed' || result === 'mismatch') {
          this.cancelTransfer(fileId, false, result === 'failed' ? 'Recipient save failed' : 'Verification failed');
        } else if (transfer.sent && ['saved', 'received'].includes(result)) {
          clearTimeout(transfer.timer);
          transfer.isCompleted = true;
          this._emitEvent('file-verified', { fileId, sha256Match: true });
          this._emitEvent('file-complete', { fileId, savedToDisk: result === 'saved' });
        }
        break;
      }

      case 'PAUSE':
        this.pauseTransfer(packet.fileId, false);
        break;

      case 'RESUME':
        this.resumeTransfer(packet.fileId, packet.fromChunkIndex, false);
        break;

      case 'CANCEL':
        this.cancelTransfer(packet.fileId, false);
        break;

      case 'CHECKPOINT':
        this._notify({ type: 'CHECKPOINT_ACK', id: packet.id });
        break;
      case 'CHECKPOINT_ACK':
        if (this.blocked && this.checkpoint && packet.id === this.checkpoint) {
          this.releaseQueue();
          this._emitEvent('recovered');
        }
        break;
      case 'DEVICE':
        this.peerSupportsRecovery = packet.recovery === true;
        if (typeof packet.name === 'string' && packet.name.trim()) {
          this._emitEvent('device', { name: packet.name.trim().slice(0, 32), kind: packet.kind });
        }
        break;

      case 'TEXT_MESSAGE':
        if (typeof packet.text === 'string' && packet.text.length > 0) {
          this._emitEvent('text-message', {
            id: packet.id || `msg_${Date.now()}`,
            text: packet.text,
            sentAt: packet.sentAt || Date.now(),
            direction: 'incoming'
          });
        }
        break;
    }
  }

  sendDevice(name, kind) {
    this._notify({ type: 'DEVICE', name, kind, recovery: true });
  }

  async retryFile(fileId) {
    const file = this.outgoingTransfers.get(fileId);
    if (!file?.isCanceled || !file.fileObject || this.pendingOutgoingBatches.size) return;
    return this.requestSendFiles([file.fileObject]);
  }

  sendTextMessage(text) {
    const clean = typeof text === 'string' ? text.trim() : '';
    if (!clean || !this.webrtc) return null;

    const payload = {
      type: 'TEXT_MESSAGE',
      id: `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      text: clean,
      sentAt: Date.now()
    };
    this.webrtc.send(JSON.stringify(payload));
    return { id: payload.id, text: payload.text, sentAt: payload.sentAt, direction: 'outgoing' };
  }

  /**
   * Handle incoming binary raw chunk packet directly from peer.
   */
  _handleBinaryChunk(packedBuffer) {
    const { fileId, chunkIndex, rawBuffer } = this._unpackChunkData(packedBuffer);
    const transfer = this.incomingTransfers.get(fileId);

    if (!transfer || transfer.isCanceled || transfer.isCompleted || transfer.finalizing) return;
    // Ignore invalid or duplicate chunks so counters stay accurate in both disk and RAM modes
    if (chunkIndex >= transfer.totalChunks || transfer.receivedChunkIndices.has(chunkIndex)) return;

    if (chunkIndex !== transfer.receivedChunksCount) return this._failDownload(fileId);
    if (rawBuffer.byteLength > CHUNK_SIZE || transfer.receivedBytes + rawBuffer.byteLength > transfer.size) {
      return this._failDownload(fileId, 'mismatch');
    }
    transfer.hash?.update(new Uint8Array(rawBuffer));
    transfer.receivedChunkIndices.add(chunkIndex);
    transfer.receivedChunksCount++;
    transfer.receivedBytes += rawBuffer.byteLength;

    if (transfer.writable) {
      transfer.writeQueue = transfer.writeQueue
        .then(() => !transfer.isCanceled && transfer.writable.write(rawBuffer))
        .catch(() => {
          if (!transfer.isCanceled) this._failDownload(fileId);
        });
    } else {
      transfer.chunks[chunkIndex] = rawBuffer;
    }

    this._emitThrottledProgress(fileId, transfer, 'download');

    if (transfer.receivedChunksCount === transfer.totalChunks && !transfer.isCompleted) {
      if (!transfer.hash) this._finalizeFileDownload(fileId);
      else {
        this._emitEvent('stage', { fileId, stage: 'Verifying' });
        transfer.timer = setTimeout(() => this._failDownload(fileId), 120000);
      }
    }
  }

  /**
   * Throttle React progress updates to ~16fps (every 60ms) to prevent UI thread thrashing.
   */
  _emitThrottledProgress(fileId, transfer, direction) {
    const now = Date.now();
    const last = this.lastProgressEmit.get(fileId) || 0;
    const isComplete = (transfer.currentChunk >= transfer.totalChunks) || (transfer.receivedChunksCount >= transfer.totalChunks);

    if (isComplete || now - last > 60) {
      this.lastProgressEmit.set(fileId, now);
      const progressPercent = transfer.size > 0 
        ? Math.round(((transfer.sentBytes || transfer.receivedBytes) / transfer.size) * 100) 
        : 100;

      this._emitEvent('progress', {
        fileId,
        name: transfer.name,
        path: transfer.path,
        direction,
        currentChunk: transfer.currentChunk || transfer.receivedChunksCount,
        totalChunks: transfer.totalChunks,
        sentBytes: transfer.sentBytes || 0,
        receivedBytes: transfer.receivedBytes || 0,
        totalBytes: transfer.size,
        size: transfer.size,
        progressPercent: Math.min(progressPercent, isComplete ? 100 : 99)
      });
    }
  }

  _notify(packet) {
    try {
      this.webrtc?.send(JSON.stringify(packet));
    } catch {
      // A closed channel cannot carry a receipt.
    }
  }

  _failDownload(fileId, result = 'failed') {
    this.cancelTransfer(fileId, false, result === 'failed' ? 'Save failed' : 'Verification failed');
    this._notify({ type: 'RECEIPT', fileId, result });
  }

  async _finalizeFileDownload(fileId, expectedHash) {
    const t = this.incomingTransfers.get(fileId);
    if (!t || t.isCanceled || t.isCompleted || t.finalizing) return;
    t.finalizing = true;
    clearTimeout(t.timer);
    if (t.receivedBytes !== t.size || t.receivedChunksCount !== t.totalChunks ||
        (t.hash && bytesToHex(t.hash.digest()) !== expectedHash)) {
      return this._failDownload(fileId, 'mismatch');
    }
    try {
      if (t.writable) {
        this._emitEvent('stage', { fileId, stage: 'Saving' });
        await t.writeQueue;
        if (t.isCanceled) return;
        await t.writable.close();
        t.savedToDisk = true;
        t.writable = null;
      } else {
        t.blob = new Blob(t.chunks, { type: t.type });
        t.downloadUrl = URL.createObjectURL(t.blob);
      }
    } catch {
      if (!t.isCanceled) this._failDownload(fileId);
      return;
    }
    if (t.isCanceled) return;
    t.isCompleted = true;
    t.chunks = [];
    t.receivedChunkIndices.clear();
    if (t.hash) this._emitEvent('file-verified', { fileId, sha256Match: true });
    this._emitEvent('file-complete', { fileId, name: t.name, size: t.size, downloadUrl: t.downloadUrl, blob: t.blob, savedToDisk: t.savedToDisk });
    this._notify({ type: 'RECEIPT', fileId, result: t.savedToDisk ? 'saved' : 'received' });
    playCompleteChime();
    triggerHapticSuccess();
  }

  pauseTransfer(fileId, notifyPeer = true) {
    const outgoing = this.outgoingTransfers.get(fileId);
    if (outgoing) outgoing.isPaused = true;

    const incoming = this.incomingTransfers.get(fileId);
    if (incoming) incoming.isPaused = true;

    if (notifyPeer && this.webrtc) {
      this.webrtc.send(JSON.stringify({ type: 'PAUSE', fileId }));
    }
    this._emitEvent('transfer-paused', { fileId });
  }

  resumeTransfer(fileId, fromChunkIndex = null, notifyPeer = true) {
    const outgoing = this.outgoingTransfers.get(fileId);
    if (outgoing) {
      outgoing.isPaused = false;
      const targetChunk = outgoing.currentChunk;
      if (outgoing.hash) this.streamFile(fileId, targetChunk);
    }

    const incoming = this.incomingTransfers.get(fileId);
    if (incoming) incoming.isPaused = false;

    if (notifyPeer && this.webrtc) {
      this.webrtc.send(JSON.stringify({
        type: 'RESUME',
        fileId,
        fromChunkIndex: incoming ? incoming.receivedChunksCount : 0
      }));
    }
    this._emitEvent('transfer-resumed', { fileId });
  }

  cancelTransfer(fileId, notifyPeer = true, reason) {
    clearTimeout(this.incomingTransfers.get(fileId)?.timer);
    clearTimeout(this.outgoingTransfers.get(fileId)?.timer);
    const outgoing = this.outgoingTransfers.get(fileId);
    if (outgoing) outgoing.isCanceled = true;

    const incoming = this.incomingTransfers.get(fileId);
    if (incoming) {
      incoming.isCanceled = true;
      incoming.chunks = [];
      if (incoming.receivedChunkIndices) incoming.receivedChunkIndices.clear();
      if (incoming.writable && !incoming.isCompleted) {
        const w = incoming.writable;
        incoming.writable = null;
        Promise.resolve(w.abort()).catch(() => {});
      }
    }

    if (notifyPeer && this.webrtc) {
      this.webrtc.send(JSON.stringify({ type: 'CANCEL', fileId }));
    }
    this._emitEvent('transfer-canceled', { fileId, reason });
  }

  getTotalTransferredBytes() {
    let total = 0;
    for (const [, t] of this.outgoingTransfers) {
      total += t.sentBytes || 0;
    }
    for (const [, t] of this.incomingTransfers) {
      total += t.receivedBytes || 0;
    }
    return total;
  }

  on(event, callback) {
    this.callbacks[event] = callback;
  }

  _emitEvent(event, data) {
    if (this.callbacks[event]) {
      this.callbacks[event](data);
    }
  }

  clearFinished() {
    for (const map of [this.outgoingTransfers, this.incomingTransfers]) {
      for (const [id, transfer] of map) {
        if (!transfer.isCompleted && !transfer.isCanceled) continue;
        if (transfer.downloadUrl) URL.revokeObjectURL(transfer.downloadUrl);
        map.delete(id);
        this.lastProgressEmit.delete(id);
      }
    }
  }

  clear() {
    this.releaseQueue();
    for (const t of [...this.outgoingTransfers.values(), ...this.incomingTransfers.values()]) {
      clearTimeout(t.timer);
      t.isCanceled = true;
    }
    for (const [, transfer] of this.incomingTransfers) {
      if (transfer.downloadUrl) {
        URL.revokeObjectURL(transfer.downloadUrl);
      }
      if (transfer.writable && !transfer.isCompleted) {
        Promise.resolve(transfer.writable.abort()).catch(() => {});
      }
      transfer.writable = null;
      transfer.chunks = [];
      if (transfer.receivedChunkIndices) transfer.receivedChunkIndices.clear();
    }
    this.outgoingTransfers.clear();
    this.incomingTransfers.clear();
    this.pendingOutgoingBatches.clear();
    this.pendingIncomingBatch = null;
    this.lastProgressEmit.clear();
    this.callbacks = {};
  }
}
