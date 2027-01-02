/**
 * EncryptDrop Signaling Server (RAM-Only / Zero-DB)
 * Relays WebRTC SDP offers, answers, and ICE candidates between peers.
 */
import { randomUUID } from 'node:crypto';
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';

const app = express();
const httpServer = createServer(app);

const production = process.env.NODE_ENV === 'production' || process.env.RENDER === 'true';
const originSetting = process.env.CORS_ORIGIN?.trim();
const allowedOrigins = originSetting && originSetting !== '*'
  ? originSetting.split(',').map(o => o.trim().replace(/\/$/, '')).filter(Boolean)
  : production ? ['https://encrypt-drop.vercel.app'] : '*';

function acceptsOrigin(origin) {
  return allowedOrigins === '*' || allowedOrigins.includes(origin);
}
app.disable('x-powered-by');
app.get('/healthz', (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ok:true, revision: process.env.RENDER_GIT_COMMIT?.slice(0, 12)});
});

// Basic CORS for /api/ice-servers
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (!acceptsOrigin(origin)) return res.sendStatus(403);
  res.vary('Origin');
  res.setHeader('Cache-Control', 'no-store');
  if (allowedOrigins === '*') {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// Returns STUN servers plus optional TURN relay credentials for cross-network (SIM <-> Wi-Fi) P2P
app.get('/api/ice-servers', async (req, res) => {
  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ];

  // Option 1: Static TURN credentials via server env vars
  if (process.env.TURN_URL) {
    const turnUrls = process.env.TURN_URL.split(',').map((u) => u.trim()).filter(Boolean);
    const turnServer = { urls: turnUrls };
    if (process.env.TURN_USERNAME) turnServer.username = process.env.TURN_USERNAME;
    if (process.env.TURN_CREDENTIAL) turnServer.credential = process.env.TURN_CREDENTIAL;
    iceServers.push(turnServer);
  }

  // Option 2: Provider-issued TURN credentials from Metered.ca API
  if (process.env.METERED_APP_DOMAIN && process.env.METERED_API_KEY) {
    const meteredUrl = `https://${process.env.METERED_APP_DOMAIN}/api/v1/turn/credentials?apiKey=${encodeURIComponent(process.env.METERED_API_KEY)}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(meteredUrl, { signal: AbortSignal.timeout(4000), redirect: 'error' });
        if (response.status >= 500) continue;
        if (!response.ok) break;
        const entries = await response.json();
        if (!Array.isArray(entries)) break;
        const relays = entries.filter(entry => entry?.username && entry.credential &&
          [entry.urls].flat().some(url => /^turns?:/i.test(url)));
        if (relays.length) return res.json({ iceServers: [...iceServers, ...relays] });
        break;
      } catch {
        // Never log the request URL or credentials.
      }
    }
    console.warn('[EncryptDrop Signaling] Metered TURN unavailable, using fallback ICE servers');
  }

  return res.json({ iceServers });
});

const io = new Server(httpServer, {
  allowRequest: (request, done) => done(null, acceptsOrigin(request.headers.origin)),
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST']
  },
  pingTimeout: 60000,   // 60s timeout to allow mobile devices to pick files in background
  pingInterval: 25000   // 25s ping interval
});

const SESSION_ID_REGEX = /^[A-Z0-9]{6}$/;
const MAX_ACTIVE_ROOMS = 10000;

function isValidSessionId(sessionId) {
  return typeof sessionId === 'string' && SESSION_ID_REGEX.test(sessionId);
}

// Rooms state in RAM only: Map<sessionId, Set<socketId>>
const activeRooms = new Map();
// Keep the host seat reserved while its signaling socket reconnects.
const hosts = new Map();
// Grace period timers for temporary disconnects: Map<sessionId, NodeJS.Timeout>
const roomGraceTimers = new Map();
const invitationLifetime = Number(process.env.ROOM_TTL_MS) || 10 * 60 * 1000;

function removeRoom(sessionId) {
  clearTimeout(hosts.get(sessionId)?.timer);
  clearTimeout(roomGraceTimers.get(sessionId));
  roomGraceTimers.delete(sessionId);
  hosts.delete(sessionId);
  activeRooms.delete(sessionId);
  io.in(sessionId).socketsLeave(sessionId);
}

function expireRoom(sessionId) {
  io.to(sessionId).emit('room-error', { message: 'This invitation expired. Create a new room to continue.' });
  removeRoom(sessionId);
}

io.on('connection', (socket) => {
  // Limit room churn while allowing ICE candidates during negotiation.
  let windowStart = Date.now(), joins = 0, messages = 0;
  socket.use(([event], next) => {
    if (Date.now() - windowStart > 60000) {
      windowStart = Date.now();
      joins = messages = 0;
    }
    if (++messages > 1000) return socket.disconnect(true);
    if (event === 'create-room' || event === 'join-room') {
      if (++joins > 30 || socket.rooms.size > 1) {
        socket.emit('room-error', {message: 'Reconnect to start a new room.'});
        return;
      }
    }
    next();
  });

  // 1. Create or Host a Session Room
  socket.on('create-room', ({ sessionId, resumeKey } = {}) => {
    if (!isValidSessionId(sessionId)) {
      socket.emit('room-error', { message: 'Invalid session ID format.' });
      return;
    }

    const existingRoom = activeRooms.get(sessionId);
    const previous = hosts.get(sessionId);
    const resuming = previous && previous.key === resumeKey && !existingRoom.has(previous.id);
    if (existingRoom?.size && previous?.id !== socket.id && !resuming) {
      socket.emit('room-error', { message: 'Session room is already in use.' });
      return;
    }

    if (!existingRoom && activeRooms.size >= MAX_ACTIVE_ROOMS) {
      socket.emit('room-error', { message: 'Server is at capacity. Please try again later.' });
      return;
    }

    socket.join(sessionId);
    if (!activeRooms.has(sessionId)) {
      activeRooms.set(sessionId, new Set());
    }
    activeRooms.get(sessionId).add(socket.id);
    const key = resuming ? previous.key : randomUUID();
    const expiresAt = previous ? previous.expiresAt : Date.now() + invitationLifetime;
    clearTimeout(previous?.timer);
    const timer = expiresAt ? setTimeout(() => expireRoom(sessionId), Math.max(0, expiresAt - Date.now())) : null;
    hosts.set(sessionId, { id: socket.id, key, expiresAt, timer });

    // If there was a grace period timer running for this room, cancel it
    if (roomGraceTimers.has(sessionId)) {
      clearTimeout(roomGraceTimers.get(sessionId));
      roomGraceTimers.delete(sessionId);
    }

    socket.emit('room-created', { sessionId, peerId: socket.id, resumeKey: key, remainingMs: expiresAt ? Math.max(0, expiresAt - Date.now()) : null });
  });

  // 2. Join an Existing Session Room
  socket.on('join-room', ({ sessionId } = {}) => {
    if (!isValidSessionId(sessionId)) {
      socket.emit('room-error', { message: 'Invalid session ID format.' });
      return;
    }

    const room = activeRooms.get(sessionId);
    if (!room?.has(hosts.get(sessionId)?.id)) {
      socket.emit('room-error', { message: 'Session ID not found or expired.' });
      return;
    }

    const host = hosts.get(sessionId);
    if (host.expiresAt && host.expiresAt <= Date.now()) {
      expireRoom(sessionId);
      socket.emit('room-error', { message: 'This invitation expired. Ask for a new one.' });
      return;
    }
    // Cancel any pending grace timer since peer is reconnecting
    if (roomGraceTimers.has(sessionId)) {
      clearTimeout(roomGraceTimers.get(sessionId));
      roomGraceTimers.delete(sessionId);
    }

    if (room.has(socket.id)) return;
    if (room.size >= 2) {
      socket.emit('room-error', { message: 'Session room is full (Max 2 peers allowed).' });
      return;
    }

    socket.join(sessionId);
    room.add(socket.id);
    clearTimeout(host.timer);
    host.expiresAt = null;

    // Notify existing peer in room to initiate WebRTC SDP offer
    socket.to(sessionId).emit('peer-joined', { peerId: socket.id });
    socket.emit('room-joined', { sessionId, peerId: socket.id });
  });

  // 3. Relay WebRTC Signal Payload (Offer, Answer, ICE Candidates)
  socket.on('signal', ({ sessionId, signalData } = {}) => {
    if (!isValidSessionId(sessionId) || !signalData || !socket.rooms.has(sessionId)) {
      return;
    }
    socket.to(sessionId).emit('signal', {
      senderPeerId: socket.id,
      signalData
    });
  });

  // 4. End Session Signal (Explicit user action)
  socket.on('end-session', ({ sessionId } = {}) => {
    if (!isValidSessionId(sessionId) || !socket.rooms.has(sessionId)) {
      return;
    }
    if (roomGraceTimers.has(sessionId)) {
      clearTimeout(roomGraceTimers.get(sessionId));
      roomGraceTimers.delete(sessionId);
    }
    socket.to(sessionId).emit('peer-left', { peerId: socket.id, explicit: true });
    if (activeRooms.has(sessionId)) {
      removeRoom(sessionId);
    }
  });

  // 5. Temporary Leave / Disconnect (Network blip, mobile background tab, refresh)
  socket.on('disconnecting', () => {
    for (const sessionId of socket.rooms) {
      if (sessionId !== socket.id && activeRooms.has(sessionId)) {
        const room = activeRooms.get(sessionId);
        room.delete(socket.id);

        // Start a 60-second grace timer before permanently notifying peer-left or purging
        if (!roomGraceTimers.has(sessionId)) {
          const timer = setTimeout(() => {
            roomGraceTimers.delete(sessionId);
            // Notify remaining peer if socket didn't reconnect
            socket.to(sessionId).emit('peer-left', { peerId: socket.id, explicit: false });
            if (activeRooms.has(sessionId) && activeRooms.get(sessionId).size === 0) {
              removeRoom(sessionId);
            }
          }, 60000); // 60s grace period
          roomGraceTimers.set(sessionId, timer);
        }
      }
    }
  });

});

const PORT = process.env.PORT || 3001;
httpServer.listen(Number(PORT), process.env.HOST, () => {
  console.log(`⚡ EncryptDrop Signaling Server running on http://localhost:${PORT}`);
});
