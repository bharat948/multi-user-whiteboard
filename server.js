const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
});

// Serve static files (frontend)
app.use(express.static(path.join(__dirname)));

// SPA fallback: serve index.html for non-file routes (exclude socket.io)
app.get(/^\/(?!socket\.io).*/, (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// In-memory room state
// rooms: {
//   [roomName]: {
//     history: Array<Segment>,
//     users: { [socketId]: { username: string, x?: number, y?: number } }
//   }
// }
const rooms = Object.create(null);

io.on('connection', (socket) => {
  console.log('A user connected:', socket.id);

  socket.on('login', ({ username, roomName }) => {
    try {
      const safeRoom = String(roomName || 'default').slice(0, 64);
      const safeUser = String(username || '').trim().slice(0, 24);
      if (!safeUser) return socket.emit('login_fail', 'Username is required.');
      if (!rooms[safeRoom]) rooms[safeRoom] = { history: [], users: {} };
      // Duplicate check (case-insensitive)
      const taken = Object.values(rooms[safeRoom].users).some(u => (u.username || '').toLowerCase() === safeUser.toLowerCase());
      if (taken) return socket.emit('login_fail', 'Username is already taken in this room.');

      socket.join(safeRoom);
      socket.room = safeRoom;
      socket.username = safeUser;
      rooms[safeRoom].users[socket.id] = { username: safeUser };

      socket.emit('login_success');
      socket.emit('board_history', rooms[safeRoom].history);
      socket.to(safeRoom).emit('user_joined', safeUser);
      console.log(`User ${safeUser} (${socket.id}) logged in to room: ${safeRoom}`);
    } catch (err) {
      console.error('login error:', err);
      socket.emit('login_fail', 'Unexpected error.');
    }
  });

  socket.on('drawing', (data) => {
    const roomName = socket.room || 'default';
    // minimal validation
    if (!data || typeof data.x0 !== 'number' || typeof data.y0 !== 'number') return;
    if (!rooms[roomName]) rooms[roomName] = { history: [], users: {} };
    rooms[roomName].history.push(data);
    // Broadcast to room except sender
    socket.to(roomName).emit('drawing', data);
  });

  socket.on('cursor_move', (data) => {
    const roomName = socket.room || 'default';
    if (!rooms[roomName]) rooms[roomName] = { history: [], users: {} };
    if (!data || typeof data.x !== 'number' || typeof data.y !== 'number') return;
    // Clamp to [0,1]
    const x = Math.max(0, Math.min(1, data.x));
    const y = Math.max(0, Math.min(1, data.y));
    const user = rooms[roomName].users[socket.id];
    if (user) {
      user.x = x; user.y = y;
    }
  });

  socket.on('disconnect', () => {
    console.log('User disconnected:', socket.id);
    const roomName = socket.room || 'default';
    if (rooms[roomName]) {
      const name = rooms[roomName].users[socket.id]?.username;
      delete rooms[roomName].users[socket.id];
      if (name) io.to(roomName).emit('user_left', name);
    }
  });
});

// Broadcast cursors ~30fps per room
setInterval(() => {
  for (const roomName of Object.keys(rooms)) {
    const users = rooms[roomName]?.users || {};
    // Build a lean payload: id -> {x,y,username}
    const payload = {};
    for (const [id, u] of Object.entries(users)) {
      if (typeof u.x === 'number' && typeof u.y === 'number') {
        payload[id] = { x: u.x, y: u.y, username: u.username };
      }
    }
    io.to(roomName).emit('update_cursors', payload);
  }
}, 1000 / 30);

server.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});

