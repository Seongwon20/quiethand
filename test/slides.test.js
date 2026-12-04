const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helper');

let srv, base;
const blobUrl = (code) => `https://abc123.public.blob.vercel-storage.com/rooms/${code}/slides-x1y2.pdf`;

before(async () => {
  srv = await startServer();
  base = srv.base;
});
after(() => srv.close());

const json = (r) => r.json();
const makeRoom = () => fetch(`${base}/api/rooms`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '발표' }),
}).then(json);
// 브라우저가 Blob에 올린 뒤 주소와 쪽수를 등록하는 단계
const upload = (code, key, pages = 12, url = blobUrl(code)) =>
  fetch(`${base}/api/rooms/${code}/slides`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Host-Key': key }, body: JSON.stringify({ url, pages }),
  });
const token = (code, clientPayload, pathname = `rooms/${code}/slides.pdf`) =>
  fetch(`${base}/api/rooms/${code}/slides/upload`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'blob.generate-client-token', payload: { pathname, clientPayload } }),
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

test('업로드 토큰은 발표자 키와 방 경로가 맞을 때만, PDF 30MB로 제한해 발급한다', async () => {
  const { code, hostKey } = await makeRoom();
  assert.equal((await token(code, 'wrong')).status, 400);
  assert.equal((await token(code, hostKey, 'rooms/OTHER/slides.pdf')).status, 400);
  assert.equal((await token(code, hostKey)).status, 200);
  const { opts } = srv.blobCalls.at(-1);
  assert.deepEqual(opts.allowedContentTypes, ['application/pdf']);
  assert.equal(opts.maximumSizeInBytes, 30 * 1024 * 1024);
});

test('발표자만 자료를 등록할 수 있고, slides.pdf는 올린 주소로 보낸다', async () => {
  const { code, hostKey } = await makeRoom();
  assert.equal((await upload(code, 'wrong')).status, 403);
  const ok = await (await upload(code, hostKey)).json();
  assert.equal(ok.slideCount, 12);
  assert.equal(ok.slidesUrl, blobUrl(code));
  assert.equal((await (await fetch(`${base}/api/rooms/${code}`)).json()).slidesUrl, blobUrl(code));
  const res = await fetch(`${base}/api/rooms/${code}/slides.pdf`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), blobUrl(code));
});

test('쪽수가 잘못되거나 다른 곳 주소면 400', async () => {
  const { code, hostKey } = await makeRoom();
  assert.equal((await upload(code, hostKey, 0)).status, 400);
  assert.equal((await upload(code, hostKey, 501)).status, 400);
  assert.equal((await upload(code, hostKey, 3, 'https://evil.example.com/rooms/x.pdf')).status, 400);
  assert.equal((await upload(code, hostKey, 3, blobUrl('OTHER'))).status, 400);
  assert.equal((await upload(code, hostKey, 3, 'not a url')).status, 400);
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
  const second = await (await upload(code, hostKey, 4)).json();
  assert.notEqual(second.slidesVersion, first.slidesVersion);
  assert.equal(second.slideCount, 4);
  assert.equal(second.currentPage, 1);
});

test('페이지 이동과 자료 업로드가 방 상태에 반영된다', async () => {
  const { code, hostKey } = await makeRoom();
  const state = () => fetch(`${base}/api/rooms/${code}/state`).then(json);
  const before = (await state()).room;
  await upload(code, hostKey);
  const ready = (await state()).room;
  assert.equal(ready.slideCount, 12);
  assert.notEqual(ready.slidesVersion, before.slidesVersion);
  await setPage(code, hostKey, 3);
  assert.equal((await state()).room.currentPage, 3);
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

test('샘플 자료로 체험하기는 발표자만, 준비된 샘플 주소와 쪽수로 등록된다', async () => {
  const { code, hostKey } = await makeRoom();
  const pick = (key) => fetch(`${base}/api/rooms/${code}/slides/sample`, { method: 'POST', headers: { 'X-Host-Key': key } });
  assert.equal((await pick('wrong')).status, 403);
  const info = await (await pick(hostKey)).json();
  assert.deepEqual([info.slideCount, info.currentPage, info.slidesUrl], [6, 1, srv.sample.url]);
});
