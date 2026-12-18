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

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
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

function normalizeToolRow(t) {
  return {
    ...t,
    clicks: Number(t.clicks || 0),
    featured: !!t.featured,
    is_new: !!t.is_new,
    trending_score: Number(t.trending_score || 0),
    rating_avg: Number(t.rating_avg || 0),
    rating_count: Number(t.rating_count || 0),
    created_at: t.created_at || nowISO(),
    updated_at: t.updated_at || nowISO()
  };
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
  await pgQuery(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pgQuery(`
    CREATE TABLE IF NOT EXISTS tools (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      url TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Other',
      tags TEXT NOT NULL DEFAULT '[]',
      logo TEXT NOT NULL DEFAULT '',
      badge TEXT NOT NULL DEFAULT '',
      featured BOOLEAN NOT NULL DEFAULT FALSE,
      is_new BOOLEAN NOT NULL DEFAULT FALSE,
      trending_score INTEGER NOT NULL DEFAULT 0,
      clicks INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'approved',
      submitted_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pgQuery(`
    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
      comment TEXT NOT NULL,
      helpful_count INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pgQuery(`
    CREATE TABLE IF NOT EXISTS user_pins (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, tool_id)
    );
  `);
  await pgQuery(`
    CREATE TABLE IF NOT EXISTS review_votes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      review_id TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, review_id)
    );
  `);
  await pgQuery(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  // Initialize starter_seeded flag if not already set
  const existing = await pgQuery(`SELECT value FROM settings WHERE key = 'starter_seeded' LIMIT 1`);
  if (existing.rowCount === 0) {
    await pgQuery(`INSERT INTO settings (key, value, updated_at) VALUES ('starter_seeded', 'false', NOW())`);
  }
  await pgQuery(`CREATE INDEX IF NOT EXISTS idx_tools_status ON tools(status);`);
  await pgQuery(`CREATE INDEX IF NOT EXISTS idx_tools_category ON tools(category);`);
  await pgQuery(`CREATE INDEX IF NOT EXISTS idx_reviews_tool ON reviews(tool_id);`);
  // Ensure FK cascades exist for older DBs (best-effort; explicit deletes also enforce correctness)
  const cascadeFixes = [
    { table: 'review_votes', constraint: 'review_votes_review_id_fkey', col: 'review_id', ref: 'reviews(id)' },
    { table: 'reviews', constraint: 'reviews_tool_id_fkey', col: 'tool_id', ref: 'tools(id)' },
    { table: 'user_pins', constraint: 'user_pins_tool_id_fkey', col: 'tool_id', ref: 'tools(id)' }
  ];
  for (const f of cascadeFixes) {
    try {
      await pgQuery(`ALTER TABLE ${f.table} DROP CONSTRAINT IF EXISTS ${f.constraint}`);
      await pgQuery(`ALTER TABLE ${f.table} ADD CONSTRAINT ${f.constraint} FOREIGN KEY (${f.col}) REFERENCES ${f.ref} ON DELETE CASCADE`);
    } catch (e) {
      console.warn('[db] cascade ensure skipped for', f.table, e.message);
    }
  }
  console.log('[db] PostgreSQL ready.');
}

/* ----------------------------- Public API ----------------------------- */

const db = {
  mode: USE_PG ? 'postgres' : 'json',

  async init() {
    if (USE_PG) {
      await initPg();
    } else {
      ensureDataDir();
      readJsonDb(); // creates file if missing
      console.log('[db] Local JSON DB ready at', JSON_DB_PATH);
    }
  },

  /* ---------- Users ---------- */
  async getUserByEmail(email) {
    const e = String(email || '').toLowerCase().trim();
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM users WHERE LOWER(email) = $1 LIMIT 1', [e]);
      return r.rows[0] || null;
    }
    const j = readJsonDb();
    return j.users.find(u => u.email.toLowerCase() === e) || null;
  },

  async getUserById(id) {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM users WHERE id = $1 LIMIT 1', [id]);
      return r.rows[0] || null;
    }
    const j = readJsonDb();
    return j.users.find(u => u.id === id) || null;
  },

  async createUser({ name, email, password_hash, role = 'user' }) {
    const user = {
      id: uid('usr_'),
      name: String(name).trim(),
      email: String(email).toLowerCase().trim(),
      password_hash,
      role,
      created_at: nowISO()
    };
    if (USE_PG) {
      await pgQuery(
        `INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES ($1,$2,$3,$4,$5,$6)`,
        [user.id, user.name, user.email, user.password_hash, user.role, user.created_at]
      );
      return user;
    }
    const j = readJsonDb();
    j.users.push(user);
    writeJsonDb(j);
    return user;
  },

  async listUsers() {
    if (USE_PG) {
      const r = await pgQuery(`SELECT id, name, email, role, created_at FROM users ORDER BY created_at DESC`);
      return r.rows;
    }
    const j = readJsonDb();
    return j.users
      .map(u => ({ id: u.id, name: u.name, email: u.email, role: u.role, created_at: u.created_at }))
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  },

  async countUsers() {
    if (USE_PG) {
      const r = await pgQuery('SELECT COUNT(*)::int AS c FROM users');
      return r.rows[0].c;
    }
    return readJsonDb().users.length;
  },

  /* ---------- Tools ---------- */
  async listTools({ status } = {}) {
    if (USE_PG) {
      let q = 'SELECT * FROM tools';
      const params = [];
      if (status) { q += ' WHERE status = $1'; params.push(status); }
      q += ' ORDER BY featured DESC, trending_score DESC, clicks DESC, created_at DESC';
      const r = await pgQuery(q, params);
      return r.rows.map(row => ({
        ...row,
        tags: typeof row.tags === 'string' ? JSON.parse(row.tags) : (row.tags || []),
        featured: !!row.featured,
        is_new: !!row.is_new
      }));
    }
    const j = readJsonDb();
    let tools = j.tools.map(normalizeToolRow);
    if (status) tools = tools.filter(t => t.status === status);
    tools.sort((a, b) => {
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      if ((b.trending_score || 0) !== (a.trending_score || 0)) return (b.trending_score || 0) - (a.trending_score || 0);
      if ((b.clicks || 0) !== (a.clicks || 0)) return (b.clicks || 0) - (a.clicks || 0);
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
    return tools;
  },

  async getToolById(id) {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM tools WHERE id = $1 LIMIT 1', [id]);
      if (!r.rows[0]) return null;
      const row = r.rows[0];
      return { ...row, tags: typeof row.tags === 'string' ? JSON.parse(row.tags) : (row.tags || []) };
    }
    const j = readJsonDb();
    const t = j.tools.find(x => x.id === id);
    return t ? normalizeToolRow(t) : null;
  },

  async getToolBySlug(slug) {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM tools WHERE slug = $1 LIMIT 1', [slug]);
      if (!r.rows[0]) return null;
      const row = r.rows[0];
      return { ...row, tags: typeof row.tags === 'string' ? JSON.parse(row.tags) : (row.tags || []) };
    }
    const j = readJsonDb();
    const t = j.tools.find(x => x.slug === slug);
    return t ? normalizeToolRow(t) : null;
  },

  async slugExists(slug, excludeId = null) {
    if (USE_PG) {
      const r = excludeId
        ? await pgQuery('SELECT 1 FROM tools WHERE slug = $1 AND id <> $2 LIMIT 1', [slug, excludeId])
        : await pgQuery('SELECT 1 FROM tools WHERE slug = $1 LIMIT 1', [slug]);
      return r.rowCount > 0;
    }
    const j = readJsonDb();
    return j.tools.some(t => t.slug === slug && t.id !== excludeId);
  },

  async createTool(data) {
    const baseSlug = slugify(data.slug || data.name);
    let slug = baseSlug;
    let n = 2;
    while (await this.slugExists(slug)) { slug = `${baseSlug}-${n++}`; }
    const tool = {
      id: uid('tool_'),
      name: String(data.name || '').trim(),
      slug,
      url: String(data.url || '').trim(),
      description: String(data.description || '').trim(),
      category: String(data.category || 'Other').trim(),
      tags: Array.isArray(data.tags) ? data.tags : [],
      logo: String(data.logo || '').trim(),
      badge: String(data.badge || '').trim(),
      featured: !!data.featured,
      is_new: !!data.is_new,
      trending_score: Number(data.trending_score || 0),
      clicks: Number(data.clicks || 0),
      status: data.status || 'approved',
      submitted_by: data.submitted_by || null,
      created_at: nowISO(),
      updated_at: nowISO()
    };
    if (USE_PG) {
      await pgQuery(
        `INSERT INTO tools (id,name,slug,url,description,category,tags,logo,badge,featured,is_new,trending_score,clicks,status,submitted_by,created_at,updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [tool.id, tool.name, tool.slug, tool.url, tool.description, tool.category, JSON.stringify(tool.tags), tool.logo, tool.badge, tool.featured, tool.is_new, tool.trending_score, tool.clicks, tool.status, tool.submitted_by, tool.created_at, tool.updated_at]
      );
      return tool;
    }
    const j = readJsonDb();
    j.tools.push(tool);
    writeJsonDb(j);
    return tool;
  },

  async updateTool(id, patch) {
    if (USE_PG) {
      const existing = await this.getToolById(id);
      if (!existing) return null;
      const next = { ...existing, ...patch };
      if (patch.name && !patch.slug) {
        // keep slug stable unless explicitly changed
      }
      if (patch.slug) {
        const baseSlug = slugify(patch.slug);
        let slug = baseSlug;
        let n = 2;
        while (await this.slugExists(slug, id)) { slug = `${baseSlug}-${n++}`; }
        next.slug = slug;
      }
      if (patch.tags) next.tags = Array.isArray(patch.tags) ? patch.tags : existing.tags;
      next.updated_at = nowISO();
      await pgQuery(
        `UPDATE tools SET name=$2, slug=$3, url=$4, description=$5, category=$6, tags=$7, logo=$8, badge=$9, featured=$10, is_new=$11, trending_score=$12, clicks=$13, status=$14, updated_at=$15 WHERE id=$1`,
        [id, next.name, next.slug, next.url, next.description, next.category, JSON.stringify(next.tags || []), next.logo || '', next.badge || '', !!next.featured, !!next.is_new, Number(next.trending_score || 0), Number(next.clicks || 0), next.status || 'approved', next.updated_at]
      );
      return await this.getToolById(id);
    }
    const j = readJsonDb();
    const idx = j.tools.findIndex(t => t.id === id);
    if (idx === -1) return null;
    const existing = j.tools[idx];
    const next = { ...existing, ...patch };
    if (patch.slug) {
      const baseSlug = slugify(patch.slug);
      let slug = baseSlug;
      let n = 2;
      while (await this.slugExists(slug, id)) { slug = `${baseSlug}-${n++}`; }
      next.slug = slug;
    }
    if (patch.tags) next.tags = Array.isArray(patch.tags) ? patch.tags : (existing.tags || []);
    next.updated_at = nowISO();
    j.tools[idx] = next;
    writeJsonDb(j);
    return normalizeToolRow(next);
  },

  async getSetting(key) {
    if (USE_PG) {
      const r = await pgQuery('SELECT value FROM settings WHERE key = $1 LIMIT 1', [key]);
      return r.rows[0] ? r.rows[0].value : null;
    }
    const j = readJsonDb();
    j.settings = j.settings || {};
    return Object.prototype.hasOwnProperty.call(j.settings, key) ? j.settings[key] : null;
  },

  async setSetting(key, value) {
    if (USE_PG) {
      await pgQuery(
        `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [key, String(value)]
      );
      return true;
    }
    const j = readJsonDb();
    j.settings = j.settings || {};
    j.settings[key] = String(value);
    writeJsonDb(j);
    return true;
  },

  async deleteTool(id) {
    if (USE_PG) {
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        // remove votes for reviews belonging to this tool, then reviews, then pins, then tool
        await client.query('DELETE FROM review_votes WHERE review_id IN (SELECT id FROM reviews WHERE tool_id = $1)', [id]);
        await client.query('DELETE FROM reviews WHERE tool_id = $1', [id]);
        await client.query('DELETE FROM user_pins WHERE tool_id = $1', [id]);
        const r = await client.query('DELETE FROM tools WHERE id = $1', [id]);
        await client.query('COMMIT');
        return { deleted: r.rowCount || 0 };
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch {}
        throw e;
      } finally {
        client.release();
      }
    }
    const j = readJsonDb();
    const before = j.tools.length;
    const reviewIds = new Set(j.reviews.filter(r => r.tool_id === id).map(r => r.id));
    j.review_votes = (j.review_votes || []).filter(v => !reviewIds.has(v.review_id));
    j.reviews = j.reviews.filter(r => r.tool_id !== id);
    j.user_pins = j.user_pins.filter(p => p.tool_id !== id);
    j.tools = j.tools.filter(t => t.id !== id);
    writeJsonDb(j);
    return { deleted: before - j.tools.length };
  },

  async deleteToolsBulk({ ids = [], mode } = {}) {
    if (mode === 'all') {
      let deleted = 0;
      if (USE_PG) {
        const client = await pgPool.connect();
        try {
          await client.query('BEGIN');
          await client.query('DELETE FROM review_votes');
          await client.query('DELETE FROM reviews');
          await client.query('DELETE FROM user_pins');
          const r = await client.query('DELETE FROM tools');
          deleted = r.rowCount || 0;
          // Set starter_seeded flag so tools are not re-seeded on restart
          await pgQuery(`UPDATE settings SET value = 'true', updated_at = NOW() WHERE key = 'starter_seeded'`);
          await client.query('COMMIT');
        } catch (e) {
          try { await client.query('ROLLBACK'); } catch {}
          throw e;
        } finally { client.release(); }
      } else {
        const j = readJsonDb();
        deleted = j.tools.length;
        j.review_votes = [];
        j.reviews = [];
        j.user_pins = [];
        j.tools = [];
        j.meta.starter_seeded = true;
        writeJsonDb(j);
      }
      return { deleted };
    }
      const j = readJsonDb();
      const deleted = j.tools.length;
      j.review_votes = [];
      j.reviews = [];
      j.user_pins = [];
      j.tools = [];
      j.meta.starter_seeded = true;
      writeJsonDb(j);
      return { deleted };
    }

    const cleanIds = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))];
    if (!cleanIds.length) return { deleted: 0 };

    if (USE_PG) {
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        await client.query('DELETE FROM review_votes WHERE review_id IN (SELECT id FROM reviews WHERE tool_id = ANY($1::text[]))', [cleanIds]);
        await client.query('DELETE FROM reviews WHERE tool_id = ANY($1::text[])', [cleanIds]);
        await client.query('DELETE FROM user_pins WHERE tool_id = ANY($1::text[])', [cleanIds]);
        const r = await client.query('DELETE FROM tools WHERE id = ANY($1::text[])', [cleanIds]);
        await client.query('COMMIT');
        return { deleted: r.rowCount || 0 };
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch {}
        throw e;
      } finally { client.release(); }
    }

    const j = readJsonDb();
    const idSet = new Set(cleanIds);
    const before = j.tools.length;
    const reviewIds = new Set(j.reviews.filter(r => idSet.has(r.tool_id)).map(r => r.id));
    j.review_votes = (j.review_votes || []).filter(v => !reviewIds.has(v.review_id));
    j.reviews = j.reviews.filter(r => !idSet.has(r.tool_id));
    j.user_pins = j.user_pins.filter(p => !idSet.has(p.tool_id));
    j.tools = j.tools.filter(t => !idSet.has(t.id));
    writeJsonDb(j);
    return { deleted: before - j.tools.length };
  },

  async incrementToolClicks(id) {
    if (USE_PG) {
      await pgQuery('UPDATE tools SET clicks = clicks + 1, updated_at = NOW() WHERE id = $1', [id]);
      const r = await pgQuery('SELECT clicks FROM tools WHERE id = $1', [id]);
      return r.rows[0] ? Number(r.rows[0].clicks) : 0;
    }
    const j = readJsonDb();
    const t = j.tools.find(x => x.id === id);
    if (!t) return 0;
    t.clicks = Number(t.clicks || 0) + 1;
    t.updated_at = nowISO();
    writeJsonDb(j);
    return t.clicks;
  },

  async countTools(filter = {}) {
    if (USE_PG) {
      if (filter.status) {
        const r = await pgQuery('SELECT COUNT(*)::int AS c FROM tools WHERE status = $1', [filter.status]);
        return r.rows[0].c;
      }
      const r = await pgQuery('SELECT COUNT(*)::int AS c FROM tools');
      return r.rows[0].c;
    }
    const j = readJsonDb();
    let list = j.tools;
    if (filter.status) list = list.filter(t => t.status === filter.status);
    return list.length;
  },

  async totalClicks() {
    if (USE_PG) {
      const r = await pgQuery('SELECT COALESCE(SUM(clicks),0)::int AS c FROM tools');
      return r.rows[0].c;
    }
    const j = readJsonDb();
    return j.tools.reduce((s, t) => s + Number(t.clicks || 0), 0);
  },

  /* ---------- Reviews ---------- */
  async listReviewsByTool(toolId) {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM reviews WHERE tool_id = $1 ORDER BY created_at DESC', [toolId]);
      return r.rows.map(row => ({ ...row, helpful_count: Number(row.helpful_count || 0) }));
    }
    const j = readJsonDb();
    return j.reviews
      .filter(r => r.tool_id === toolId)
      .map(r => ({ ...r, helpful_count: Number(r.helpful_count || 0) }))
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  },

  async createReview({ tool_id, user_id, user_name, rating, comment }) {
    const review = {
      id: uid('rev_'),
      tool_id,
      user_id,
      user_name,
      rating: Number(rating),
      comment: String(comment).trim(),
      helpful_count: 0,
      created_at: nowISO()
    };
    if (USE_PG) {
      await pgQuery(
        `INSERT INTO reviews (id, tool_id, user_id, user_name, rating, comment, helpful_count, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [review.id, review.tool_id, review.user_id, review.user_name, review.rating, review.comment, review.helpful_count, review.created_at]
      );
      return review;
    }
    const j = readJsonDb();
    j.reviews.push(review);
    writeJsonDb(j);
    return review;
  },

  async deleteReview(id) {
    if (USE_PG) {
      await pgQuery('DELETE FROM reviews WHERE id = $1', [id]);
      return true;
    }
    const j = readJsonDb();
    j.reviews = j.reviews.filter(r => r.id !== id);
    j.review_votes = j.review_votes.filter(v => v.review_id !== id);
    writeJsonDb(j);
    return true;
  },

  async getReviewById(id) {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM reviews WHERE id = $1 LIMIT 1', [id]);
      return r.rows[0] || null;
    }
    const j = readJsonDb();
    return j.reviews.find(r => r.id === id) || null;
  },

  async countReviews() {
    if (USE_PG) {
      const r = await pgQuery('SELECT COUNT(*)::int AS c FROM reviews');
      return r.rows[0].c;
    }
    return readJsonDb().reviews.length;
  },

  async addReviewHelpful(reviewId, userId) {
    if (USE_PG) {
      // prevent double-vote
      const exists = await pgQuery('SELECT 1 FROM review_votes WHERE user_id=$1 AND review_id=$2', [userId, reviewId]);
      if (exists.rowCount > 0) {
        const r = await pgQuery('SELECT helpful_count FROM reviews WHERE id=$1', [reviewId]);
        return { counted: false, helpful_count: r.rows[0] ? Number(r.rows[0].helpful_count) : 0 };
      }
      await pgQuery('INSERT INTO review_votes (user_id, review_id, created_at) VALUES ($1,$2,NOW())', [userId, reviewId]);
      await pgQuery('UPDATE reviews SET helpful_count = helpful_count + 1 WHERE id = $1', [reviewId]);
      const r = await pgQuery('SELECT helpful_count FROM reviews WHERE id=$1', [reviewId]);
      return { counted: true, helpful_count: r.rows[0] ? Number(r.rows[0].helpful_count) : 0 };
    }
    const j = readJsonDb();
    const vote = j.review_votes.find(v => v.user_id === userId && v.review_id === reviewId);
    const review = j.reviews.find(r => r.id === reviewId);
    if (!review) return { counted: false, helpful_count: 0 };
    if (vote) return { counted: false, helpful_count: Number(review.helpful_count || 0) };
    j.review_votes.push({ user_id: userId, review_id: reviewId, created_at: nowISO() });
    review.helpful_count = Number(review.helpful_count || 0) + 1;
    writeJsonDb(j);
    return { counted: true, helpful_count: review.helpful_count };
  },

  /* ---------- Pins ---------- */
  async getUserPins(userId) {
    if (USE_PG) {
      const r = await pgQuery('SELECT tool_id FROM user_pins WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
      return r.rows.map(x => x.tool_id);
    }
    const j = readJsonDb();
    return j.user_pins.filter(p => p.user_id === userId).map(p => p.tool_id);
  },

  async togglePin(userId, toolId) {
    if (USE_PG) {
      const exists = await pgQuery('SELECT 1 FROM user_pins WHERE user_id=$1 AND tool_id=$2', [userId, toolId]);
      if (exists.rowCount > 0) {
        await pgQuery('DELETE FROM user_pins WHERE user_id=$1 AND tool_id=$2', [userId, toolId]);
        return { pinned: false };
      }
      await pgQuery('INSERT INTO user_pins (user_id, tool_id, created_at) VALUES ($1,$2,NOW())', [userId, toolId]);
      return { pinned: true };
    }
    const j = readJsonDb();
    const idx = j.user_pins.findIndex(p => p.user_id === userId && p.tool_id === toolId);
    if (idx >= 0) {
      j.user_pins.splice(idx, 1);
      writeJsonDb(j);
      return { pinned: false };
    }
    j.user_pins.push({ user_id: userId, tool_id: toolId, created_at: nowISO() });
    writeJsonDb(j);
    return { pinned: true };
  },

  /* ---------- Stats ---------- */
  async getStats() {
    const [users, toolsApproved, toolsPending, reviews, clicks] = await Promise.all([
      this.countUsers(),
      this.countTools({ status: 'approved' }),
      this.countTools({ status: 'pending' }),
      this.countReviews(),
      this.totalClicks()
    ]);
    return {
      total_users: users,
      approved_tools: toolsApproved,
      pending_tools: toolsPending,
      total_reviews: reviews,
      total_clicks: clicks
    };
  }
};

module.exports = { db, slugify, uid, nowISO, USE_PG };
