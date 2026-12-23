import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WebRTCManager } from '../services/webrtc.js';

describe('EncryptDrop WebRTCManager ICE Queuing Tests', () => {
  let originalRTCPeerConnection;
  let originalRTCSessionDescription;
  let originalRTCIceCandidate;

  beforeEach(() => {
    originalRTCPeerConnection = globalThis.RTCPeerConnection;
    originalRTCSessionDescription = globalThis.RTCSessionDescription;
    originalRTCIceCandidate = globalThis.RTCIceCandidate;

    globalThis.RTCSessionDescription = class {
      constructor(desc) {
        Object.assign(this, desc);
      }
    };
    globalThis.RTCIceCandidate = class {
      constructor(cand) {
        Object.assign(this, cand);
      }
    };
    globalThis.RTCPeerConnection = class {
      constructor() {
        this.remoteDescription = null;
        this.addedCandidates = [];
        this.setRemoteDescription = vi.fn(async (desc) => {
          this.remoteDescription = desc;
        });
        this.createAnswer = vi.fn(async () => ({ type: 'answer', sdp: 'fake-answer' }));
        this.setLocalDescription = vi.fn(async () => {});
        this.addIceCandidate = vi.fn(async (c) => {
          this.addedCandidates.push(c);
        });
        this.close = vi.fn();
      }
    };
  });

  afterEach(() => {
    globalThis.RTCPeerConnection = originalRTCPeerConnection;
    globalThis.RTCSessionDescription = originalRTCSessionDescription;
    globalThis.RTCIceCandidate = originalRTCIceCandidate;
  });

  it('should queue ICE candidates until remoteDescription is set and flush after handleAnswer()', async () => {
    const manager = new WebRTCManager();
    manager.initPeerConnection(() => {});

    await manager.addIceCandidate({ candidate: 'cand-1' });
    await manager.addIceCandidate({ candidate: 'cand-2' });

    expect(manager.peerConnection.addIceCandidate).not.toHaveBeenCalled();
    expect(manager.pendingCandidates.length).toBe(2);

    await manager.handleAnswer({ type: 'answer', sdp: 'fake-sdp' });

    expect(manager.pendingCandidates.length).toBe(0);
    expect(manager.peerConnection.addIceCandidate).toHaveBeenCalledTimes(2);
    expect(manager.peerConnection.addedCandidates.map((c) => c.candidate)).toEqual([
      'cand-1',
      'cand-2'
    ]);
  });

  it('should flush queued ICE candidates after handleOfferAndCreateAnswer()', async () => {
    const manager = new WebRTCManager();
    manager.initPeerConnection(() => {});

    await manager.addIceCandidate({ candidate: 'cand-before-offer' });
    expect(manager.pendingCandidates.length).toBe(1);

    await manager.handleOfferAndCreateAnswer({ type: 'offer', sdp: 'fake-offer' });

    expect(manager.pendingCandidates.length).toBe(0);
    expect(manager.peerConnection.addIceCandidate).toHaveBeenCalledTimes(1);
  });
});
