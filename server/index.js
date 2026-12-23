/**
 * EncryptDrop Signaling Server (RAM-Only / Zero-DB)
 * Relays WebRTC SDP offers, answers, and ICE candidates between peers.
 */
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';

const app = express();
const httpServer = createServer(app);

const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim())
  : '*';

const io = new Server(httpServer, {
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
// Grace period timers for temporary disconnects: Map<sessionId, NodeJS.Timeout>
const roomGraceTimers = new Map();

io.on('connection', (socket) => {
  console.log(`[EncryptDrop Signaling] Client connected: ${socket.id}`);

  // 1. Create or Host a Session Room
  socket.on('create-room', ({ sessionId } = {}) => {
    if (!isValidSessionId(sessionId)) {
      socket.emit('room-error', { message: 'Invalid session ID format.' });
      return;
    }

    const existingRoom = activeRooms.get(sessionId);
    if (existingRoom && existingRoom.size >= 2 && !existingRoom.has(socket.id)) {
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

    // If there was a grace period timer running for this room, cancel it
    if (roomGraceTimers.has(sessionId)) {
      clearTimeout(roomGraceTimers.get(sessionId));
      roomGraceTimers.delete(sessionId);
    }

    socket.emit('room-created', { sessionId, peerId: socket.id });
    console.log(`[EncryptDrop Signaling] Room created/re-registered: ${sessionId} by ${socket.id}`);
  });

  // 2. Join an Existing Session Room
  socket.on('join-room', ({ sessionId } = {}) => {
    if (!isValidSessionId(sessionId)) {
      socket.emit('room-error', { message: 'Invalid session ID format.' });
      return;
    }

    const room = activeRooms.get(sessionId);
    if (!room || room.size === 0) {
      socket.emit('room-error', { message: 'Session ID not found or expired.' });
      return;
    }

    // Cancel any pending grace timer since peer is reconnecting
    if (roomGraceTimers.has(sessionId)) {
      clearTimeout(roomGraceTimers.get(sessionId));
      roomGraceTimers.delete(sessionId);
    }

    if (room.size >= 2 && !room.has(socket.id)) {
      socket.emit('room-error', { message: 'Session room is full (Max 2 peers allowed).' });
      return;
    }

    socket.join(sessionId);
    room.add(socket.id);

    // Notify existing peer in room to initiate WebRTC SDP offer
    socket.to(sessionId).emit('peer-joined', { peerId: socket.id });
    socket.emit('room-joined', { sessionId, peerId: socket.id });
    console.log(`[EncryptDrop Signaling] Peer ${socket.id} joined room: ${sessionId}`);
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
      activeRooms.delete(sessionId);
      console.log(`[EncryptDrop Signaling] Room explicitly ended & purged: ${sessionId}`);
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
              activeRooms.delete(sessionId);
              console.log(`[EncryptDrop Signaling] Room purged after 60s grace timeout: ${sessionId}`);
            }
          }, 60000); // 60s grace period
          roomGraceTimers.set(sessionId, timer);
        }
      }
    }
  });

  socket.on('disconnect', () => {
    console.log(`[EncryptDrop Signaling] Client disconnected: ${socket.id}`);
  });
});

const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, () => {
  console.log(`⚡ EncryptDrop Signaling Server running on http://localhost:${PORT}`);
});
