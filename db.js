/** 
 * db.js - Database layer for UseKit 
 * - Uses PostgreSQL (pg) when DATABASE_URL is set (Render/production) 
 * - Falls back to a persistent local JSON file when DATABASE_URL is not set 
 * 
 * Both backends expose the same async API used by server.js. 
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, 'data');
const JSON_DB_PATH = path.join(DATA_DIR, 'database.json');

const USE_PG = !!process.env.DATABASE_URL;

let pgPool = null;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function nowISO() {
  return new Date().toISOString();
}

function uid(prefix = '') {
  return prefix + crypto.randomBytes(10).toString('hex');
}

function slugify(str) {
  return String(str || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'tool';
}

/* ----------------------------- JSON DB ----------------------------- */

function emptyJsonDb() {
  return {
    meta: { version: 1, createdAt: nowISO(), starter_seeded: false },
    settings: {},
    users: [],
    tools: [],
    reviews: [],
    user_pins: [],
    review_votes: []
  };
}

function readJsonDb() {
  ensureDataDir();
  if (!fs.existsSync(JSON_DB_PATH)) {
    const fresh = emptyJsonDb();
    fs.writeFileSync(JSON_DB_PATH, JSON.stringify(fresh, null, 2), 'utf8');
    return fresh;
  }
  try {
    const raw = fs.readFileSync(JSON_DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    // ensure collections exist
    parsed.meta = parsed.meta || { version: 1, createdAt: nowISO(), starter_seeded: false };
    parsed.settings = parsed.settings || {};
    parsed.users = parsed.users || [];
    parsed.tools = parsed.tools || [];
    parsed.reviews = parsed.reviews || [];
    parsed.user_pins = parsed.user_pins || [];
    parsed.review_votes = parsed.review_votes || [];
    return parsed;
  } catch (e) {
    console.error('[db] Failed to read JSON DB, recreating:', e.message);
    const fresh = emptyJsonDb();
    fs.writeFileSync(JSON_DB_PATH, JSON.stringify(fresh, null, 2), 'utf8');
    return fresh;
  }
}

function writeJsonDb(db) {
  ensureDataDir();
  const tmp = JSON_DB_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, JSON_DB_PATH);
}

/* ----------------------------- PG DB ----------------------------- */

async function pgQuery(text, params = []) {
  const client = await pgPool.connect();
  try {
    const res = await client.query(text, params);
    return res;
  } finally {
    client.release();
  }
}

async function initPg() {
  const { Pool } = require('pg');
  pgPool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false }
  });
  // Simple connectivity check
  await pgQuery('SELECT 1');
  await pgQuery(`CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  `);
  await pgQuery(`CREATE TABLE IF NOT EXISTS tools (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    description TEXT,
    category TEXT DEFAULT 'Other',
    badge TEXT DEFAULT NULL,
    featured BOOLEAN DEFAULT false,
    is_new BOOLEAN DEFAULT false,
    status TEXT DEFAULT 'active'
  );
  `);
  await pgQuery(`CREATE TABLE IF NOT EXISTS reviews (
    id SERIAL PRIMARY KEY,
    tool_id TEXT REFERENCES tools(id) ON DELETE CASCADE,
    user_id TEXT,
    user_name TEXT,
    rating INTEGER CHECK (rating >= 1 AND rating <= 5),
    comment TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  `);
  await pgQuery(`CREATE TABLE IF NOT EXISTS user_pins (
    user_id TEXT,
    tool_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, tool_id)
  );
  `);
  await pgQuery(`CREATE TABLE IF NOT EXISTS review_votes (
    user_id TEXT,
    review_id INTEGER,
    PRIMARY KEY (user_id, review_id)
  );
  `);
  // Ensure FK cascades exist for older DBs (best-effort; explicit deletes also enforce correctness)
  const cascadeFixes = [
    { table: 'review_votes', constraint: 'review_votes_review_id_fkey', col: 'review_id', ref: 'reviews(id)' },
    { table: 'reviews', constraint: 'reviews_tool_id_fkey', col: 'tool_id', ref: 'tools(id)' },
    { table: 'user_pins', constraint: 'user_pins_tool_id_fkey', col: 'tool_id', ref: 'tools(id)' }
  ];
  for (const f of cascadeFixes) {
    try {
      await pgQuery(`ALTER TABLE ${f.table} DROP CONSTRAINT IF EXISTS ${f.constraint}`);
      await pgQuery(`ALTER TABLE ${f.table} ADD CONSTRAINT ${f.constraint} FOREIGN KEY (${f.col}) REFERENCES ${f.ref} ON DELETE `);
    } catch (e) { /* best-effort */ }
  }
}

/* ----------------------------- API Functions ----------------------------- */

async function getTools(filter = {}) {
  if (USE_PG) {
    const { rows } = await pgQuery(
      `SELECT id, name, slug, description, category, badge, featured, is_new, status, created_at FROM tools WHERE status != 'deleted' ${filter.status ? 'AND status = $1' : ''} ${filter.category ? 'AND category = $2' : ''} ORDER BY created_at DESC LIMIT 50 OFFSET ${filter.offset || 0}`,
      filter.status ? [filter.status] : [filter.category || '']
    );
    return rows;
  }
  const db = readJsonDb();
  let results = db.tools.filter(t => t.status !== 'deleted');
  if (filter.status) results = results.filter(t => t.status === filter.status);
  if (filter.category) results = results.filter(t => t.category === filter.category);
  return results.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
}

async function listTools(filter = {}) {
  if (USE_PG) {
    const { rows } = await pgQuery(
      `SELECT id, name, slug, description, category, badge, featured, is_new, status, created_at FROM tools WHERE status != 'deleted' ${filter.status ? 'AND status = $1' : ''} ${filter.category ? 'AND category = $2' : ''} ORDER BY created_at DESC LIMIT 50 OFFSET ${filter.offset || 0}`,
      filter.status ? [filter.status] : [filter.category || '']
    );
    return rows;
  }
  const db = readJsonDb();
  let results = db.tools.filter(t => t.status !== 'deleted');
  if (filter.status) results = results.filter(t => t.status === filter.status);
  if (filter.category) results = results.filter(t => t.category === filter.category);
  return results.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
}

async function getToolById(id) {
  if (USE_PG) {
    const { rows } = await pgQuery('SELECT id, name, slug, description, category, badge, featured, is_new, status, created_at FROM tools WHERE id = $1', [id]);
    return rows[0];
  }
  const db = readJsonDb();
  return db.tools.find(t => t.id === id);
}

async function createTool(toolData) {
  const id = crypto.randomBytes(10).toString('hex');
  const slug = slugify(toolData.name);
  const createdAt = nowISO();
  if (USE_PG) {
    await pgQuery(
      `INSERT INTO tools (id, name, slug, description, category, badge, featured, is_new, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9)`,
      [id, toolData.name, slug, toolData.description, toolData.category, toolData.badge, toolData.featured, toolData.is_new, createdAt]
    );
    const { rows } = await pgQuery('SELECT id, name, slug, description, category, badge, featured, is_new, status, created_at FROM tools WHERE id = $1');
    return rows[0];
  }
  const tool = {
    id,
    name: toolData.name,
    slug,
    description: toolData.description,
    category: toolData.category,
    badge: toolData.badge,
    featured: toolData.featured,
    is_new: toolData.is_new,
    status: 'active',
    createdAt
  };
  db.tools.push(tool);
  writeJsonDb(db);
  return tool;
}

async function updateTool(id, toolData) {
  if (USE_PG) {
    const { rows } = await pgQuery(
      `UPDATE tools SET name = $1, slug = $2, description = $3, category = $4, badge = $5, featured = $6, is_new = $7, status = $7 WHERE id = $8 RETURNING *`,
      [toolData.name, slugify(toolData.name), toolData.description, toolData.category, toolData.badge, toolData.featured, toolData.is_new, id]
    );
    return rows[0];
  }
  const db = readJsonDb();
  var tool = db.tools.find(t => t.id === id);
  if (!tool) return null;
  tool.name = toolData.name;
  tool.slug = slugify(toolData.name);
  tool.description = toolData.description;
  tool.category = toolData.category;
  tool.badge = toolData.badge;
  tool.featured = toolData.featured;
  tool.is_new = toolData.is_new;
  tool.status = toolData.status || 'active';
  writeJsonDb(db);
  return tool;
}

async function deleteTool(id) {
  if (USE_PG) {
    await pgQuery('BEGIN');
    try {
      await pgQuery('DELETE FROM review_votes WHERE review_id IN (SELECT id FROM reviews WHERE tool_id = $1)', [id]);
      await pgQuery('DELETE FROM reviews WHERE tool_id = $1');
      await pgQuery('DELETE FROM user_pins WHERE tool_id = $1');
      await pgQuery('DELETE FROM tools WHERE id = $1');
      await pgQuery('COMMIT');
    } catch (e) {
      try { await pgQuery('ROLLBACK'); } catch { }
      throw e;
    }
  } else {
    const db = readJsonDb();
    var tool = db.tools.find(t => t.id === id);
    if (!tool) {
      db.tools = db.tools.filter(t => t.id !== id);
      writeJsonDb(db);
      return;
    }
    db.tools = db.tools.filter(t => t.id !== id);
    db.review_votes = db.review_votes.filter(v => v.tool_id !== id);
    db.reviews = db.reviews.filter(r => r.tool_id !== id);
    db.user_pins = db.user_pins.filter(p => p.tool_id !== id);
    writeJsonDb(db);
  }
}

async function deleteToolsBulk({ ids = [], mode } = {}) {
  if (mode === 'all') {
    let deleted = 0;
    if (USE_PG) {
      await pgQuery('BEGIN');
      try {
        await pgQuery('DELETE FROM review_votes');
        await pgQuery('DELETE FROM reviews');
        await pgQuery('DELETE FROM user_pins');
        const r = await pgQuery('DELETE FROM tools');
        deleted = r.rowCount || 0;
        // Set starter_seeded flag so tools are not re-seeded on restart
        await pgQuery(`UPDATE settings SET value = 'true', updated_at = NOW() WHERE key = 'starter_seeded'`);
        await pgQuery('COMMIT');
      } catch (e) {
        try { await pgQuery('ROLLBACK'); } catch { }
        throw e;
      }
    } else {
      const db = readJsonDb();
      deleted = db.tools.length;
      db.review_votes = [];
      db.reviews = [];
      db.user_pins = [];
      db.tools = [];
      db.meta.starter_seeded = true;
      writeJsonDb(db);
    }
    return { deleted };
  }

  // mode !== 'all': delete specific tools by IDs
  const cleanIds = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))];
  if (!cleanIds.length) return { deleted: 0 };

  if (USE_PG) {
    await pgQuery('BEGIN');
    try {
      await pgQuery(
        'DELETE FROM review_votes WHERE review_id IN (SELECT id FROM reviews WHERE tool_id = ANY($1::text[]))',
        [cleanIds]
      );
      await pgQuery(
        'DELETE FROM reviews WHERE tool_id = ANY($1::text[])',
        [cleanIds]
      );
      await pgQuery(
        'DELETE FROM user_pins WHERE tool_id = ANY($1::text[])',
        [cleanIds]
      );
      const r = await pgQuery('DELETE FROM tools WHERE id = ANY($1::text[])', [cleanIds]);
      await pgQuery('COMMIT');
      return { deleted: r.rowCount || 0 };
    } catch (e) {
      try { await pgQuery('ROLLBACK'); } catch { }
      throw e;
    }
  }

  // JSON DB path
  const db = readJsonDb();
  const idSet = new Set(cleanIds);
  const before = db.tools.length;
  db.review_votes = db.review_votes.filter(v => !idSet.has(v.tool_id));
  db.reviews = db.reviews.filter(r => !idSet.has(r.tool_id));
  db.user_pins = db.user_pins.filter(p => !idSet.has(p.tool_id));
  db.tools = db.tools.filter(t => !idSet.has(t.id));
  writeJsonDb(db);
  return { deleted: before - db.tools.length };
}

/* ----------------------------- Tool Pages ----------------------------- */

async function getToolPage(id) {
  if (USE_PG) {
    const { rows } = await pgQuery(`SELECT t.id, t.name, t.slug, t.description, t.category, t.badge, t.featured, t.is_new, t.status, t.created_at FROM tools t WHERE t.id = $1 AND t.status != 'deleted'`, [id]);
    return rows[0];
  }
  const db = readJsonDb();
  var tool = db.tools.find(t => t.id === id);
  if (!tool) return null;
  var toolReviews = db.reviews.filter(r => r.tool_id === id);
  return { tool, reviews: toolReviews };
}

/* ----------------------------- Tool Search & Filter ----------------------------- */

async function searchTools(q) {
  if (!q) return [];
  q = q.toLowerCase();
  if (USE_PG) {
    const { rows } = await pgQuery(
      `SELECT id, name, slug, description, category FROM tools WHERE status != 'deleted' AND (LOWER(name) LIKE $1 OR LOWER(slug) LIKE $1 OR LOWER(description) LIKE $1)`,
      ['%' + q + '%']
    );
    return rows;
  }
  const db = readJsonDb();
  return db.tools.filter(t => t.status !== 'deleted' && (t.name.toLowerCase().includes(q) || t.slug.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)));
}

/* ----------------------------- Tool Status ----------------------------- */

async function setToolStatus(id, status) {
  if (USE_PG) {
    await pgQuery('UPDATE tools SET status = $1 WHERE id = $2', [status, id]);
    const { rows } = await pgQuery('SELECT status FROM tools WHERE id = $1');
    return rows[0];
  }
  const db = readJsonDb();
  var tool = db.tools.find(t => t.id === id);
  if (!tool) return null;
  tool.status = status;
  writeJsonDb(db);
  return tool;
}

/* ----------------------------- Tool Clicks ----------------------------- */

async function incrementToolClicks(id) {
  if (USE_PG) {
    await pgQuery('UPDATE tools SET clicks = clicks + 1, updated_at = NOW() WHERE id = $1', [id]);
    const { rows } = await pgQuery('SELECT clicks FROM tools WHERE id = $1');
    return rows[0] ? Number(rows[0].clicks) : 0;
  }
  const db = readJsonDb();
  var tool = db.tools.find(x => x.id === id);
  if (!t) return 0;
  tool.clicks = (tool.clicks || 0) + 1;
  writeJsonDb(db);
  return tool.clicks;
}

/* ----------------------------- Statistics ----------------------------- */

async function getStats() {
  if (USE_PG) {
    const { rows } = await pgQuery(`SELECT COUNT(*) as total, COUNT(CASE WHEN status = 'active' THEN 1 END) as active, COUNT(CASE WHEN status = 'deleted' THEN 1 END) as deleted FROM tools`);
    return rows[0];
  }
  const db = readJsonDb();
  return {
    total: db.tools.length,
    active: db.tools.filter(t => t.status !== 'deleted').length,
    deleted: db.tools.filter(t => t.status === 'deleted').length
  };
}

/* ----------------------------- Tool Count ----------------------------- */

async function countTools(filter = {}) {
  if (USE_PG) {
    let sql = `SELECT COUNT(*) as total FROM tools WHERE status != 'deleted'`;
    let params = [];

    if (filter.status) {
      sql += ` AND status = $${params.length + 1}`;
      params.push(filter.status);
    }
    if (filter.category) {
      sql += ` AND category = $${params.length + 1}`;
      params.push(filter.category);
    }

    const { rows } = await pgQuery(sql, params);
    return Number(rows[0].total);
  }
  const db = readJsonDb();
  let results = db.tools.filter(t => t.status !== 'deleted');
  if (filter.status) results = results.filter(t => t.status === filter.status);
  if (filter.category) results = results.filter(t => t.category === filter.category);
  return results.length;
}

/* ----------------------------- User Functions ----------------------------- */

async function listUsers() {
  if (USE_PG) {
    const { rows } = await pgQuery('SELECT id, name, email, role, created_at FROM users');
    return rows;
  }
  const db = readJsonDb();
  return db.users;
}

async function getUserById(id) {
  if (USE_PG) {
    const { rows } = await pgQuery('SELECT id, name, email, role, created_at FROM users WHERE id = $1', [id]);
    return rows[0];
  }
  const db = readJsonDb();
  return db.users.find(u => u.id === id);
}

async function getUserByEmail(email) {
  if (USE_PG) {
    const { rows } = await pgQuery('SELECT id, name, email, role, created_at FROM users WHERE email = $1', [email]);
    return rows[0];
  }
  const db = readJsonDb();
  return db.users.find(u => u.email === email);
}

async function createUser(userData) {
  if (USE_PG) {
    const { rows } = await pgQuery(
      `INSERT INTO users (name, email, password_hash, role, created_at) VALUES ($1, $2, $3, $4, NOW())`,
      [userData.name, userData.email, userData.password_hash, userData.role]
    );
    return rows[0];
  }
  const db = readJsonDb();
  const user = {
    id: crypto.randomBytes(10).toString('hex'),
    name: userData.name,
    email: userData.email,
    password_hash: userData.password_hash,
    role: userData.role,
    created_at: nowISO()
  };
  db.users.push(user);
  writeJsonDb(db);
  return user;
}

/* ----------------------------- Settings Functions ----------------------------- */

async function getSetting(id) {
  if (USE_PG) {
    const { rows } = await pgQuery('SELECT value FROM settings WHERE key = $1', [id]);
    return rows[0];
  }
  const db = readJsonDb();
  return db.settings[id];
}

async function setSetting(id, value) {
  if (USE_PG) {
    await pgQuery('UPDATE settings SET value = $1, updated_at = NOW() WHERE key = $2', [value, id]);
  } else {
    const db = readJsonDb();
    db.settings[id] = value;
    writeJsonDb(db);
  }
}

/* ----------------------------- Reviews Functions ----------------------------- */

async function listReviewsByTool(id) {
  if (USE_PG) {
    const { rows } = await pgQuery(`SELECT * FROM reviews WHERE tool_id = $1`, [id]);
    return rows;
  }
  const db = readJsonDb();
  return db.reviews.filter(r => r.tool_id === id);
}

async function createReview(reviewData) {
  if (USE_PG) {
    const { rows } = await pgQuery(
      `INSERT INTO reviews (tool_id, user_id, user_name, rating, comment, created_at) VALUES ($1, $2, $3, $4, $5, NOW())`,
      [reviewData.tool_id, reviewData.user_id, reviewData.user_name, reviewData.rating, reviewData.comment]
    );
    return rows[0];
  }
  const db = readJsonDb();
  const review = {
    id: crypto.randomBytes(10).toString('hex'),
    tool_id: reviewData.tool_id,
    user_id: reviewData.user_id,
    user_name: reviewData.user_name,
    rating: reviewData.rating,
    comment: reviewData.comment,
    created_at: nowISO()
  };
  db.reviews.push(review);
  writeJsonDb(db);
  return review;
}

async function addReviewHelpful(reviewId, userId) {
  if (USE_PG) {
    await pgQuery('BEGIN');
    try {
      // Check if already voted
      const { rows: existing } = await pgQuery('SELECT user_id FROM review_votes WHERE review_id = $1', [reviewId]);
      if (existing.some(v => v.user_id === userId)) {
        // Already voted, toggle off
        await pgQuery('DELETE FROM review_votes WHERE review_id = $1 AND user_id = $2', [reviewId, userId]);
        // Decrement helpful_count
        await pgQuery('UPDATE reviews SET helpful_count = GREATEST(0, helpful_count - 1) WHERE id = $1', [reviewId]);
        await pgQuery('COMMIT');
        return { helpful: false, helpful_count: null };
      } else {
        // New vote
        await pgQuery('INSERT INTO review_votes (user_id, review_id) VALUES ($1, $2)', [userId, reviewId]);
        // Increment helpful_count
        await pgQuery('UPDATE reviews SET helpful_count = helpful_count + 1 WHERE id = $1', [reviewId]);
        await pgQuery('COMMIT');
        return { helpful: true, helpful_count: null };
      }
    } catch (e) {
      try { await pgQuery('ROLLBACK'); } catch { }
      throw e;
    }
  }
  const db = readJsonDb();
  const review = db.reviews.find(r => r.id === reviewId);
  if (!review) return null;
  if (review.helpful_users && review.helpful_users.includes(userId)) {
    // Already voted, remove vote
    review.helpful_users = review.helpful_users.filter(u => u !== userId);
    // Decrement helpful_count
    if (review.helpful_count > 0) review.helpful_count--;
  } else {
    // New vote
    review.helpful_users = review.helpful_users || [];
    review.helpful_users.push(userId);
    review.helpful_count = (review.helpful_count || 0) + 1;
  }
  writeJsonDb(db);
  return { helpful: true, helpful_count: review.helpful_count };
}

/* ----------------------------- User Pins ----------------------------- */

async function getUserPins(userId) {
  if (USE_PG) {
    const { rows } = await pgQuery('SELECT tool_id FROM user_pins WHERE user_id = $1', [userId]);
    return rows.map(r => r.tool_id);
  }
  const db = readJsonDb();
  return db.user_pins.filter(p => p.user_id === userId).map(p => p.tool_id);
}

async function togglePin(userId, toolId) {
  if (USE_PG) {
    await pgQuery('BEGIN');
    try {
      // Check if already pinned
      const { rows: existing } = await pgQuery('SELECT user_id FROM user_pins WHERE user_id = $1 AND tool_id = $2', [userId, toolId]);
      if (existing.length > 0) {
        // Already pinned, remove
        await pgQuery('DELETE FROM user_pins WHERE user_id = $1 AND tool_id = $2', [userId, toolId]);
        await pgQuery('COMMIT');
        return { pinned: false };
      } else {
        // Not pinned, add
        await pgQuery('INSERT INTO user_pins (user_id, tool_id, created_at) VALUES ($1, $2, NOW())', [userId, toolId]);
        await pgQuery('COMMIT');
        return { pinned: true };
      }
    } catch (e) {
      try { await pgQuery('ROLLBACK'); } catch { }
      throw e;
    }
  }
  const db = readJsonDb();
  var existing = db.user_pins.find(p => p.user_id === userId && p.tool_id === toolId);
  if (existing) {
    db.user_pins = db.user_pins.filter(p => !(p.user_id === userId && p.tool_id === toolId));
    writeJsonDb(db);
    return { pinned: false };
  } else {
    db.user_pins.push({ user_id: userId, tool_id: toolId, created_at: nowISO() });
    writeJsonDb(db);
    return { pinned: true };
  }
}

/* ----------------------------- Module Exports ----------------------------- */

module.exports = {
  db: {
    init: initPg,
    getTools,
    listTools,
    getToolById,
    createTool,
    updateTool,
    deleteTool,
    deleteToolsBulk,
    getToolPage,
    searchTools,
    setToolStatus,
    incrementToolClicks,
    getStats,
    countTools,
    listUsers,
    getUserById,
    getUserByEmail,
    createUser,
    getSetting,
    setSetting,
    listReviewsByTool,
    createReview,
    addReviewHelpful,
    getUserPins,
    togglePin,
    listReviewsByTool
  },
  nowISO,
  slugify
};