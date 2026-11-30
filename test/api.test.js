const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { io: ioClient } = require('socket.io-client');
const { createServer } = require('../server');

let server, base;

before(async () => {
  server = createServer(':memory:');
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => { server.io.close(); server.close(); });

const post = (path, body, headers = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

async function makeRoom(title = '캡스톤 발표') {
  const res = await post('/api/rooms', { title });
  return res.json();
}

test('방 생성 시 코드와 관리자 키를 돌려준다', async () => {
  const room = await makeRoom();
  assert.match(room.code, /^[A-Z0-9]{5}$/);
  assert.ok(room.hostKey.length >= 16);
  const info = await (await fetch(`${base}/api/rooms/${room.code}`)).json();
  assert.equal(info.title, '캡스톤 발표');
  assert.equal(info.hostKey, undefined);
});

test('없는 방은 404', async () => {
  const res = await fetch(`${base}/api/rooms/ZZZZZ`);
  assert.equal(res.status, 404);
});

test('질문 등록과 빈 질문·긴 질문 거부', async () => {
  const { code } = await makeRoom();
  const ok = await post(`/api/rooms/${code}/questions`, { text: '  배포는 어떻게 했나요?  ', voterId: 'v1' });
  assert.equal(ok.status, 201);
  const q = await ok.json();
  assert.equal(q.text, '배포는 어떻게 했나요?');
  assert.equal(q.likes, 0);

  assert.equal((await post(`/api/rooms/${code}/questions`, { text: '   ', voterId: 'v2' })).status, 400);
  assert.equal((await post(`/api/rooms/${code}/questions`, { text: 'a'.repeat(301), voterId: 'v3' })).status, 400);
});

test('같은 사람이 연달아 질문하면 429', async () => {
  const { code } = await makeRoom();
  assert.equal((await post(`/api/rooms/${code}/questions`, { text: '첫 질문', voterId: 'fast' })).status, 201);
  assert.equal((await post(`/api/rooms/${code}/questions`, { text: '두번째', voterId: 'fast' })).status, 429);
});

test('추천은 한 사람당 한 번, 다시 누르면 취소', async () => {
  const { code } = await makeRoom();
  const q = await (await post(`/api/rooms/${code}/questions`, { text: '질문', voterId: crypto.randomUUID() })).json();
  let r = await (await post(`/api/questions/${q.id}/like`, { voterId: 'b' })).json();
  assert.deepEqual([r.likes, r.liked], [1, true]);
  r = await (await post(`/api/questions/${q.id}/like`, { voterId: 'c' })).json();
  assert.equal(r.likes, 2);
  r = await (await post(`/api/questions/${q.id}/like`, { voterId: 'b' })).json();
  assert.deepEqual([r.likes, r.liked], [1, false]);

  const list = await (await fetch(`${base}/api/rooms/${code}/questions?voterId=c`)).json();
  assert.equal(list[0].likedByMe, true);
});

test('답변 완료·숨기기는 관리자 키가 있어야 한다', async () => {
  const { code, hostKey } = await makeRoom();
  const q = await (await post(`/api/rooms/${code}/questions`, { text: '질문', voterId: crypto.randomUUID() })).json();

  assert.equal((await post(`/api/questions/${q.id}/answered`, { answered: true })).status, 403);
  const ans = await post(`/api/questions/${q.id}/answered`, { answered: true }, { 'X-Host-Key': hostKey });
  assert.equal((await ans.json()).answered, true);

  assert.equal((await post(`/api/questions/${q.id}/hide`, {}, { 'X-Host-Key': 'wrong' })).status, 403);
  assert.equal((await post(`/api/questions/${q.id}/hide`, {}, { 'X-Host-Key': hostKey })).status, 200);
  const list = await (await fetch(`${base}/api/rooms/${code}/questions`)).json();
  assert.equal(list.length, 0);
});

test('숨긴 질문은 발표자만 목록으로 보고 다시 보이게 할 수 있다', async () => {
  const { code, hostKey } = await makeRoom();
  const q = await (await post(`/api/rooms/${code}/questions`, { text: '숨길 질문', voterId: crypto.randomUUID() })).json();
  await post(`/api/questions/${q.id}/like`, { voterId: 'fan' });
  await post(`/api/questions/${q.id}/hide`, {}, { 'X-Host-Key': hostKey });

  assert.equal((await fetch(`${base}/api/rooms/${code}/hidden`)).status, 403);
  const hidden = await (await fetch(`${base}/api/rooms/${code}/hidden`, { headers: { 'X-Host-Key': hostKey } })).json();
  assert.deepEqual(hidden.map((h) => h.text), ['숨길 질문']);

  assert.equal((await post(`/api/questions/${q.id}/unhide`, {})).status, 403);
  const restored = await (await post(`/api/questions/${q.id}/unhide`, {}, { 'X-Host-Key': hostKey })).json();
  assert.equal(restored.likes, 1);
  const list = await (await fetch(`${base}/api/rooms/${code}/questions`)).json();
  assert.equal(list.length, 1);
  const after = await (await fetch(`${base}/api/rooms/${code}/hidden`, { headers: { 'X-Host-Key': hostKey } })).json();
  assert.equal(after.length, 0);
});

test('새 질문과 추천이 같은 방 소켓으로 실시간 전달된다', async () => {
  const { code } = await makeRoom();
  const sock = ioClient(base, { transports: ['websocket'] });
  await new Promise((r) => sock.on('connect', r));
  sock.emit('join', code);
  await new Promise((r) => setTimeout(r, 100));

  const got = new Promise((r) => sock.on('question:new', r));
  const q = await (await post(`/api/rooms/${code}/questions`, { text: '실시간?', voterId: 'rt' })).json();
  assert.equal((await got).id, q.id);

  const upd = new Promise((r) => sock.on('question:update', r));
  await post(`/api/questions/${q.id}/like`, { voterId: 'x' });
  assert.equal((await upd).likes, 1);
  sock.close();
});

test('QR 코드는 SVG로 내려준다', async () => {
  const { code } = await makeRoom();
  const res = await fetch(`${base}/api/rooms/${code}/qr.svg`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /svg/);
});
