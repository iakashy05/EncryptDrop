import { it, expect, vi } from 'vitest';
import { invitationCode, webLink } from '../services/sharing';
import { TransferManager, CHUNK_SIZE } from '../services/transferManager';

it('accepts local invitations and plain codes only', () => {
  const origin = 'https://example.test';
  expect(invitationCode(' abc123 ', origin)).toBe('ABC123');
  expect(invitationCode(origin + '/?session=abc123', origin)).toBe('ABC123');
  expect(invitationCode('https://other.test/?session=ABC123', origin)).toBe('');
  expect(invitationCode(origin + '/?session=ABC1234', origin)).toBe('');
});

it('only offers explicit web links for ordinary HTTP URLs', () => {
  expect(webLink('https://example.test')).toBe('https://example.test/');
  expect(webLink('javascript:alert(1)')).toBeNull();
  expect(webLink('https://example.test/ more text')).toBeNull();
  expect(webLink('https://a:b@example.test')).toBeNull();
});

it('does not advance until the current recovery checkpoint is acknowledged', async () => {
  const chunks = [];
  const packets = [];
  const manager = new TransferManager({
    on() {}, isBufferFull: () => false,
    send(packet) {
      if (typeof packet === 'string') packets.push(JSON.parse(packet));
      else {
        chunks.push(manager._unpackChunkData(packet).chunkIndex);
        if (chunks.length === 1) manager.interrupt();
      }
    }
  });
  await manager._handleControlPacket({ type: 'DEVICE', recovery: true, name: 'Desk' });
  const file = new File([new Uint8Array(CHUNK_SIZE * 2 + 1)], 'demo.bin');
  const batchId = await manager.requestSendFiles([file]);
  const streaming = manager._handleControlPacket({type: 'TRANSFER_RESPONSE', accepted: true, receipts: true, batchId});
  await vi.waitFor(() => expect(chunks).toEqual([0]));
  expect(manager.interruptedFiles()).toEqual([file]);
  manager.reconnect();
  const checkpoint = packets.at(-1);
  expect(checkpoint.type).toBe('CHECKPOINT');
  await manager._handleControlPacket({type: 'CHECKPOINT_ACK', id: checkpoint.id - 1});
  expect(chunks).toEqual([0]);
  await manager._handleControlPacket({type: 'CHECKPOINT_ACK', id: checkpoint.id});
  await streaming;
  expect(chunks).toEqual([0,1,2]);
  expect(packets.at(-1).type).toBe('FILE_HASH');
  manager.clear();
});
