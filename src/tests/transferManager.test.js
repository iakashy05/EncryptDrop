import { describe, it, expect, vi } from 'vitest';
import { TransferManager } from '../services/transferManager.js';

describe('EncryptDrop High-Speed Transfer Logic Unit Tests', () => {
  it('should parse multi-file & folder hierarchies preserving relative paths without zipping', async () => {
    const transferManager = new TransferManager(null);
    const file1 = new File(['dummy doc content'], 'document.pdf', { type: 'application/pdf' });
    const file2 = new File(['dummy photo content'], 'photo.jpg', { type: 'image/jpeg' });

    Object.defineProperty(file1, 'webkitRelativePath', { value: 'project/docs/document.pdf' });
    Object.defineProperty(file2, 'webkitRelativePath', { value: 'project/../images/photo.jpg' });

    const manifest = await transferManager.buildFolderManifest([file1, file2]);
    expect(manifest.length).toBe(2);
    expect(manifest[0].path).toBe('project/docs/document.pdf');
    expect(manifest[0].name).toBe('document.pdf');
    expect(manifest[1].path).toBe('project/images/photo.jpg');
    expect(manifest[1].name).toBe('photo.jpg');
    expect(manifest[0].totalChunks).toBeGreaterThanOrEqual(1);
  });

  it('should pack and unpack binary chunk data headers accurately for zero-copy streaming', () => {
    const transferManager = new TransferManager(null);
    const fileId = 'file_12345';
    const chunkIndex = 5;
    const mockPayload = new Uint8Array([10, 20, 30, 40, 50]).buffer;

    const packed = transferManager._packChunkData(fileId, chunkIndex, mockPayload);
    expect(packed).toBeDefined();

    const unpacked = transferManager._unpackChunkData(packed);
    expect(unpacked.fileId).toBe(fileId);
    expect(unpacked.chunkIndex).toBe(chunkIndex);
    expect(new Uint8Array(unpacked.rawBuffer)).toEqual(new Uint8Array(mockPayload));
  });

  it('should deduplicate duplicate binary chunks and not complete early', async () => {
    const transferManager = new TransferManager(null);
    const fileId = 'file_dedup';
    const writable = {
      write: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      abort: vi.fn().mockResolvedValue(undefined)
    };

    transferManager.pendingIncomingBatch = {
      batchId: 'batch_dedup',
      files: [{ fileId, name: 'data.bin', size: 10, totalChunks: 2 }],
      totalSize: 10
    };
    transferManager.acceptTransfer('batch_dedup', new Map([[fileId, writable]]));

    const chunk0 = new Uint8Array([1, 2, 3, 4, 5]).buffer;
    const packet0 = transferManager._packChunkData(fileId, 0, chunk0);

    transferManager._handleBinaryChunk(packet0);
    transferManager._handleBinaryChunk(packet0); // Duplicate!

    const state = transferManager.incomingTransfers.get(fileId);
    await state.writeQueue;

    expect(state.receivedChunksCount).toBe(1);
    expect(state.receivedBytes).toBe(5);
    expect(state.isCompleted).toBe(false);
    expect(writable.write).toHaveBeenCalledTimes(1);
  });

  it('should stream chunks straight to disk writable, keep RAM empty, and close on completion', async () => {
    const transferManager = new TransferManager(null);
    const fileId = 'file_disk';
    const written = [];
    const writable = {
      write: vi.fn(async (buf) => {
        written.push(new Uint8Array(buf));
      }),
      close: vi.fn().mockResolvedValue(undefined),
      abort: vi.fn().mockResolvedValue(undefined)
    };

    let completedEvent = null;
    transferManager.on('file-complete', (evt) => {
      completedEvent = evt;
    });

    transferManager.pendingIncomingBatch = {
      batchId: 'batch_disk',
      files: [{ fileId, name: 'video.mp4', size: 6, totalChunks: 2 }],
      totalSize: 6
    };
    transferManager.acceptTransfer('batch_disk', new Map([[fileId, writable]]));

    transferManager._handleBinaryChunk(
      transferManager._packChunkData(fileId, 0, new Uint8Array([1, 2, 3]).buffer)
    );
    transferManager._handleBinaryChunk(
      transferManager._packChunkData(fileId, 1, new Uint8Array([4, 5, 6]).buffer)
    );

    // Allow async writeQueue + close() to settle
    await new Promise((r) => setTimeout(r, 20));

    expect(writable.write).toHaveBeenCalledTimes(2);
    expect(written).toEqual([new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])]);
    expect(writable.close).toHaveBeenCalledTimes(1);
    expect(completedEvent?.savedToDisk).toBe(true);
    expect(transferManager.incomingTransfers.get(fileId).chunks).toEqual([]);
  });

  it('should abort disk writable when an active transfer is canceled', () => {
    const transferManager = new TransferManager(null);
    const fileId = 'file_abort';
    const writable = {
      write: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      abort: vi.fn().mockResolvedValue(undefined)
    };

    transferManager.pendingIncomingBatch = {
      batchId: 'batch_abort',
      files: [{ fileId, name: 'big.iso', size: 100, totalChunks: 5 }],
      totalSize: 100
    };
    transferManager.acceptTransfer('batch_abort', new Map([[fileId, writable]]));

    transferManager.cancelTransfer(fileId, false);
    expect(writable.abort).toHaveBeenCalledTimes(1);
    expect(transferManager.incomingTransfers.get(fileId).isCanceled).toBe(true);
  });

  it('should handle pause, resume, and cancel states cleanly and emit peer control events', async () => {
    const transferManager = new TransferManager(null);
    const fileId = 'file_test_pause';
    const events = [];

    transferManager.on('transfer-paused', (e) => events.push({ type: 'paused', ...e }));
    transferManager.on('transfer-resumed', (e) => events.push({ type: 'resumed', ...e }));
    transferManager.on('transfer-canceled', (e) => events.push({ type: 'canceled', ...e }));

    transferManager.outgoingTransfers.set(fileId, {
      fileId,
      fileObject: { size: 1024 },
      isPaused: false,
      isCanceled: false,
      currentChunk: 10
    });

    await transferManager._handleControlPacket({ type: 'PAUSE', fileId });
    expect(transferManager.outgoingTransfers.get(fileId).isPaused).toBe(true);

    await transferManager._handleControlPacket({ type: 'RESUME', fileId, fromChunkIndex: 10 });
    expect(transferManager.outgoingTransfers.get(fileId).isPaused).toBe(false);

    await transferManager._handleControlPacket({ type: 'CANCEL', fileId });
    expect(transferManager.outgoingTransfers.get(fileId).isCanceled).toBe(true);

    expect(events.map((e) => e.type)).toEqual(['paused', 'resumed', 'canceled']);
  });

  it('should keep multiple pending outgoing batches independent when one is rejected', async () => {
    const transferManager = new TransferManager(null);
    const canceled = [];
    transferManager.on('transfer-canceled', ({ fileId }) => canceled.push(fileId));

    transferManager.outgoingTransfers.set('f_a', { fileId: 'f_a', isCanceled: false });
    transferManager.outgoingTransfers.set('f_b', { fileId: 'f_b', isCanceled: false });
    transferManager.pendingOutgoingBatches.set('batch_a', [{ fileId: 'f_a' }]);
    transferManager.pendingOutgoingBatches.set('batch_b', [{ fileId: 'f_b' }]);

    await transferManager._handleControlPacket({ type: 'TRANSFER_RESPONSE', batchId: 'batch_a', accepted: false });

    expect(transferManager.outgoingTransfers.get('f_a').isCanceled).toBe(true);
    expect(transferManager.outgoingTransfers.get('f_b').isCanceled).toBe(false);
    expect(transferManager.pendingOutgoingBatches.has('batch_a')).toBe(false);
    expect(transferManager.pendingOutgoingBatches.has('batch_b')).toBe(true);
    expect(canceled).toEqual(['f_a']);
  });

  it('should handle transfer approval requests and rejection', () => {
    const transferManager = new TransferManager(null);
    transferManager.pendingIncomingBatch = {
      batchId: 'batch_test_1',
      files: [{ fileId: 'f1', name: 'test.mp4', size: 5000, totalChunks: 1 }],
      totalSize: 5000
    };

    let declinedBatch = null;
    transferManager.on('request-declined', ({ batchId }) => {
      declinedBatch = batchId;
    });

    transferManager.rejectTransfer('batch_test_1');
    expect(declinedBatch).toBe('batch_test_1');
    expect(transferManager.pendingIncomingBatch).toBeNull();
  });

  it('should stream a multi-MB file (>2MB) byte-for-byte without skipping bytes at block boundaries', async () => {
    const size = 5 * 1024 * 1024 + 12345; // > 5 MB
    const original = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      original[i] = i % 251;
    }

    const receivedChunks = [];
    const writable = {
      write: vi.fn(async (buf) => {
        receivedChunks.push(new Uint8Array(buf));
      }),
      close: vi.fn().mockResolvedValue(undefined),
      abort: vi.fn().mockResolvedValue(undefined)
    };

    const receiver = new TransferManager(null);
    const mockWebRTC = {
      on: () => {},
      isBufferFull: () => false,
      waitForBufferLow: async () => {},
      send: (packet) => {
        if (packet instanceof ArrayBuffer) {
          receiver._handleBinaryChunk(packet);
        }
      }
    };

    const sender = new TransferManager(mockWebRTC);
    const file = new File([original], 'large.mp4', { type: 'video/mp4' });
    const manifest = await sender.buildFolderManifest([file]);
    const fileMeta = manifest[0];

    sender.outgoingTransfers.set(fileMeta.fileId, {
      ...fileMeta,
      isPaused: false,
      isCanceled: false,
      currentChunk: 0,
      sentBytes: 0
    });

    receiver.pendingIncomingBatch = {
      batchId: 'batch_large',
      files: [{ ...fileMeta, fileObject: undefined }],
      totalSize: fileMeta.size
    };
    receiver.acceptTransfer('batch_large', new Map([[fileMeta.fileId, writable]]));

    await sender.streamFile(fileMeta.fileId);
    await new Promise((r) => setTimeout(r, 30));

    const totalReceived = receivedChunks.reduce((acc, c) => acc + c.byteLength, 0);
    expect(totalReceived).toBe(size);

    const combined = new Uint8Array(totalReceived);
    let offset = 0;
    for (const chunk of receivedChunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    // Native byte comparison avoids building a huge assertion tree for each byte.
    expect(Buffer.from(combined).equals(Buffer.from(original))).toBe(true);
  });

  it('should purge RAM buffers, abort open writables, and revoke download URLs on clear()', () => {
    const transferManager = new TransferManager(null);
    const writable = { abort: vi.fn().mockResolvedValue(undefined) };
    transferManager.incomingTransfers.set('file_99', {
      downloadUrl: 'blob:http://localhost/test-uuid',
      chunks: [new ArrayBuffer(100)],
      writable,
      isCompleted: false
    });

    transferManager.clear();
    expect(writable.abort).toHaveBeenCalledTimes(1);
    expect(transferManager.incomingTransfers.size).toBe(0);
    expect(transferManager.outgoingTransfers.size).toBe(0);
    expect(transferManager.pendingOutgoingBatches.size).toBe(0);
  });
});
