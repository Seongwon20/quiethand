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
  assert.equal((await setPage(code, hostKey, 14)).status, 400); // 13은 질문 모아보기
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

const ask = (code, body) => fetch(`${base}/api/rooms/${code}/questions`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ voterId: crypto.randomUUID(), ...body }),
});

test('질문에 보고 있던 페이지가 붙고, 범위를 벗어나면 페이지 없이 저장', async () => {
  const { code, hostKey } = await makeRoom();
  await upload(code, hostKey);
  const q = await (await ask(code, { text: '여기 수치 출처는?', slide: 5 })).json();
  assert.equal(q.slide, 5);
  // 청중 화면의 페이지가 잠깐 어긋나도 질문은 잃지 않는다: 범위 밖 페이지는 null로 저장
  const stale = await ask(code, { text: '범위 밖', slide: 13 });
  assert.equal(stale.status, 201);
  assert.strictEqual((await stale.json()).slide, null);
  const list = await (await fetch(`${base}/api/rooms/${code}/questions`)).json();
  assert.equal(list.find((x) => x.id === q.id).slide, 5);
});

test('자료가 없는 방에서는 slide를 무시하고 null로 저장', async () => {
  const { code } = await makeRoom();
  const q = await (await ask(code, { text: '일반 질문', slide: 3 })).json();
  assert.strictEqual(q.slide, null);
});

test('마지막 장 다음(쪽수+1)은 질문 모아보기 페이지로 이동할 수 있다', async () => {
  const { code, hostKey } = await makeRoom();
  await upload(code, hostKey); // 12쪽
  assert.equal((await setPage(code, hostKey, 13)).status, 200);
  assert.equal((await setPage(code, hostKey, 14)).status, 400);
  const info = await (await fetch(`${base}/api/rooms/${code}`)).json();
  assert.equal(info.currentPage, 13);
  // 모아보기 페이지에서 보낸 질문은 일반 질문
  const q = await (await ask(code, { text: '서비스 전체에 대한 질문', slide: 13 })).json();
  assert.strictEqual(q.slide, null);
});
