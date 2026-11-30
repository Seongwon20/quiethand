const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { pipeline } = require('node:stream/promises');
const { createStorageFromEnv } = require('./storage');

const MAX_LEN = 300;
const COOLDOWN_MS = 3000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 0/O, 1/I 제외
const MAX_PDF = '30mb';
const MAX_PAGES = 500;

function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS rooms (
      code TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      host_key TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_code TEXT NOT NULL REFERENCES rooms(code),
      text TEXT NOT NULL,
      likes INTEGER NOT NULL DEFAULT 0,
      answered INTEGER NOT NULL DEFAULT 0,
      hidden INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS likes (
      question_id INTEGER NOT NULL REFERENCES questions(id),
      voter_id TEXT NOT NULL,
      PRIMARY KEY (question_id, voter_id)
    );
  `);
  const addColumn = (table, column, def) => {
    const has = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
    if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
  };
  addColumn('rooms', 'slide_count', 'INTEGER');
  addColumn('rooms', 'current_page', 'INTEGER NOT NULL DEFAULT 1');
  addColumn('rooms', 'slides_version', 'INTEGER');
  addColumn('questions', 'slide', 'INTEGER');
  return db;
}

const toQuestion = (row, likedByMe = false) => ({
  id: row.id,
  text: row.text,
  likes: row.likes,
  answered: !!row.answered,
  slide: row.slide ?? null,
  createdAt: row.created_at,
  likedByMe,
});

function createServer(dbFile = path.join(__dirname, 'data', 'quiethand.db'), { storage = createStorageFromEnv() } = {}) {
  if (dbFile !== ':memory:') require('node:fs').mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = openDb(dbFile);
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);
  server.io = io;
  const lastPost = new Map(); // voterId -> 마지막 질문 시각

  app.use(express.json({ limit: '10kb' }));
  app.use(express.static(path.join(__dirname, 'public')));
  app.get('/r/:code', (_, res) => res.sendFile(path.join(__dirname, 'public', 'room.html')));
  app.get('/h/:code', (_, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));

  const getRoom = (code) => db.prepare('SELECT * FROM rooms WHERE code = ?').get(String(code).toUpperCase());
  const getQuestion = (id) => db.prepare('SELECT * FROM questions WHERE id = ? AND hidden = 0').get(Number(id));
  const getAnyQuestion = (id) => db.prepare('SELECT * FROM questions WHERE id = ?').get(Number(id));

  function newCode() {
    for (;;) {
      const code = Array.from(crypto.randomBytes(5), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
      if (!getRoom(code)) return code;
    }
  }

  const isHost = (req, room) => {
    const key = req.get('X-Host-Key') || '';
    return key.length === room.host_key.length &&
      crypto.timingSafeEqual(Buffer.from(key), Buffer.from(room.host_key));
  };

  // 관리자 키 확인 미들웨어: 질문이 속한 방의 host_key와 비교 (숨긴 질문 포함)
  function requireHost(req, res, next) {
    const q = getAnyQuestion(req.params.id);
    if (!q) return res.status(404).json({ error: '질문을 찾을 수 없습니다.' });
    if (!isHost(req, getRoom(q.room_code))) return res.status(403).json({ error: '발표자만 할 수 있습니다.' });
    req.question = q;
    next();
  }

  app.post('/api/rooms', (req, res) => {
    const title = String(req.body?.title ?? '').trim().slice(0, 60) || '익명 질문 보드';
    const code = newCode();
    const hostKey = crypto.randomBytes(16).toString('hex');
    db.prepare('INSERT INTO rooms (code, title, host_key, created_at) VALUES (?, ?, ?, ?)')
      .run(code, title, hostKey, Date.now());
    res.status(201).json({ code, title, hostKey });
  });

  const roomInfo = (room) => ({
    code: room.code,
    title: room.title,
    slideCount: room.slide_count ?? null,
    currentPage: room.current_page,
    slidesVersion: room.slides_version ?? null,
  });

  app.get('/api/rooms/:code', (req, res) => {
    const room = getRoom(req.params.code);
    if (!room) return res.status(404).json({ error: '없는 방 코드입니다.' });
    res.json(roomInfo(room));
  });

  app.get('/api/rooms/:code/qr.svg', async (req, res) => {
    const room = getRoom(req.params.code);
    if (!room) return res.status(404).end();
    const url = `${req.protocol}://${req.get('host')}/r/${room.code}`;
    res.type('image/svg+xml').send(await QRCode.toString(url, { type: 'svg', margin: 1 }));
  });

  const slidesKey = (code) => `rooms/${code}/slides.pdf`;

  app.put('/api/rooms/:code/slides', express.raw({ type: 'application/pdf', limit: MAX_PDF }), async (req, res) => {
    const room = getRoom(req.params.code);
    if (!room) return res.status(404).json({ error: '없는 방 코드입니다.' });
    if (!isHost(req, room)) return res.status(403).json({ error: '발표자만 올릴 수 있습니다.' });
    const pages = Number(req.query.pages);
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (body.subarray(0, 5).toString() !== '%PDF-') return res.status(400).json({ error: 'PDF 파일만 올릴 수 있어요.' });
    if (!Number.isInteger(pages) || pages < 1 || pages > MAX_PAGES) {
      return res.status(400).json({ error: `쪽수는 1~${MAX_PAGES}쪽이어야 해요.` });
    }
    try {
      await storage.put(slidesKey(room.code), body);
    } catch (err) {
      console.error('slides upload failed', err);
      return res.status(502).json({ error: '파일 저장에 실패했어요. 잠시 후 다시 시도해 주세요.' });
    }
    db.prepare('UPDATE rooms SET slide_count = ?, current_page = 1, slides_version = ? WHERE code = ?')
      .run(pages, Date.now(), room.code);
    const info = roomInfo(getRoom(room.code));
    const payload = { slideCount: info.slideCount, currentPage: info.currentPage, slidesVersion: info.slidesVersion };
    io.to(room.code).emit('slides:ready', payload);
    res.json(payload);
  });

  app.get('/api/rooms/:code/slides.pdf', async (req, res) => {
    const room = getRoom(req.params.code);
    if (!room || !room.slide_count) return res.status(404).json({ error: '발표 자료가 없습니다.' });
    try {
      const stream = await storage.get(slidesKey(room.code));
      if (!stream) return res.status(404).json({ error: '발표 자료가 없습니다.' });
      res.type('application/pdf').set('Cache-Control', 'public, max-age=31536000, immutable');
      await pipeline(stream, res);
    } catch (err) {
      console.error('slides download failed', err);
      if (!res.headersSent) res.status(502).json({ error: '파일을 불러오지 못했어요.' });
    }
  });

  app.post('/api/rooms/:code/page', (req, res) => {
    const room = getRoom(req.params.code);
    if (!room) return res.status(404).json({ error: '없는 방 코드입니다.' });
    if (!isHost(req, room)) return res.status(403).json({ error: '발표자만 넘길 수 있습니다.' });
    if (!room.slide_count) return res.status(409).json({ error: '먼저 발표 자료를 올려 주세요.' });
    // 쪽수 + 1은 발표가 끝난 뒤의 "질문 모아보기" 페이지
    const page = Number(req.body?.page);
    if (!Number.isInteger(page) || page < 1 || page > room.slide_count + 1) {
      return res.status(400).json({ error: '없는 페이지입니다.' });
    }
    db.prepare('UPDATE rooms SET current_page = ? WHERE code = ?').run(page, room.code);
    io.to(room.code).emit('page', { page });
    res.json({ page });
  });

  app.get('/api/rooms/:code/questions', (req, res) => {
    const room = getRoom(req.params.code);
    if (!room) return res.status(404).json({ error: '없는 방 코드입니다.' });
    const voterId = String(req.query.voterId || '');
    const liked = new Set(db.prepare(
      'SELECT l.question_id FROM likes l JOIN questions q ON q.id = l.question_id WHERE q.room_code = ? AND l.voter_id = ?'
    ).all(room.code, voterId).map((r) => r.question_id));
    const rows = db.prepare('SELECT * FROM questions WHERE room_code = ? AND hidden = 0 ORDER BY id DESC').all(room.code);
    res.json(rows.map((r) => toQuestion(r, liked.has(r.id))));
  });

  app.get('/api/rooms/:code/hidden', (req, res) => {
    const room = getRoom(req.params.code);
    if (!room) return res.status(404).json({ error: '없는 방 코드입니다.' });
    if (!isHost(req, room)) return res.status(403).json({ error: '발표자만 볼 수 있습니다.' });
    const rows = db.prepare('SELECT * FROM questions WHERE room_code = ? AND hidden = 1 ORDER BY id DESC').all(room.code);
    res.json(rows.map((r) => toQuestion(r)));
  });

  app.post('/api/rooms/:code/questions', (req, res) => {
    const room = getRoom(req.params.code);
    if (!room) return res.status(404).json({ error: '없는 방 코드입니다.' });
    const text = String(req.body?.text ?? '').trim();
    const voterId = String(req.body?.voterId ?? '');
    if (!text) return res.status(400).json({ error: '질문을 입력해 주세요.' });
    if (text.length > MAX_LEN) return res.status(400).json({ error: `질문은 ${MAX_LEN}자까지 쓸 수 있어요.` });
    // 청중 화면의 페이지가 잠깐 어긋나도 질문은 받고, 범위 밖 페이지는 붙이지 않는다
    const requested = Number(req.body?.slide);
    const slide = room.slide_count && Number.isInteger(requested) && requested >= 1 && requested <= room.slide_count
      ? requested : null;
    const now = Date.now();
    if (voterId && now - (lastPost.get(voterId) || 0) < COOLDOWN_MS) {
      return res.status(429).json({ error: '잠시 후 다시 보내 주세요.' });
    }
    lastPost.set(voterId, now);
    const { lastInsertRowid } = db.prepare('INSERT INTO questions (room_code, text, slide, created_at) VALUES (?, ?, ?, ?)')
      .run(room.code, text, slide, now);
    const q = toQuestion(getQuestion(lastInsertRowid));
    io.to(room.code).emit('question:new', q);
    res.status(201).json(q);
  });

  app.post('/api/questions/:id/like', (req, res) => {
    const q = getQuestion(req.params.id);
    if (!q) return res.status(404).json({ error: '질문을 찾을 수 없습니다.' });
    const voterId = String(req.body?.voterId ?? '');
    if (!voterId) return res.status(400).json({ error: 'voterId가 필요합니다.' });
    const had = db.prepare('SELECT 1 FROM likes WHERE question_id = ? AND voter_id = ?').get(q.id, voterId);
    if (had) {
      db.prepare('DELETE FROM likes WHERE question_id = ? AND voter_id = ?').run(q.id, voterId);
      db.prepare('UPDATE questions SET likes = likes - 1 WHERE id = ?').run(q.id);
    } else {
      db.prepare('INSERT INTO likes (question_id, voter_id) VALUES (?, ?)').run(q.id, voterId);
      db.prepare('UPDATE questions SET likes = likes + 1 WHERE id = ?').run(q.id);
    }
    const updated = toQuestion(getQuestion(q.id));
    io.to(q.room_code).emit('question:update', updated);
    res.json({ ...updated, liked: !had });
  });

  app.post('/api/questions/:id/answered', requireHost, (req, res) => {
    const q = req.question;
    if (q.hidden) return res.status(404).json({ error: '숨긴 질문입니다.' });
    db.prepare('UPDATE questions SET answered = ? WHERE id = ?').run(req.body?.answered ? 1 : 0, q.id);
    const updated = toQuestion(getQuestion(q.id));
    io.to(q.room_code).emit('question:update', updated);
    res.json(updated);
  });

  app.post('/api/questions/:id/hide', requireHost, (req, res) => {
    const q = req.question;
    if (q.hidden) return res.json({ ok: true });
    db.prepare('UPDATE questions SET hidden = 1 WHERE id = ?').run(q.id);
    io.to(q.room_code).emit('question:remove', { id: q.id });
    res.json({ ok: true });
  });

  app.post('/api/questions/:id/unhide', requireHost, (req, res) => {
    const q = req.question;
    db.prepare('UPDATE questions SET hidden = 0 WHERE id = ?').run(q.id);
    const restored = toQuestion(getQuestion(q.id));
    io.to(q.room_code).emit('question:restore', restored);
    res.json(restored);
  });

  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: '파일은 30MB까지 올릴 수 있어요.' });
    next(err);
  });

  io.on('connection', (socket) => {
    socket.on('join', (code) => {
      const room = getRoom(code);
      if (!room) return;
      socket.join(room.code);
      io.to(room.code).emit('presence', io.sockets.adapter.rooms.get(room.code)?.size || 0);
    });
    socket.on('disconnecting', () => {
      for (const code of socket.rooms) {
        if (code === socket.id) continue;
        const size = (io.sockets.adapter.rooms.get(code)?.size || 1) - 1;
        socket.to(code).emit('presence', size);
      }
    });
  });

  return server;
}

module.exports = { createServer };

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createServer(process.env.DB_FILE).listen(port, () => console.log(`QuietHand listening on :${port}`));
}
