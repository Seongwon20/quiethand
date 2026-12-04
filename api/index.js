// Vercel 함수 진입점: /api/* 요청을 모두 받는다 (vercel.json rewrites)
const { createApp } = require('../app');
const { createNeonDb, migrate } = require('../db');

const ready = migrate(createNeonDb(process.env.DATABASE_URL));
let app;

module.exports = async (req, res) => {
  app ??= createApp({ db: await ready });
  return app(req, res);
};
