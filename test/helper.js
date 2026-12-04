// 테스트용 서버: 메모리 Postgres(PGlite) + 가짜 Blob 업로드
const { createApp } = require('../app');
const { createPgliteDb, migrate } = require('../db');

async function startServer() {
  const db = await migrate(await createPgliteDb());
  const blobCalls = [];
  const blob = {
    // 실제 handleUpload처럼 onBeforeGenerateToken을 불러 보고 결과를 돌려준다
    async handleUpload({ body, onBeforeGenerateToken }) {
      const { pathname, clientPayload } = body.payload;
      const opts = await onBeforeGenerateToken(pathname, clientPayload, false);
      blobCalls.push({ pathname, opts });
      return { type: 'blob.generate-client-token', clientToken: 'fake' };
    },
  };
  const sample = { url: 'https://abc123.public.blob.vercel-storage.com/samples/sample.pdf', pages: 6 };
  const server = createApp({ db, blob, sample }).listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://localhost:${server.address().port}`;
  return { base, blobCalls, sample, close: async () => { server.close(); await db.close(); } };
}

module.exports = { startServer };
