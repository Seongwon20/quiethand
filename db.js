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
  return { query: (text, params = []) => sql.query(text, params) };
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
