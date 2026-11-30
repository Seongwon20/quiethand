# 발표 자료 실시간 공유 + 페이지별 질문 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 발표자가 PDF 발표 자료를 올리고 넘기면, 청중 화면이 같은 페이지를 실시간으로 따라가고 질문에 페이지가 자동으로 붙는다.

**Architecture:** PDF는 서버를 거쳐 S3(로컬·테스트에서는 디스크)에 저장하고, 서버가 스트리밍으로 내려준다. 현재 페이지는 `rooms.current_page`에 저장하고 Socket.IO `page` 이벤트로 퍼뜨린다. 브라우저는 PDF.js로 페이지를 canvas에 그린다.

**Tech Stack:** Node 24, Express 4, Socket.IO 4, `node:sqlite`, `@aws-sdk/client-s3` v3, PDF.js 3.11.174 (cdnjs), `node:test`

**Spec:** `docs/superpowers/specs/2026-11-30-slides-sync-design.md`

## Global Constraints
- 파일 형식: PDF만. 최대 30MB, 1~500쪽.
- S3 버킷 `quiethand-slides-seongwon`, 리전 `ap-northeast-2`, 퍼블릭 액세스 전부 차단, 객체 키 `rooms/<방코드>/slides.pdf`.
- 환경변수 `SLIDES_BUCKET`이 있으면 S3, 없으면 `data/slides/` 디스크.
- 슬라이드를 올리지 않은 방은 기존과 똑같이 동작해야 한다 (기존 테스트 9개 유지).
- 커밋 메시지: `<깃모지> <유형>: <내용>` (CONTRIBUTING.md). 변수·함수 camelCase, 폴더 소문자.
- AWS 콘솔 변경(S3 버킷, IAM 정책, 인스턴스 메타데이터 설정)은 사용자에게 한 단계씩 확인받고 진행. pictree 리소스는 건드리지 않는다.

## Review Focus
1. 컨테이너 안에서 EC2 역할 자격 증명을 못 받는 경우(IMDSv2 hop limit 1) → 업로드가 502로 실패. Task 5 배포 확인 단계에서 실제 업로드로 검증하고, 실패하면 hop limit을 2로 올린다.
2. 같은 방에 자료를 다시 올리면 브라우저가 예전 PDF를 캐시에서 보여줌 → `slidesVersion`을 URL에 붙인다. Task 1 테스트에서 재업로드 시 `slidesVersion` 변경을 확인.
3. 늦게 들어오거나 새로 고침한 청중이 1쪽부터 보임 → `GET /api/rooms/:code`의 `currentPage`로 맞춘다. Task 1 테스트에서 페이지 이동 후 조회값 확인.
4. 쪽수가 적은 자료로 바꿔 올렸는데 현재 페이지가 범위를 넘음 → 업로드 시 `current_page`를 1로 초기화. Task 1 테스트로 확인.
5. 발표자가 입력칸에 글을 쓰다가 ←/→를 누르면 페이지가 넘어감 → 키 처리에서 입력 요소를 무시. Task 3 브라우저 확인 단계에서 확인.

---

## File Structure
| 파일 | 역할 |
|---|---|
| `storage.js` (새 파일) | 저장소 어댑터: `createDiskStorage(dir)`, `createS3Storage(bucket, region)`, `createStorageFromEnv(env)` — 모두 `{ put(key, buffer), get(key) → Readable | null }` |
| `server.js` | DB 컬럼 추가, 발표 자료 업로드·다운로드·페이지 API, 질문 `slide` 필드, `createServer(dbFile, { storage })` |
| `public/slides.js` (새 파일) | PDF.js 로드, 쪽수 세기, canvas 뷰어 |
| `public/board.js` | "현재 페이지" 정렬 모드, 질문 객체의 `slide` 유지 |
| `public/host.html` | 업로드 카드, 큰 발표 자료 화면, 키보드 넘김, 전체 화면, "현재 페이지" 칩 |
| `public/room.html` | 발표 자료 카드, 따라가기/자유 열람, 질문에 페이지 첨부, `p.N` 칩 |
| `public/style.css` | 발표 자료 영역·칩 스타일 |
| `test/slides.test.js` (새 파일) | 발표 자료 API·페이지 질문 테스트 |
| `deploy/redeploy.sh`, `deploy/user-data.sh` | 컨테이너 환경변수 추가 |

---

### Task 1: 저장소 모듈 + 발표 자료 API

**Files:**
- Create: `storage.js`
- Modify: `server.js` (openDb, createServer 시그니처, 라우트 추가, 에러 핸들러)
- Create: `test/slides.test.js`
- Modify: `package.json` (의존성 `@aws-sdk/client-s3`)

**Interfaces:**
- Produces: `createServer(dbFile, { storage } = {})`; `GET /api/rooms/:code` → `{ code, title, slideCount, currentPage, slidesVersion }` (`slideCount`·`slidesVersion`은 자료가 없으면 `null`); `PUT /api/rooms/:code/slides?pages=N` (헤더 `X-Host-Key`, `Content-Type: application/pdf`) → `{ slideCount, currentPage, slidesVersion }`; `GET /api/rooms/:code/slides.pdf`; `POST /api/rooms/:code/page` `{ page }` → `{ page }`; 소켓 이벤트 `slides:ready` `{ slideCount, currentPage, slidesVersion }`, `page` `{ page }`.

- [ ] **Step 1: 의존성 설치**

Run: `npm i @aws-sdk/client-s3`
Expected: `package.json` dependencies에 `@aws-sdk/client-s3` 추가

- [ ] **Step 2: 실패하는 테스트 작성** — `test/slides.test.js`

```js
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { io: ioClient } = require('socket.io-client');
const { createServer } = require('../server');
const { createDiskStorage } = require('../storage');

let server, base, tmp;
const PDF = Buffer.from('%PDF-1.4\n% QuietHand test\n');

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qh-slides-'));
  server = createServer(':memory:', { storage: createDiskStorage(tmp) });
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => { server.io.close(); server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const json = (r) => r.json();
const makeRoom = () => fetch(`${base}/api/rooms`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '발표' }),
}).then(json);
const upload = (code, key, body = PDF, pages = 12, type = 'application/pdf') =>
  fetch(`${base}/api/rooms/${code}/slides?pages=${pages}`, {
    method: 'PUT', headers: { 'Content-Type': type, 'X-Host-Key': key }, body,
  });
const setPage = (code, key, page) => fetch(`${base}/api/rooms/${code}/page`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Host-Key': key }, body: JSON.stringify({ page }),
});

test('자료가 없는 방은 slideCount가 null', async () => {
  const { code } = await makeRoom();
  const info = await (await fetch(`${base}/api/rooms/${code}`)).json();
  assert.equal(info.slideCount, null);
  assert.equal(info.currentPage, 1);
  assert.equal((await fetch(`${base}/api/rooms/${code}/slides.pdf`)).status, 404);
});

test('발표자만 PDF를 올릴 수 있고, 올린 파일을 내려받을 수 있다', async () => {
  const { code, hostKey } = await makeRoom();
  assert.equal((await upload(code, 'wrong')).status, 403);
  const res = await upload(code, hostKey);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.slideCount, 12);
  assert.equal(body.currentPage, 1);
  const pdf = await fetch(`${base}/api/rooms/${code}/slides.pdf`);
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-type'), /application\/pdf/);
  assert.deepEqual(Buffer.from(await pdf.arrayBuffer()), PDF);
});

test('PDF가 아니거나 쪽수가 잘못되면 400, 30MB 초과는 413', async () => {
  const { code, hostKey } = await makeRoom();
  assert.equal((await upload(code, hostKey, Buffer.from('hello'))).status, 400);
  assert.equal((await upload(code, hostKey, PDF, 0)).status, 400);
  assert.equal((await upload(code, hostKey, PDF, 501)).status, 400);
  const big = Buffer.concat([PDF, Buffer.alloc(31 * 1024 * 1024)]);
  assert.equal((await upload(code, hostKey, big)).status, 413);
});

test('페이지 이동은 발표자만, 범위 안에서만 되고 늦게 들어온 사람도 현재 페이지를 안다', async () => {
  const { code, hostKey } = await makeRoom();
  assert.equal((await setPage(code, hostKey, 2)).status, 409); // 자료 없음
  await upload(code, hostKey);
  assert.equal((await setPage(code, 'wrong', 2)).status, 403);
  assert.equal((await setPage(code, hostKey, 13)).status, 400);
  assert.equal((await setPage(code, hostKey, 0)).status, 400);
  assert.equal((await setPage(code, hostKey, 5)).status, 200);
  const info = await (await fetch(`${base}/api/rooms/${code}`)).json();
  assert.equal(info.currentPage, 5);
});

test('다시 올리면 버전이 바뀌고 현재 페이지는 1로 돌아간다', async () => {
  const { code, hostKey } = await makeRoom();
  const first = await (await upload(code, hostKey)).json();
  await setPage(code, hostKey, 9);
  await new Promise((r) => setTimeout(r, 5));
  const second = await (await upload(code, hostKey, PDF, 4)).json();
  assert.notEqual(second.slidesVersion, first.slidesVersion);
  assert.equal(second.slideCount, 4);
  assert.equal(second.currentPage, 1);
});

test('페이지 이동과 자료 업로드가 같은 방 소켓으로 전달된다', async () => {
  const { code, hostKey } = await makeRoom();
  const sock = ioClient(base, { transports: ['websocket'] });
  await new Promise((r) => sock.on('connect', r));
  sock.emit('join', code);
  await new Promise((r) => setTimeout(r, 100));
  const ready = new Promise((r) => sock.on('slides:ready', r));
  await upload(code, hostKey);
  assert.equal((await ready).slideCount, 12);
  const moved = new Promise((r) => sock.on('page', r));
  await setPage(code, hostKey, 3);
  assert.deepEqual(await moved, { page: 3 });
  sock.close();
});
```

- [ ] **Step 3: 테스트가 실패하는지 확인**

Run: `node --test test/slides.test.js`
Expected: FAIL — `Cannot find module '../storage'`

- [ ] **Step 4: `storage.js` 작성**

```js
const fs = require('node:fs');
const path = require('node:path');

// 발표 자료 저장소. put(key, buffer), get(key) → Readable | null
function createDiskStorage(dir) {
  const fileOf = (key) => path.join(dir, ...key.split('/'));
  return {
    async put(key, buffer) {
      fs.mkdirSync(path.dirname(fileOf(key)), { recursive: true });
      await fs.promises.writeFile(fileOf(key), buffer);
    },
    async get(key) {
      return fs.existsSync(fileOf(key)) ? fs.createReadStream(fileOf(key)) : null;
    },
  };
}

function createS3Storage(bucket, region) {
  const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
  const s3 = new S3Client({ region });
  return {
    async put(key, buffer) {
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: 'application/pdf' }));
    },
    async get(key) {
      try {
        return (await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))).Body;
      } catch (err) {
        if (err.name === 'NoSuchKey') return null;
        throw err;
      }
    },
  };
}

function createStorageFromEnv(env = process.env) {
  return env.SLIDES_BUCKET
    ? createS3Storage(env.SLIDES_BUCKET, env.AWS_REGION || 'ap-northeast-2')
    : createDiskStorage(path.join(__dirname, 'data', 'slides'));
}

module.exports = { createDiskStorage, createS3Storage, createStorageFromEnv };
```

- [ ] **Step 5: `server.js` 수정**

5-1. 맨 위 require에 추가:
```js
const { pipeline } = require('node:stream/promises');
const { createStorageFromEnv } = require('./storage');
```
그리고 상수 추가:
```js
const MAX_PDF = '30mb';
const MAX_PAGES = 500;
```

5-2. `openDb`의 `return db;` 바로 앞에 컬럼 추가(기존 DB 호환):
```js
  const addColumn = (table, column, def) => {
    const has = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
    if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
  };
  addColumn('rooms', 'slide_count', 'INTEGER');
  addColumn('rooms', 'current_page', 'INTEGER NOT NULL DEFAULT 1');
  addColumn('rooms', 'slides_version', 'INTEGER');
  addColumn('questions', 'slide', 'INTEGER');
```

5-3. 시그니처와 저장소:
```js
function createServer(dbFile = path.join(__dirname, 'data', 'quiethand.db'), { storage = createStorageFromEnv() } = {}) {
```

5-4. 방 정보 응답을 함수로 만들고 `GET /api/rooms/:code`에서 사용:
```js
  const roomInfo = (room) => ({
    code: room.code,
    title: room.title,
    slideCount: room.slide_count ?? null,
    currentPage: room.current_page,
    slidesVersion: room.slides_version ?? null,
  });
```
```js
  app.get('/api/rooms/:code', (req, res) => {
    const room = getRoom(req.params.code);
    if (!room) return res.status(404).json({ error: '없는 방 코드입니다.' });
    res.json(roomInfo(room));
  });
```

5-5. `app.get('/api/rooms/:code/questions'...` 앞에 발표 자료 라우트 추가:
```js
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
    const page = Number(req.body?.page);
    if (!Number.isInteger(page) || page < 1 || page > room.slide_count) {
      return res.status(400).json({ error: '없는 페이지입니다.' });
    }
    db.prepare('UPDATE rooms SET current_page = ? WHERE code = ?').run(page, room.code);
    io.to(room.code).emit('page', { page });
    res.json({ page });
  });
```
캐시는 URL에 `?v=<slidesVersion>`을 붙여 무효화한다(Task 3·4).

5-6. `io.on('connection'...` 앞에 업로드 용량 초과를 JSON으로 바꾸는 에러 핸들러:
```js
  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: '파일은 30MB까지 올릴 수 있어요.' });
    next(err);
  });
```

- [ ] **Step 6: 테스트 통과 확인**

Run: `npm test`
Expected: PASS — 기존 9개 + 새 6개 = 15개 통과

- [ ] **Step 7: 커밋**

```bash
git add storage.js server.js test/slides.test.js package.json package-lock.json
git commit -m "✨ feat: 발표 자료 업로드·열람·페이지 이동 API (S3/디스크 저장소)"
```

---

### Task 2: 질문에 페이지 첨부

**Files:**
- Modify: `server.js` (`toQuestion`, 질문 등록 라우트)
- Modify: `test/slides.test.js`

**Interfaces:**
- Consumes: Task 1의 `rooms.slide_count`, `questions.slide` 컬럼
- Produces: 질문 객체에 `slide: number | null`; `POST /api/rooms/:code/questions` 본문에 선택 필드 `slide`

- [ ] **Step 1: 실패하는 테스트 추가** — `test/slides.test.js` 끝에

```js
const ask = (code, body) => fetch(`${base}/api/rooms/${code}/questions`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ voterId: crypto.randomUUID(), ...body }),
});

test('질문에 보고 있던 페이지가 붙고, 범위를 벗어나면 400', async () => {
  const { code, hostKey } = await makeRoom();
  await upload(code, hostKey);
  const q = await (await ask(code, { text: '여기 수치 출처는?', slide: 5 })).json();
  assert.equal(q.slide, 5);
  assert.equal((await ask(code, { text: '범위 밖', slide: 13 })).status, 400);
  const list = await (await fetch(`${base}/api/rooms/${code}/questions`)).json();
  assert.equal(list[0].slide, 5);
});

test('자료가 없는 방에서는 slide를 무시하고 null로 저장', async () => {
  const { code } = await makeRoom();
  const q = await (await ask(code, { text: '일반 질문', slide: 3 })).json();
  assert.equal(q.slide, null);
});
```

- [ ] **Step 2: 실패 확인**

Run: `node --test test/slides.test.js`
Expected: FAIL — `q.slide`가 `undefined`

- [ ] **Step 3: 구현**

`toQuestion`에 필드 추가:
```js
const toQuestion = (row, likedByMe = false) => ({
  id: row.id,
  text: row.text,
  likes: row.likes,
  answered: !!row.answered,
  slide: row.slide ?? null,
  createdAt: row.created_at,
  likedByMe,
});
```
질문 등록 라우트에서 길이 검사 다음, 쿨다운 검사 앞에:
```js
    let slide = null;
    if (room.slide_count && req.body?.slide != null) {
      slide = Number(req.body.slide);
      if (!Number.isInteger(slide) || slide < 1 || slide > room.slide_count) {
        return res.status(400).json({ error: '없는 페이지입니다.' });
      }
    }
```
INSERT를 바꾼다:
```js
    const { lastInsertRowid } = db.prepare('INSERT INTO questions (room_code, text, slide, created_at) VALUES (?, ?, ?, ?)')
      .run(room.code, text, slide, now);
```

- [ ] **Step 4: 통과 확인**

Run: `npm test`
Expected: PASS — 17개

- [ ] **Step 5: 커밋**

```bash
git add server.js test/slides.test.js
git commit -m "✨ feat: 질문에 페이지 번호 첨부"
```

---

### Task 3: PDF 뷰어 + 발표자 화면

**Files:**
- Create: `public/slides.js`
- Modify: `public/board.js` (정렬 모드 `page`, `currentPage` 옵션)
- Modify: `public/host.html`
- Modify: `public/style.css`

**Interfaces:**
- Consumes: Task 1 API·소켓 이벤트, Task 2의 `q.slide`
- Produces: `window.QHSlides = { loadLib(), countPages(file) → Promise<number>, createViewer(canvas) → { load(url) → Promise<number>, show(n) → Promise<void>, pages } }`; `QH.createBoard({ ..., currentPage: () => number })` — 정렬 모드 `'page'`이면 `q.slide === currentPage()`인 질문만 추천순으로 보여줌

- [ ] **Step 1: `public/slides.js` 작성**

```js
// PDF.js로 발표 자료를 canvas에 그린다
(function () {
  const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  let libPromise;

  function loadLib() {
    if (!libPromise) {
      libPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = PDFJS + 'pdf.min.js';
        script.onload = () => {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
          resolve(window.pdfjsLib);
        };
        script.onerror = () => { libPromise = null; reject(new Error('PDF 뷰어를 불러오지 못했어요.')); };
        document.head.appendChild(script);
      });
    }
    return libPromise;
  }

  async function countPages(file) {
    const lib = await loadLib();
    const doc = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = doc.numPages;
    doc.destroy();
    return pages;
  }

  function createViewer(canvas) {
    let doc = null;
    let task = null;
    let wanted = 0;

    async function load(url) {
      const lib = await loadLib();
      if (doc) doc.destroy();
      doc = await lib.getDocument(url).promise;
      return doc.numPages;
    }

    async function show(n) {
      if (!doc) return;
      wanted = n;
      const page = await doc.getPage(n);
      if (wanted !== n) return; // 그 사이 다른 페이지로 넘어감
      if (task) task.cancel();
      const box = canvas.parentElement.getBoundingClientRect();
      const base = page.getViewport({ scale: 1 });
      const fit = Math.min(box.width / base.width, (box.height || Infinity) / base.height);
      const viewport = page.getViewport({ scale: fit * (window.devicePixelRatio || 1) });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      task = page.render({ canvasContext: canvas.getContext('2d'), viewport });
      try {
        await task.promise;
      } catch (err) {
        if (err && err.name !== 'RenderingCancelledException') throw err;
      }
    }

    return { load, show, get pages() { return doc ? doc.numPages : 0; } };
  }

  window.QHSlides = { loadLib, countPages, createViewer };
})();
```

- [ ] **Step 2: `public/board.js` — 정렬 모드 `page`**

`createBoard` 인자에 `currentPage` 추가:
```js
  function createBoard({ code, listEl, countEl, liveEl, sortEl, renderItem, onPresence, onRender, currentPage }) {
```
저장된 정렬 모드가 이 화면에 없는 버튼이면 최신순으로:
```js
    let mode = localStorage.getItem('qh-sort') || 'new';
    if (!sortEl.querySelector(`[data-sort="${mode}"]`)) mode = 'new';
```
`render()`의 `const items = sortQuestions(...)` 줄을 바꾼다:
```js
      const all = [...state.values()];
      const items = mode === 'page'
        ? sortQuestions(all.filter((q) => q.slide === (currentPage ? currentPage() : 0)), 'top')
        : sortQuestions(all, mode);
```
빈 목록 문구를 모드에 맞게:
```js
      if (!items.length) {
        listEl.innerHTML = mode === 'page'
          ? '<li class="empty">이 페이지에 대한 질문이 아직 없어요.</li>'
          : '<li class="empty">아직 질문이 없어요.<br>첫 질문을 남겨 보세요 🙋</li>';
      }
```
`onRender`에는 필터 전 전체 목록을 넘긴다(요약 타일이 전체 기준이어야 함): `onRender && onRender(sortQuestions(all, 'new'));`
반환 객체에 `setMode`를 추가하지 않는다 — 버튼 클릭으로만 바뀐다. 이미 있는 `render`를 페이지가 바뀔 때 호출한다.

- [ ] **Step 3: `public/host.html` — 마크업**

`<h1 class="room-title" id="title">` 다음, `.stats` 앞에 추가:
```html
      <section class="upload" id="upload" hidden>
        <div>
          <strong>발표 자료(PDF)를 올려 보세요</strong>
          <p>넘기는 페이지가 청중 화면에도 그대로 따라가고, 질문에 페이지가 붙어요.</p>
        </div>
        <label class="btn">
          PDF 올리기
          <input type="file" id="pdf" accept="application/pdf" hidden>
        </label>
        <p class="error" id="upload-msg"></p>
      </section>

      <section class="stage" id="stage" hidden>
        <div class="stage-canvas"><canvas id="slide"></canvas></div>
        <div class="stage-bar">
          <button class="nav" id="prev" aria-label="이전 페이지">‹</button>
          <span class="page-no"><b id="page-now">1</b> / <span id="page-total">1</span></span>
          <button class="nav" id="next" aria-label="다음 페이지">›</button>
          <span class="stage-spacer"></span>
          <button class="mini" id="replace">자료 바꾸기</button>
          <button class="mini" id="fullscreen">전체 화면</button>
        </div>
      </section>
```
정렬 칩에 "현재 페이지" 버튼(자료가 있을 때만 보임):
```html
          <button data-sort="page" aria-pressed="false" id="sort-page" hidden>현재 페이지</button>
```
`<script src="/board.js"></script>` 앞에 `<script src="/slides.js"></script>` 추가.

- [ ] **Step 4: `public/host.html` — 질문 카드에 페이지 칩**

`renderItem`의 meta 줄을 바꾼다:
```js
      li.innerHTML = `<div class="body"><p class="text"></p><div class="meta">${q.slide ? `<span class="page-chip">p.${q.slide}</span>` : ''}<span>${QH.timeAgo(q.createdAt)}</span>
        ${q.answered ? '<span class="badge">답변 완료</span>' : ''}</div>
```
(나머지 줄은 그대로)

- [ ] **Step 5: `public/host.html` — 발표 자료 로직**

`QH.api(\`/api/rooms/${code}\`).then(async (room) => {` 블록 안, `const board = QH.createBoard({` 호출에 `currentPage: () => slides.page,`를 추가하고, 블록 끝(`if (hostKey) {...}` 다음)에 `setupSlides(room, board);`를 호출한다. 스크립트에 다음 함수와 상태를 추가한다:

```js
    const slides = { page: 1, total: 0, version: null, viewer: null };

    function setupSlides(room, board) {
      if (!hostKey) return;
      slides.viewer = QHSlides.createViewer($('slide'));
      applyRoom(room, board);

      $('pdf').addEventListener('change', async (e) => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        $('upload-msg').textContent = '쪽수를 세는 중…';
        try {
          if (file.size > 30 * 1024 * 1024) throw new Error('파일은 30MB까지 올릴 수 있어요.');
          const pages = await QHSlides.countPages(file);
          $('upload-msg').textContent = `${pages}쪽 올리는 중…`;
          const res = await fetch(`/api/rooms/${code}/slides?pages=${pages}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/pdf', 'X-Host-Key': hostKey }, body: file,
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || '업로드에 실패했어요.');
          $('upload-msg').textContent = '';
          applyRoom({ slideCount: data.slideCount, currentPage: data.currentPage, slidesVersion: data.slidesVersion }, board);
        } catch (err) {
          $('upload-msg').textContent = err.message;
          $('upload').hidden = false;
        }
      });

      $('prev').addEventListener('click', () => goTo(slides.page - 1));
      $('next').addEventListener('click', () => goTo(slides.page + 1));
      $('replace').addEventListener('click', () => $('pdf').click());
      $('fullscreen').addEventListener('click', () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else $('stage').requestFullscreen();
      });
      document.addEventListener('fullscreenchange', () => slides.viewer.show(slides.page));
      let resizeTimer;
      window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => slides.total && slides.viewer.show(slides.page), 150);
      });
      document.addEventListener('keydown', (e) => {
        if (!slides.total || e.target.closest('input, textarea, [contenteditable]')) return;
        if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); goTo(slides.page + 1); }
        if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); goTo(slides.page - 1); }
      });

      board.socket.on('page', ({ page }) => showPage(page, board));
      board.socket.on('slides:ready', (data) => applyRoom(data, board));
      board.socket.on('connect', () => QH.api(`/api/rooms/${code}`).then((r) => applyRoom(r, board)));
    }

    async function applyRoom(room, board) {
      const has = !!room.slideCount;
      $('upload').hidden = has;
      $('stage').hidden = !has;
      $('sort-page').hidden = !has;
      if (!has) return;
      if (room.slidesVersion !== slides.version) {
        slides.version = room.slidesVersion;
        try {
          slides.total = await slides.viewer.load(`/api/rooms/${code}/slides.pdf?v=${room.slidesVersion}`);
        } catch (err) {
          $('upload-msg').textContent = err.message;
          return;
        }
        $('page-total').textContent = slides.total;
      }
      showPage(room.currentPage, board);
    }

    function showPage(page, board) {
      slides.page = page;
      $('page-now').textContent = page;
      $('prev').disabled = page <= 1;
      $('next').disabled = page >= slides.total;
      slides.viewer.show(page);
      board.render();
    }

    let pageBoard;
    function goTo(page) {
      if (page < 1 || page > slides.total || page === slides.page) return;
      showPage(page, pageBoard);
      QH.api(`/api/rooms/${code}/page`, { method: 'POST', body: { page }, hostKey }).catch((e) => alertNote(e.message));
    }
```
`setupSlides` 첫 줄에 `pageBoard = board;`를 넣어 `goTo`가 같은 보드를 쓰게 한다.

- [ ] **Step 6: `public/style.css` — 스타일 추가 (파일 끝)**

```css
/* 발표 자료 */
.upload { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; background: var(--card); border: 1.5px dashed var(--line);
  border-radius: var(--radius); padding: 18px 20px; margin-top: 22px; }
.upload div { flex: 1; min-width: 220px; }
.upload strong { font-size: 16px; }
.upload p { color: var(--muted); font-size: 13px; margin: 4px 0 0; }
.upload .error { flex-basis: 100%; margin: 0; }
.stage { margin-top: 22px; background: var(--card); border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; }
.stage-canvas { background: #111318; aspect-ratio: 16 / 9; display: grid; place-items: center; }
.stage-canvas canvas { max-width: 100%; max-height: 100%; width: auto; height: auto; display: block; }
.stage-bar { display: flex; align-items: center; gap: 10px; padding: 10px 14px; }
.stage-spacer { flex: 1; }
.nav { width: 38px; height: 38px; border-radius: 50%; border: 1px solid var(--line); background: var(--card); font-size: 20px; cursor: pointer; }
.nav:disabled { opacity: .35; cursor: default; }
.page-no { font-size: 14px; color: var(--muted); }
.page-no b { color: var(--ink); }
.stage:fullscreen { display: flex; flex-direction: column; background: #000; border: 0; border-radius: 0; }
.stage:fullscreen .stage-canvas { flex: 1; aspect-ratio: auto; background: #000; }
.stage:fullscreen .stage-bar { background: #111318; color: #fff; }
.page-chip { font-size: 12px; font-weight: 800; color: var(--ink); background: var(--card-2); border: 1px solid var(--line);
  border-radius: 6px; padding: 1px 7px; }
button.page-chip { cursor: pointer; }
```

- [ ] **Step 7: 테스트와 브라우저 확인**

Run: `npm test` → Expected: 17개 통과
로컬 서버(`node server.js`)를 띄우고 Chrome에서:
1. 홈에서 방 만들기 → 발표자 화면에 "PDF 올리기" 카드가 보인다.
2. 아무 PDF(예: `C:\cloud-computing\docker-hw\Docker과제_진성원.pdf`, 2쪽)를 올리면 1쪽이 크게 보이고 `1 / 2`.
3. → 키로 2쪽, ← 키로 1쪽. 페이지 끝에서 버튼이 비활성화된다.
4. (Review Focus 5) 다른 입력칸에 포커스를 둔 채 ←/→를 눌러도 페이지가 바뀌지 않는다 — 브라우저 주소창이 아닌 페이지 안 입력칸이 없으면 `document.activeElement`에 임시 `<input>`을 콘솔로 만들어 확인.
5. [전체 화면] → 슬라이드가 화면에 맞게 다시 그려지고 ESC로 돌아온다.
6. "현재 페이지" 칩이 보이고 누르면 현재 페이지 질문만 보인다.

- [ ] **Step 8: 커밋**

```bash
git add public/slides.js public/board.js public/host.html public/style.css
git commit -m "✨ feat: 발표자 화면에서 PDF 발표 자료 올리기·넘기기·전체 화면"
```

---

### Task 4: 청중 화면 — 따라가기와 페이지 질문

**Files:**
- Modify: `public/room.html`
- Modify: `public/style.css`

**Interfaces:**
- Consumes: `QHSlides.createViewer`, `GET /api/rooms/:code`의 `slideCount/currentPage/slidesVersion`, 소켓 `page`·`slides:ready`, 질문 등록의 `slide`, Task 3의 `.stage`·`.page-chip` 스타일

- [ ] **Step 1: 마크업** — `room.html`의 `.room-head` 다음에:

```html
    <section class="stage viewer" id="stage" hidden>
      <div class="stage-canvas"><canvas id="slide"></canvas></div>
      <div class="stage-bar">
        <button class="nav" id="prev" aria-label="이전 페이지">‹</button>
        <span class="page-no"><b id="page-now">1</b> / <span id="page-total">1</span></span>
        <button class="nav" id="next" aria-label="다음 페이지">›</button>
        <span class="stage-spacer"></span>
        <button class="follow" id="follow" hidden>발표자 따라가기</button>
        <span class="live-page" id="live-page">발표자와 함께 보는 중</span>
      </div>
    </section>
```
입력창 폼 위(`<form id="ask">` 바로 앞, `.composer` 안)에:
```html
    <div class="ask-page" id="ask-page" hidden>📄 <b id="ask-page-no">p.1</b>에 대해 질문해요</div>
```
`<script src="/board.js"></script>` 앞에 `<script src="/slides.js"></script>`.

- [ ] **Step 2: 질문 카드 페이지 칩** — `renderItem`의 meta 줄:

```js
      li.innerHTML = `<div class="body"><p class="text"></p><div class="meta">${q.slide ? `<button class="page-chip" data-page="${q.slide}">p.${q.slide}</button>` : ''}<span>${QH.timeAgo(q.createdAt)}</span>
        ${q.answered ? '<span class="badge">답변 완료</span>' : ''}</div></div>
```
`renderItem` 안, like 리스너 등록 다음에:
```js
      li.querySelector('.page-chip')?.addEventListener('click', () => {
        viewPage(q.slide, false);
        $('stage').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
```

- [ ] **Step 3: 따라가기 로직** — 스크립트에 추가:

```js
    const slides = { live: 1, view: 1, total: 0, version: null, follow: true, viewer: null };

    async function applyRoom(room) {
      if (!room.slideCount) return;
      $('stage').hidden = false;
      $('ask-page').hidden = false;
      if (!slides.viewer) slides.viewer = QHSlides.createViewer($('slide'));
      if (room.slidesVersion !== slides.version) {
        slides.version = room.slidesVersion;
        slides.follow = true;
        try {
          slides.total = await slides.viewer.load(`/api/rooms/${code}/slides.pdf?v=${room.slidesVersion}`);
        } catch (err) {
          toast(err.message);
          return;
        }
        $('page-total').textContent = slides.total;
      }
      slides.live = room.currentPage;
      if (slides.follow) viewPage(slides.live, true);
      updateFollow();
    }

    function viewPage(page, follow) {
      if (!slides.total || page < 1 || page > slides.total) return;
      slides.view = page;
      slides.follow = follow;
      $('page-now').textContent = page;
      $('ask-page-no').textContent = `p.${page}`;
      $('prev').disabled = page <= 1;
      $('next').disabled = page >= slides.total;
      slides.viewer.show(page);
      updateFollow();
    }

    function updateFollow() {
      const off = !slides.follow && slides.view !== slides.live;
      $('follow').hidden = !off;
      $('follow').textContent = `발표자 따라가기 · p.${slides.live}`;
      $('live-page').hidden = off;
    }

    $('prev').addEventListener('click', () => viewPage(slides.view - 1, false));
    $('next').addEventListener('click', () => viewPage(slides.view + 1, false));
    $('follow').addEventListener('click', () => viewPage(slides.live, true));
    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => slides.total && slides.viewer.show(slides.view), 150);
    });
```
방 정보를 받은 뒤(`QH.api(\`/api/rooms/${code}\`).then((room) => {` 블록 안, `board = QH.createBoard(...)` 다음):
```js
      applyRoom(room);
      board.socket.on('page', ({ page }) => {
        slides.live = page;
        if (slides.follow) viewPage(page, true); else updateFollow();
      });
      board.socket.on('slides:ready', (data) => { slides.follow = true; applyRoom(data); });
      board.socket.on('connect', () => QH.api(`/api/rooms/${code}`).then(applyRoom));
```
질문 전송 본문에 페이지 추가:
```js
        await QH.api(`/api/rooms/${code}/questions`, {
          method: 'POST',
          body: { text: text.value, voterId: QH.voterId(), slide: slides.total ? slides.view : undefined },
        });
```

- [ ] **Step 4: 스타일 추가 (파일 끝)**

```css
.viewer { margin-top: 18px; }
.viewer .stage-canvas { aspect-ratio: 4 / 3; }
.follow { border: 0; border-radius: 999px; background: var(--btn); color: var(--btn-ink); font-weight: 700; font-size: 13px; padding: 7px 12px; cursor: pointer; }
.live-page { font-size: 12px; color: var(--muted); font-weight: 600; }
.ask-page { max-width: 720px; margin: 0 auto 8px; font-size: 13px; color: var(--sub); padding: 0 6px; }
.ask-page b { color: var(--ink); }
@media (max-width: 480px) { .live-page { display: none; } }
```

- [ ] **Step 5: 브라우저 확인**

로컬 서버에서 발표자 탭과 청중 탭을 띄우고:
1. 발표자가 PDF를 올리면 청중 탭에도 1쪽이 바로 뜬다(새로 고침 없이).
2. 발표자가 → 를 누르면 청중 탭이 1초 안에 같은 페이지로 넘어간다.
3. 청중이 ‹ 로 이전 페이지를 보면 [발표자 따라가기 · p.N]이 나타나고, 발표자가 넘겨도 청중 화면은 그대로다. 버튼을 누르면 현재 페이지로 돌아온다.
4. 청중이 3쪽을 보며 질문을 보내면 양쪽 카드에 `p.3` 칩이 붙고, 청중이 칩을 누르면 3쪽으로 이동한다.
5. (Review Focus 3) 발표자가 4쪽일 때 청중 탭을 새로 고치면 4쪽부터 보인다.
6. 발표자가 "현재 페이지" 칩을 누르면 그 페이지 질문만 보인다.
7. 자료가 없는 방은 청중 화면이 이전과 같다.

- [ ] **Step 6: 커밋**

```bash
git add public/room.html public/style.css
git commit -m "✨ feat: 청중 화면에서 발표 자료 따라가기·페이지별 질문"
```

---

### Task 5: S3·IAM 설정과 배포

**Files:**
- Modify: `deploy/redeploy.sh`, `deploy/user-data.sh`
- Modify: `README.md`, `WORKLOG.md`

- [ ] **Step 1: 배포 스크립트에 환경변수** — 두 파일의 `docker run` 줄을 바꾼다:

```bash
docker run -d --name quiethand --restart always \
  -p 80:3000 -v /opt/quiethand-data:/data \
  -e SLIDES_BUCKET=quiethand-slides-seongwon -e AWS_REGION=ap-northeast-2 \
  $REPO:latest
```

- [ ] **Step 2: README에 구조 반영** — 구조 표에 `storage.js`(발표 자료 저장소: S3/디스크), `public/slides.js`(PDF.js 뷰어) 행을 추가하고 AWS 배포 문단 끝에 "발표 자료는 비공개 S3 버킷 `quiethand-slides-seongwon`에 저장하며, EC2 역할에 이 버킷의 읽기·쓰기 권한만 부여했다."를 추가.

- [ ] **Step 3: 커밋·푸시**

```bash
git add deploy README.md
git commit -m "✨ feat: 배포 스크립트에 S3 버킷 환경변수 추가"
git push
```

- [ ] **Step 4: (사용자 확인 후) S3 버킷 생성** — S3 콘솔 → 버킷 만들기: 이름 `quiethand-slides-seongwon`, 리전 아시아 태평양(서울), 객체 소유권 "ACL 비활성화됨", **모든 퍼블릭 액세스 차단 체크 유지**, 나머지 기본값.

- [ ] **Step 5: (사용자 확인 후) IAM 인라인 정책** — IAM → 역할 → `EC2-ECR-Seongwon` → 권한 추가 → 인라인 정책 생성 → JSON:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["s3:PutObject", "s3:GetObject"],
    "Resource": "arn:aws:s3:::quiethand-slides-seongwon/rooms/*"
  }]
}
```
정책 이름 `QuietHandSlidesS3`.

- [ ] **Step 6: 재배포** — EC2 Instance Connect로 `quiethand-server` 접속 후 `sudo bash /opt/quiethand/deploy/redeploy.sh`.

- [ ] **Step 7: 배포 확인 (Review Focus 1)**

로컬에서 실제 서버로 업로드:
```bash
node -e "
const B='http://54.117.152.229';const fs=require('fs');
(async()=>{const r=await (await fetch(B+'/api/rooms',{method:'POST',headers:{'Content-Type':'application/json'},body:'{\"title\":\"S3 점검\"}'})).json();
const up=await fetch(B+'/api/rooms/'+r.code+'/slides?pages=2',{method:'PUT',headers:{'Content-Type':'application/pdf','X-Host-Key':r.hostKey},body:fs.readFileSync('C:/cloud-computing/docker-hw/Docker_homework_seongwonjin.pdf')});
console.log('upload',up.status,await up.text());
const dl=await fetch(B+'/api/rooms/'+r.code+'/slides.pdf');console.log('download',dl.status,dl.headers.get('content-type'));})()"
```
Expected: `upload 200 …`, `download 200 application/pdf`.
`upload 502`이면 컨테이너가 역할 자격 증명을 못 받는 것: EC2 → 인스턴스 → `quiethand-server` → 작업 → 인스턴스 설정 → 인스턴스 메타데이터 옵션 수정 → **응답 홉 제한 2** (사용자 확인 후) → 다시 업로드 확인.
S3 콘솔에서 `rooms/<코드>/slides.pdf` 객체가 생겼는지 확인.

- [ ] **Step 8: 실기기 확인** — 노트북에서 방을 만들고 PDF를 올린 뒤 휴대폰으로 QR 입장 → 넘김 동기화, 따라가기 해제/복귀, 페이지 질문을 확인한다.

- [ ] **Step 9: 작업 기록·푸시**

`WORKLOG.md`의 "다음 기능" 섹션을 완료 기록으로 바꾸고(버킷 이름, 정책 이름, hop limit 변경 여부 포함) 커밋:
```bash
git add WORKLOG.md
git commit -m "📝 doc: 작업 기록 갱신 (발표 자료 공유 배포)"
git push
```
