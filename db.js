/**
 * db.js - Database layer for UseKit
 * - Uses PostgreSQL (pg) when DATABASE_URL is set (Render/production)
 * - Falls back to a persistent local JSON file when DATABASE_URL is not set
 *
 * Both backends expose the same async API used by server.js.
 * Existing rows are never dropped by init: tables are created if missing and
 * older tables are repaired with additive ALTER TABLE ... ADD COLUMN IF NOT EXISTS.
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

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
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
    review_votes: [],
    stacks: [],
    tool_requests: [],
    broken_reports: [],
    tool_upvotes: [],
    tool_claims: [],
    prompts: [],
    sponsor_inquiries: []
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
    // Repair missing collections without touching existing records.
    parsed.meta = parsed.meta || { version: 1, createdAt: nowISO(), starter_seeded: false };
    parsed.settings = parsed.settings || {};
    parsed.users = parsed.users || [];
    parsed.tools = parsed.tools || [];
    parsed.reviews = parsed.reviews || [];
    parsed.user_pins = parsed.user_pins || [];
    parsed.review_votes = parsed.review_votes || [];
    parsed.stacks = parsed.stacks || [];
    parsed.tool_requests = parsed.tool_requests || [];
    parsed.broken_reports = parsed.broken_reports || [];
    parsed.tool_upvotes = parsed.tool_upvotes || [];
    parsed.tool_claims = parsed.tool_claims || [];
    parsed.prompts = parsed.prompts || [];
    parsed.sponsor_inquiries = parsed.sponsor_inquiries || [];
    // Repair pins created before folder support existed.
    parsed.user_pins = parsed.user_pins.map(p => ({ ...p, folder_name: p.folder_name || 'General' }));
    // Repair reviews created before official replies existed.
    parsed.reviews = parsed.reviews.map(r => ({ ...r, admin_reply: r.admin_reply || '' }));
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

function toBool(v, fallback = false) {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'boolean') return v;
  const s = String(v).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(s)) return true;
  if (['false', '0', 'no', 'off'].includes(s)) return false;
  return fallback;
}

function normalizePricing(v) {
  const p = String(v || '').trim().toLowerCase();
  return ['free', 'freemium', 'paid'].includes(p) ? p : 'free';
}

function normalizeUptime(v) {
  const s = String(v || '').trim().toLowerCase();
  return ['online', 'slow', 'offline', 'unknown'].includes(s) ? s : 'unknown';
}

function baseUsername(name, email) {
  const source = String(name || '').trim() || String(email || '').split('@')[0] || 'user';
  const base = slugify(source).replace(/-+/g, '-').slice(0, 28).replace(/-+$/g, '');
  return base || 'user';
}

function normalizeUsername(v) {
  return String(v || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
}

function normalizeToolRow(t) {
  let tags = t.tags;
  if (typeof tags === 'string') {
    try { tags = JSON.parse(tags); } catch { tags = []; }
  }
  return {
    ...t,
    tags: Array.isArray(tags) ? tags : [],
    clicks: Number(t.clicks || 0),
    featured: !!t.featured,
    is_new: !!t.is_new,
    trending_score: Number(t.trending_score || 0),
    pricing: normalizePricing(t.pricing),
    no_login: toBool(t.no_login, true),
    no_watermark: toBool(t.no_watermark, true),
    open_source: toBool(t.open_source, false),
    uptime_status: normalizeUptime(t.uptime_status),
    uptime_ms: Number(t.uptime_ms || 0),
    uptime_checked_at: Number(t.uptime_checked_at || 0),
    created_at: t.created_at || nowISO(),
    updated_at: t.updated_at || t.created_at || nowISO(),
    // New fields for My Tools traffic promotion
    is_my_tool: t.is_my_tool !== undefined ? Boolean(t.is_my_tool) : false,
    source_type: t.source_type || 'manual',
    reports_count: Number(t.reports_count || 0),
    upvotes: Number(t.upvotes || 0),
    trust_score: t.trust_score === undefined || t.trust_score === null ? 92 : Number(t.trust_score),
    free_limit: String(t.free_limit || '100% Free'),
    is_verified_maker: toBool(t.is_verified_maker, false),
    maker_changelog: String(t.maker_changelog || ''),
    is_promoted: toBool(t.is_promoted, false)
  };
}

function normalizeStackRow(s) {
  let toolIds = s.tool_ids;
  if (typeof toolIds === 'string') {
    try { toolIds = JSON.parse(toolIds); } catch { toolIds = []; }
  }
  return {
    ...s,
    tool_ids: Array.isArray(toolIds) ? toolIds.filter(Boolean) : [],
    clicks: Number(s.clicks || 0),
    created_at: s.created_at || nowISO()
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

async function pgUsernameTaken(username, excludeId = null) {
  const r = excludeId
    ? await pgQuery('SELECT 1 FROM users WHERE LOWER(username) = LOWER($1) AND id <> $2 LIMIT 1', [username, excludeId])
    : await pgQuery('SELECT 1 FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1', [username]);
  return r.rowCount > 0;
}

async function makeUniqueUsername(base, excludeId = null) {
  const clean = normalizeUsername(base) || 'user';
  let candidate = clean;
  let n = 2;
  while (await pgUsernameTaken(candidate, excludeId)) {
    candidate = `${clean.slice(0, 26)}-${n++}`;
  }
  return candidate;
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
      url TEXT NOT NULL DEFAULT '',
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
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL DEFAULT 'User',
      rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
      comment TEXT NOT NULL DEFAULT '',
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
      value TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pgQuery(`
    CREATE TABLE IF NOT EXISTS stacks (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      tool_ids TEXT NOT NULL DEFAULT '[]',
      clicks INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pgQuery(`
    CREATE TABLE IF NOT EXISTS tool_requests (
      id TEXT PRIMARY KEY,
      query TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      user_id TEXT,
      votes INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pgQuery(`
    CREATE TABLE IF NOT EXISTS site_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);

  await pgQuery(`
    CREATE TABLE IF NOT EXISTS broken_reports (
      id TEXT PRIMARY KEY,
      tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE,
      user_id TEXT,
      reason TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pgQuery(`
    CREATE TABLE IF NOT EXISTS tool_upvotes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, tool_id)
    );
  `);

  await pgQuery(`
    CREATE TABLE IF NOT EXISTS tool_claims (
      id TEXT PRIMARY KEY,
      tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE,
      maker_name TEXT NOT NULL DEFAULT '',
      maker_email TEXT NOT NULL DEFAULT '',
      backlink_url TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pgQuery(`
    CREATE TABLE IF NOT EXISTS prompts (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      role_tag TEXT NOT NULL DEFAULT 'all',
      prompt_text TEXT NOT NULL DEFAULT '',
      copies INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pgQuery(`
    CREATE TABLE IF NOT EXISTS sponsor_inquiries (
      id TEXT PRIMARY KEY,
      tool_name TEXT NOT NULL DEFAULT '',
      website_url TEXT NOT NULL DEFAULT '',
      contact_email TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'new',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Additive repair for tables created by older/partial schema versions.
  // These never delete or rewrite existing values.
  try {
    await pgQuery('ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT');
  } catch (e) {
    console.warn('[db] Could not add users.username:', e.message);
  }

  const toolColumns = [
    ['url', "TEXT NOT NULL DEFAULT ''"],
    ['description', "TEXT NOT NULL DEFAULT ''"],
    ['category', "TEXT NOT NULL DEFAULT 'Other'"],
    ['tags', "TEXT NOT NULL DEFAULT '[]'"],
    ['logo', "TEXT NOT NULL DEFAULT ''"],
    ['badge', "TEXT NOT NULL DEFAULT ''"],
    ['featured', 'BOOLEAN NOT NULL DEFAULT FALSE'],
    ['is_new', 'BOOLEAN NOT NULL DEFAULT FALSE'],
    ['trending_score', 'INTEGER NOT NULL DEFAULT 0'],
    ['clicks', 'INTEGER NOT NULL DEFAULT 0'],
    ['status', "TEXT NOT NULL DEFAULT 'approved'"],
    ['submitted_by', 'TEXT'],
    ['pricing', "TEXT NOT NULL DEFAULT 'free'"],
    ['no_login', 'BOOLEAN NOT NULL DEFAULT TRUE'],
    ['no_watermark', 'BOOLEAN NOT NULL DEFAULT TRUE'],
    ['open_source', 'BOOLEAN NOT NULL DEFAULT FALSE'],
    ['uptime_status', "TEXT NOT NULL DEFAULT 'unknown'"],
    ['uptime_ms', 'INTEGER NOT NULL DEFAULT 0'],
    ['uptime_checked_at', 'BIGINT NOT NULL DEFAULT 0'],
    ['is_my_tool', 'BOOLEAN NOT NULL DEFAULT false'],
    ['source_type', "TEXT NOT NULL DEFAULT 'manual'"],
    ['reports_count', 'INTEGER NOT NULL DEFAULT 0'],
    ['upvotes', 'INTEGER NOT NULL DEFAULT 0'],
    ['trust_score', 'INTEGER NOT NULL DEFAULT 92'],
    ['free_limit', "TEXT DEFAULT '100% Free'"],
    ['is_verified_maker', 'BOOLEAN DEFAULT false'],
    ['maker_changelog', "TEXT DEFAULT ''"],
    ['is_promoted', 'BOOLEAN DEFAULT false'],
    ['created_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'],
    ['updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()']
  ];
  for (const [col, def] of toolColumns) {
    try {
      await pgQuery(`ALTER TABLE tools ADD COLUMN IF NOT EXISTS ${col} ${def}`);
    } catch (e) {
      console.warn('[db] Could not add tools.' + col + ':', e.message);
    }
  }

  const stackColumns = [
    ['slug', "TEXT NOT NULL DEFAULT ''"],
    ['title', "TEXT NOT NULL DEFAULT ''"],
    ['description', "TEXT NOT NULL DEFAULT ''"],
    ['tool_ids', "TEXT NOT NULL DEFAULT '[]'"],
    ['clicks', 'INTEGER NOT NULL DEFAULT 0'],
    ['created_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()']
  ];
  for (const [col, def] of stackColumns) {
    try {
      await pgQuery(`ALTER TABLE stacks ADD COLUMN IF NOT EXISTS ${col} ${def}`);
    } catch (e) {
      console.warn('[db] Could not add stacks.' + col + ':', e.message);
    }
  }

  const requestColumns = [
    ['notes', "TEXT NOT NULL DEFAULT ''"],
    ['user_id', 'TEXT'],
    ['votes', 'INTEGER NOT NULL DEFAULT 1'],
    ['status', "TEXT NOT NULL DEFAULT 'open'"],
    ['created_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()']
  ];
  for (const [col, def] of requestColumns) {
    try {
      await pgQuery(`ALTER TABLE tool_requests ADD COLUMN IF NOT EXISTS ${col} ${def}`);
    } catch (e) {
      console.warn('[db] Could not add tool_requests.' + col + ':', e.message);
    }
  }

  // Backfill URL-safe usernames for existing accounts before adding the unique index.
  try {
    const missing = await pgQuery(`SELECT id, name, email FROM users WHERE username IS NULL OR TRIM(username) = ''`);
    for (const row of missing.rows) {
      const uname = await makeUniqueUsername(baseUsername(row.name, row.email), row.id);
      await pgQuery('UPDATE users SET username = $1 WHERE id = $2', [uname, row.id]);
    }
    await pgQuery('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username)');
  } catch (e) {
    console.warn('[db] Username backfill warning:', e.message);
  }

  const reviewColumns = [
    ['user_id', 'TEXT'],
    ['user_name', "TEXT NOT NULL DEFAULT 'User'"],
    ['rating', 'INTEGER'],
    ['comment', "TEXT NOT NULL DEFAULT ''"],
    ['helpful_count', 'INTEGER NOT NULL DEFAULT 0'],
    ['admin_reply', "TEXT NOT NULL DEFAULT ''"],
    ['created_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()']
  ];
  for (const [col, def] of reviewColumns) {
    try {
      await pgQuery(`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS ${col} ${def}`);
    } catch (e) {
      console.warn('[db] Could not add reviews.' + col + ':', e.message);
    }
  }

  await pgQuery(`CREATE INDEX IF NOT EXISTS idx_tools_status ON tools(status);`).catch(() => {});
  await pgQuery(`CREATE INDEX IF NOT EXISTS idx_tools_category ON tools(category);`).catch(() => {});
  await pgQuery(`CREATE INDEX IF NOT EXISTS idx_reviews_tool ON reviews(tool_id);`).catch(() => {});
  await pgQuery(`CREATE INDEX IF NOT EXISTS idx_tools_my_tool ON tools(is_my_tool);`).catch(() => {});
  await pgQuery(`CREATE INDEX IF NOT EXISTS idx_broken_reports_tool ON broken_reports(tool_id);`).catch(() => {});
  await pgQuery(`CREATE INDEX IF NOT EXISTS idx_tool_claims_tool ON tool_claims(tool_id);`).catch(() => {});
  await pgQuery(`CREATE INDEX IF NOT EXISTS idx_prompts_category ON prompts(category);`).catch(() => {});

  // Pin folders (Work, College, Coding, ...) with a safe additive migration.
  try {
    await pgQuery(`ALTER TABLE user_pins ADD COLUMN IF NOT EXISTS folder_name TEXT DEFAULT 'General'`);
  } catch (e) {
    console.warn('[db] Could not add user_pins.folder_name:', e.message);
  }

  // Preserve values written to the legacy settings table by moving them into site_settings.
  try {
    await pgQuery(
      `INSERT INTO site_settings (key, value)
       SELECT key, value FROM settings
       ON CONFLICT (key) DO NOTHING`
    );
  } catch (e) {
    console.warn('[db] Settings migration warning:', e.message);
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
      const j = readJsonDb(); // creates file if missing
      let changed = false;
      const used = new Set(j.users.map(u => normalizeUsername(u.username)).filter(Boolean));
      for (const u of j.users) {
        if (u.username) continue;
        const base = baseUsername(u.name, u.email);
        let candidate = base;
        let n = 2;
        while (used.has(candidate)) candidate = `${base.slice(0, 26)}-${n++}`;
        u.username = candidate;
        used.add(candidate);
        changed = true;
      }
      if (changed) writeJsonDb(j);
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
    return j.users.find(u => String(u.email || '').toLowerCase() === e) || null;
  },

  async getUserById(id) {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM users WHERE id = $1 LIMIT 1', [id]);
      return r.rows[0] || null;
    }
    const j = readJsonDb();
    return j.users.find(u => u.id === id) || null;
  },

  async getUserByUsername(username) {
    const uname = normalizeUsername(username);
    if (!uname) return null;
    if (USE_PG) {
      const r = await pgQuery('SELECT id, name, username, role, created_at FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1', [uname]);
      return r.rows[0] || null;
    }
    const j = readJsonDb();
    const u = j.users.find(x => String(x.username || '').toLowerCase() === uname);
    return u ? { id: u.id, name: u.name, username: u.username, role: u.role, created_at: u.created_at } : null;
  },

  async createUser({ name, email, password_hash, role = 'user' }) {
    const cleanName = String(name).trim();
    const cleanEmail = String(email).toLowerCase().trim();
    const base = baseUsername(cleanName, cleanEmail);
    let username = base;
    if (USE_PG) {
      username = await makeUniqueUsername(base);
    } else {
      const j = readJsonDb();
      let n = 2;
      const used = new Set(j.users.map(u => normalizeUsername(u.username)).filter(Boolean));
      while (used.has(username)) username = `${base.slice(0, 26)}-${n++}`;
    }
    const user = {
      id: uid('usr_'),
      name: cleanName,
      username,
      email: cleanEmail,
      password_hash,
      role,
      created_at: nowISO()
    };
    if (USE_PG) {
      await pgQuery(
        `INSERT INTO users (id, name, username, email, password_hash, role, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [user.id, user.name, user.username, user.email, user.password_hash, user.role, user.created_at]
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
      const r = await pgQuery(`SELECT id, name, username, email, role, created_at FROM users ORDER BY created_at DESC`);
      return r.rows;
    }
    const j = readJsonDb();
    return j.users
      .map(u => ({ id: u.id, name: u.name, username: u.username || baseUsername(u.name, u.email), email: u.email, role: u.role, created_at: u.created_at }))
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  },

  async countUsers() {
    if (USE_PG) {
      const r = await pgQuery('SELECT COUNT(*)::int AS c FROM users');
      return r.rows[0].c;
    }
    return readJsonDb().users.length;
  },

  /* ---------- Tools ---------- */
  async listTools({ status, category } = {}) {
    if (USE_PG) {
      const where = [];
      const params = [];
      if (status) { params.push(status); where.push(`status = $${params.length}`); }
      if (category) { params.push(category); where.push(`category = $${params.length}`); }
      let q = 'SELECT * FROM tools';
      if (where.length) q += ' WHERE ' + where.join(' AND ');
      q += ' ORDER BY featured DESC, trending_score DESC, clicks DESC, created_at DESC';
      const r = await pgQuery(q, params);
      return r.rows.map(normalizeToolRow);
    }
    const j = readJsonDb();
    let tools = j.tools.map(normalizeToolRow);
    if (status) tools = tools.filter(t => t.status === status);
    if (category) tools = tools.filter(t => t.category === category);
    tools.sort((a, b) => {
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      if ((b.trending_score || 0) !== (a.trending_score || 0)) return (b.trending_score || 0) - (a.trending_score || 0);
      if ((b.clicks || 0) !== (a.clicks || 0)) return (b.clicks || 0) - (a.clicks || 0);
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });
    return tools;
  },

  async listToolsBySubmitter(userId) {
    if (!userId) return [];
    if (USE_PG) {
      const r = await pgQuery(
        'SELECT * FROM tools WHERE submitted_by = $1 ORDER BY created_at DESC',
        [userId]
      );
      return r.rows.map(normalizeToolRow);
    }
    const j = readJsonDb();
    return j.tools
      .filter(t => t.submitted_by === userId)
      .map(normalizeToolRow)
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  },

  async getToolById(id) {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM tools WHERE id = $1 LIMIT 1', [id]);
      return r.rows[0] ? normalizeToolRow(r.rows[0]) : null;
    }
    const j = readJsonDb();
    const t = j.tools.find(x => x.id === id);
    return t ? normalizeToolRow(t) : null;
  },

  async getToolBySlug(slug) {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM tools WHERE slug = $1 LIMIT 1', [slug]);
      return r.rows[0] ? normalizeToolRow(r.rows[0]) : null;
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
      pricing: normalizePricing(data.pricing),
      no_login: toBool(data.no_login, true),
      no_watermark: toBool(data.no_watermark, true),
      open_source: toBool(data.open_source, false),
      is_my_tool: data.is_my_tool !== undefined ? Boolean(data.is_my_tool) : false,
      source_type: data.source_type || 'manual',
      reports_count: Number(data.reports_count || 0),
      upvotes: Number(data.upvotes || 0),
      trust_score: data.trust_score === undefined || data.trust_score === null ? 92 : Math.max(0, Math.min(100, Number(data.trust_score))),
      free_limit: String(data.free_limit || '100% Free').slice(0, 80),
      is_verified_maker: toBool(data.is_verified_maker, false),
      maker_changelog: String(data.maker_changelog || '').slice(0, 2000),
      is_promoted: toBool(data.is_promoted, false),
      uptime_status: normalizeUptime(data.uptime_status),
      uptime_ms: Number(data.uptime_ms || 0),
      uptime_checked_at: Number(data.uptime_checked_at || 0),
      created_at: nowISO(),
      updated_at: nowISO()
    };
    if (USE_PG) {
      await pgQuery(
        `INSERT INTO tools (id,name,slug,url,description,category,tags,logo,badge,featured,is_new,trending_score,clicks,status,submitted_by,pricing,no_login,no_watermark,open_source,is_my_tool,source_type,reports_count,upvotes,trust_score,free_limit,is_verified_maker,maker_changelog,is_promoted,uptime_status,uptime_ms,uptime_checked_at,created_at,updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33)`,
        [tool.id, tool.name, tool.slug, tool.url, tool.description, tool.category, JSON.stringify(tool.tags), tool.logo, tool.badge, tool.featured, tool.is_new, tool.trending_score, tool.clicks, tool.status, tool.submitted_by, tool.pricing, tool.no_login, tool.no_watermark, tool.open_source, tool.is_my_tool, tool.source_type, tool.reports_count, tool.upvotes, tool.trust_score, tool.free_limit, tool.is_verified_maker, tool.maker_changelog, tool.is_promoted, tool.uptime_status, tool.uptime_ms, tool.uptime_checked_at, tool.created_at, tool.updated_at]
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
      if (patch.slug) {
        const baseSlug = slugify(patch.slug);
        let slug = baseSlug;
        let n = 2;
        while (await this.slugExists(slug, id)) { slug = `${baseSlug}-${n++}`; }
        next.slug = slug;
      }
      if (patch.tags !== undefined) next.tags = Array.isArray(patch.tags) ? patch.tags : existing.tags;
      next.pricing = patch.pricing !== undefined ? normalizePricing(patch.pricing) : normalizePricing(existing.pricing);
      next.no_login = patch.no_login !== undefined ? toBool(patch.no_login, true) : toBool(existing.no_login, true);
      next.no_watermark = patch.no_watermark !== undefined ? toBool(patch.no_watermark, true) : toBool(existing.no_watermark, true);
      next.open_source = patch.open_source !== undefined ? toBool(patch.open_source, false) : toBool(existing.open_source, false);
      next.is_my_tool = patch.is_my_tool !== undefined ? Boolean(patch.is_my_tool) : !!existing.is_my_tool;
      next.source_type = patch.source_type !== undefined ? String(patch.source_type || 'manual') : (existing.source_type || 'manual');
      next.reports_count = patch.reports_count !== undefined ? Math.max(0, Number(patch.reports_count) || 0) : Number(existing.reports_count || 0);
      next.upvotes = patch.upvotes !== undefined ? Math.max(0, Number(patch.upvotes) || 0) : Number(existing.upvotes || 0);
      next.trust_score = patch.trust_score !== undefined ? Math.max(0, Math.min(100, Number(patch.trust_score) || 0)) : Number(existing.trust_score === undefined ? 92 : existing.trust_score);
      next.free_limit = patch.free_limit !== undefined ? String(patch.free_limit || '100% Free').slice(0, 80) : (existing.free_limit || '100% Free');
      next.is_verified_maker = patch.is_verified_maker !== undefined ? toBool(patch.is_verified_maker, false) : !!existing.is_verified_maker;
      next.maker_changelog = patch.maker_changelog !== undefined ? String(patch.maker_changelog || '').slice(0, 2000) : (existing.maker_changelog || '');
      next.is_promoted = patch.is_promoted !== undefined ? toBool(patch.is_promoted, false) : !!existing.is_promoted;
      next.updated_at = nowISO();
      await pgQuery(
        `UPDATE tools SET name=$2, slug=$3, url=$4, description=$5, category=$6, tags=$7, logo=$8, badge=$9, featured=$10, is_new=$11, trending_score=$12, clicks=$13, status=$14, updated_at=$15, pricing=$16, no_login=$17, no_watermark=$18, open_source=$19, is_my_tool=$20, source_type=$21, reports_count=$22, upvotes=$23, trust_score=$24, free_limit=$25, is_verified_maker=$26, maker_changelog=$27, is_promoted=$28 WHERE id=$1`,
        [id, next.name, next.slug, next.url, next.description, next.category, JSON.stringify(next.tags || []), next.logo || '', next.badge || '', !!next.featured, !!next.is_new, Number(next.trending_score || 0), Number(next.clicks || 0), next.status || 'approved', next.updated_at, next.pricing, next.no_login, next.no_watermark, next.open_source, !!next.is_my_tool, next.source_type, Number(next.reports_count || 0), Number(next.upvotes || 0), Number(next.trust_score === undefined ? 92 : next.trust_score), next.free_limit, !!next.is_verified_maker, next.maker_changelog || '', !!next.is_promoted]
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
    if (patch.tags !== undefined) next.tags = Array.isArray(patch.tags) ? patch.tags : (existing.tags || []);
    next.pricing = patch.pricing !== undefined ? normalizePricing(patch.pricing) : normalizePricing(existing.pricing);
    next.no_login = patch.no_login !== undefined ? toBool(patch.no_login, true) : toBool(existing.no_login, true);
    next.no_watermark = patch.no_watermark !== undefined ? toBool(patch.no_watermark, true) : toBool(existing.no_watermark, true);
    next.open_source = patch.open_source !== undefined ? toBool(patch.open_source, false) : toBool(existing.open_source, false);
    next.updated_at = nowISO();
    j.tools[idx] = next;
    writeJsonDb(j);
    return normalizeToolRow(next);
  },

  async deleteTool(id) {
    if (USE_PG) {
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        await client.query('DELETE FROM review_votes WHERE review_id IN (SELECT id FROM reviews WHERE tool_id = $1)', [id]);
        await client.query('DELETE FROM reviews WHERE tool_id = $1', [id]);
        await client.query('DELETE FROM user_pins WHERE tool_id = $1', [id]);
        await client.query('DELETE FROM tools WHERE id = $1', [id]);
        await client.query('COMMIT');
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        throw e;
      } finally {
        client.release();
      }
      return true;
    }
    const j = readJsonDb();
    j.review_votes = j.review_votes.filter(v => {
      const review = j.reviews.find(r => r.id === v.review_id);
      return review ? review.tool_id !== id : true;
    });
    j.reviews = j.reviews.filter(r => r.tool_id !== id);
    j.user_pins = j.user_pins.filter(p => p.tool_id !== id);
    j.tools = j.tools.filter(t => t.id !== id);
    j.broken_reports = (j.broken_reports || []).filter(r => r.tool_id !== id);
    j.tool_upvotes = (j.tool_upvotes || []).filter(v => v.tool_id !== id);
    j.tool_claims = (j.tool_claims || []).filter(c => c.tool_id !== id);
    writeJsonDb(j);
    return true;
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
          // Persist the flag so starter tools are never re-seeded.
          await client.query(
            `INSERT INTO site_settings (key, value) VALUES ('starter_seeded', '1')
             ON CONFLICT (key) DO UPDATE SET value = '1'`
          );
          await client.query('COMMIT');
        } catch (e) {
          try { await client.query('ROLLBACK'); } catch { /* ignore */ }
          throw e;
        } finally {
          client.release();
        }
      } else {
        const j = readJsonDb();
        deleted = j.tools.length;
        j.review_votes = [];
        j.reviews = [];
        j.user_pins = [];
        j.tools = [];
        j.meta.starter_seeded = true;
        j.settings.starter_seeded = '1';
        writeJsonDb(j);
      }
      return { deleted };
    }

    const cleanIds = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))];
    if (!cleanIds.length) return { deleted: 0 };

    if (USE_PG) {
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          'DELETE FROM review_votes WHERE review_id IN (SELECT id FROM reviews WHERE tool_id = ANY($1::text[]))',
          [cleanIds]
        );
        await client.query('DELETE FROM reviews WHERE tool_id = ANY($1::text[])', [cleanIds]);
        await client.query('DELETE FROM user_pins WHERE tool_id = ANY($1::text[])', [cleanIds]);
        const r = await client.query('DELETE FROM tools WHERE id = ANY($1::text[])', [cleanIds]);
        await client.query('COMMIT');
        return { deleted: r.rowCount || 0 };
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        throw e;
      } finally {
        client.release();
      }
    }

    const j = readJsonDb();
    const idSet = new Set(cleanIds);
    const before = j.tools.length;
    const removedReviews = new Set(j.reviews.filter(r => idSet.has(r.tool_id)).map(r => r.id));
    j.review_votes = j.review_votes.filter(v => !removedReviews.has(v.review_id));
    j.reviews = j.reviews.filter(r => !idSet.has(r.tool_id));
    j.user_pins = j.user_pins.filter(p => !idSet.has(p.tool_id));
    j.tools = j.tools.filter(t => !idSet.has(t.id));
    j.broken_reports = (j.broken_reports || []).filter(r => !idSet.has(r.tool_id));
    j.tool_upvotes = (j.tool_upvotes || []).filter(v => !idSet.has(v.tool_id));
    j.tool_claims = (j.tool_claims || []).filter(c => !idSet.has(c.tool_id));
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

  /* ---------- Upvotes ---------- */
  async upvoteTool(userId, toolId) {
    if (USE_PG) {
      const exists = await pgQuery('SELECT 1 FROM tool_upvotes WHERE user_id=$1 AND tool_id=$2', [userId, toolId]);
      if (exists.rowCount > 0) {
        await pgQuery('DELETE FROM tool_upvotes WHERE user_id=$1 AND tool_id=$2', [userId, toolId]);
        const r = await pgQuery('UPDATE tools SET upvotes = GREATEST(0, COALESCE(upvotes,0) - 1) WHERE id=$1 RETURNING upvotes', [toolId]);
        return { upvoted: false, upvotes: Number((r.rows[0] || {}).upvotes || 0) };
      }
      await pgQuery('INSERT INTO tool_upvotes (user_id, tool_id, created_at) VALUES ($1,$2,NOW())', [userId, toolId]);
      const r = await pgQuery('UPDATE tools SET upvotes = COALESCE(upvotes,0) + 1 WHERE id=$1 RETURNING upvotes', [toolId]);
      return { upvoted: true, upvotes: Number((r.rows[0] || {}).upvotes || 0) };
    }
    const j = readJsonDb();
    j.tool_upvotes = j.tool_upvotes || [];
    const tool = j.tools.find(t => t.id === toolId);
    if (!tool) return { upvoted: false, upvotes: 0 };
    const idx = j.tool_upvotes.findIndex(v => v.user_id === userId && v.tool_id === toolId);
    if (idx >= 0) {
      j.tool_upvotes.splice(idx, 1);
      tool.upvotes = Math.max(0, Number(tool.upvotes || 0) - 1);
      writeJsonDb(j);
      return { upvoted: false, upvotes: tool.upvotes };
    }
    j.tool_upvotes.push({ user_id: userId, tool_id: toolId, created_at: nowISO() });
    tool.upvotes = Number(tool.upvotes || 0) + 1;
    writeJsonDb(j);
    return { upvoted: true, upvotes: tool.upvotes };
  },

  async getUserUpvotes(userId) {
    if (!userId) return [];
    if (USE_PG) {
      const r = await pgQuery('SELECT tool_id FROM tool_upvotes WHERE user_id = $1', [userId]);
      return r.rows.map(x => x.tool_id);
    }
    const j = readJsonDb();
    return (j.tool_upvotes || []).filter(v => v.user_id === userId).map(v => v.tool_id);
  },

  /* ---------- Reviews: official admin reply ---------- */
  async setReviewReply(reviewId, reply) {
    const clean = String(reply || '').trim().slice(0, 1000);
    if (USE_PG) {
      const r = await pgQuery('UPDATE reviews SET admin_reply = $2 WHERE id = $1', [reviewId, clean]);
      return r.rowCount > 0;
    }
    const j = readJsonDb();
    const review = j.reviews.find(r => r.id === reviewId);
    if (!review) return false;
    review.admin_reply = clean;
    writeJsonDb(j);
    return true;
  },

  async countTools(filter = {}) {
    if (USE_PG) {
      let sql = `SELECT COUNT(*)::int AS total FROM tools WHERE status != 'deleted'`;
      const params = [];
      if (filter.status) {
        params.push(filter.status);
        sql += ` AND status = $${params.length}`;
      }
      if (filter.category) {
        params.push(filter.category);
        sql += ` AND category = $${params.length}`;
      }
      const { rows } = await pgQuery(sql, params);
      return Number(rows[0].total);
    }
    const j = readJsonDb();
    let list = j.tools.filter(t => t.status !== 'deleted');
    if (filter.status) list = list.filter(t => t.status === filter.status);
    if (filter.category) list = list.filter(t => t.category === filter.category);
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

  /* ---------- Settings ---------- */
  async getSetting(key) {
    if (USE_PG) {
      const r = await pgQuery('SELECT value FROM site_settings WHERE key = $1 LIMIT 1', [key]);
      if (r.rows[0]) return r.rows[0].value;
      // Fallback for values that only exist in the legacy settings table.
      const legacy = await pgQuery('SELECT value FROM settings WHERE key = $1 LIMIT 1', [key]);
      return legacy.rows[0] ? legacy.rows[0].value : undefined;
    }
    const j = readJsonDb();
    return j.settings[key];
  },

  async setSetting(key, value) {
    if (USE_PG) {
      await pgQuery(
        `INSERT INTO site_settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [key, String(value)]
      );
      return;
    }
    const j = readJsonDb();
    j.settings[key] = String(value);
    writeJsonDb(j);
  },

  /* ---------- Broken link reports ---------- */
  async createBrokenReport({ tool_id, user_id = null, reason = '' }) {
    const report = {
      id: uid('rep_'),
      tool_id,
      user_id: user_id || null,
      reason: String(reason || '').trim().slice(0, 500),
      created_at: nowISO()
    };
    if (USE_PG) {
      await pgQuery(
        'INSERT INTO broken_reports (id, tool_id, user_id, reason, created_at) VALUES ($1,$2,$3,$4,$5)',
        [report.id, report.tool_id, report.user_id, report.reason, report.created_at]
      );
      await pgQuery('UPDATE tools SET reports_count = COALESCE(reports_count, 0) + 1 WHERE id = $1', [tool_id]);
      return report;
    }
    const j = readJsonDb();
    j.broken_reports = j.broken_reports || [];
    j.broken_reports.push(report);
    const tool = j.tools.find(t => t.id === tool_id);
    if (tool) tool.reports_count = Number(tool.reports_count || 0) + 1;
    writeJsonDb(j);
    return report;
  },

  async listBrokenReports() {
    if (USE_PG) {
      const r = await pgQuery(
        `SELECT br.*, t.name AS tool_name, t.url AS tool_url
         FROM broken_reports br LEFT JOIN tools t ON t.id = br.tool_id
         ORDER BY br.created_at DESC`
      );
      return r.rows;
    }
    const j = readJsonDb();
    const byId = new Map(j.tools.map(t => [t.id, t]));
    return (j.broken_reports || [])
      .map(r => ({ ...r, tool_name: byId.get(r.tool_id)?.name || '', tool_url: byId.get(r.tool_id)?.url || '' }))
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  },

  async deleteBrokenReport(id) {
    if (USE_PG) {
      const r = await pgQuery('DELETE FROM broken_reports WHERE id = $1 RETURNING tool_id', [id]);
      const toolId = r.rows[0] ? r.rows[0].tool_id : null;
      if (toolId) {
        await pgQuery('UPDATE tools SET reports_count = GREATEST(0, COALESCE(reports_count, 0) - 1) WHERE id = $1', [toolId]);
      }
      return r.rowCount > 0;
    }
    const j = readJsonDb();
    const report = (j.broken_reports || []).find(r => r.id === id);
    if (!report) return false;
    j.broken_reports = j.broken_reports.filter(r => r.id !== id);
    const tool = j.tools.find(t => t.id === report.tool_id);
    if (tool) tool.reports_count = Math.max(0, Number(tool.reports_count || 0) - 1);
    writeJsonDb(j);
    return true;
  },

  async countBrokenReports() {
    if (USE_PG) {
      const r = await pgQuery('SELECT COUNT(*)::int AS c FROM broken_reports');
      return r.rows[0].c;
    }
    return (readJsonDb().broken_reports || []).length;
  },

  /* ---------- Maker claims ---------- */
  async createToolClaim({ tool_id, maker_name = '', maker_email = '', backlink_url = '', notes = '' }) {
    const claim = {
      id: uid('clm_'),
      tool_id,
      maker_name: String(maker_name || '').trim().slice(0, 120),
      maker_email: String(maker_email || '').trim().slice(0, 160),
      backlink_url: String(backlink_url || '').trim().slice(0, 500),
      notes: String(notes || '').trim().slice(0, 1000),
      status: 'pending',
      created_at: nowISO()
    };
    if (USE_PG) {
      await pgQuery(
        'INSERT INTO tool_claims (id, tool_id, maker_name, maker_email, backlink_url, notes, status, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [claim.id, claim.tool_id, claim.maker_name, claim.maker_email, claim.backlink_url, claim.notes, claim.status, claim.created_at]
      );
      return claim;
    }
    const j = readJsonDb();
    j.tool_claims.push(claim);
    writeJsonDb(j);
    return claim;
  },

  async listToolClaims() {
    if (USE_PG) {
      const r = await pgQuery(
        `SELECT tc.*, t.name AS tool_name, t.url AS tool_url, t.slug AS tool_slug
         FROM tool_claims tc LEFT JOIN tools t ON t.id = tc.tool_id
         ORDER BY tc.created_at DESC`
      );
      return r.rows;
    }
    const j = readJsonDb();
    const byId = new Map(j.tools.map(t => [t.id, t]));
    return (j.tool_claims || [])
      .map(c => ({ ...c, tool_name: byId.get(c.tool_id)?.name || '', tool_url: byId.get(c.tool_id)?.url || '', tool_slug: byId.get(c.tool_id)?.slug || '' }))
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  },

  async getToolClaimById(id) {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM tool_claims WHERE id = $1 LIMIT 1', [id]);
      return r.rows[0] || null;
    }
    return (readJsonDb().tool_claims || []).find(c => c.id === id) || null;
  },

  async setToolClaimStatus(id, status) {
    const clean = ['pending', 'approved', 'rejected'].includes(String(status)) ? String(status) : 'pending';
    if (USE_PG) {
      const r = await pgQuery('UPDATE tool_claims SET status = $2 WHERE id = $1', [id, clean]);
      return r.rowCount > 0;
    }
    const j = readJsonDb();
    const claim = (j.tool_claims || []).find(c => c.id === id);
    if (!claim) return false;
    claim.status = clean;
    writeJsonDb(j);
    return true;
  },

  /* ---------- Prompts & cheat-sheets ---------- */
  async listPrompts() {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM prompts ORDER BY created_at DESC');
      return r.rows.map(x => ({ ...x, copies: Number(x.copies || 0) }));
    }
    const j = readJsonDb();
    return (j.prompts || [])
      .map(x => ({ ...x, copies: Number(x.copies || 0) }))
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  },

  async createPrompt({ title, category = 'General', role_tag = 'all', prompt_text = '' }) {
    const prompt = {
      id: uid('prm_'),
      title: String(title || '').trim().slice(0, 140),
      category: String(category || 'General').trim().slice(0, 40) || 'General',
      role_tag: String(role_tag || 'all').trim().slice(0, 30) || 'all',
      prompt_text: String(prompt_text || '').trim().slice(0, 4000),
      copies: 0,
      created_at: nowISO()
    };
    if (USE_PG) {
      await pgQuery(
        'INSERT INTO prompts (id, title, category, role_tag, prompt_text, copies, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [prompt.id, prompt.title, prompt.category, prompt.role_tag, prompt.prompt_text, prompt.copies, prompt.created_at]
      );
      return prompt;
    }
    const j = readJsonDb();
    j.prompts.push(prompt);
    writeJsonDb(j);
    return prompt;
  },

  async deletePrompt(id) {
    if (USE_PG) {
      const r = await pgQuery('DELETE FROM prompts WHERE id = $1', [id]);
      return r.rowCount > 0;
    }
    const j = readJsonDb();
    const before = j.prompts.length;
    j.prompts = j.prompts.filter(p => p.id !== id);
    writeJsonDb(j);
    return j.prompts.length < before;
  },

  async incrementPromptCopies(id) {
    if (USE_PG) {
      const r = await pgQuery('UPDATE prompts SET copies = COALESCE(copies,0) + 1 WHERE id = $1 RETURNING copies', [id]);
      return r.rows[0] ? Number(r.rows[0].copies) : 0;
    }
    const j = readJsonDb();
    const prompt = j.prompts.find(p => p.id === id);
    if (!prompt) return 0;
    prompt.copies = Number(prompt.copies || 0) + 1;
    writeJsonDb(j);
    return prompt.copies;
  },

  /* ---------- Sponsor inquiries ---------- */
  async createSponsorInquiry({ tool_name = '', website_url = '', contact_email = '', message = '' }) {
    const inquiry = {
      id: uid('spn_'),
      tool_name: String(tool_name || '').trim().slice(0, 120),
      website_url: String(website_url || '').trim().slice(0, 500),
      contact_email: String(contact_email || '').trim().slice(0, 160),
      message: String(message || '').trim().slice(0, 2000),
      status: 'new',
      created_at: nowISO()
    };
    if (USE_PG) {
      await pgQuery(
        'INSERT INTO sponsor_inquiries (id, tool_name, website_url, contact_email, message, status, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [inquiry.id, inquiry.tool_name, inquiry.website_url, inquiry.contact_email, inquiry.message, inquiry.status, inquiry.created_at]
      );
      return inquiry;
    }
    const j = readJsonDb();
    j.sponsor_inquiries.push(inquiry);
    writeJsonDb(j);
    return inquiry;
  },

  async listSponsorInquiries() {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM sponsor_inquiries ORDER BY created_at DESC');
      return r.rows;
    }
    return (readJsonDb().sponsor_inquiries || []).slice().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  },

  async deleteSponsorInquiry(id) {
    if (USE_PG) {
      const r = await pgQuery('DELETE FROM sponsor_inquiries WHERE id = $1', [id]);
      return r.rowCount > 0;
    }
    const j = readJsonDb();
    const before = j.sponsor_inquiries.length;
    j.sponsor_inquiries = j.sponsor_inquiries.filter(x => x.id !== id);
    writeJsonDb(j);
    return j.sponsor_inquiries.length < before;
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
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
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
      await pgQuery('DELETE FROM review_votes WHERE review_id = $1', [id]);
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

  // Real rating summaries for SSR pages (no invented stars).
  async getRatingSummary(toolIds) {
    const ids = [...new Set((toolIds || []).filter(Boolean))];
    const out = {};
    if (!ids.length) return out;
    if (USE_PG) {
      const r = await pgQuery(
        'SELECT tool_id, AVG(rating)::float AS avg, COUNT(*)::int AS count FROM reviews WHERE tool_id = ANY($1::text[]) GROUP BY tool_id',
        [ids]
      );
      for (const row of r.rows) out[row.tool_id] = { avg: Math.round(Number(row.avg) * 10) / 10, count: Number(row.count) };
      return out;
    }
    const j = readJsonDb();
    for (const id of ids) {
      const revs = j.reviews.filter(x => x.tool_id === id);
      if (revs.length) {
        out[id] = {
          avg: Math.round((revs.reduce((s, x) => s + Number(x.rating || 0), 0) / revs.length) * 10) / 10,
          count: revs.length
        };
      }
    }
    return out;
  },

  async addReviewHelpful(reviewId, userId) {
    if (USE_PG) {
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        const exists = await client.query('SELECT 1 FROM review_votes WHERE user_id=$1 AND review_id=$2', [userId, reviewId]);
        if (exists.rowCount > 0) {
          await client.query('DELETE FROM review_votes WHERE user_id=$1 AND review_id=$2', [userId, reviewId]);
          await client.query('UPDATE reviews SET helpful_count = GREATEST(0, helpful_count - 1) WHERE id = $1', [reviewId]);
          const r = await client.query('SELECT helpful_count FROM reviews WHERE id=$1', [reviewId]);
          await client.query('COMMIT');
          return { helpful: false, helpful_count: r.rows[0] ? Number(r.rows[0].helpful_count) : 0 };
        }
        await client.query('INSERT INTO review_votes (user_id, review_id, created_at) VALUES ($1,$2,NOW())', [userId, reviewId]);
        await client.query('UPDATE reviews SET helpful_count = helpful_count + 1 WHERE id = $1', [reviewId]);
        const r = await client.query('SELECT helpful_count FROM reviews WHERE id=$1', [reviewId]);
        await client.query('COMMIT');
        return { helpful: true, helpful_count: r.rows[0] ? Number(r.rows[0].helpful_count) : 0 };
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        throw e;
      } finally {
        client.release();
      }
    }
    const j = readJsonDb();
    const vote = j.review_votes.find(v => v.user_id === userId && v.review_id === reviewId);
    const review = j.reviews.find(r => r.id === reviewId);
    if (!review) return { helpful: false, helpful_count: 0 };
    if (vote) {
      j.review_votes = j.review_votes.filter(v => !(v.user_id === userId && v.review_id === reviewId));
      review.helpful_count = Math.max(0, Number(review.helpful_count || 0) - 1);
      writeJsonDb(j);
      return { helpful: false, helpful_count: review.helpful_count };
    }
    j.review_votes.push({ user_id: userId, review_id: reviewId, created_at: nowISO() });
    review.helpful_count = Number(review.helpful_count || 0) + 1;
    writeJsonDb(j);
    return { helpful: true, helpful_count: review.helpful_count };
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

  async getUserPinDetails(userId) {
    if (USE_PG) {
      const r = await pgQuery(
        'SELECT tool_id, COALESCE(folder_name, \'General\') AS folder_name FROM user_pins WHERE user_id = $1 ORDER BY created_at DESC',
        [userId]
      );
      return r.rows.map(x => ({ tool_id: x.tool_id, folder_name: x.folder_name || 'General' }));
    }
    const j = readJsonDb();
    return j.user_pins
      .filter(p => p.user_id === userId)
      .map(p => ({ tool_id: p.tool_id, folder_name: p.folder_name || 'General' }));
  },

  async setPinFolder(userId, toolId, folderName) {
    const folder = String(folderName || 'General').trim().slice(0, 40) || 'General';
    if (USE_PG) {
      const r = await pgQuery(
        'UPDATE user_pins SET folder_name = $3 WHERE user_id = $1 AND tool_id = $2',
        [userId, toolId, folder]
      );
      return r.rowCount > 0 ? { ok: true, folder_name: folder } : { ok: false };
    }
    const j = readJsonDb();
    const pin = j.user_pins.find(p => p.user_id === userId && p.tool_id === toolId);
    if (!pin) return { ok: false };
    pin.folder_name = folder;
    writeJsonDb(j);
    return { ok: true, folder_name: folder };
  },

  async togglePin(userId, toolId, folderName = 'General') {
    const folder = String(folderName || 'General').trim().slice(0, 40) || 'General';
    if (USE_PG) {
      const exists = await pgQuery('SELECT 1 FROM user_pins WHERE user_id=$1 AND tool_id=$2', [userId, toolId]);
      if (exists.rowCount > 0) {
        await pgQuery('DELETE FROM user_pins WHERE user_id=$1 AND tool_id=$2', [userId, toolId]);
        return { pinned: false };
      }
      await pgQuery('INSERT INTO user_pins (user_id, tool_id, folder_name, created_at) VALUES ($1,$2,$3,NOW())', [userId, toolId, folder]);
      return { pinned: true, folder_name: folder };
    }
    const j = readJsonDb();
    const idx = j.user_pins.findIndex(p => p.user_id === userId && p.tool_id === toolId);
    if (idx >= 0) {
      j.user_pins.splice(idx, 1);
      writeJsonDb(j);
      return { pinned: false };
    }
    j.user_pins.push({ user_id: userId, tool_id: toolId, folder_name: folder, created_at: nowISO() });
    writeJsonDb(j);
    return { pinned: true, folder_name: folder };
  },

  /* ---------- Health checks ---------- */
  async getStaleTools(limit = 5, maxAgeMs = 6 * 60 * 60 * 1000) {
    const cutoff = Date.now() - Number(maxAgeMs || 0);
    if (USE_PG) {
      const r = await pgQuery(
        `SELECT * FROM tools
         WHERE status = 'approved' AND url <> '' AND COALESCE(uptime_checked_at, 0) < $1
         ORDER BY uptime_checked_at ASC NULLS FIRST, created_at ASC
         LIMIT $2`,
        [cutoff, Number(limit) || 5]
      );
      return r.rows.map(normalizeToolRow);
    }
    const j = readJsonDb();
    return j.tools
      .map(normalizeToolRow)
      .filter(t => t.status === 'approved' && t.url && Number(t.uptime_checked_at || 0) < cutoff)
      .sort((a, b) => Number(a.uptime_checked_at || 0) - Number(b.uptime_checked_at || 0))
      .slice(0, Number(limit) || 5);
  },

  async updateToolHealth(id, status, ms) {
    const cleanStatus = normalizeUptime(status);
    const cleanMs = Math.max(0, Math.round(Number(ms || 0)));
    const checkedAt = Date.now();
    if (USE_PG) {
      await pgQuery(
        'UPDATE tools SET uptime_status = $2, uptime_ms = $3, uptime_checked_at = $4 WHERE id = $1',
        [id, cleanStatus, cleanMs, checkedAt]
      );
      return { uptime_status: cleanStatus, uptime_ms: cleanMs, uptime_checked_at: checkedAt };
    }
    const j = readJsonDb();
    const tool = j.tools.find(t => t.id === id);
    if (!tool) return null;
    tool.uptime_status = cleanStatus;
    tool.uptime_ms = cleanMs;
    tool.uptime_checked_at = checkedAt;
    writeJsonDb(j);
    return { uptime_status: cleanStatus, uptime_ms: cleanMs, uptime_checked_at: checkedAt };
  },

  /* ---------- Workflow Stacks ---------- */
  async listStacks() {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM stacks ORDER BY created_at DESC');
      return r.rows.map(normalizeStackRow);
    }
    const j = readJsonDb();
    return j.stacks.slice().map(normalizeStackRow).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  },

  async getStackById(id) {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM stacks WHERE id = $1 LIMIT 1', [id]);
      return r.rows[0] ? normalizeStackRow(r.rows[0]) : null;
    }
    const j = readJsonDb();
    const s = j.stacks.find(x => x.id === id);
    return s ? normalizeStackRow(s) : null;
  },

  async stackSlugExists(slug) {
    if (USE_PG) {
      const r = await pgQuery('SELECT 1 FROM stacks WHERE slug = $1 LIMIT 1', [slug]);
      return r.rowCount > 0;
    }
    return readJsonDb().stacks.some(s => s.slug === slug);
  },

  async createStack({ title, description = '', tool_ids = [], slug = '' }) {
    const baseSlug = slugify(slug || title || 'stack');
    let finalSlug = baseSlug;
    let n = 2;
    while (await this.stackSlugExists(finalSlug)) finalSlug = `${baseSlug}-${n++}`;
    const stack = {
      id: uid('stk_'),
      slug: finalSlug,
      title: String(title || '').trim(),
      description: String(description || '').trim(),
      tool_ids: Array.isArray(tool_ids) ? tool_ids.filter(Boolean) : [],
      clicks: 0,
      created_at: nowISO()
    };
    if (USE_PG) {
      await pgQuery(
        'INSERT INTO stacks (id, slug, title, description, tool_ids, clicks, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [stack.id, stack.slug, stack.title, stack.description, JSON.stringify(stack.tool_ids), stack.clicks, stack.created_at]
      );
      return stack;
    }
    const j = readJsonDb();
    j.stacks.push(stack);
    writeJsonDb(j);
    return stack;
  },

  async deleteStack(id) {
    if (USE_PG) {
      await pgQuery('DELETE FROM stacks WHERE id = $1', [id]);
      return true;
    }
    const j = readJsonDb();
    j.stacks = j.stacks.filter(s => s.id !== id);
    writeJsonDb(j);
    return true;
  },

  async incrementStackClicks(id) {
    if (USE_PG) {
      const r = await pgQuery('UPDATE stacks SET clicks = clicks + 1 WHERE id = $1 RETURNING clicks', [id]);
      return r.rows[0] ? Number(r.rows[0].clicks) : 0;
    }
    const j = readJsonDb();
    const s = j.stacks.find(x => x.id === id);
    if (!s) return 0;
    s.clicks = Number(s.clicks || 0) + 1;
    writeJsonDb(j);
    return s.clicks;
  },

  /* ---------- Tool Requests ---------- */
  async listToolRequests() {
    if (USE_PG) {
      const r = await pgQuery('SELECT * FROM tool_requests ORDER BY created_at DESC');
      return r.rows.map(x => ({ ...x, votes: Number(x.votes || 0) }));
    }
    const j = readJsonDb();
    return j.tool_requests.slice().map(x => ({ ...x, votes: Number(x.votes || 0) })).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  },

  async createToolRequest({ query, notes = '', user_id = null }) {
    const req = {
      id: uid('req_'),
      query: String(query || '').trim(),
      notes: String(notes || '').trim(),
      user_id: user_id || null,
      votes: 1,
      status: 'open',
      created_at: nowISO()
    };
    if (USE_PG) {
      await pgQuery(
        'INSERT INTO tool_requests (id, query, notes, user_id, votes, status, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [req.id, req.query, req.notes, req.user_id, req.votes, req.status, req.created_at]
      );
      return req;
    }
    const j = readJsonDb();
    j.tool_requests.push(req);
    writeJsonDb(j);
    return req;
  },

  async deleteToolRequest(id) {
    if (USE_PG) {
      await pgQuery('DELETE FROM tool_requests WHERE id = $1', [id]);
      return true;
    }
    const j = readJsonDb();
    j.tool_requests = j.tool_requests.filter(r => r.id !== id);
    writeJsonDb(j);
    return true;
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
