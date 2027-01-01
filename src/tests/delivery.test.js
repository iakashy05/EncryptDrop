import { describe, it, expect, vi } from 'vitest';
import { readManifest, TransferManager } from '../services/transferManager';

async function deliver(content, disk, corrupt = false) {
  const channel = () => ({ on() {}, isBufferFull: () => false });
  const left = channel(), right = channel();
  const sender = new TransferManager(left);
  const receiver = new TransferManager(right);
  const events = [];
  for (const manager of [sender, receiver]) {
    manager.on('file-complete', data => events.push(data));
    manager.on('transfer-canceled', data => events.push(data));
  }
  left.send = packet => {
    if (typeof packet === 'string') return receiver._handleControlPacket(JSON.parse(packet));
    if (corrupt) new Uint8Array(packet)[40] ^= 1;
    receiver._handleBinaryChunk(packet);
  };
  right.send = packet => sender._handleControlPacket(JSON.parse(packet));
  const batch = await sender.requestSendFiles([new File([content], 'test.txt')]);
  const id = receiver.pendingIncomingBatch.files[0].fileId;
  receiver.acceptTransfer(batch, new Map([[id, disk]]));
  return events;
}

describe('delivery receipts', () => {
  it('waits for disk close even for an empty file', async () => {
    let finish;
    const disk = { write: vi.fn(), close: vi.fn(() => new Promise(resolve => { finish = resolve; })) };
    const events = await deliver('', disk);
    await vi.waitFor(() => expect(disk.close).toHaveBeenCalledOnce());
    expect(events).toEqual([]);
    finish();
    await vi.waitFor(() => expect(events).toHaveLength(2));
    expect(events.every(event => event.savedToDisk)).toBe(true);
  });

  it.each(['write', 'close', 'mismatch'])('avoids success on %s failure', async failure => {
    const disk = { write: vi.fn(), close: vi.fn(), abort: vi.fn() };
    disk[failure]?.mockRejectedValue(new Error('Disk unavailable'));
    const events = await deliver('sample', disk, failure === 'mismatch');
    await vi.waitFor(() => expect(events).toHaveLength(2));
    expect(events.every(event => event.reason && !event.savedToDisk)).toBe(true);
    expect(disk.abort).toHaveBeenCalledOnce();
  });
});

it('validates the declared byte count and ignores peer-supplied UI state', () => {
  const packet = {batchId:'batch', totalSize:12, files:[
    {name:'report.pdf',path:'docs/report.pdf',size:12,totalChunks:1,fileId:'f1',savedToDisk:true}
  ]};
  expect(readManifest(packet).files[0].savedToDisk).toBeUndefined();
  expect(readManifest({...packet,totalSize:1})).toBeNull();
  expect(readManifest({...packet, files:[{...packet.files[0],path:'another.pdf'}]})).toBeNull();
});
