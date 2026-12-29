import React, { useState, useEffect, useRef, useCallback } from 'react';
import Navbar from './components/Navbar';
import SessionPairing from './components/SessionPairing';
import FileSelector from './components/FileSelector';
import TransferProgress from './components/TransferProgress';
import TextShare from './components/TextShare';
import Footer from './components/Footer';
import { FiDownload } from 'react-icons/fi';

import { signalingService } from './services/socketSignaling';
import { WebRTCManager } from './services/webrtc';
import { TransferManager } from './services/transferManager';
import { acquireWakeLock, releaseWakeLock } from './services/wakeLock';
import { prepareStreamTargets } from './services/fileSystem';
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
  const [sessionId, setSessionId] = useState('');
  const [pairingUrl, setPairingUrl] = useState('');
  const [isConnected, setIsConnected] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [connectionState, setConnectionState] = useState('Disconnected');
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

  const handleClearCompleted = useCallback(() => {
    setTransfers((prev) => prev.filter((t) => !t.isCompleted && !t.isCanceled));
  }, []);

  // Clean address bar (removes ?session=... from browser bar without reload)
  const cleanAddressBar = useCallback(() => {
    if (window.location.search.includes('session=')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  // Save active session to localStorage (survives Android OS killing/reloading the PWA during file pick)
  const saveSessionToStorage = (sid, isHost) => {
    try {
      if (sid) {
        localStorage.setItem('encryptdrop_active_session', JSON.stringify({
          sessionId: sid,
          isHost: !!isHost,
          savedAt: Date.now()
        }));
      }
    } catch (err) {
      console.warn('[EncryptDrop] Could not write session to localStorage:', err);
    }
  };

  const clearSessionFromStorage = () => {
    try {
      localStorage.removeItem('encryptdrop_active_session');
      sessionStorage.removeItem('encryptdrop_active_session');
    } catch (err) {
      console.warn('[EncryptDrop] Could not clear session storage:', err);
    }
  };

  // Initialize or Host a Session Room
  const handleHostSession = useCallback(async (existingId = null) => {
    setIsJoining(false);
    setJoinError('');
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

    // Capture incoming PWA OS Share Target text/url
    const sharedParts = [
      params.get('shared_title'),
      params.get('shared_text'),
      params.get('shared_url')
    ].filter(Boolean);
    if (sharedParts.length > 0) {
      setPendingSharedText(sharedParts.join('\n'));
    }

    // Capture incoming PWA OS Share Target files cached by sw.js
    if (params.get('shared') === '1' && typeof caches !== 'undefined') {
      (async () => {
        try {
          const cache = await caches.open('encryptdrop-share-target-v1');
          const manifestRes = await cache.match('/__shared_manifest__');
          if (!manifestRes) return;
          const manifest = await manifestRes.json();
          const restored = [];
          for (const entry of manifest) {
            const fileRes = await cache.match(entry.key);
            if (!fileRes) continue;
            const blob = await fileRes.blob();
            restored.push(new File([blob], entry.name, { type: entry.type || blob.type }));
          }
          await caches.delete('encryptdrop-share-target-v1');
          if (restored.length > 0) {
            setPendingSharedFiles(restored);
            showToast(`${restored.length} shared file${restored.length > 1 ? 's' : ''} ready to send`, 'info');
          }
        } catch (err) {
          console.warn('[PWA] Could not load shared files:', err);
        }
      })();
    }

    // 1. Direct QR scan or shared link in URL
    if (sessionParam) {
      setIsJoining(true);
      handleJoinSession(sessionParam);
      return;
    }

    // 2. Reconnection memory from localStorage (survives page refresh & Android low-memory reloads)
    try {
      const stored =
        localStorage.getItem('encryptdrop_active_session') ||
        sessionStorage.getItem('encryptdrop_active_session');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.sessionId && Date.now() - (parsed.savedAt || 0) < 10 * 60 * 1000) {
          console.log('[EncryptDrop App] Auto-reconnecting restored session:', parsed.sessionId);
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

  // Auto-deliver any pending PWA shared text/files once connected
  useEffect(() => {
    if (!isConnected || !transferManagerRef.current) return;
    if (pendingSharedText) {
      const sent = transferManagerRef.current.sendTextMessage(pendingSharedText);
      if (sent) {
        setMessages((prev) => [...prev, sent]);
        showToast('Shared text sent!', 'success');
      }
      setPendingSharedText('');
    }
    if (pendingSharedFiles.length > 0) {
      const files = pendingSharedFiles;
      setPendingSharedFiles([]);
      transferManagerRef.current.requestSendFiles(files).catch((err) => {
        console.error('[EncryptDrop App] Error sending shared files:', err);
      });
    }
  }, [isConnected, pendingSharedText, pendingSharedFiles, showToast]);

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
    signalingService.connect(signalingUrl);

    // Fetch ICE / TURN servers from signaling server so mobile SIM <-> Wi-Fi works seamlessly
    let iceServers = null;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(`${signalingUrl.replace(/\/$/, '')}/api/ice-servers`, {
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          iceServers = data.iceServers;
        }
      }
    } catch {
      // Fall back silently to built-in STUN / VITE_TURN_* config
    }

    // Guard against overlapping initP2P calls
    if (webrtcRef.current !== webrtc) return;

    webrtc.initPeerConnection((candidate) => {
      signalingService.sendSignal({ type: 'candidate', candidate });
    }, iceServers);

    if (isHost) {
      signalingService.createRoom(roomSessionId);
    } else {
      signalingService.joinRoom(roomSessionId);
    }

    // Signaling Callbacks
    signalingService.on('room-error', ({ message }) => {
      console.warn('[EncryptDrop App] Room error from signaling:', message);
      setJoinError(message || 'Room not found or expired.');
      setConnectionState('Error');
    });

    signalingService.on('room-joined', () => {
      console.log('[EncryptDrop App] Joined signaling room, waiting for peer...');
      setConnectionState('Connecting to Peer...');
    });

    signalingService.on('peer-joined', async () => {
      console.log('[EncryptDrop App] Peer joined room! Creating SDP offer...');
      webrtc.createDataChannel('encryptdrop-data');
      const offer = await webrtc.createOffer();
      signalingService.sendSignal({ type: 'offer', offer });
    });

    signalingService.on('peer-left', ({ explicit }) => {
      console.log('[EncryptDrop App] Signaling peer-left received. Explicit:', explicit);
      if (webrtc.dataChannel && webrtc.dataChannel.readyState === 'open' && !explicit) {
        console.log('[EncryptDrop App] DataChannel is active; ignoring temporary signaling disconnect.');
        return;
      }
      playDisconnectChime();
      cleanupAndResetSession(true);
    });

    signalingService.on('signal', async ({ signalData }) => {
      if (signalData.type === 'offer') {
        const answer = await webrtc.handleOfferAndCreateAnswer(signalData.offer);
        signalingService.sendSignal({ type: 'answer', answer });
      } else if (signalData.type === 'answer') {
        await webrtc.handleAnswer(signalData.answer);
      } else if (signalData.type === 'candidate') {
        await webrtc.addIceCandidate(signalData.candidate);
      }
    });

    // WebRTC Events
    webrtc.on('channel-open', () => {
      console.log('[EncryptDrop App] DataChannel Connected & Ready!');
      if (disconnectTimerRef.current) {
        clearTimeout(disconnectTimerRef.current);
        disconnectTimerRef.current = null;
      }
      isConnectedRef.current = true;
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
      cleanupAndResetSession(true);
    });

    webrtc.on('connection-state', (state) => {
      console.log('[EncryptDrop App] WebRTC connection-state:', state);
      if (state === 'connected') {
        if (disconnectTimerRef.current) {
          clearTimeout(disconnectTimerRef.current);
          disconnectTimerRef.current = null;
        }
        setConnectionState('Connected');
      } else if (state === 'disconnected') {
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
              cleanupAndResetSession(true);
            }, 60000);
          };
          scheduleCleanup();
        }
      } else if (state === 'failed' || state === 'closed') {
        if (state === 'failed' && isHostRef.current && typeof document !== 'undefined' && document.visibilityState === 'visible') {
          webrtc.restartIce()
            .then((offer) => {
              if (offer) signalingService.sendSignal({ type: 'offer', offer });
            })
            .catch(() => {});
          setConnectionState('Reconnecting...');
          return;
        }
        if (disconnectTimerRef.current) {
          clearTimeout(disconnectTimerRef.current);
          disconnectTimerRef.current = null;
        }
        setConnectionState('Disconnected');
        if (isConnectedRef.current) {
          playDisconnectChime();
          cleanupAndResetSession(true);
        }
      }
    });

    // App-Level Security: Transfer Approval Events
    transferManager.on('incoming-request', (data) => {
      console.log('[EncryptDrop App] Received incoming transfer request:', data);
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
              name: item.name,
              size: item.size,
              direction: 'upload',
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
      setTransfers((prev) => [
        ...prev,
        ...files.map((f) => ({
          ...f,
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

    transferManager.on('file-complete', ({ fileId, downloadUrl, savedToDisk }) => {
      setTransfers((prev) =>
        prev.map((t) =>
          t.fileId === fileId
            ? { ...t, isCompleted: true, progressPercent: 100, downloadUrl, savedToDisk: Boolean(savedToDisk) }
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
    if (!transferManagerRef.current || !isConnected) return;

    try {
      await transferManagerRef.current.requestSendFiles(fileList);
    } catch (err) {
      console.error('[EncryptDrop App] Error initiating file transfer:', err);
    }
  };

  // Transfer Approval Actions
  const handleAcceptTransfer = async (batchId) => {
    if (!transferManagerRef.current) {
      setIncomingRequest(null);
      return;
    }

    // Open File System Access save/directory picker inside the user click gesture
    const files = incomingRequest?.batchId === batchId ? incomingRequest.files : [];
    const { mode, writables } = await prepareStreamTargets(files);
    if (mode === 'aborted') {
      // User dismissed the save dialog — keep approval modal open
      return;
    }

    transferManagerRef.current.acceptTransfer(batchId, writables);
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
    if (!transferManagerRef.current || !isConnected) return;
    try {
      const sent = transferManagerRef.current.sendTextMessage(text);
      if (sent) {
        setMessages((prev) => [...prev, sent]);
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

  // Allow Escape key to decline the incoming transfer modal
  useEffect(() => {
    if (!incomingRequest) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        handleRejectTransfer(incomingRequest.batchId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [incomingRequest]);

  return (
    <div className="min-h-[100dvh] doodle-bg text-slate-100 flex flex-col font-sans relative selection:bg-sky-500/20 overflow-x-hidden">
      <Navbar
        connectionState={connectionState}
        isConnected={isConnected}
        onEndSession={handleEndSession}
      />

      <main className="flex-1 flex flex-col justify-center items-center w-full px-3 sm:px-4 py-4 sm:py-10 z-10">
        <div className="w-full max-w-md mx-auto flex flex-col items-center justify-center space-y-4 sm:space-y-6">
          {/* Reconnecting banner */}
          {connectionState === 'Reconnecting...' && (
            <div className="w-full p-3 bg-amber-500/10 border border-amber-500/30 rounded-2xl text-amber-300 text-xs flex items-center justify-center space-x-2">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
              <span>Connection interrupted — attempting to reconnect…</span>
            </div>
          )}

          {!isConnected && (
            <SessionPairing
              sessionId={sessionId}
              pairingUrl={pairingUrl}
              isJoining={isJoining}
              joinError={joinError}
              onHostSession={handleHostSession}
              onJoinSession={handleJoinSession}
              onCancelJoin={handleCancelJoin}
            />
          )}

          {isConnected && (
            <>
              <FileSelector onSendFiles={handleSendFiles} isConnected={isConnected} />

              <TextShare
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
          className={`fixed bottom-6 left-1/2 z-50 px-4 py-2.5 rounded-xl text-xs font-medium shadow-2xl border backdrop-blur-md animate-toast-in ${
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
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="incoming-transfer-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200"
        >
          <div className="bg-[#121824]/95 backdrop-blur-md border border-slate-700/80 rounded-2xl p-5 sm:p-6 max-w-md w-full shadow-2xl space-y-5">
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
              {incomingRequest.files.map((f, idx) => (
                <div key={idx} className="flex items-center justify-between text-xs py-1 first:pt-0 last:pb-0">
                  <span className="text-slate-200 truncate max-w-[220px] font-medium">{f.name}</span>
                  <span className="text-slate-500 font-mono text-[11px] shrink-0 ml-2">{formatBytes(f.size)}</span>
                </div>
              ))}
            </div>

            <div className="flex items-center space-x-3 pt-1">
              <button
                onClick={() => handleRejectTransfer(incomingRequest.batchId)}
                className="flex-1 py-2.5 px-4 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium rounded-xl transition-all active:scale-95 shadow-sm"
              >
                Decline
              </button>
              <button
                onClick={() => handleAcceptTransfer(incomingRequest.batchId)}
                className="flex-1 py-2.5 px-4 bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold rounded-xl transition-all active:scale-95 shadow-lg shadow-sky-600/20"
              >
                Accept & Download
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
