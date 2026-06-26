'use strict';

const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const multer = require('multer');
const WebSocket = require('ws');
const qrcode = require('qrcode');

// ── Constants ────────────────────────────────────────────────────────────────
const PORT = 48732;
const SHARED_DIR = path.join(__dirname, 'shared');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_SNIPPETS = 100;

// ── LAN IP detection ─────────────────────────────────────────────────────────
function getLanIp() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

const lanIp = getLanIp();
const lanUrl = `http://${lanIp}:${PORT}`;

// ── Shared directory setup ────────────────────────────────────────────────────
function resetSharedDir() {
  if (fs.existsSync(SHARED_DIR)) {
    const entries = fs.readdirSync(SHARED_DIR);
    for (const entry of entries) {
      try {
        fs.unlinkSync(path.join(SHARED_DIR, entry));
      } catch (_) {
        // ignore errors on individual file removal
      }
    }
  } else {
    fs.mkdirSync(SHARED_DIR, { recursive: true });
  }
}

resetSharedDir();

// ── In-memory text snippets ───────────────────────────────────────────────────
let snippets = [];
let snippetIdCounter = 1;

// ── Express app ───────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use(express.static(PUBLIC_DIR));

// ── Multer storage with dedup ─────────────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, SHARED_DIR);
  },
  filename: (_req, file, cb) => {
    const original = file.originalname;
    const ext = path.extname(original);
    const base = path.basename(original, ext);
    let candidate = original;
    let counter = 1;
    while (fs.existsSync(path.join(SHARED_DIR, candidate))) {
      candidate = `${base}_${counter}${ext}`;
      counter++;
    }
    cb(null, candidate);
  }
});

const upload = multer({ storage });

// ── WebSocket broadcast helper ────────────────────────────────────────────────
function broadcast(wss, obj) {
  const msg = JSON.stringify(obj);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  }
}

// ── Routes ────────────────────────────────────────────────────────────────────

// List files
app.get('/files', (_req, res) => {
  try {
    const entries = fs.readdirSync(SHARED_DIR);
    const files = entries.map(name => {
      const filePath = path.join(SHARED_DIR, name);
      const stat = fs.statSync(filePath);
      return {
        name,
        size: stat.size,
        uploadedAt: stat.mtime.toISOString()
      };
    });
    // sort newest first
    files.sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));
    res.json(files);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Upload file(s)
app.post('/upload', (req, res) => {
  upload.array('files')(req, res, err => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'No files uploaded' });
    }
    const uploaded = req.files.map(f => {
      const stat = fs.statSync(f.path);
      const file = {
        name: f.filename,
        size: stat.size,
        uploadedAt: stat.mtime.toISOString()
      };
      broadcast(req.app.get('wss'), { type: 'file-added', file });
      return file;
    });
    res.json({ uploaded });
  });
});

// Delete file
app.delete('/files/:filename', (req, res) => {
  const filename = req.params.filename;
  // Prevent path traversal
  const safeName = path.basename(filename);
  const filePath = path.join(SHARED_DIR, safeName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'File not found' });
  }
  try {
    fs.unlinkSync(filePath);
    broadcast(req.app.get('wss'), { type: 'file-deleted', filename: safeName });
    res.json({ deleted: safeName });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Download file
app.get('/download/:filename', (req, res) => {
  const filename = req.params.filename;
  const safeName = path.basename(filename);
  const filePath = path.join(SHARED_DIR, safeName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'File not found' });
  }
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(safeName)}"`);
  res.setHeader('Content-Type', 'application/octet-stream');
  const stream = fs.createReadStream(filePath);
  stream.on('error', err => {
    res.status(500).end();
  });
  stream.pipe(res);
});

// Post text snippet
app.post('/text', (req, res) => {
  const text = (req.body && req.body.text) ? String(req.body.text).trim() : '';
  if (!text) {
    return res.status(400).json({ error: 'text is required' });
  }
  const snippet = {
    id: snippetIdCounter++,
    text,
    time: new Date().toISOString()
  };
  snippets.unshift(snippet);
  if (snippets.length > MAX_SNIPPETS) {
    snippets = snippets.slice(0, MAX_SNIPPETS);
  }
  broadcast(req.app.get('wss'), { type: 'text-added', snippet });
  res.json(snippet);
});

// Get text snippets
app.get('/texts', (_req, res) => {
  res.json(snippets);
});

// QR code endpoint
app.get('/qr', async (_req, res) => {
  try {
    const dataUrl = await qrcode.toDataURL(lanUrl);
    res.json({ dataUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── HTTP + WS server ──────────────────────────────────────────────────────────
const server = http.createServer(app);

const wss = new WebSocket.Server({ server, path: '/ws' });

app.set('wss', wss);

wss.on('connection', (ws, req) => {
  // Keep-alive ping
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', () => {});
});

// Ping clients every 30s to detect stale connections
const pingInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

wss.on('close', () => clearInterval(pingInterval));

// ── Start ─────────────────────────────────────────────────────────────────────
server.listen(PORT, '0.0.0.0', async () => {
  console.log('');
  console.log('┌─────────────────────────────────────────┐');
  console.log('│           LocalShare is running          │');
  console.log('├─────────────────────────────────────────┤');
  console.log(`│  URL: ${lanUrl.padEnd(33)} │`);
  console.log('│  Share this address or scan the QR code  │');
  console.log('└─────────────────────────────────────────┘');
  console.log('');

  try {
    const qrStr = await qrcode.toString(lanUrl, { type: 'terminal', small: true });
    console.log(qrStr);
  } catch (err) {
    console.log('(Could not render terminal QR:', err.message, ')');
  }

  console.log('Press Ctrl+C to stop.\n');
});
