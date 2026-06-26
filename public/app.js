'use strict';

// ── State ─────────────────────────────────────────────────────────────────────
let ws = null;
let wsReconnectDelay = 1000;
const WS_MAX_DELAY = 30000;

// ── Helpers ───────────────────────────────────────────────────────────────────
function formatSize(bytes) {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const val = bytes / Math.pow(1024, i);
  return (i === 0 ? val.toFixed(0) : val.toFixed(1)) + ' ' + units[i];
}

function formatTime(isoString) {
  const d = new Date(isoString);
  const now = new Date();
  const diffMs = now - d;
  if (diffMs < 60000) return 'just now';
  const pad = n => String(n).padStart(2, '0');
  const today = now.toDateString() === d.toDateString();
  const hours = d.getHours();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 || 12;
  if (today) {
    return `${pad(h12)}:${pad(d.getMinutes())} ${ampm}`;
  }
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(h12)}:${pad(d.getMinutes())} ${ampm}`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Render files ──────────────────────────────────────────────────────────────
function renderFiles(files) {
  const container = document.getElementById('fileList');
  const empty = document.getElementById('fileEmpty');

  // Remove existing file rows (keep empty state node)
  Array.from(container.querySelectorAll('.file-row')).forEach(el => el.remove());

  if (!files || files.length === 0) {
    empty.style.display = '';
    return;
  }

  empty.style.display = 'none';

  files.forEach(file => {
    const row = buildFileRow(file);
    container.appendChild(row);
  });
}

function buildFileRow(file) {
  const row = document.createElement('div');
  row.className = 'file-row';
  row.dataset.filename = file.name;

  row.innerHTML = `
    <div class="file-info">
      <div class="file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</div>
      <div class="file-meta">${formatSize(file.size)} &bull; ${formatTime(file.uploadedAt)}</div>
    </div>
    <div class="file-actions">
      <a
        href="/download/${encodeURIComponent(file.name)}"
        download="${escapeHtml(file.name)}"
        class="btn btn-secondary btn-sm"
      >Download</a>
      <button class="btn btn-danger btn-sm delete-btn" data-name="${escapeHtml(file.name)}">Delete</button>
    </div>
  `;

  row.querySelector('.delete-btn').addEventListener('click', () => deleteFile(file.name));
  return row;
}

function addFileRow(file) {
  const container = document.getElementById('fileList');
  const empty = document.getElementById('fileEmpty');
  empty.style.display = 'none';

  // Prepend (newest on top)
  const row = buildFileRow(file);
  if (container.firstChild) {
    container.insertBefore(row, container.firstChild);
  } else {
    container.appendChild(row);
  }
}

function removeFileRow(filename) {
  const row = document.querySelector(`.file-row[data-filename="${CSS.escape(filename)}"]`);
  if (row) row.remove();

  const container = document.getElementById('fileList');
  const hasRows = container.querySelectorAll('.file-row').length > 0;
  document.getElementById('fileEmpty').style.display = hasRows ? 'none' : '';
}

// ── Render texts ──────────────────────────────────────────────────────────────
function renderTexts(texts) {
  const feed = document.getElementById('textFeed');
  const empty = document.getElementById('textEmpty');

  Array.from(feed.querySelectorAll('.snippet-card')).forEach(el => el.remove());

  if (!texts || texts.length === 0) {
    empty.style.display = '';
    return;
  }

  empty.style.display = 'none';
  texts.forEach(snippet => {
    feed.appendChild(buildSnippetCard(snippet));
  });
}

function buildSnippetCard(snippet) {
  const card = document.createElement('div');
  card.className = 'snippet-card';
  card.dataset.id = snippet.id;

  card.innerHTML = `
    <div class="snippet-header">
      <span class="snippet-time">${formatTime(snippet.time)}</span>
      <button class="btn btn-secondary btn-sm copy-btn">Copy</button>
    </div>
    <pre class="snippet-text">${escapeHtml(snippet.text)}</pre>
  `;

  card.querySelector('.copy-btn').addEventListener('click', () => {
    navigator.clipboard.writeText(snippet.text).then(() => {
      const btn = card.querySelector('.copy-btn');
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = 'Copy'; }, 1800);
    }).catch(() => {
      alert('Copy failed — please select and copy manually.');
    });
  });

  return card;
}

function addSnippetCard(snippet) {
  const feed = document.getElementById('textFeed');
  const empty = document.getElementById('textEmpty');
  empty.style.display = 'none';

  const card = buildSnippetCard(snippet);
  if (feed.firstChild) {
    feed.insertBefore(card, feed.firstChild);
  } else {
    feed.appendChild(card);
  }
}

// ── Delete file ───────────────────────────────────────────────────────────────
function deleteFile(filename) {
  if (!confirm(`Delete "${filename}"?`)) return;
  fetch('/files/' + encodeURIComponent(filename), { method: 'DELETE' })
    .then(r => r.json())
    .then(data => {
      if (data.error) {
        alert('Delete failed: ' + data.error);
      }
      // UI is updated via WS broadcast; remove locally too as fallback
      removeFileRow(filename);
    })
    .catch(err => {
      alert('Delete failed: ' + err.message);
    });
}

// ── Upload via XHR ────────────────────────────────────────────────────────────
function uploadFiles(files) {
  if (!files || files.length === 0) return;

  const progressWrap = document.getElementById('progressWrap');
  const progressBar = document.getElementById('progressBar');
  const progressLabel = document.getElementById('progressLabel');

  progressWrap.classList.remove('hidden');
  progressBar.classList.add('uploading');
  progressBar.style.width = '0%';
  progressLabel.textContent = '0%';

  const formData = new FormData();
  for (const file of files) {
    formData.append('files', file);
  }

  const xhr = new XMLHttpRequest();

  xhr.upload.addEventListener('progress', e => {
    if (e.lengthComputable) {
      const pct = Math.round((e.loaded / e.total) * 100);
      progressBar.style.width = pct + '%';
      progressLabel.textContent = pct + '%';
    }
  });

  xhr.addEventListener('load', () => {
    progressBar.classList.remove('uploading');
    progressBar.style.width = '100%';
    progressLabel.textContent = '100%';
    setTimeout(() => {
      progressWrap.classList.add('hidden');
      progressBar.style.width = '0%';
    }, 1200);

    if (xhr.status !== 200) {
      try {
        const body = JSON.parse(xhr.responseText);
        alert('Upload failed: ' + (body.error || xhr.status));
      } catch (_) {
        alert('Upload failed with status ' + xhr.status);
      }
    }
    // Files are added to UI via WS broadcast (file-added); no need to re-fetch
  });

  xhr.addEventListener('error', () => {
    progressWrap.classList.add('hidden');
    alert('Upload failed — network error.');
  });

  xhr.addEventListener('abort', () => {
    progressWrap.classList.add('hidden');
  });

  xhr.open('POST', '/upload');
  xhr.send(formData);
}

// ── Drag and drop ─────────────────────────────────────────────────────────────
function initDragDrop() {
  const zone = document.getElementById('dropZone');

  zone.addEventListener('dragover', e => {
    e.preventDefault();
    e.stopPropagation();
    zone.classList.add('drag-over');
  });

  zone.addEventListener('dragleave', e => {
    e.preventDefault();
    e.stopPropagation();
    zone.classList.remove('drag-over');
  });

  zone.addEventListener('drop', e => {
    e.preventDefault();
    e.stopPropagation();
    zone.classList.remove('drag-over');
    const files = e.dataTransfer.files;
    if (files.length > 0) uploadFiles(files);
  });

  // Keyboard accessibility
  zone.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      document.getElementById('fileInput').click();
    }
  });

  // Click on zone triggers file picker (but not on the label/button)
  zone.addEventListener('click', e => {
    if (e.target.tagName === 'LABEL' || e.target.tagName === 'INPUT') return;
    document.getElementById('fileInput').click();
  });
}

// ── File input ────────────────────────────────────────────────────────────────
function initFileInput() {
  const input = document.getElementById('fileInput');
  input.addEventListener('change', () => {
    if (input.files.length > 0) {
      uploadFiles(input.files);
      input.value = ''; // reset so same file can be uploaded again
    }
  });
}

// ── Text share ────────────────────────────────────────────────────────────────
function initTextShare() {
  const btn = document.getElementById('shareTextBtn');
  const input = document.getElementById('textInput');

  btn.addEventListener('click', sendText);

  input.addEventListener('keydown', e => {
    // Ctrl+Enter or Cmd+Enter to submit
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      sendText();
    }
  });
}

function sendText() {
  const input = document.getElementById('textInput');
  const text = input.value.trim();
  if (!text) return;

  fetch('/text', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text })
  })
    .then(r => r.json())
    .then(data => {
      if (data.error) {
        alert('Share failed: ' + data.error);
      } else {
        input.value = '';
        // UI updated via WS broadcast (text-added)
      }
    })
    .catch(err => {
      alert('Share failed: ' + err.message);
    });
}

// ── WebSocket ─────────────────────────────────────────────────────────────────
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${proto}//${location.host}/ws`;

  ws = new WebSocket(url);

  ws.addEventListener('open', () => {
    wsReconnectDelay = 1000; // reset backoff on success
    // Refresh state on (re)connect
    fetchFiles();
    fetchTexts();
  });

  ws.addEventListener('message', e => {
    let msg;
    try { msg = JSON.parse(e.data); } catch (_) { return; }

    switch (msg.type) {
      case 'file-added':
        // Avoid duplicate rows if we added it ourselves
        if (!document.querySelector(`.file-row[data-filename="${CSS.escape(msg.file.name)}"]`)) {
          addFileRow(msg.file);
        }
        break;
      case 'file-deleted':
        removeFileRow(msg.filename);
        break;
      case 'text-added':
        if (!document.querySelector(`.snippet-card[data-id="${msg.snippet.id}"]`)) {
          addSnippetCard(msg.snippet);
        }
        break;
    }
  });

  ws.addEventListener('close', () => {
    ws = null;
    scheduleReconnect();
  });

  ws.addEventListener('error', () => {
    ws = null;
    scheduleReconnect();
  });
}

function scheduleReconnect() {
  setTimeout(() => {
    connectWS();
    wsReconnectDelay = Math.min(wsReconnectDelay * 2, WS_MAX_DELAY);
  }, wsReconnectDelay);
}

// ── Data fetching ─────────────────────────────────────────────────────────────
function fetchFiles() {
  fetch('/files')
    .then(r => r.json())
    .then(files => renderFiles(files))
    .catch(() => {});
}

function fetchTexts() {
  fetch('/texts')
    .then(r => r.json())
    .then(texts => renderTexts(texts))
    .catch(() => {});
}

function fetchQr() {
  fetch('/qr')
    .then(r => r.json())
    .then(data => {
      if (data.dataUrl) {
        document.getElementById('qrImage').src = data.dataUrl;
      }
    })
    .catch(() => {});
}

function setCurrentUrl() {
  const urlEl = document.getElementById('currentUrl');
  const url = window.location.origin;
  urlEl.textContent = url;
  urlEl.href = url;
}

// ── Init ──────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  setCurrentUrl();
  fetchQr();
  initDragDrop();
  initFileInput();
  initTextShare();
  connectWS();
});
