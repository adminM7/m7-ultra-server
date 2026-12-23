// =========================================================================
// server.js — M7 ULTRA REAL SERVER (Node.js + Express)
// รองรับ:
// 1. ระบบตั้งรหัสผ่าน Admin / แก้ไขเซิร์ฟเวอร์ (บันทึกลง data/config.json แบบ SHA-256 + Salt)
// 2. API บันทึก/โหลด/ลบ โปรเจกต์จริงลงดิสก์ (data/projects/*.json)
// 3. ระบบลิงก์สั้น #g=<code> และ Direct Hosted URL /p/<code>/
// 4. รันไฟล์เว็บ (HTML/CSS/JS/Assets) จากเซิร์ฟเวอร์จริง 100%
// =========================================================================

const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const DATA_DIR = path.join(__dirname, 'data');
const PROJECTS_DIR = path.join(DATA_DIR, 'projects');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// Ensure directories exist
[DATA_DIR, PROJECTS_DIR, PUBLIC_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// Middleware
app.use(cors());
app.use(express.json({ limit: '64mb' }));
app.use(express.urlencoded({ extended: true, limit: '64mb' }));

// In-memory session tokens (token -> { createdAt, expiresAt })
const activeSessions = new Map();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 ชั่วโมง

function generateSalt() {
  return crypto.randomBytes(16).toString('hex');
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function loadConfig() {
  if (!fs.existsSync(CONFIG_FILE)) return null;
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch (e) {
    return null;
  }
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}

function createSessionToken() {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  activeSessions.set(token, { createdAt: now, expiresAt: now + SESSION_TTL_MS });
  return token;
}

function extractToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  if (req.headers['x-m7-token']) return String(req.headers['x-m7-token']).trim();
  return '';
}

function requireAuth(req, res, next) {
  const cfg = loadConfig();
  if (!cfg || !cfg.passwordHash) {
    return res.status(403).json({ error: 'ยังไม่ได้ตั้งรหัสผ่านเซิร์ฟเวอร์ กรุณาตั้งรหัสผ่านก่อน' });
  }
  const token = extractToken(req);
  const sess = activeSessions.get(token);
  if (!sess || Date.now() > sess.expiresAt) {
    if (token) activeSessions.delete(token);
    return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบด้วยรหัสผ่านเซิร์ฟเวอร์' });
  }
  next();
}

function generateCode(len = 8) {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = '';
  const bytes = crypto.randomBytes(len * 2);
  for (let i = 0; i < bytes.length && out.length < len; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function getMimeType(name) {
  const ext = String(name).split('.').pop().toLowerCase();
  return ({
    html: 'text/html; charset=utf-8',
    htm: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'application/javascript; charset=utf-8',
    mjs: 'application/javascript; charset=utf-8',
    json: 'application/json; charset=utf-8',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    ico: 'image/x-icon',
    woff: 'font/woff',
    woff2: 'font/woff2',
    xml: 'application/xml',
    txt: 'text/plain; charset=utf-8',
    md: 'text/markdown; charset=utf-8'
  })[ext] || 'application/octet-stream';
}

function getProjectFilePath(code) {
  const safeCode = String(code || '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!safeCode) return null;
  return path.join(PROJECTS_DIR, safeCode + '.json');
}

// =========================================================================
// API: Health & Auth Status
// =========================================================================
app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'M7 Ultra Server', time: new Date().toISOString(), port: PORT });
});

app.get('/api/auth/status', (req, res) => {
  const cfg = loadConfig();
  const hasPassword = !!(cfg && cfg.passwordHash);
  const token = extractToken(req);
  const sess = activeSessions.get(token);
  const authenticated = !!(sess && Date.now() <= sess.expiresAt);
  res.json({
    ok: true,
    hasPassword,
    authenticated,
    serverName: (cfg && cfg.serverName) || 'M7 ค่าย Server',
    updatedAt: (cfg && cfg.updatedAt) || null
  });
});

// ตั้งรหัสผ่านครั้งแรก (ทำได้เฉพาะตอนยังไม่มีรหัส)
app.post('/api/auth/setup', (req, res) => {
  const existing = loadConfig();
  if (existing && existing.passwordHash) {
    return res.status(409).json({ error: 'เซิร์ฟเวอร์นี้ตั้งรหัสผ่านไว้แล้ว กรุณาใช้เมนูเปลี่ยนรหัสผ่าน' });
  }
  const password = String(req.body.password || '').trim();
  const serverName = String(req.body.serverName || 'M7 ค่าย Server').trim();
  if (password.length < 4) {
    return res.status(400).json({ error: 'รหัสผ่านต้องมีความยาวอย่างน้อย 4 ตัวอักษร' });
  }
  const salt = generateSalt();
  const passwordHash = hashPassword(password, salt);
  saveConfig({
    serverName,
    salt,
    passwordHash,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });
  const token = createSessionToken();
  res.json({ ok: true, token, message: 'ตั้งรหัสผ่านเซิร์ฟเวอร์เรียบร้อยแล้ว' });
});

// เข้าสู่ระบบ
app.post('/api/auth/login', (req, res) => {
  const cfg = loadConfig();
  if (!cfg || !cfg.passwordHash) {
    return res.status(400).json({ error: 'ยังไม่ได้ตั้งรหัสผ่านเซิร์ฟเวอร์' });
  }
  const password = String(req.body.password || '').trim();
  const hash = hashPassword(password, cfg.salt);
  if (hash !== cfg.passwordHash) {
    return res.status(401).json({ error: 'รหัสผ่านไม่ถูกต้อง' });
  }
  const token = createSessionToken();
  res.json({ ok: true, token, serverName: cfg.serverName || 'M7 ค่าย Server' });
});

// เปลี่ยนรหัสผ่าน (ต้องล็อกอินอยู่ และใส่รหัสเดิม)
app.post('/api/auth/change-password', requireAuth, (req, res) => {
  const cfg = loadConfig();
  const oldPassword = String(req.body.oldPassword || '').trim();
  const newPassword = String(req.body.newPassword || '').trim();
  if (hashPassword(oldPassword, cfg.salt) !== cfg.passwordHash) {
    return res.status(401).json({ error: 'รหัสผ่านเดิมไม่ถูกต้อง' });
  }
  if (newPassword.length < 4) {
    return res.status(400).json({ error: 'รหัสผ่านใหม่ต้องยาวอย่างน้อย 4 ตัวอักษร' });
  }
  const newSalt = generateSalt();
  cfg.salt = newSalt;
  cfg.passwordHash = hashPassword(newPassword, newSalt);
  cfg.updatedAt = new Date().toISOString();
  saveConfig(cfg);
  activeSessions.clear();
  const newToken = createSessionToken();
  res.json({ ok: true, token: newToken, message: 'เปลี่ยนรหัสผ่านสำเร็จแล้ว' });
});

// ออกจากระบบ
app.post('/api/auth/logout', (req, res) => {
  const token = extractToken(req);
  if (token) activeSessions.delete(token);
  res.json({ ok: true });
});

// =========================================================================
// API: Projects / Real Server Storage
// =========================================================================
app.get('/api/projects', requireAuth, (req, res) => {
  try {
    const files = fs.readdirSync(PROJECTS_DIR).filter(f => f.endsWith('.json'));
    const list = files.map((file) => {
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(PROJECTS_DIR, file), 'utf8'));
        return {
          code: rec.code,
          name: rec.name || 'm7-project',
          fileCount: rec.files ? Object.keys(rec.files).length : 0,
          expiryMode: rec.expiryMode || 'perm',
          expiresAt: rec.expiresAt || 0,
          updatedAt: rec.updatedAt || null
        };
      } catch (e) {
        return null;
      }
    }).filter(Boolean).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    res.json({ ok: true, projects: list });
  } catch (e) {
    res.status(500).json({ error: 'ไม่สามารถอ่านรายการโปรเจกต์ได้' });
  }
});

// บันทึกโปรเจกต์ขึ้นเซิร์ฟเวอร์จริง (ต้องมีสิทธิ์/รหัสผ่าน)
app.post('/api/projects', requireAuth, (req, res) => {
  try {
    const body = req.body || {};
    const files = body.files || body.f || {};
    if (!files || typeof files !== 'object' || !Object.keys(files).length) {
      return res.status(400).json({ error: 'โปรเจกต์ยังไม่มีไฟล์' });
    }
    const code = (body.code && /^[A-Za-z0-9_-]{3,40}$/.test(body.code)) ? body.code : generateCode(8);
    const filePath = getProjectFilePath(code);
    const record = {
      code,
      name: String(body.name || body.n || 'm7-project').trim(),
      files,
      expiryMode: body.expiryMode || body.m || 'perm',
      expiresAt: Number(body.expiresAt || body.e || 0),
      updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(filePath, JSON.stringify(record), 'utf8');
    res.json({
      ok: true,
      code,
      shareUrl: `/#g=${code}`,
      liveUrl: `/p/${code}/`,
      updatedAt: record.updatedAt
    });
  } catch (e) {
    res.status(500).json({ error: 'บันทึกโปรเจกต์ลงเซิร์ฟเวอร์ไม่สำเร็จ: ' + e.message });
  }
});

// โหลดโปรเจกต์สาธารณะ (ใช้สำหรับเปิดลิงก์ #g=code)
app.get('/api/projects/:code', (req, res) => {
  const filePath = getProjectFilePath(req.params.code);
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'ไม่พบโปรเจกต์หรือลิงก์ถูกเพิกถอนแล้ว' });
  }
  try {
    const rec = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (rec.expiresAt && rec.expiresAt > 0 && Date.now() > Number(rec.expiresAt)) {
      return res.status(410).json({ error: 'ลิงก์นี้หมดอายุแล้ว' });
    }
    res.json({ ok: true, project: rec });
  } catch (e) {
    res.status(500).json({ error: 'ไม่สามารถอ่านข้อมูลโปรเจกต์ได้' });
  }
});

// ลบโปรเจกต์ (ต้องมีสิทธิ์/รหัสผ่าน)
app.delete('/api/projects/:code', requireAuth, (req, res) => {
  const filePath = getProjectFilePath(req.params.code);
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'ไม่พบโปรเจกต์' });
  }
  fs.unlinkSync(filePath);
  res.json({ ok: true, deleted: req.params.code });
});

// =========================================================================
// Direct Live Hosting Route: /p/:code/*  (รันเว็บจริงบน Server URL!)
// =========================================================================
app.get(/^\/p\/([A-Za-z0-9_-]+)(?:\/(.*))?$/, (req, res) => {
  const code = req.params[0];
  let reqFile = (req.params[1] || '').replace(/^\/+/, '');
  const filePath = getProjectFilePath(code);
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).send('<h1>404 — ไม่พบเว็บโปรเจกต์นี้บน M7 Server</h1>');
  }
  try {
    const rec = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (rec.expiresAt && rec.expiresAt > 0 && Date.now() > Number(rec.expiresAt)) {
      return res.status(410).send('<h1>410 — ลิงก์นี้หมดอายุแล้ว</h1>');
    }
    const files = rec.files || {};
    const keys = Object.keys(files);
    if (!reqFile) {
      reqFile = keys.find(k => k.toLowerCase() === 'index.html') || keys.find(k => k.toLowerCase().endsWith('.html')) || keys[0];
    }
    const hit = files[reqFile];
    if (!hit) {
      return res.status(404).send('<h1>404 — ไม่พบไฟล์ ' + reqFile + '</h1>');
    }
    const mime = hit.mime || getMimeType(reqFile);
    res.setHeader('Content-Type', mime);
    if (hit.isBinary && hit.dataUrl) {
      const b64 = String(hit.dataUrl).split(',')[1] || '';
      return res.send(Buffer.from(b64, 'base64'));
    }
    return res.send(hit.text || '');
  } catch (e) {
    return res.status(500).send('<h1>500 — เกิดข้อผิดพลาดในการรันโปรเจกต์</h1>');
  }
});

// Serve M7 Studio Frontend
app.use(express.static(PUBLIC_DIR));

// Fallback to index.html for SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log('====================================================');
  console.log('  M7 ULTRA SERVER กำลังทำงานแล้ว!');
  console.log(`  Local URL:   http://localhost:${PORT}`);
  console.log(`  Network URL: http://${HOST === '0.0.0.0' ? 'YOUR-SERVER-IP' : HOST}:${PORT}`);
  console.log('====================================================');
});
