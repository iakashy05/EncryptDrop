import React, { useState, useEffect, useRef, useCallback } from 'react';
import Navbar from './components/Navbar';
import SessionPairing from './components/SessionPairing';
import FileSelector from './components/FileSelector';
import TransferProgress from './components/TransferProgress';
import TextShare from './components/TextShare';
import Footer from './components/Footer';
import Device from './components/Device';
import { deviceKind, deviceName } from './services/sharing';
import { FiDownload, FiShield } from 'react-icons/fi';

import { signalingService } from './services/socketSignaling';
import { WebRTCManager } from './services/webrtc';
import { TransferManager } from './services/transferManager';
import { acquireWakeLock, releaseWakeLock } from './services/wakeLock';
import { groupTransfers } from './services/transferGroups';
import { prepareStreamTargets, supportsDirectoryPicker } from './services/fileSystem';
import {
  playConnectChime,
  playDisconnectChime,
  triggerHapticSuccess
} from './services/audioHaptics';

// Clean 6-character uppercase alphanumeric code (unambiguous charset, cryptographically random)
const generateSessionCode = () => {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const randomValues = new Uint32Array(6);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(randomValues);
  } else {
    for (let i = 0; i < 6; i++) randomValues[i] = Math.floor(Math.random() * chars.length);
  }
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(randomValues[i] % chars.length);
  }
  return code;
};

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

export default function App() {
  const [recoveredFiles, setRecoveredFiles] = useState([]);
  const [name, setName] = useState(deviceName);
  const localName = useRef(name);
  const [peer, setPeer] = useState(null);
  const [expiresAt, setExpiresAt] = useState(0);
  const [sessionId, setSessionId] = useState('');
  const [pairingUrl, setPairingUrl] = useState('');
  const [isConnected, setIsConnected] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [connectionState, setConnectionState] = useState('Preparing room');
  const [transfers, setTransfers] = useState([]);
  const [speedMbps, setSpeedMbps] = useState(0);

  // App-Level Security: Transfer Approval state
  const [incomingRequest, setIncomingRequest] = useState(null);
  const [isWaitingApproval, setIsWaitingApproval] = useState(false);
  const [toast, setToast] = useState(null);
  const [messages, setMessages] = useState([]);
  const [pendingSharedText, setPendingSharedText] = useState('');
  const [pendingSharedFiles, setPendingSharedFiles] = useState([]);

  const webrtcRef = useRef(null);
  const transferManagerRef = useRef(null);
  const lastBytesRef = useRef(0);
  const speedIntervalRef = useRef(null);
  const startupRef = useRef(null);
  const disconnectTimerRef = useRef(null);
  const isConnectedRef = useRef(false);
  const isHostRef = useRef(false);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((message, tone = 'info') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, tone });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3500);
  }, []);

  const rename = (next) => {
    setName(next);
    localName.current = next;
    try { localStorage.setItem('encryptdrop_name', next); } catch {}
    if (isConnected) transferManagerRef.current.sendDevice(next, deviceKind());
  };
  const thisDevice = <Device kind={deviceKind()} name={name} onRename={rename}/>;

  const handleClearCompleted = useCallback(() => {
    transferManagerRef.current?.clearFinished();
    setTransfers((prev) => prev.filter((t) => !t.isCompleted && !t.isCanceled));
  }, []);

  // Clean address bar (removes ?session=... from browser bar without reload)
  const cleanAddressBar = useCallback(() => {
    if (window.location.search.includes('session=')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  // Save active session to sessionStorage (survives Android OS killing/reloading the PWA during file pick)
  const saveSessionToStorage = (sid, isHost) => {
    try {
      if (sid) {
        sessionStorage.setItem('encryptdrop_active_session', JSON.stringify({
          sessionId: sid,
          isHost: !!isHost,
          savedAt: Date.now()
        }));
      }
    } catch (err) {
      console.warn('[EncryptDrop] Could not write session to sessionStorage:', err);
    }
  };

  const clearSessionFromStorage = () => {
    try {
      sessionStorage.removeItem('encryptdrop_active_session');
    } catch (err) {
      console.warn('[EncryptDrop] Could not clear session storage:', err);
    }
  };

  // Initialize or Host a Session Room
  const handleHostSession = useCallback(async (existingId = null) => {
    setIsJoining(false);
    setJoinError('');
    setExpiresAt(0);
    const newSessionId = existingId || generateSessionCode();
    setSessionId(newSessionId);

    // Clean, short URL without long cryptographic hashes
    const fullUrl = `${window.location.origin}${window.location.pathname}?session=${newSessionId}`;
    setPairingUrl(fullUrl);

    // Save session memory
    saveSessionToStorage(newSessionId, true);

    cleanAddressBar();
    initP2P(newSessionId, true);
  }, [cleanAddressBar]);

  // Join an Existing Session Room
  const handleJoinSession = useCallback(async (targetInput) => {
    let targetSessionId = targetInput ? targetInput.trim() : '';

    if (targetInput.includes('session=')) {
      try {
        const urlObj = new URL(targetInput.startsWith('http') ? targetInput : `https://${targetInput}`);
        targetSessionId = urlObj.searchParams.get('session') || targetSessionId;
      } catch {
        const match = targetInput.match(/session=([A-Za-z0-9]+)/);
        if (match) targetSessionId = match[1];
      }
    }

    targetSessionId = targetSessionId.toUpperCase().replace(/[^A-Z0-9]/g, '');
    setSessionId(targetSessionId);
    setIsJoining(true);
    setJoinError('');
    setConnectionState('Connecting...');

    // Save session memory
    saveSessionToStorage(targetSessionId, false);

    cleanAddressBar();
    initP2P(targetSessionId, false);
  }, [cleanAddressBar]);

  const handleCancelJoin = () => {
    setIsJoining(false);
    setJoinError('');
    clearSessionFromStorage();
    if (signalingService.isHost && signalingService.socket?.connected) {
      signalingService.socket.emit('end-session', { sessionId: signalingService.sessionId });
    }
    if (webrtcRef.current) webrtcRef.current.close();
    signalingService.disconnect();
    window.history.replaceState(null, '', window.location.pathname);
    handleHostSession();
  };

  // Warn user before accidental refresh or tab close during active session or transfer
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      const hasActiveTransfers = transfers.some((t) => !t.isCompleted && !t.isCanceled);
      if (isConnected || hasActiveTransfers) {
        e.preventDefault();
        e.returnValue = 'You have an active session or ongoing file transfer. Are you sure you want to leave?';
        return e.returnValue;
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isConnected, transfers]);

  // Read URL params on page load for one-click QR join, PWA share target, or sessionStorage restore
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionParam = params.get('session');

    const handoff = new URLSearchParams(location.hash.slice(1)).get('share');
    if (handoff) {
      history.replaceState(null, '', location.pathname);
      const key = 'encryptdrop-share-v2-' + handoff;
      (async () => {
        if (!/^\d{13}-[a-f0-9-]{36}$/.test(handoff)) throw new Error('Invalid share');
        try {
          const cache = await caches.open(key);
          const { files, text } = await (await cache.match('/manifest')).json();
          const restored = [];
          for (const entry of files) {
            const blob = await (await cache.match(entry.key)).blob();
            restored.push(new File([blob], entry.name, {type: entry.type}));
          }
          setPendingSharedFiles(restored);
          setPendingSharedText(text);
          showToast('Share ready. Review it before sending.');
        } finally {
          await caches.delete(key);
        }
      })().catch(() => showToast('Unable to open this share. Please share again.', 'error'));
    }

    // 1. Direct QR scan or shared link in URL
    if (sessionParam) {
      setIsJoining(true);
      handleJoinSession(sessionParam);
      return;
    }

    // 2. Reconnection memory from sessionStorage (survives page refresh & Android low-memory reloads)
    try {
      const stored =
        sessionStorage.getItem('encryptdrop_active_session');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.sessionId && Date.now() - (parsed.savedAt || 0) < 10 * 60 * 1000) {
          if (parsed.isHost) {
            handleHostSession(parsed.sessionId);
            return;
          } else {
            handleJoinSession(parsed.sessionId);
            return;
          }
        }
      }
    } catch (err) {
      console.warn('[EncryptDrop App] Error reading stored session:', err);
    }

    // 3. Fallback: Host a fresh session
    handleHostSession();
  }, []);

  // Keep screen awake while any file transfer is active (prevents mobile throttling/sleep)
  useEffect(() => {
    const hasActiveTransfer = transfers.some((t) => !t.isCompleted && !t.isCanceled && !t.isPaused);
    if (hasActiveTransfer) {
      acquireWakeLock();
    } else {
      releaseWakeLock();
    }
    return () => {
      releaseWakeLock();
    };
  }, [transfers]);

  // Attempt ICE restart when returning from mobile file picker or background tab
  useEffect(() => {
    const onVisibilityChange = async () => {
      if (document.visibilityState !== 'visible') return;
      const webrtc = webrtcRef.current;
      const pc = webrtc?.peerConnection;
      if (!pc) return;
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        console.log('[EncryptDrop App] Tab visible again with state:', pc.connectionState, '— attempting ICE restart');
        try {
          if (isHostRef.current) {
            const offer = await webrtc.restartIce();
            if (offer) signalingService.sendSignal({ type: 'offer', offer });
          }
        } catch (err) {
          console.warn('[EncryptDrop App] ICE restart failed:', err);
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  // Setup WebRTC and Socket Signaling
  const initP2P = async (roomSessionId, isHost) => {
    if (disconnectTimerRef.current) {
      clearTimeout(disconnectTimerRef.current);
      disconnectTimerRef.current = null;
    }

    signalingService.disconnect();
    setConnectionState(isHost ? 'Preparing room' : 'Connecting…');
    // Clear previous connections
    if (webrtcRef.current) webrtcRef.current.close();
    isHostRef.current = isHost;

    const webrtc = new WebRTCManager();
    webrtcRef.current = webrtc;

    const transferManager = new TransferManager(webrtc);
    transferManagerRef.current = transferManager;

    // Dynamically connect to signaling server (Vercel env or local host IP fallback)
    const hostname = window.location.hostname || 'localhost';
    const signalingUrl = import.meta.env.VITE_SIGNALING_URL || `http://${hostname}:3001`;
    if (location.protocol === 'https:' && !signalingUrl.startsWith('https://')) {
      setConnectionState('Connection failed');
      setJoinError('The pairing service needs an HTTPS address. Contact the site operator.');
      return;
    }
    signalingService.connect(signalingUrl);

    // Start HTTP and Socket.IO together. Render may need a minute to wake.
    startupRef.current?.abort();
    const startup = new AbortController();
    startupRef.current = startup;
    const slow = setTimeout(() => {
      if (!startup.signal.aborted) setConnectionState('Waking server…');
    }, 3500);
    const deadline = Date.now() + 90000;
    let iceServers = null;
    try {
      for (let attempt = 0; !startup.signal.aborted && Date.now() < deadline; attempt++) {
        const controller = new AbortController();
        const cancel = () => controller.abort();
        startup.signal.addEventListener('abort', cancel);
        const timer = setTimeout(cancel, Math.min(15000, deadline - Date.now()));
        try {
          const res = await fetch(`${signalingUrl.replace(/\/$/, '')}/api/ice-servers`, {
            signal: controller.signal, cache: 'no-store'
          });
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data.iceServers) && data.iceServers.length) {
              iceServers = data.iceServers;
              break;
            }
          } else if (res.status < 500) break;
        } catch {
          // Retry transient network errors and the host's HTML wake-up response.
        } finally {
          clearTimeout(timer);
          startup.signal.removeEventListener('abort', cancel);
        }
        if (startup.signal.aborted || !navigator.onLine || (attempt >= 1 && signalingService.socket?.connected)) break;
        await new Promise(resolve => setTimeout(resolve, Math.min(4000, 750 * (attempt + 1))));
      }
    } finally {
      clearTimeout(slow);
    }
    if (startup.signal.aborted || webrtcRef.current !== webrtc) return;
    setConnectionState(isHost ? 'Preparing room' : 'Connecting…');

    const fail = (message) => {
      if (webrtcRef.current !== webrtc || isConnectedRef.current) return;
      clearTimeout(disconnectTimerRef.current);
      disconnectTimerRef.current = null;
      setJoinError(message);
      setConnectionState('Connection failed');
    };
    const startDeadline = () => {
      clearTimeout(disconnectTimerRef.current);
      disconnectTimerRef.current = setTimeout(() => fail('Connection timed out. Check both devices and try again.'), 30000);
    };
    if (!navigator.onLine) return fail('You’re offline. Reconnect and retry.');
    if (!iceServers && Date.now() >= deadline && !signalingService.socket?.connected) {
      return fail('The pairing service is still unavailable. Please retry.');
    }
    if (!window.RTCPeerConnection) return fail('This browser does not support WebRTC. Try a recent browser.');
    startDeadline();
    try {
      webrtc.initPeerConnection((candidate) => {
        if (webrtcRef.current === webrtc) signalingService.sendSignal({ type: 'candidate', candidate });
      }, iceServers);
    } catch {
      return fail('Could not start WebRTC. Check your browser settings and retry.');
    }

    if (isHost) {
      signalingService.createRoom(roomSessionId);
    } else {
      signalingService.joinRoom(roomSessionId);
    }

    // Signaling Callbacks
    signalingService.on('unavailable', () => fail('The pairing service is unavailable. Check your connection and retry.'));
    signalingService.on('room-created', ({ remainingMs }) => {
      setExpiresAt(remainingMs == null ? 0 : Date.now() + remainingMs);
      if (isConnectedRef.current) return;
      clearTimeout(disconnectTimerRef.current);
      disconnectTimerRef.current = null;
      setJoinError('');
      setConnectionState('Waiting for device');
    });
    signalingService.on('room-error', ({ message }) => {
      if (message?.startsWith('This invitation expired')) clearSessionFromStorage();
      if (isHost && message?.includes('already in use') && !isConnectedRef.current) {
        handleHostSession();
        return;
      }
      fail(message?.includes('full') ? 'This room is full. Ask the sender for a new code.' : message);
    });

    signalingService.on('room-joined', () => {
      if (isConnectedRef.current) return;
      setJoinError('');
      startDeadline();
      console.log('[EncryptDrop App] Joined signaling room, waiting for peer...');
      setConnectionState('Connecting to Peer...');
    });

    signalingService.on('peer-joined', async () => {
      console.log('[EncryptDrop App] Peer joined room! Creating SDP offer...');
      if (isConnectedRef.current) return;
      setConnectionState('Connecting…');
      startDeadline();
      webrtc.createDataChannel('encryptdrop-data');
      try {
        const offer = await webrtc.createOffer();
        if (webrtcRef.current === webrtc) signalingService.sendSignal({ type: 'offer', offer });
      } catch {
        fail('Could not start pairing. Please try again.');
      }
    });

    signalingService.on('peer-left', ({ explicit }) => {
      console.log('[EncryptDrop App] Signaling peer-left received. Explicit:', explicit);
      if (webrtc.dataChannel && webrtc.dataChannel.readyState === 'open' && !explicit) {
        console.log('[EncryptDrop App] DataChannel is active; ignoring temporary signaling disconnect.');
        return;
      }
      playDisconnectChime();
      if (explicit) cleanupAndResetSession(true);
      else interrupted();
    });

    signalingService.on('signal', async ({ signalData }) => {
      if (signalData.type === 'offer') {
        const answer = await webrtc.handleOfferAndCreateAnswer(signalData.offer);
        if (webrtcRef.current === webrtc) signalingService.sendSignal({ type: 'answer', answer });
      } else if (signalData.type === 'answer') {
        await webrtc.handleAnswer(signalData.answer);
      } else if (signalData.type === 'candidate') {
        await webrtc.addIceCandidate(signalData.candidate);
      }
    });

    const interrupted = () => {
      if (webrtcRef.current !== webrtc) return;
      const files = transferManager.interruptedFiles();
      cleanupAndResetSession(true);
      if (files.length) setRecoveredFiles(files);
      showToast(files.length ? 'Connection lost. Pair again to resend unfinished files.' : 'Connection lost. Share a new code to reconnect.', 'error');
    };
    transferManager.on('recovered', () => {
      if (webrtcRef.current !== webrtc) return;
      clearTimeout(disconnectTimerRef.current);
      disconnectTimerRef.current = null;
      setConnectionState('Connected');
    });

    // WebRTC Events
    webrtc.on('channel-open', () => {
      console.log('[EncryptDrop App] DataChannel Connected & Ready!');
      if (disconnectTimerRef.current) {
        clearTimeout(disconnectTimerRef.current);
        disconnectTimerRef.current = null;
      }
      isConnectedRef.current = true;
      transferManager.releaseQueue();
      transferManager.sendDevice(localName.current, deviceKind());
      setIsConnected(true);
      setIsJoining(false);
      setJoinError('');
      setConnectionState('Connected');
      playConnectChime();
      triggerHapticSuccess();
      lastBytesRef.current = 0;
      startSpeedMeter();
    });

    webrtc.on('channel-close', () => {
      console.log('[EncryptDrop App] DataChannel Closed.');
      playDisconnectChime();
      interrupted();
    });

    webrtc.on('connection-state', (state) => {
      console.log('[EncryptDrop App] WebRTC connection-state:', state);
      if (state === 'connected') {
        if (disconnectTimerRef.current) {
          clearTimeout(disconnectTimerRef.current);
          disconnectTimerRef.current = null;
        }
        if (!isConnectedRef.current) startDeadline();
        else {
          transferManager.reconnect();
          if (transferManager.blocked) disconnectTimerRef.current = setTimeout(interrupted, 30000);
          else setConnectionState('Connected');
        }
      } else if (state === 'disconnected' || (state === 'failed' && isConnectedRef.current)) {
        if (state === 'failed' && isHost && !document.hidden) {
          webrtc.restartIce().then(offer => {
            if (offer && webrtcRef.current === webrtc) signalingService.sendSignal({ type: 'offer', offer });
          }).catch(() => {});
        }
        transferManager.interrupt();
        setConnectionState('Reconnecting...');
        if (!disconnectTimerRef.current) {
          // Longer 60s grace period so mobile users picking files aren't disconnected
          const scheduleCleanup = () => {
            disconnectTimerRef.current = setTimeout(() => {
              if (typeof document !== 'undefined' && document.hidden) {
                // Don't kill the session while the mobile file picker is still open
                scheduleCleanup();
                return;
              }
              console.log('[EncryptDrop App] WebRTC reconnection grace period expired.');
              playDisconnectChime();
              interrupted();
            }, 60000);
          };
          scheduleCleanup();
        }
      } else if (state === 'failed' || state === 'closed') {
        if (!isConnectedRef.current) return fail('Could not connect the devices. Try another network or retry.');
        if (disconnectTimerRef.current) {
          clearTimeout(disconnectTimerRef.current);
          disconnectTimerRef.current = null;
        }
        setConnectionState('Disconnected');
        if (isConnectedRef.current) {
          playDisconnectChime();
          interrupted();
        }
      }
    });

    // App-Level Security: Transfer Approval Events
    transferManager.on('incoming-request', (data) => {
      setIncomingRequest(data);
    });

    transferManager.on('waiting-approval', ({ files }) => {
      setIsWaitingApproval(true);
      if (files && files.length > 0) {
        setTransfers((prev) => {
          const existingIds = new Set(prev.map((t) => t.fileId));
          const newItems = files
            .filter((item) => !existingIds.has(item.fileId))
            .map((item) => ({
              fileId: item.fileId,
              path: item.path,
              groupId: files[0].fileId,
              name: item.name,
              size: item.size,
              direction: 'upload',
              stage: 'Awaiting approval',
              sentBytes: 0,
              totalBytes: item.size,
              progressPercent: 0,
              isPaused: false,
              isCompleted: false,
              isCanceled: false
            }));
          return [...prev, ...newItems];
        });
      }
    });

    transferManager.on('transfer-accepted', () => {
      setIsWaitingApproval(false);
      showToast('Transfer accepted — sending now', 'success');
    });

    transferManager.on('transfer-rejected', () => {
      setIsWaitingApproval(false);
      showToast('File transfer request was declined by the recipient.', 'error');
    });

    transferManager.on('transfer-paused', ({ fileId }) => {
      setTransfers((prev) =>
        prev.map((t) => (t.fileId === fileId ? { ...t, isPaused: true } : t))
      );
    });

    transferManager.on('transfer-resumed', ({ fileId }) => {
      setTransfers((prev) =>
        prev.map((t) => (t.fileId === fileId ? { ...t, isPaused: false } : t))
      );
    });

    transferManager.on('transfer-canceled', ({ fileId, reason }) => {
      setTransfers((prev) =>
        prev.map((t) =>
          t.fileId === fileId
            ? { ...t, isCanceled: true, isPaused: false, error: reason || 'Canceled' }
            : t
        )
      );
    });

    transferManager.on('file-verified', ({ fileId, sha256Match }) => {
      setTransfers((prev) =>
        prev.map((t) => (t.fileId === fileId ? { ...t, sha256Match } : t))
      );
    });

    transferManager.on('device', setPeer);
    transferManager.on('text-message', (msg) => {
      setMessages((prev) => [...prev, msg]);
      showToast('New text message received', 'info');
    });

    // Transfer Progress Events
    transferManager.on('progress', (data) => {
      setTransfers((prev) => {
        const existingIdx = prev.findIndex((t) => t.fileId === data.fileId);
        if (existingIdx >= 0) {
          const updated = [...prev];
          updated[existingIdx] = { ...updated[existingIdx], ...data };
          return updated;
        } else {
          return [...prev, data];
        }
      });
    });

    transferManager.on('batch-start', (files) => {
      // Group by this local acceptance, never by a peer-controlled batch ID.
      const archive = files.length > 1 || files[0].path.includes('/')
        ? { id: files[0].fileId, count: files.length } : null;
      setTransfers((prev) => [
        ...prev,
        ...files.map((f) => ({
          ...f,
          archive,
          groupId: files[0].fileId,
          direction: 'download',
          receivedBytes: 0,
          totalBytes: f.size,
          progressPercent: 0,
          isPaused: false,
          isCompleted: false,
          isCanceled: false
        }))
      ]);
    });

    transferManager.on('stage', ({ fileId, stage }) => {
      setTransfers(prev => prev.map(t => t.fileId === fileId ? { ...t, stage } : t));
    });
    transferManager.on('file-complete', ({ fileId, downloadUrl, blob, savedToDisk }) => {
      setTransfers((prev) =>
        prev.map((t) =>
          t.fileId === fileId
            ? { ...t, isCompleted: true, stage: null, progressPercent: 100, downloadUrl, blob, savedToDisk: Boolean(savedToDisk) }
            : t
        )
      );
    });
  };

  // Speedometer calculation
  const startSpeedMeter = () => {
    if (speedIntervalRef.current) clearInterval(speedIntervalRef.current);
    speedIntervalRef.current = setInterval(() => {
      if (transferManagerRef.current) {
        const currentBytes = transferManagerRef.current.getTotalTransferredBytes();
        const deltaBytes = Math.max(0, currentBytes - lastBytesRef.current);
        lastBytesRef.current = currentBytes;
        // Real MegaBytes per second (MB/s)
        const mbPerSec = (deltaBytes / (1024 * 1024)).toFixed(1);
        setSpeedMbps(parseFloat(mbPerSec));
      }
    }, 1000);
  };

  // Send selected file list / folder
  const handleSendFiles = async (fileList) => {
    if (!transferManagerRef.current || !isConnected) return false;

    try {
      await transferManagerRef.current.requestSendFiles(fileList);
      return true;
    } catch (err) {
      showToast(err.message || 'Unable to send files', 'error');
      return false;
    }
  };

  // Transfer Approval Actions
  const handleAcceptTransfer = async (batchId, asZip = false) => {
    if (!transferManagerRef.current) {
      setIncomingRequest(null);
      return;
    }

    // Open File System Access save/directory picker inside the user click gesture
    const files = incomingRequest?.batchId === batchId ? incomingRequest.files : [];
    const manager = transferManagerRef.current;
    const { mode, writables } = asZip ? { mode: 'ram', writables: null } : await prepareStreamTargets(files);
    if (mode === 'aborted') {
      // User dismissed the save dialog — keep approval modal open
      return;
    }

    if (manager !== transferManagerRef.current || manager.pendingIncomingBatch?.batchId !== batchId) {
      writables?.forEach(stream => stream.abort().catch(() => {}));
      return;
    }
    manager.acceptTransfer(batchId, writables);
    setIncomingRequest(null);
  };

  const handleRejectTransfer = (batchId) => {
    if (transferManagerRef.current) {
      transferManagerRef.current.rejectTransfer(batchId);
    }
    setIncomingRequest(null);
  };

  const handlePause = (fileId) => {
    if (transferManagerRef.current) {
      transferManagerRef.current.pauseTransfer(fileId);
      setTransfers((prev) =>
        prev.map((t) => (t.fileId === fileId ? { ...t, isPaused: true } : t))
      );
    }
  };

  const handleResume = (fileId) => {
    if (transferManagerRef.current) {
      transferManagerRef.current.resumeTransfer(fileId);
      setTransfers((prev) =>
        prev.map((t) => (t.fileId === fileId ? { ...t, isPaused: false } : t))
      );
    }
  };

  const handleCancel = (fileId) => {
    if (transferManagerRef.current) {
      transferManagerRef.current.cancelTransfer(fileId);
      setTransfers((prev) =>
        prev.map((t) => (t.fileId === fileId ? { ...t, isCanceled: true } : t))
      );
    }
  };

  const handleSendText = (text) => {
    if (!transferManagerRef.current || !isConnected || connectionState !== 'Connected') return false;
    try {
      const sent = transferManagerRef.current.sendTextMessage(text);
      if (sent) {
        setMessages((prev) => [...prev, sent]);
        return true;
      }
    } catch (err) {
      console.error('[EncryptDrop App] Error sending text:', err);
      showToast('Could not send text message', 'error');
    }
  };

  const handleDismissMessage = (id) => {
    setMessages((prev) => prev.filter((m) => m.id !== id));
  };

  const cleanupAndResetSession = (isExplicitEnd = false) => {
    startupRef.current?.abort();
    releaseWakeLock();
    if (disconnectTimerRef.current) {
      clearTimeout(disconnectTimerRef.current);
      disconnectTimerRef.current = null;
    }

    if (transferManagerRef.current) transferManagerRef.current.clear();
    if (webrtcRef.current) webrtcRef.current.close();
    signalingService.disconnect();

    if (speedIntervalRef.current) clearInterval(speedIntervalRef.current);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    lastBytesRef.current = 0;

    isConnectedRef.current = false;
    setIsConnected(false);
    setIsJoining(false);
    setJoinError('');
    setIncomingRequest(null);
    setIsWaitingApproval(false);
    setToast(null);
    setRecoveredFiles([]);
    setPendingSharedText('');
    setPeer(null);
    setMessages([]);
    setConnectionState('Disconnected');
    setTransfers([]);
    setSpeedMbps(0);
    window.history.replaceState(null, '', window.location.pathname);

    if (isExplicitEnd) {
      clearSessionFromStorage();
      handleHostSession();
    }
  };

  const handleEndSession = () => {
    playDisconnectChime();
    clearSessionFromStorage();
    if (signalingService.socket && sessionId) {
      signalingService.socket.emit('end-session', { sessionId });
    }
    cleanupAndResetSession(true);
  };

  const approval = useRef(null);
  useEffect(() => {
    if (incomingRequest) approval.current?.showModal();
  }, [incomingRequest]);

  const hasFolder = incomingRequest?.files.some(file => file.path.includes('/'));
  return (
    <div className="min-h-[100dvh] app-shell flex flex-col relative selection:bg-sky-500/20">
      <Navbar
        connectionState={connectionState}
        isConnected={isConnected}
        onEndSession={handleEndSession}
      />

      <main className="flex-1 flex flex-col justify-center items-center w-full px-3 sm:px-4 py-4 sm:py-10 z-10">
        <div className="w-full workspace mx-auto flex flex-col items-center justify-center space-y-4 sm:space-y-6">
          {/* Reconnecting banner */}
          {connectionState === 'Reconnecting...' && (
            <div className="w-full p-3 bg-amber-500/10 border border-amber-500/30 rounded-2xl text-amber-300 text-xs flex items-center justify-center space-x-2">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
              <span>Connection interrupted — attempting to reconnect…</span>
            </div>
          )}

          {!isConnected && (
            <SessionPairing
              connectionState={connectionState}
              sessionId={sessionId}
              pairingUrl={pairingUrl}
              expiresAt={expiresAt}
              isJoining={isJoining}
              joinError={joinError}
              onHostSession={handleHostSession}
              onJoinSession={handleJoinSession}
              onCancelJoin={handleCancelJoin}
            />
          )}

          {isConnected && <div className="devices">
            {thisDevice}
            <strong role="status"><FiShield/>{connectionState}</strong>
            <Device name={peer?.name || 'Other device'} kind={peer?.kind}/>
          </div>}
          {recoveredFiles.length > 0 && <div className="recovery" role="status">
            <p>{recoveredFiles.length} unfinished file(s). Review before sending again from the start.</p>
            <button className="action" onClick={() => setRecoveredFiles([])}>Dismiss</button>
          </div>}
          <FileSelector sharedFiles={pendingSharedFiles} onImport={() => setPendingSharedFiles([])} recoveredFiles={recoveredFiles} onRestore={() => setRecoveredFiles([])} device={thisDevice} onSendFiles={handleSendFiles} isConnected={isConnected}
            disabled={isWaitingApproval || connectionState !== 'Connected'} />
          {isConnected && (
            <>
              <TextShare
                sharedText={pendingSharedText}
                onImport={() => setPendingSharedText('')}
                messages={messages}
                onSendText={handleSendText}
                onDismissMessage={handleDismissMessage}
              />

              {/* Waiting for Recipient Approval Banner */}
              {isWaitingApproval && (
                <div className="w-full p-4 bg-sky-500/10 border border-sky-500/30 rounded-2xl text-sky-300 text-xs flex items-center justify-center space-x-2.5 animate-pulse shadow-sm">
                  <span className="w-2 h-2 rounded-full bg-sky-400" />
                  <span>Waiting for recipient to accept file transfer...</span>
                </div>
              )}

              <TransferProgress
                onRetry={fileId => {
                  if (isWaitingApproval || connectionState !== 'Connected') {
                    showToast('Wait for pairing or approval before retrying.');
                    return;
                  }
                  transferManagerRef.current.retryFile(fileId).catch(() => showToast('Unable to retry', 'error'));
                }}
                transfers={transfers}
                onPause={handlePause}
                onResume={handleResume}
                onCancel={handleCancel}
                onClearCompleted={handleClearCompleted}
                speedMbps={speedMbps}
              />
            </>
          )}
        </div>
      </main>

      <Footer />

      {/* Unified Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed inset-x-0 mx-auto z-50 px-4 py-2.5 rounded-xl text-xs font-medium shadow-2xl border backdrop-blur-md animate-toast-in ${
            toast.tone === 'error'
              ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
              : toast.tone === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : 'bg-[#121824]/95 border-slate-700/80 text-slate-200'
          }`}
        >
          {toast.message}
        </div>
      )}

      {/* Quick Share / AirDrop Style Transfer Approval Modal */}
      {incomingRequest && (
        <dialog
          ref={approval}
          onCancel={() => handleRejectTransfer(incomingRequest.batchId)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="incoming-transfer-title"
          className="approval"
        >
          <div className="bg-[#121824]/95 border border-slate-700/80 rounded-2xl p-5 sm:p-6 max-w-md w-full shadow-2xl space-y-5">
            <div className="flex items-center space-x-3.5">
              <div className="w-12 h-12 rounded-xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center text-sky-400 shrink-0">
                <FiDownload className="w-6 h-6" />
              </div>
              <div className="space-y-0.5">
                <h3 id="incoming-transfer-title" className="text-base font-semibold text-slate-100">Incoming File Transfer</h3>
                <p className="text-xs text-slate-400">
                  {incomingRequest.files.length} file{incomingRequest.files.length > 1 ? 's' : ''} • {formatBytes(incomingRequest.totalSize)}
                </p>
              </div>
            </div>

            <div className="max-h-44 overflow-y-auto space-y-2 pr-1 bg-[#0b0f17] p-3.5 rounded-xl border border-slate-800">
              {groupTransfers(incomingRequest.files).map(row => {
                const entry = f => <div key={f.fileId} className="flex items-center justify-between gap-2 text-xs py-1">
                  <span className="min-w-0 break-all">{f.path || f.name}</span>
                  <span className="shrink-0">{formatBytes(f.size)}</span>
                </div>;
                return row.file ? entry(row.file) : <details key={row.key}>
                  <summary className="cursor-pointer break-all text-sm font-semibold py-2">
                    {row.name} · {row.files.length} {row.files.length === 1 ? 'file' : 'files'}
                  </summary>
                  {row.files.map(entry)}
                </details>;
              })}
            </div>

            {hasFolder && <p className="text-xs text-slate-300">
              {supportsDirectoryPicker()
                ? 'Choose a destination to save the folder and its subfolders, or receive one ZIP instead.'
                : 'Save the whole folder as one ZIP after the transfer. Extract it to see the subfolders.'}
            </p>}
            {hasFolder && supportsDirectoryPicker() &&
              <button className="action w-full" onClick={() => handleAcceptTransfer(incomingRequest.batchId, true)}>
                Accept as ZIP
              </button>}
            <div className="approval-actions flex items-center gap-3 pt-1">
              <button
                autoFocus
                onClick={() => handleRejectTransfer(incomingRequest.batchId)}
                className="flex-1 py-2.5 px-4 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium rounded-xl transition-all active:scale-95 shadow-sm"
              >
                Decline
              </button>
              <button
                onClick={() => handleAcceptTransfer(incomingRequest.batchId)}
                className="flex-1 py-2.5 px-4 bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold rounded-xl transition-all active:scale-95 shadow-lg shadow-sky-600/20"
              >
                {hasFolder ? (supportsDirectoryPicker() ? 'Save folder' : 'Accept as ZIP') : 'Accept & Download'}
              </button>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}
