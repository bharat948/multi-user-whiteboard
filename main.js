// Socket.IO connection (handshake only)
// eslint-disable-next-line no-undef
const socket = typeof io !== 'undefined' ? io() : null;
if (socket) {
  socket.on('connect', () => {
    console.log('Connected to server! ID:', socket.id);
  });
  socket.on('disconnect', () => {
    console.log('Disconnected from server.');
  });
}

// Login elements
const loginSection = document.getElementById('login');
const stageSection = document.getElementById('stage');
const loginForm = document.getElementById('login-form');
const usernameInput = document.getElementById('username-input');
const roomLabel = document.getElementById('room-label');

const pathRoom = (window.location.pathname || '/').replace(/^\/+/, '');
const roomNameForLogin = pathRoom.length ? pathRoom : 'default';
if (roomLabel) roomLabel.textContent = roomNameForLogin;

const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
// Offscreen ink layer so erasing doesn't affect the grid/background
const inkCanvas = document.createElement('canvas');
const inkCtx = inkCanvas.getContext('2d');

// HiDPI fit to CSS size while keeping crisp pixels
function fitHiDPI() {
  const dpr = Math.max(1, Math.floor(window.devicePixelRatio || 1));
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect.width));
  const height = Math.max(1, Math.round(rect.height));
  // Main canvas
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // Offscreen ink canvas
  inkCanvas.width = width * dpr;
  inkCanvas.height = height * dpr;
  inkCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// ---- Freehand drawing state ----
const strokes = []; // array of { points: [{x,y,t}], color, size, tool }
let currentStroke = null;

const pen = {
  color: '#e6ecff',
  size: 3,
};

const eraser = {
  size: 20,
};

let activeTool = 'pen'; // 'pen' | 'eraser'
let zoom = 1;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.1;

function canvasPointFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) / zoom,
    y: (e.clientY - rect.top) / zoom,
    t: performance.now(),
  };
}

function startStroke(pt) {
  const isEraser = activeTool === 'eraser';
  currentStroke = {
    points: [pt],
    color: pen.color,
    size: isEraser ? eraser.size : pen.size,
    tool: isEraser ? 'eraser' : 'pen',
  };
  strokes.push(currentStroke);
}

function addPoint(pt) {
  if (!currentStroke) return;
  const last = currentStroke.points[currentStroke.points.length - 1];
  const dx = pt.x - last.x;
  const dy = pt.y - last.y;
  // Drop points that are too close to reduce noise
  if (dx * dx + dy * dy < 0.7) return;
  currentStroke.points.push(pt);
}

function endStroke() {
  currentStroke = null;
}

// Quadratic smoothing: draw through midpoints between successive segments
function drawStroke(stroke) {
  const pts = stroke.points;
  if (pts.length === 0) return;
  const target = inkCtx;
  target.save();
  target.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
  target.strokeStyle = stroke.tool === 'eraser' ? 'rgba(0,0,0,1)' : stroke.color;
  target.lineWidth = stroke.size;
  target.lineJoin = 'round';
  target.lineCap = 'round';
  target.beginPath();
  if (pts.length === 1) {
    // Dot
    target.moveTo(pts[0].x, pts[0].y);
    target.lineTo(pts[0].x + 0.01, pts[0].y);
  } else if (pts.length === 2) {
    target.moveTo(pts[0].x, pts[0].y);
    target.lineTo(pts[1].x, pts[1].y);
  } else {
    target.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (pts[i].x + pts[i + 1].x) / 2;
      const midY = (pts[i].y + pts[i + 1].y) / 2;
      target.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
    }
    // last segment
    const last = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    target.quadraticCurveTo(prev.x, prev.y, last.x, last.y);
  }
  target.stroke();
  target.restore();
}

function redrawAll() {
  const rect = canvas.getBoundingClientRect();
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  // Rebuild ink layer at world scale
  inkCtx.clearRect(0, 0, width, height);
  for (const s of strokes) drawStroke(s);
  // Composite: apply view transform to entire scene
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.scale(zoom, zoom);
  drawGrid(width, height);
  ctx.drawImage(inkCanvas, 0, 0, width, height);
  ctx.restore();
  const label = document.getElementById('zoom-label');
  if (label) label.textContent = `${Math.round(zoom * 100)}%`;
}

function drawGrid(w, h) {
  ctx.save();
  ctx.globalAlpha = 0.2;
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#6f7bb8';
  const step = 40;
  for (let x = 0; x <= w; x += step) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
    ctx.stroke();
  }
  ctx.restore();
}

// Pointer events
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  startStroke(canvasPointFromEvent(e));
  redrawAll();
});

canvas.addEventListener('pointermove', (e) => {
  if (!currentStroke) return;
  const before = currentStroke.points[currentStroke.points.length - 1];
  const pt = canvasPointFromEvent(e);
  // try to add; only emit if we actually appended a new point
  const prevLen = currentStroke.points.length;
  addPoint(pt);
  if (currentStroke.points.length !== prevLen) {
    // emit normalized segment
    if (socket && socket.connected) {
      const rect = canvas.getBoundingClientRect();
      const worldW = rect.width / zoom;
      const worldH = rect.height / zoom;
      const x0 = before.x / worldW;
      const y0 = before.y / worldH;
      const x1 = pt.x / worldW;
      const y1 = pt.y / worldH;
      socket.emit('drawing', {
        x0, y0, x1, y1,
        color: currentStroke.tool === 'eraser' ? null : currentStroke.color,
        size: currentStroke.size,
        tool: currentStroke.tool,
      });
    }
  }
  redrawAll();
});

canvas.addEventListener('pointerup', () => {
  endStroke();
});

canvas.addEventListener('pointercancel', () => {
  endStroke();
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.key === 'c' || e.key === 'C') {
    strokes.length = 0;
    redrawAll();
  } else if (e.key === 'z' || e.key === 'Z') {
    strokes.pop();
    redrawAll();
  } else if (e.key === 'e' || e.key === 'E') {
    activeTool = activeTool === 'eraser' ? 'pen' : 'eraser';
    canvas.classList.toggle('eraser-cursor', activeTool === 'eraser');
  } else if (e.key === '+' || e.key === '=') {
    zoom = Math.min(MAX_ZOOM, zoom + ZOOM_STEP);
    redrawAll();
  } else if (e.key === '-' || e.key === '_') {
    zoom = Math.max(MIN_ZOOM, zoom - ZOOM_STEP);
    redrawAll();
  } else if (e.key === '0') {
    zoom = 1;
    redrawAll();
  } else if (e.key === 'm' || e.key === 'M') {
    activeTool = 'pen';
    canvas.classList.toggle('eraser-cursor', false);
  }
});

// Init and resize handling
window.addEventListener('resize', () => {
  fitHiDPI();
  redrawAll();
});

fitHiDPI();
canvas.classList.toggle('eraser-cursor', activeTool === 'eraser');
redrawAll();

// Toolbar wiring
const btnPen = document.getElementById('tool-pen');
const btnEraser = document.getElementById('tool-eraser');
const btnZoomIn = document.getElementById('zoom-in');
const btnZoomOut = document.getElementById('zoom-out');
const btnZoomReset = document.getElementById('zoom-reset');
const colorInput = document.getElementById('color');
const newRoomInput = document.getElementById('new-room-input');
const createRoomBtn = document.getElementById('create-room-btn');
const currentRoomEl = document.getElementById('current-room');

function refreshActiveButtons() {
  if (!btnPen || !btnEraser) return;
  btnPen.classList.toggle('active', activeTool === 'pen');
  btnEraser.classList.toggle('active', activeTool === 'eraser');
}

if (btnPen) btnPen.addEventListener('click', () => {
  activeTool = 'pen';
  canvas.classList.toggle('eraser-cursor', false);
  refreshActiveButtons();
});
if (btnEraser) btnEraser.addEventListener('click', () => {
  activeTool = 'eraser';
  canvas.classList.toggle('eraser-cursor', true);
  refreshActiveButtons();
});
if (btnZoomIn) btnZoomIn.addEventListener('click', () => { zoom = Math.min(MAX_ZOOM, zoom + ZOOM_STEP); redrawAll(); });
if (btnZoomOut) btnZoomOut.addEventListener('click', () => { zoom = Math.max(MIN_ZOOM, zoom - ZOOM_STEP); redrawAll(); });
if (btnZoomReset) btnZoomReset.addEventListener('click', () => { zoom = 1; redrawAll(); });
if (colorInput) colorInput.addEventListener('input', () => { pen.color = colorInput.value; });
if (currentRoomEl) currentRoomEl.textContent = roomNameForLogin;
if (createRoomBtn) createRoomBtn.addEventListener('click', () => {
  const raw = (newRoomInput?.value || '').trim();
  if (!raw) return;
  // Navigate to new room path; server logic will handle login in that room on refresh
  const safe = raw.replace(/[^a-zA-Z0-9-_]/g, '-').slice(0, 64);
  window.location.href = `/${safe}`;
});

refreshActiveButtons();

// ---- Networking: receive remote drawing segments ----
if (socket) {
  socket.on('board_history', (history) => {
    if (!Array.isArray(history)) return;
    const rect = canvas.getBoundingClientRect();
    const worldW = rect.width / zoom;
    const worldH = rect.height / zoom;
    for (const seg of history) {
      const p0 = { x: seg.x0 * worldW, y: seg.y0 * worldH };
      const p1 = { x: seg.x1 * worldW, y: seg.y1 * worldH };
      const stroke = {
        points: [p0, p1],
        color: seg.tool === 'eraser' ? pen.color : (seg.color || pen.color),
        size: seg.size || pen.size,
        tool: seg.tool === 'eraser' ? 'eraser' : 'pen',
      };
      strokes.push(stroke);
    }
    redrawAll();
  });

  socket.on('drawing', (data) => {
    const rect = canvas.getBoundingClientRect();
    const worldW = rect.width / zoom;
    const worldH = rect.height / zoom;
    const p0 = { x: data.x0 * worldW, y: data.y0 * worldH };
    const p1 = { x: data.x1 * worldW, y: data.y1 * worldH };
    const stroke = {
      points: [p0, p1],
      color: data.tool === 'eraser' ? pen.color : (data.color || pen.color),
      size: data.size || pen.size,
      tool: data.tool === 'eraser' ? 'eraser' : 'pen',
    };
    strokes.push(stroke);
    redrawAll();
  });
}

// ---- Live cursors (emit own, render others) ----
const cursorsContainer = document.getElementById('cursors-container');
const remoteCursorEls = new Map(); // socketId -> HTMLElement

function setCursorPosition(el, xPx, yPx) {
  el.style.transform = `translate(${xPx}px, ${yPx}px)`;
}

function ensureRemoteCursor(id) {
  let el = remoteCursorEls.get(id);
  if (!el) {
    el = document.createElement('div');
    el.className = 'remote-cursor';
    el.id = `cursor-${id}`;
    const label = document.createElement('span');
    label.className = 'remote-cursor-label';
    label.style.position = 'absolute';
    label.style.top = '12px';
    label.style.left = '12px';
    label.style.padding = '2px 6px';
    label.style.fontSize = '12px';
    label.style.background = 'rgba(255,255,255,0.9)';
    label.style.border = '1px solid var(--border)';
    label.style.borderRadius = '6px';
    label.style.color = 'var(--text)';
    el.appendChild(label);
    cursorsContainer && cursorsContainer.appendChild(el);
    remoteCursorEls.set(id, el);
  }
  return el;
}

let lastCursorSentAt = 0;
document.addEventListener('mousemove', (e) => {
  if (!socket || !socket.connected) return;
  const now = performance.now();
  if (now - lastCursorSentAt < 16) return; // ~60fps throttle
  lastCursorSentAt = now;
  const rect = canvas.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width;
  const y = (e.clientY - rect.top) / rect.height;
  socket.emit('cursor_move', { x, y });
});

if (socket) {
  socket.on('update_cursors', (roomCursors) => {
    if (!cursorsContainer) return;
    const rect = canvas.getBoundingClientRect();
    const seen = new Set();
    for (const [id, pos] of Object.entries(roomCursors || {})) {
      if (id === socket.id) continue; // skip self
      const el = ensureRemoteCursor(id);
      const xPx = pos.x * rect.width;
      const yPx = pos.y * rect.height;
      setCursorPosition(el, xPx, yPx);
      const label = el.querySelector('.remote-cursor-label');
      if (label) label.textContent = pos.username || id.slice(0, 4);
      seen.add(id);
    }
    // cleanup missing
    for (const [id, el] of remoteCursorEls.entries()) {
      if (!seen.has(id)) {
        el.remove();
        remoteCursorEls.delete(id);
      }
    }
  });
}

// ---- Login flow ----
if (loginForm && socket) {
  loginForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const username = (usernameInput?.value || '').trim();
    if (!username) return;
    socket.emit('login', { username, roomName: roomNameForLogin });
  });

  socket.on('login_success', () => {
    if (loginSection) loginSection.style.display = 'none';
    if (stageSection) stageSection.style.display = '';
    // Ensure canvas sizes after becoming visible
    fitHiDPI();
    redrawAll();
    canvas?.focus?.();
    // After login success, server will emit board_history automatically
  });

  socket.on('login_fail', (msg) => {
    alert(msg || 'Login failed');
  });
}

