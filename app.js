const crypto = require('node:crypto');
const express = require('express');
const QRCode = require('qrcode');

const MAX_LEN = 300;
const COOLDOWN_MS = 3000;
const PRESENCE_MS = 15000; // 이 시간 안에 상태를 받아 간 사람을 접속자로 센다
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 0/O, 1/I 제외
const MAX_PDF_BYTES = 30 * 1024 * 1024;
const MAX_PAGES = 500;
const BLOB_HOST = /\.public\.blob\.vercel-storage\.com$/;

// Neon은 BIGINT를 문자열로 돌려주므로 숫자로 맞춘다
const toQuestion = (row, likedByMe = false) => ({
  id: row.id,
  text: row.text,
  likes: row.likes,
  answered: !!row.answered,
  slide: row.slide ?? null,
  createdAt: Number(row.created_at),
  likedByMe,
});

const roomInfo = (room) => ({
  code: room.code,
  title: room.title,
  slideCount: room.slide_count ?? null,
  currentPage: room.current_page,
  slidesVersion: room.slides_version == null ? null : Number(room.slides_version),
  slidesUrl: room.slides_url ?? null, // 화면은 Blob 주소에서 바로 받는다 (함수가 깨어나길 기다리지 않게)
});

// db: { query(text, params) → rows }, blob: { handleUpload } (테스트에서 바꿔 끼움)
// sample: PDF가 없는 사람이 바로 체험할 수 있는 샘플 발표 자료 { url, pages }
const sampleFromEnv = () => (process.env.SAMPLE_SLIDES_URL && Number(process.env.SAMPLE_SLIDES_PAGES) > 0
  ? { url: process.env.SAMPLE_SLIDES_URL, pages: Number(process.env.SAMPLE_SLIDES_PAGES) } : null);

function createApp({ db, blob = require('@vercel/blob/client'), sample = sampleFromEnv() }) {
  const app = express();
  app.use(express.json({ limit: '10kb' }));

  const one = async (text, params) => (await db.query(text, params))[0];
  const getRoom = (code) => one('SELECT * FROM rooms WHERE code = $1', [String(code).toUpperCase()]);
  const getQuestion = (id) => one('SELECT * FROM questions WHERE id = $1 AND NOT hidden', [Number(id) || 0]);
  const getAnyQuestion = (id) => one('SELECT * FROM questions WHERE id = $1', [Number(id) || 0]);

  // express 4는 async 오류를 잡지 않으므로 감싼다
  const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

  async function newCode() {
    for (;;) {
      const code = Array.from(crypto.randomBytes(5), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
      if (!(await getRoom(code))) return code;
    }
  }

  const keyMatches = (key, room) => {
    key = String(key || '');
    return key.length === room.host_key.length &&
      crypto.timingSafeEqual(Buffer.from(key), Buffer.from(room.host_key));
  };
  const isHost = (req, room) => keyMatches(req.get('X-Host-Key'), room);

  // 관리자 키 확인 미들웨어: 질문이 속한 방의 host_key와 비교 (숨긴 질문 포함)
  const requireHost = wrap(async (req, res, next) => {
    const q = await getAnyQuestion(req.params.id);
    if (!q) return res.status(404).json({ error: '질문을 찾을 수 없습니다.' });
    if (!isHost(req, await getRoom(q.room_code))) return res.status(403).json({ error: '발표자만 할 수 있습니다.' });
    req.question = q;
    next();
  });

  // 방 코드가 있는 경로에서 방을 찾아 req.room에 둔다
  const withRoom = wrap(async (req, res, next) => {
    req.room = await getRoom(req.params.code);
    if (!req.room) return res.status(404).json({ error: '없는 방 코드입니다.' });
    next();
  });

  app.post('/api/rooms', wrap(async (req, res) => {
    const title = String(req.body?.title ?? '').trim().slice(0, 60) || '익명 질문 보드';
    const code = await newCode();
    const hostKey = crypto.randomBytes(16).toString('hex');
    await db.query('INSERT INTO rooms (code, title, host_key, created_at) VALUES ($1, $2, $3, $4)',
      [code, title, hostKey, Date.now()]);
    res.status(201).json({ code, title, hostKey });
  }));

  app.get('/api/rooms/:code', withRoom, (req, res) => res.json(roomInfo(req.room)));

  app.get('/api/rooms/:code/qr.svg', withRoom, wrap(async (req, res) => {
    const proto = req.get('X-Forwarded-Proto') || req.protocol;
    const url = `${proto}://${req.get('host')}/r/${req.room.code}`;
    res.type('image/svg+xml').send(await QRCode.toString(url, { type: 'svg', margin: 1 }));
  }));

  async function listQuestions(code, voterId) {
    const liked = new Set((await db.query(
      'SELECT l.question_id FROM likes l JOIN questions q ON q.id = l.question_id WHERE q.room_code = $1 AND l.voter_id = $2',
      [code, voterId])).map((r) => r.question_id));
    const rows = await db.query('SELECT * FROM questions WHERE room_code = $1 AND NOT hidden ORDER BY id DESC', [code]);
    return rows.map((r) => toQuestion(r, liked.has(r.id)));
  }

  // 화면이 2초마다 가져가는 방 상태: 방 정보 + 질문 목록 + 접속자 수 (socket.io 대신)
  app.get('/api/rooms/:code/state', withRoom, wrap(async (req, res) => {
    const code = req.room.code;
    const viewer = String(req.query.viewer || '').slice(0, 64);
    const now = Date.now();
    if (viewer) {
      await db.query(`INSERT INTO presence (room_code, viewer_id, seen_at) VALUES ($1, $2, $3)
        ON CONFLICT (room_code, viewer_id) DO UPDATE SET seen_at = EXCLUDED.seen_at`, [code, viewer, now]);
    }
    const [{ n }] = await db.query('SELECT COUNT(*)::int AS n FROM presence WHERE room_code = $1 AND seen_at > $2',
      [code, now - PRESENCE_MS]);
    res.set('Cache-Control', 'no-store');
    res.json({ room: roomInfo(req.room), questions: await listQuestions(code, String(req.query.voterId || '')), presence: n });
  }));

  // 발표 자료는 브라우저가 Vercel Blob에 바로 올린다 (함수 본문 4.5MB 제한 때문)
  // 1) 업로드 토큰 발급: 발표자 키는 clientPayload로 받는다
  app.post('/api/rooms/:code/slides/upload', withRoom, wrap(async (req, res) => {
    const room = req.room;
    try {
      const result = await blob.handleUpload({
        request: req,
        body: req.body,
        onBeforeGenerateToken: async (pathname, clientPayload) => {
          if (!keyMatches(clientPayload, room)) throw new Error('발표자만 올릴 수 있습니다.');
          if (!pathname.startsWith(`rooms/${room.code}/`)) throw new Error('잘못된 경로입니다.');
          return { allowedContentTypes: ['application/pdf'], maximumSizeInBytes: MAX_PDF_BYTES, addRandomSuffix: true };
        },
        onUploadCompleted: async () => {},
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }));

  // 2) 업로드가 끝나면 주소와 쪽수를 등록한다
  app.post('/api/rooms/:code/slides', withRoom, wrap(async (req, res) => {
    const room = req.room;
    if (!isHost(req, room)) return res.status(403).json({ error: '발표자만 올릴 수 있습니다.' });
    const pages = Number(req.body?.pages);
    if (!Number.isInteger(pages) || pages < 1 || pages > MAX_PAGES) {
      return res.status(400).json({ error: `쪽수는 1~${MAX_PAGES}쪽이어야 해요.` });
    }
    let url;
    try { url = new URL(String(req.body?.url)); } catch { url = null; }
    if (!url || url.protocol !== 'https:' || !BLOB_HOST.test(url.hostname) || !url.pathname.startsWith(`/rooms/${room.code}/`)) {
      return res.status(400).json({ error: '올린 파일 주소가 올바르지 않아요.' });
    }
    const [updated] = await db.query(
      'UPDATE rooms SET slide_count = $1, current_page = 1, slides_version = $2, slides_url = $3 WHERE code = $4 RETURNING *',
      [pages, Date.now(), url.href, room.code]);
    const info = roomInfo(updated);
    res.json({ slideCount: info.slideCount, currentPage: info.currentPage, slidesVersion: info.slidesVersion, slidesUrl: info.slidesUrl });
  }));

  // 샘플 자료로 체험하기: 미리 올려 둔 샘플 PDF를 이 방의 발표 자료로 등록한다
  app.post('/api/rooms/:code/slides/sample', withRoom, wrap(async (req, res) => {
    const room = req.room;
    if (!isHost(req, room)) return res.status(403).json({ error: '발표자만 고를 수 있습니다.' });
    if (!sample) return res.status(404).json({ error: '샘플 자료가 준비되지 않았어요.' });
    const [updated] = await db.query(
      'UPDATE rooms SET slide_count = $1, current_page = 1, slides_version = $2, slides_url = $3 WHERE code = $4 RETURNING *',
      [sample.pages, Date.now(), sample.url, room.code]);
    res.json(roomInfo(updated));
  }));

  app.get('/api/rooms/:code/slides.pdf', withRoom, (req, res) => {
    if (!req.room.slide_count || !req.room.slides_url) return res.status(404).json({ error: '발표 자료가 없습니다.' });
    res.redirect(302, req.room.slides_url);
  });

  app.post('/api/rooms/:code/page', withRoom, wrap(async (req, res) => {
    const room = req.room;
    if (!isHost(req, room)) return res.status(403).json({ error: '발표자만 넘길 수 있습니다.' });
    if (!room.slide_count) return res.status(409).json({ error: '먼저 발표 자료를 올려 주세요.' });
    // 쪽수 + 1은 발표가 끝난 뒤의 "질문 모아보기" 페이지
    const page = Number(req.body?.page);
    if (!Number.isInteger(page) || page < 1 || page > room.slide_count + 1) {
      return res.status(400).json({ error: '없는 페이지입니다.' });
    }
    await db.query('UPDATE rooms SET current_page = $1 WHERE code = $2', [page, room.code]);
    res.json({ page });
  }));

  app.get('/api/rooms/:code/questions', withRoom, wrap(async (req, res) => {
    res.json(await listQuestions(req.room.code, String(req.query.voterId || '')));
  }));

  app.get('/api/rooms/:code/hidden', withRoom, wrap(async (req, res) => {
    if (!isHost(req, req.room)) return res.status(403).json({ error: '발표자만 볼 수 있습니다.' });
    const rows = await db.query('SELECT * FROM questions WHERE room_code = $1 AND hidden ORDER BY id DESC', [req.room.code]);
    res.json(rows.map((r) => toQuestion(r)));
  }));

  app.post('/api/rooms/:code/questions', withRoom, wrap(async (req, res) => {
    const room = req.room;
    const text = String(req.body?.text ?? '').trim();
    const voterId = String(req.body?.voterId ?? '').slice(0, 64);
    if (!text) return res.status(400).json({ error: '질문을 입력해 주세요.' });
    if (text.length > MAX_LEN) return res.status(400).json({ error: `질문은 ${MAX_LEN}자까지 쓸 수 있어요.` });
    // 청중 화면의 페이지가 잠깐 어긋나도 질문은 받고, 범위 밖 페이지는 붙이지 않는다
    const requested = Number(req.body?.slide);
    const slide = room.slide_count && Number.isInteger(requested) && requested >= 1 && requested <= room.slide_count
      ? requested : null;
    const now = Date.now();
    if (voterId) {
      const last = await one('SELECT MAX(created_at) AS t FROM questions WHERE voter_id = $1', [voterId]);
      if (last?.t != null && now - Number(last.t) < COOLDOWN_MS) {
        return res.status(429).json({ error: '잠시 후 다시 보내 주세요.' });
      }
    }
    const row = await one(
      'INSERT INTO questions (room_code, text, slide, voter_id, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [room.code, text, slide, voterId || null, now]);
    res.status(201).json(toQuestion(row));
  }));

  app.post('/api/questions/:id/like', wrap(async (req, res) => {
    const q = await getQuestion(req.params.id);
    if (!q) return res.status(404).json({ error: '질문을 찾을 수 없습니다.' });
    const voterId = String(req.body?.voterId ?? '').slice(0, 64);
    if (!voterId) return res.status(400).json({ error: 'voterId가 필요합니다.' });
    const added = await db.query(
      'INSERT INTO likes (question_id, voter_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1', [q.id, voterId]);
    if (!added.length) await db.query('DELETE FROM likes WHERE question_id = $1 AND voter_id = $2', [q.id, voterId]);
    // 동시에 눌러도 어긋나지 않게 개수를 다시 센다
    const row = await one(
      'UPDATE questions SET likes = (SELECT COUNT(*) FROM likes WHERE question_id = $1) WHERE id = $1 RETURNING *', [q.id]);
    res.json({ ...toQuestion(row), liked: added.length > 0 });
  }));

  app.post('/api/questions/:id/answered', requireHost, wrap(async (req, res) => {
    const q = req.question;
    if (q.hidden) return res.status(404).json({ error: '숨긴 질문입니다.' });
    const row = await one('UPDATE questions SET answered = $1 WHERE id = $2 RETURNING *', [!!req.body?.answered, q.id]);
    res.json(toQuestion(row));
  }));

  app.post('/api/questions/:id/hide', requireHost, wrap(async (req, res) => {
    await db.query('UPDATE questions SET hidden = TRUE WHERE id = $1', [req.question.id]);
    res.json({ ok: true });
  }));

  app.post('/api/questions/:id/unhide', requireHost, wrap(async (req, res) => {
    const row = await one('UPDATE questions SET hidden = FALSE WHERE id = $1 RETURNING *', [req.question.id]);
    res.json(toQuestion(row));
  }));

  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: '요청이 너무 커요.' });
    console.error(err);
    res.status(500).json({ error: '서버 오류가 났어요. 잠시 후 다시 시도해 주세요.' });
  });

  return app;
}

module.exports = { createApp };
