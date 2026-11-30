const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const MAX_LEN = 300;
const COOLDOWN_MS = 3000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 0/O, 1/I 제외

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
  return db;
}

const toQuestion = (row, likedByMe = false) => ({
  id: row.id,
  text: row.text,
  likes: row.likes,
  answered: !!row.answered,
  createdAt: row.created_at,
  likedByMe,
});

function createServer(dbFile = path.join(__dirname, 'data', 'quiethand.db')) {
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

  app.get('/api/rooms/:code', (req, res) => {
    const room = getRoom(req.params.code);
    if (!room) return res.status(404).json({ error: '없는 방 코드입니다.' });
    res.json({ code: room.code, title: room.title });
  });

  app.get('/api/rooms/:code/qr.svg', async (req, res) => {
    const room = getRoom(req.params.code);
    if (!room) return res.status(404).end();
    const url = `${req.protocol}://${req.get('host')}/r/${room.code}`;
    res.type('image/svg+xml').send(await QRCode.toString(url, { type: 'svg', margin: 1 }));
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
    const now = Date.now();
    if (voterId && now - (lastPost.get(voterId) || 0) < COOLDOWN_MS) {
      return res.status(429).json({ error: '잠시 후 다시 보내 주세요.' });
    }
    lastPost.set(voterId, now);
    const { lastInsertRowid } = db.prepare('INSERT INTO questions (room_code, text, created_at) VALUES (?, ?, ?)')
      .run(room.code, text, now);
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
