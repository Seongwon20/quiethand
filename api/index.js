// Vercel 함수 진입점: /api/* 요청을 모두 받는다 (vercel.json rewrites)
const { createApp } = require('../app');
const { createNeonDb, migrate } = require('../db');

let ready = null;
// DB가 막 깨어나는 중이면 첫 연결이 끊길 수 있으므로, 실패하면 다음 요청에서 다시 준비한다
function getApp() {
  ready ??= migrate(createNeonDb(process.env.DATABASE_URL))
    .then((db) => createApp({ db }))
    .catch((err) => { ready = null; throw err; });
  return ready;
}

module.exports = async (req, res) => {
  try {
    (await getApp())(req, res);
  } catch (err) {
    console.error('db not ready', err);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: '서버가 준비 중이에요. 잠시 후 다시 시도해 주세요.' }));
  }
};
