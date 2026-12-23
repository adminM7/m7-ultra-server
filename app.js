// =========================================================================
// public/app.js — M7 ULTRA REAL SERVER CLIENT
// =========================================================================
const TOKEN_KEY = 'm7_server_token_v2';
let currentFiles = {};
let selectedPath = null;
let currentProjectName = 'm7-project';
let currentProjectCode = null;
let isEditing = false;
let authMode = 'login'; // 'setup' | 'login'
let lastBlobUrl = null;

function getToken() { return localStorage.getItem(TOKEN_KEY) || ''; }
function setToken(t) { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); }

function getMimeType(name) {
  const ext = String(name).split('.').pop().toLowerCase();
  return ({ html:'text/html', htm:'text/html', css:'text/css', js:'application/javascript', json:'application/json', png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp', svg:'image/svg+xml', txt:'text/plain', md:'text/markdown' })[ext] || 'text/plain';
}

function escapeHtml(str) {
  return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(window._toastT);
  window._toastT = setTimeout(() => { t.style.display = 'none'; }, 3500);
}

function openModal(id) {
  if (id === 'projectsModal') loadServerProjects();
  document.getElementById(id).classList.add('open');
}
function closeModal(id) { document.getElementById(id).classList.remove('open'); }

async function apiFetch(url, options = {}) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
  const token = getToken();
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch(url, Object.assign({}, options, { headers }));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

// =========================================================================
// Auth Gate (ตั้งรหัสผ่านครั้งแรก / ล็อกอินเข้าแก้ไขเซิร์ฟเวอร์)
// =========================================================================
async function checkServerAndAuth() {
  const pill = document.getElementById('serverStatusPill');
  try {
    const status = await apiFetch('/api/auth/status');
    pill.textContent = '🟢 Server ออนไลน์';
    pill.classList.remove('offline');
    if (status.serverName) document.getElementById('brandTitle').textContent = status.serverName;

    if (!status.hasPassword) {
      authMode = 'setup';
      showAuthGate('setup');
    } else if (!status.authenticated) {
      authMode = 'login';
      showAuthGate('login');
    } else {
      document.getElementById('authGate').classList.remove('active');
      await loadServerProjects();
    }
  } catch (e) {
    pill.textContent = '🔴 เชื่อมต่อ Server ไม่ได้';
    pill.classList.add('offline');
    showToast('❌ ไม่สามารถเชื่อมต่อ Server ได้: ' + e.message);
  }
}

function showAuthGate(mode) {
  const gate = document.getElementById('authGate');
  const title = document.getElementById('authGateTitle');
  const sub = document.getElementById('authGateSub');
  const nameField = document.getElementById('serverNameField');
  const confirmField = document.getElementById('authConfirmField');
  const btn = document.getElementById('authSubmitBtn');
  document.getElementById('authGateErr').textContent = '';
  document.getElementById('authPasswordInput').value = '';
  document.getElementById('authPasswordConfirm').value = '';

  if (mode === 'setup') {
    title.textContent = '⚙️ ตั้งรหัสผ่านเซิร์ฟเวอร์ครั้งแรก';
    sub.textContent = 'กำหนดรหัสผ่านเพื่อป้องกันไม่ให้ผู้อื่นเข้ามาแก้ไขหรือลบไฟล์บนเซิร์ฟเวอร์';
    nameField.style.display = 'flex';
    confirmField.style.display = 'flex';
    btn.textContent = '✅ ตั้งรหัสและเริ่มใช้งาน';
  } else {
    title.textContent = '🔐 เข้าสู่ระบบแก้ไขเซิร์ฟเวอร์';
    sub.textContent = 'กรอกรหัสผ่านเซิร์ฟเวอร์เพื่อจัดการโปรเจกต์และไฟล์';
    nameField.style.display = 'none';
    confirmField.style.display = 'none';
    btn.textContent = '🔓 เข้าสู่ระบบ';
  }
  gate.classList.add('active');
}

async function submitAuthGate() {
  const err = document.getElementById('authGateErr');
  const pass = document.getElementById('authPasswordInput').value.trim();
  err.textContent = '';

  try {
    if (authMode === 'setup') {
      const confirmPass = document.getElementById('authPasswordConfirm').value.trim();
      const serverName = document.getElementById('authServerName').value.trim() || 'M7 ค่าย Server';
      if (pass.length < 4) { err.textContent = 'รหัสผ่านต้องยาวอย่างน้อย 4 ตัวอักษร'; return; }
      if (pass !== confirmPass) { err.textContent = 'รหัสผ่านยืนยันไม่ตรงกัน'; return; }
      const data = await apiFetch('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({ password: pass, serverName })
      });
      setToken(data.token);
      document.getElementById('brandTitle').textContent = serverName;
      showToast('✅ ตั้งรหัสผ่านเซิร์ฟเวอร์เรียบร้อย!');
    } else {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ password: pass })
      });
      setToken(data.token);
      showToast('🔓 เข้าสู่ระบบสำเร็จ!');
    }
    document.getElementById('authGate').classList.remove('active');
    await loadServerProjects();
  } catch (e) {
    err.textContent = e.message;
  }
}

async function changeServerPassword() {
  const oldPassword = document.getElementById('oldPassInput').value.trim();
  const newPassword = document.getElementById('newPassInput').value.trim();
  if (!oldPassword || !newPassword) return showToast('❌ กรุณากรอกข้อมูลให้ครบ');
  try {
    const data = await apiFetch('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ oldPassword, newPassword })
    });
    setToken(data.token);
    document.getElementById('oldPassInput').value = '';
    document.getElementById('newPassInput').value = '';
    closeModal('passwordModal');
    showToast('✅ เปลี่ยนรหัสผ่านเซิร์ฟเวอร์แล้ว!');
  } catch (e) {
    showToast('❌ ' + e.message);
  }
}

async function logoutServer() {
  try { await apiFetch('/api/auth/logout', { method: 'POST' }); } catch (e) {}
  setToken('');
  authMode = 'login';
  showAuthGate('login');
}

// =========================================================================
// Projects CRUD on Real Server
// =========================================================================
async function loadServerProjects() {
  try {
    const data = await apiFetch('/api/projects');
    const list = data.projects || [];
    document.getElementById('savedCount').textContent = list.length;
    const c = document.getElementById('projectsListContainer');
    if (!c) return;
    if (!list.length) {
      c.innerHTML = '<div class="info-box">ยังไม่มีโปรเจกต์บนเซิร์ฟเวอร์</div>';
      return;
    }
    c.innerHTML = list.map(p => `
      <div class="saved-card">
        <strong>${escapeHtml(p.name)} <span style="font-size:11px;color:var(--text-muted);">(${p.fileCount} ไฟล์)</span></strong>
        <input class="input-box" readonly value="${window.location.origin}/p/${encodeURIComponent(p.code)}/" />
        <div style="display:flex;gap:6px;">
          <button class="btn-primary" style="flex:1;justify-content:center;" onclick="openServerProject('${escapeHtml(p.code)}')">เปิดแก้ไข</button>
          <button class="btn-info" onclick="window.open('/p/${encodeURIComponent(p.code)}/', '_blank')">🌐 เปิดเว็บ</button>
          <button class="btn-danger" onclick="deleteServerProject('${escapeHtml(p.code)}')">🗑️</button>
        </div>
      </div>
    `).join('');
  } catch (e) {
    console.warn(e);
  }
}

async function openServerProject(code) {
  try {
    const data = await apiFetch('/api/projects/' + encodeURIComponent(code));
    const p = data.project;
    currentProjectCode = p.code;
    currentProjectName = p.name || 'm7-project';
    currentFiles = p.files || {};
    closeModal('projectsModal');
    activateWorkspace();
    document.getElementById('shareUrlInput').value = `${window.location.origin}/p/${p.code}/`;
    showToast('✅ โหลดโปรเจกต์จากเซิร์ฟเวอร์แล้ว');
  } catch (e) {
    showToast('❌ ' + e.message);
  }
}

async function deleteServerProject(code) {
  if (!confirm('ลบโปรเจกต์ "' + code + '" ออกจากเซิร์ฟเวอร์ใช่ไหม?')) return;
  try {
    await apiFetch('/api/projects/' + encodeURIComponent(code), { method: 'DELETE' });
    if (currentProjectCode === code) currentProjectCode = null;
    await loadServerProjects();
    showToast('🗑️ ลบโปรเจกต์ออกจากเซิร์ฟเวอร์แล้ว');
  } catch (e) {
    showToast('❌ ' + e.message);
  }
}

async function saveToServer(silent) {
  if (!Object.keys(currentFiles).length) return showToast('❌ ยังไม่มีไฟล์ให้บันทึก');
  const expiryMode = document.getElementById('linkExpirySelect').value || 'perm';
  let expiresAt = 0;
  if (expiryMode === '1d') expiresAt = Date.now() + 86400000;
  if (expiryMode === '1y') expiresAt = Date.now() + 365 * 86400000;

  try {
    const data = await apiFetch('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        code: currentProjectCode,
        name: currentProjectName,
        files: currentFiles,
        expiryMode,
        expiresAt
      })
    });
    currentProjectCode = data.code;
    const liveUrl = window.location.origin + data.liveUrl;
    document.getElementById('shareUrlInput').value = liveUrl;
    await loadServerProjects();
    if (!silent) showToast('✅ บันทึกและเปิดใช้งานบนเซิร์ฟเวอร์แล้ว!');
  } catch (e) {
    showToast('❌ บันทึกไม่สำเร็จ: ' + e.message);
  }
}

function copyShareUrl() {
  const inp = document.getElementById('shareUrlInput');
  if (!inp.value) return showToast('⚠️ กรุณากดบันทึกขึ้น Server ก่อน');
  navigator.clipboard?.writeText(inp.value).then(() => showToast('📋 คัดลอกลิงก์แล้ว!'));
}

function openLiveUrl() {
  if (!currentProjectCode) return showToast('⚠️ กรุณากดบันทึกขึ้น Server ก่อน');
  window.open('/p/' + encodeURIComponent(currentProjectCode) + '/', '_blank');
}

// =========================================================================
// Workspace / Editor / ZIP Extract
// =========================================================================
function triggerFilePick() { const i = document.getElementById('fileInput'); i.value = ''; i.click(); }

document.getElementById('fileInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  currentProjectName = file.name.replace(/\.[^/.]+$/, '') || 'm7-web';
  currentProjectCode = null;
  currentFiles = {};
  const buf = await file.arrayBuffer();
  const sig = new Uint8Array(buf.slice(0, 4));
  const isZip = file.name.toLowerCase().endsWith('.zip') || (sig[0] === 0x50 && sig[1] === 0x4b);
  if (isZip) {
    const extracted = await extractZipEntries(buf);
    if (!extracted) return showToast('⚠️ ไม่สามารถแตกไฟล์ ZIP นี้ได้');
    currentFiles = normalizeZipRoot(extracted);
  } else {
    const text = new TextDecoder('utf-8').decode(buf);
    currentFiles[file.name || 'index.html'] = { text, mime: getMimeType(file.name), isBinary: false };
  }
  activateWorkspace();
  await saveToServer(false);
});

async function inflateRawBytes(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const w = ds.writable.getWriter();
  w.write(bytes); w.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}

async function extractZipEntries(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  const files = {};
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocdOffset = i; break; }
  }
  if (eocdOffset < 0) return null;
  const total = view.getUint16(eocdOffset + 10, true);
  let cd = view.getUint32(eocdOffset + 16, true);
  const dec = new TextDecoder('utf-8', { fatal: false });
  for (let i = 0; i < total; i++) {
    if (cd + 46 > bytes.length || view.getUint32(cd, true) !== 0x02014b50) break;
    const method = view.getUint16(cd + 10, true);
    const compSize = view.getUint32(cd + 20, true);
    const nameLen = view.getUint16(cd + 28, true);
    const extraLen = view.getUint16(cd + 30, true);
    const commentLen = view.getUint16(cd + 32, true);
    const loc = view.getUint32(cd + 42, true);
    const name = dec.decode(bytes.slice(cd + 46, cd + 46 + nameLen)).replace(/\\/g, '/').replace(/^\/+/, '');
    cd += 46 + nameLen + extraLen + commentLen;
    if (!name || name.endsWith('/') || name.startsWith('__MACOSX/')) continue;
    const lName = view.getUint16(loc + 26, true);
    const lExtra = view.getUint16(loc + 28, true);
    const start = loc + 30 + lName + lExtra;
    const comp = bytes.slice(start, start + compSize);
    let raw = comp;
    if (method === 8) raw = await inflateRawBytes(comp);
    else if (method !== 0) continue;
    const mime = getMimeType(name);
    const isBinary = /^(image\/|audio\/|video\/|font\/)/.test(mime);
    if (isBinary) {
      let bin = '';
      for (let j = 0; j < raw.length; j++) bin += String.fromCharCode(raw[j]);
      files[name] = { dataUrl: `data:${mime};base64,${btoa(bin)}`, mime, isBinary: true };
    } else {
      files[name] = { text: dec.decode(raw), mime, isBinary: false };
    }
  }
  return Object.keys(files).length ? files : null;
}

function normalizeZipRoot(map) {
  const keys = Object.keys(map);
  const slash = keys[0] ? keys[0].indexOf('/') : -1;
  if (slash > 0) {
    const prefix = keys[0].slice(0, slash + 1);
    if (keys.every(k => k.startsWith(prefix))) {
      const out = {};
      keys.forEach(k => out[k.slice(prefix.length)] = map[k]);
      return out;
    }
  }
  return map;
}

async function createStarterProject() {
  currentProjectName = 'm7-demo';
  currentProjectCode = null;
  currentFiles = {
    'index.html': {
      text: '<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"><title>M7 Live</title></head><body style="background:#0f172a;color:#f8fafc;font-family:sans-serif;text-align:center;padding:48px;"><h1>M7 ค่าย — รันบน Server จริงแล้ว 🚀</h1><p>แก้ไขโค้ดแล้วกดบันทึกเพื่ออัปเดตได้ทันที</p></body></html>',
      mime: 'text/html', isBinary: false
    }
  };
  activateWorkspace();
  await saveToServer(false);
}

function activateWorkspace() {
  document.getElementById('emptyState').classList.add('hidden');
  document.getElementById('linkBar').classList.add('active');
  renderFileList();
  const keys = Object.keys(currentFiles);
  const entry = keys.find(k => k.toLowerCase() === 'index.html') || keys[0];
  if (entry) selectFile(entry);
  runPreview();
}

function renderFileList() {
  const list = document.getElementById('fileList');
  list.innerHTML = '';
  Object.keys(currentFiles).forEach(path => {
    const row = document.createElement('div');
    row.className = 'file-row' + (path === selectedPath ? ' selected' : '');
    const btn = document.createElement('button');
    btn.className = 'file-item';
    btn.textContent = (currentFiles[path].isBinary ? '🖼️ ' : '📄 ') + path;
    btn.onclick = () => selectFile(path);
    row.appendChild(btn);
    list.appendChild(row);
  });
}

function selectFile(path) {
  selectedPath = path;
  renderFileList();
  const f = currentFiles[path];
  if (!f) return;
  document.getElementById('currentFileName').textContent = path;
  document.getElementById('codeViewer').textContent = f.isBinary ? '[Binary File]' : (f.text || '');
  document.getElementById('editToggleBtn').style.display = f.isBinary ? 'none' : 'inline-flex';
  document.getElementById('deleteFileBtn').style.display = 'inline-flex';
}

function toggleEditMode(force) {
  if (!selectedPath || !currentFiles[selectedPath]) return;
  isEditing = typeof force === 'boolean' ? force : !isEditing;
  const v = document.getElementById('codeViewer');
  const e = document.getElementById('codeEditor');
  const eb = document.getElementById('editToggleBtn');
  const rb = document.getElementById('runEditedBtn');
  if (isEditing) {
    e.value = currentFiles[selectedPath].text || '';
    v.style.display = 'none'; e.style.display = 'block';
    eb.textContent = 'ยกเลิก'; rb.style.display = 'inline-flex';
  } else {
    v.style.display = 'block'; e.style.display = 'none';
    eb.textContent = '✏️ แก้ไข'; rb.style.display = 'none';
  }
}

async function applyEditedCode() {
  if (!selectedPath) return;
  currentFiles[selectedPath].text = document.getElementById('codeEditor').value;
  toggleEditMode(false);
  selectFile(selectedPath);
  runPreview();
  await saveToServer(false);
}

function createNewFile(suggested) {
  const name = prompt('ชื่อไฟล์ใหม่:', suggested || 'page.html');
  if (!name || !name.trim()) return;
  currentFiles[name.trim()] = { text: '', mime: getMimeType(name.trim()), isBinary: false };
  activateWorkspace();
  selectFile(name.trim());
  toggleEditMode(true);
}

async function deleteSelectedFile() {
  if (!selectedPath || !confirm('ลบไฟล์ ' + selectedPath + ' ?')) return;
  delete currentFiles[selectedPath];
  selectedPath = null;
  renderFileList();
  runPreview();
  await saveToServer(true);
}

function renameProject() {
  const n = prompt('ชื่อโปรเจกต์:', currentProjectName);
  if (n && n.trim()) { currentProjectName = n.trim(); saveToServer(false); }
}

function runPreview() {
  const frame = document.getElementById('previewFrame');
  if (currentProjectCode) {
    frame.src = '/p/' + encodeURIComponent(currentProjectCode) + '/?_=' + Date.now();
    return;
  }
  const keys = Object.keys(currentFiles);
  if (!keys.length) return;
  const entry = keys.find(k => k.toLowerCase() === 'index.html') || keys[0];
  const html = (currentFiles[entry] && currentFiles[entry].text) || '';
  if (lastBlobUrl) URL.revokeObjectURL(lastBlobUrl);
  lastBlobUrl = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  frame.src = lastBlobUrl;
}

window.addEventListener('DOMContentLoaded', async () => {
  const hash = window.location.hash || '';
  if (hash.startsWith('#g=')) {
    const code = hash.slice(3).split('.')[0];
    document.body.classList.add('shared-mode');
    document.getElementById('previewFrame').src = '/p/' + encodeURIComponent(code) + '/';
    return;
  }
  await checkServerAndAuth();
});
