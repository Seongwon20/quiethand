// 로컬 실행: DATABASE_URL이 있으면 Neon, 없으면 메모리 DB(PGlite)
const path = require('node:path');
const express = require('express');
const { createApp } = require('./app');
const { createNeonDb, createPgliteDb, migrate } = require('./db');

async function main() {
  const db = await migrate(process.env.DATABASE_URL ? createNeonDb(process.env.DATABASE_URL) : await createPgliteDb());
  const app = express();
  const page = (file) => (_, res) => res.sendFile(path.join(__dirname, 'public', file));
  app.get('/r/:code', page('room.html'));
  app.get('/h/:code', page('host.html'));
  app.use(express.static(path.join(__dirname, 'public')));
  app.use(createApp({ db }));
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => console.log(`QuietHand listening on :${port}`));
}

main();
