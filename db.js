// Postgres 연결. 배포에서는 Neon(HTTP), 테스트에서는 PGlite(메모리)를 쓴다
// query(text, params) → rows 배열
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS rooms (
    code TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    host_key TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    slide_count INTEGER,
    current_page INTEGER NOT NULL DEFAULT 1,
    slides_version BIGINT,
    slides_url TEXT
  );
  CREATE TABLE IF NOT EXISTS questions (
    id SERIAL PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code),
    text TEXT NOT NULL,
    likes INTEGER NOT NULL DEFAULT 0,
    answered BOOLEAN NOT NULL DEFAULT FALSE,
    hidden BOOLEAN NOT NULL DEFAULT FALSE,
    slide INTEGER,
    voter_id TEXT,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS questions_room ON questions(room_code);
  CREATE TABLE IF NOT EXISTS likes (
    question_id INTEGER NOT NULL REFERENCES questions(id),
    voter_id TEXT NOT NULL,
    PRIMARY KEY (question_id, voter_id)
  );
  CREATE TABLE IF NOT EXISTS presence (
    room_code TEXT NOT NULL REFERENCES rooms(code),
    viewer_id TEXT NOT NULL,
    seen_at BIGINT NOT NULL,
    PRIMARY KEY (room_code, viewer_id)
  );
`;

function createNeonDb(url) {
  const { neon } = require('@neondatabase/serverless');
  const sql = neon(url);
  // 연결이 잠깐 끊긴 경우(DB가 깨어나는 중 등)만 한 번 더 시도한다. SQL 오류는 그대로 던진다
  const isNetworkError = (err) => !err.code && /fetch failed|connecting to database/i.test(err.message);
  return {
    async query(text, params = []) {
      try {
        return await sql.query(text, params);
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        await new Promise((r) => setTimeout(r, 300));
        return sql.query(text, params);
      }
    },
  };
}

async function createPgliteDb() {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite();
  return { query: async (text, params = []) => (await pg.query(text, params)).rows, close: () => pg.close() };
}

// 스키마는 콜드 스타트마다 한 번만 확인한다
async function migrate(db) {
  for (const stmt of SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)) await db.query(stmt);
  return db;
}

module.exports = { createNeonDb, createPgliteDb, migrate };
