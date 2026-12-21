/**
 * server.js - UseKit (Web Tools Store)
 * Express backend: static frontend, auth, tools API, reviews, pins, admin, sitemap/robots, tool pages.
 */
require('dotenv').config();

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const { db, slugify, nowISO } = require('./db');
const seo = require('./seo');
const discover = require('./discover');
const toolPage = require('./tool-page');

const app = express();
const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-insecure-session-secret-change-me';
const SESSION_COOKIE = 'tf_session';
const SESSION_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

// ---- CORS / cross-site config (InfinityFree frontend -> Render backend) ----
function parseOriginList(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}
const DEFAULT_ALLOWED_ORIGINS = ['https://usekit.site.je', 'https://www.usekit.site.je'];
const ALLOWED_ORIGINS = Array.from(new Set([
  ...DEFAULT_ALLOWED_ORIGINS,
  ...parseOriginList(process.env.FRONTEND_URL),
  ...parseOriginList(process.env.FRONTEND_URLS),
  ...parseOriginList(process.env.CORS_ORIGINS)
]));
function isAllowedOrigin(origin) {
  return !origin || ALLOWED_ORIGINS.includes(String(origin).replace(/\/+$/, ''));
}
const corsOptions = {
  origin(origin, cb) {
    // Allow requests with no Origin (server-to-server, curl, same-origin/non-browser).
    if (!origin) return cb(null, true);
    if (isAllowedOrigin(origin)) return cb(null, true);
    // Deny without throwing an internal server error; browser will see missing CORS headers.
    return cb(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  optionsSuccessStatus: 204,
  maxAge: 86400
};

const COOKIE_SECURE = String(process.env.COOKIE_SECURE || '').toLowerCase() === 'true'
  ? true
  : String(process.env.COOKIE_SECURE || '').toLowerCase() === 'false'
    ? false
    : IS_PROD;
const COOKIE_SAMESITE_RAW = String(process.env.COOKIE_SAME_SITE || (IS_PROD ? 'none' : 'lax')).toLowerCase();
const COOKIE_SAMESITE = ['lax', 'strict', 'none'].includes(COOKIE_SAMESITE_RAW) ? COOKIE_SAMESITE_RAW : 'lax';
const COOKIE_DOMAIN = process.env.COOKIE_DOMAIN ? String(process.env.COOKIE_DOMAIN).trim() : undefined;

/* ----------------------------- Asset versioning ----------------------------- */
// Content-hashed query strings keep HTML, CSS and JS in lock-step across deploys.
// Combined with cache-first static caching this eliminates the "broken UI until
// hard refresh" flash of stale styles.
function contentHash(files) {
  const h = crypto.createHash('sha256');
  for (const f of files) {
    try { h.update(fs.readFileSync(path.join(__dirname, 'public', f))); } catch { /* missing file is skipped */ }
  }
  return h.digest('hex').slice(0, 10);
}
const ASSET_VERSION = contentHash(['css/style.css', 'js/app.js', 'js/admin.js', 'js/reviews.js', 'js/config.js', 'js/tools-snapshot.js']);

function versionAssets(html) {
  return String(html || '')
    .replace(/(\/css\/style\.css)(?!\?)/g, `$1?v=${ASSET_VERSION}`)
    .replace(/(\/js\/(?:app|admin|reviews|config|tools-snapshot)\.js)(?!\?)/g, `$1?v=${ASSET_VERSION}`);
}

function readPublicHtml(file) {
  return fs.readFileSync(path.join(__dirname, 'public', file), 'utf8');
}

function sendVersionedHtml(res, file, extraHead = '') {
  try {
    let html = versionAssets(readPublicHtml(file));
    if (extraHead) html = html.replace(/<\/head>/i, `${extraHead}\n</head>`);
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(html);
  } catch (e) {
    console.error('Static HTML error:', e);
    res.sendFile(path.join(__dirname, 'public', file));
  }
}

app.set('trust proxy', 1);
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '300kb' }));
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());

/* ----------------------------- Utilities ----------------------------- */

function safeStr(v, max = 500) {
  return String(v == null ? '' : v).trim().slice(0, max);
}
function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}
function normalizeUrl(url) {
  let u = safeStr(url, 1000);
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const parsed = new URL(u);
    if (!['http:', 'https:'].includes(parsed.protocol)) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}
function getDomain(url) {
  try { return new URL(normalizeUrl(url)).hostname; } catch { return ''; }
}
function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
function parseTags(input) {
  if (Array.isArray(input)) return input.map(t => safeStr(t, 30)).filter(Boolean).slice(0, 12);
  return String(input || '')
    .split(',')
    .map(t => safeStr(t, 30))
    .filter(Boolean)
    .slice(0, 12);
}
function parsePricing(value) {
  const p = safeStr(value, 20).toLowerCase();
  return ['free', 'freemium', 'paid'].includes(p) ? p : 'free';
}
function parseBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const s = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(s)) return true;
  if (['false', '0', 'no', 'off'].includes(s)) return false;
  return fallback;
}
function parseToolIds(value, max = 8) {
  const raw = Array.isArray(value) ? value : String(value || '').split(',');
  return [...new Set(raw.map(v => safeStr(v, 80)).filter(Boolean))].slice(0, max);
}
function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

// Fill in missing category/tags with the Auto-SEO Tagger for every tool source.
function withAutoSeo({ name, description, url, category, tags, keywords }) {
  const providedTags = (Array.isArray(tags) ? tags : String(tags || '').split(','))
    .map(t => safeStr(t, 30)).filter(Boolean).slice(0, 12);
  const result = seo.autoGenerateSeoTags(name, description, url, keywords || '');
  const normalizedInput = seo.normalizeCategory(category);
  const finalCategory = (normalizedInput && normalizedInput !== 'Other') ? normalizedInput : (result.category || 'Other');
  const finalTags = providedTags.length ? providedTags : result.tags;
  return { category: finalCategory, tags: finalTags };
}

const SOURCE_TYPES = ['manual', 'my_tool', 'auto_trending', 'community'];
function adminSourceType(body, isMyTool) {
  if (isMyTool) return 'my_tool';
  const raw = String(body && body.source_type || '').trim();
  return SOURCE_TYPES.includes(raw) && raw !== 'my_tool' ? raw : 'manual';
}

/* ----------------------------- Auth (scrypt + signed cookie) ----------------------------- */

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const salt = parts[1];
    const expected = Buffer.from(parts[2], 'hex');
    const actual = crypto.scryptSync(String(password), salt, 64);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function base64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function base64urlDecode(str) {
  const pad = 4 - (str.length % 4 || 4);
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad === 4 ? 0 : pad);
  return Buffer.from(b64, 'base64');
}

function signSession(payload) {
  const data = base64url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${data}.${sig}`;
}

function verifySession(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(base64urlDecode(data).toString('utf8'));
    if (!payload || !payload.uid || !payload.exp) return null;
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function sessionCookieOptions() {
  const opts = {
    httpOnly: true,
    secure: COOKIE_SECURE,
    sameSite: COOKIE_SAMESITE,
    maxAge: SESSION_MAX_AGE_MS,
    path: '/'
  };
  if (COOKIE_DOMAIN) opts.domain = COOKIE_DOMAIN;
  return opts;
}

function setSessionCookie(res, userId) {
  const token = signSession({ uid: userId, exp: Date.now() + SESSION_MAX_AGE_MS });
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions());
}

function clearSessionCookie(res) {
  const opts = sessionCookieOptions();
  delete opts.maxAge;
  // clearCookie must mirror attributes used to set the cookie
  res.clearCookie(SESSION_COOKIE, opts);
}

async function getAuthUser(req) {
  const payload = verifySession(req.cookies[SESSION_COOKIE]);
  if (!payload) return null;
  const user = await db.getUserById(payload.uid);
  if (!user) return null;
  return { id: user.id, name: user.name, username: user.username || '', email: user.email, role: user.role, created_at: user.created_at };
}

async function requireAuth(req, res, next) {
  const user = await getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Authentication required.' });
  req.user = user;
  next();
}

async function requireAdmin(req, res, next) {
  const user = await getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Authentication required.' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'Admin access required.' });
  req.user = user;
  next();
}

/* ----------------------------- Logo scraper ----------------------------- */

function resolveUrlMaybe(baseUrl, maybe) {
  if (!maybe) return '';
  const raw = String(maybe).trim();
  if (!raw) return '';
  if (/^data:/i.test(raw)) return '';
  try {
    return new URL(raw, baseUrl).toString();
  } catch {
    return '';
  }
}

const LOGO_FETCH_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 UseKitBot/1.0';

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (m, num) => String.fromCharCode(parseInt(num, 10)));
}

function googleFaviconUrl(url) {
  const domain = getDomain(url).replace(/^www\./i, '');
  return domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=256` : '';
}

function metaTagContent(html, attr, value) {
  const esc = String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(`<meta[^>]+${attr}=["']${esc}["'][^>]+content=["']([^"']+)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+${attr}=["']${esc}["']`, 'i');
  const m = String(html || '').match(re1) || String(html || '').match(re2);
  return m ? decodeHtmlEntities(m[1]).trim() : '';
}

function parseIconCandidatesFromHtml(html, baseUrl) {
  const candidates = [];
  const addIcon = (rawHref, rel, sizes) => {
    const href = resolveUrlMaybe(baseUrl, decodeHtmlEntities(rawHref).trim());
    if (!href) return;
    const relLower = String(rel || '').toLowerCase();
    const sizeText = String(sizes || '').toLowerCase();
    const sizeMatch = sizeText.match(/(\d{2,4})\s*x\s*(\d{2,4})/);
    const sizeNum = sizeMatch ? Math.min(Number(sizeMatch[1]), Number(sizeMatch[2])) : 0;
    let score = 0;
    if (/apple-touch-icon/.test(relLower)) score += 120;
    else if (/mask-icon/.test(relLower)) score += 30;
    else if (/shortcut/.test(relLower)) score += 25;
    else if (/icon/.test(relLower)) score += 45;
    else return;
    if (sizeNum) score += Math.min(sizeNum, 512) / 6;
    else if (/\bany\b/.test(sizeText)) score += 28;
    if (/\.(png|webp)($|\?)/i.test(href)) score += 12;
    else if (/\.svg($|\?)/i.test(href)) score += 8;
    else if (/\.ico($|\?)/i.test(href)) score += 2;
    candidates.push({ href, score });
  };

  const linkTagRe = /<link\b[^>]*>/ig;
  let m;
  while ((m = linkTagRe.exec(String(html || '')))) {
    const tag = m[0];
    const rel = (tag.match(/\brel\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const href = (tag.match(/\bhref\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const sizes = (tag.match(/\bsizes\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    addIcon(href, rel, sizes);
  }

  const tile = metaTagContent(html, 'name', 'msapplication-TileImage');
  if (tile) addIcon(tile, 'apple-touch-icon', '144x144');
  const appleTitle = metaTagContent(html, 'name', 'msapplication-square310x310logo');
  if (appleTitle) addIcon(appleTitle, 'apple-touch-icon', '310x310');

  const pushImage = (raw, score) => {
    const href = resolveUrlMaybe(baseUrl, decodeHtmlEntities(raw).trim());
    if (href) candidates.push({ href, score });
  };
  pushImage(metaTagContent(html, 'property', 'og:image'), 10);
  pushImage(metaTagContent(html, 'name', 'twitter:image'), 8);
  pushImage(metaTagContent(html, 'itemprop', 'image'), 12);

  const seen = new Set();
  return candidates
    .sort((a, b) => b.score - a.score)
    .filter(c => {
      if (!c.href || seen.has(c.href)) return false;
      seen.add(c.href);
      return true;
    })
    .map(c => c.href);
}

function parseIconFromHtml(html, baseUrl) {
  const list = parseIconCandidatesFromHtml(html, baseUrl);
  return list.length ? list[0] : '';
}

async function isUsableImageCandidate(url) {
  if (!url) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': LOGO_FETCH_UA,
        'Accept': 'image/avif,image/webp,image/svg+xml,image/*,*/*;q=0.8',
        'Range': 'bytes=0-2047'
      }
    });
    const okStatus = res.ok || res.status === 206;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    try { if (res.body && res.body.cancel) res.body.cancel().catch(() => {}); } catch { /* ignore */ }
    if (!okStatus) return false;
    if (ct.startsWith('image/')) return true;
    return /\.(ico|svg|png|jpe?g|webp)(\?|$)/i.test(url) && !ct.includes('text/html');
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function scrapeLogoForUrl(targetUrl) {
  const normalized = normalizeUrl(targetUrl);
  if (!normalized) throw new Error('Invalid URL');
  const fallback = googleFaviconUrl(normalized);

  let finalUrl = normalized;
  let contentType = '';
  let html = '';
  let fetchedOk = false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    try {
      const res = await fetch(normalized, {
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          'User-Agent': LOGO_FETCH_UA,
          'Accept': 'text/html,application/xhtml+xml,image/*;q=0.8,*/*;q=0.5'
        }
      });
      finalUrl = res.url || normalized;
      contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok || res.status === 206) {
        fetchedOk = true;
        if (contentType.includes('text/html') || contentType.includes('application/xhtml') || !contentType) {
          html = await res.text();
        }
      }
    } catch { /* network blocked: fall back to icon services below */ }

    let origin = '';
    try { origin = new URL(finalUrl).origin; } catch { origin = ''; }

    const candidates = [];
    if (/^image\//i.test(contentType)) candidates.push(finalUrl);
    if (html) candidates.push(...parseIconCandidatesFromHtml(html, finalUrl));
    if (origin) {
      const originDomain = getDomain(origin).replace(/^www\./i, '');
      if (originDomain) {
        candidates.push(`https://logo.clearbit.com/${encodeURIComponent(originDomain)}`);
        candidates.push(`https://unavatar.io/${encodeURIComponent(originDomain)}?fallback=false`);
      }
      candidates.push(`${origin}/apple-touch-icon.png`);
      candidates.push(`${origin}/favicon.ico`);
    }
    if (fallback) candidates.push(fallback);

    const seen = new Set();
    const ordered = candidates.filter(c => {
      if (!c || seen.has(c) || !/^https?:\/\//i.test(c)) return false;
      seen.add(c);
      return true;
    });

    let logo = '';
    if (fetchedOk) {
      for (const cand of ordered.slice(0, 9)) {
        if (cand === fallback) { logo = fallback; break; }
        if (await isUsableImageCandidate(cand)) { logo = cand; break; }
      }
    }
    if (!logo) logo = fallback || (origin ? `${origin}/favicon.ico` : '');
    return { logo, finalUrl, domain: getDomain(finalUrl) || getDomain(normalized), candidates: ordered.slice(0, 8) };
  } finally {
    clearTimeout(timeout);
  }
}

/* ----------------------------- Seed data ----------------------------- */

function seedTools() {
  // A curated starter catalog of real, useful browser tools.
  return [
    { name: "ChatGPT", url: "https://chatgpt.com", category: "AI", tags: ["chat","writing","coding","assistant"], description: "Conversational AI assistant for writing, coding, brainstorming, and everyday problem solving.", badge: "TOP", featured: true, is_new: false, trending_score: 99, clicks: 2840 },
    { name: "Claude", url: "https://claude.ai", category: "AI", tags: ["chat","writing","reasoning","assistant"], description: "A thoughtful AI assistant by Anthropic for analysis, writing, and coding.", badge: "HOT", featured: true, is_new: false, trending_score: 96, clicks: 2210 },
    { name: "Perplexity", url: "https://www.perplexity.ai", category: "AI", tags: ["search","research","answers"], description: "AI-powered answer engine that searches the web and cites sources.", badge: "TRENDING", featured: false, is_new: true, trending_score: 93, clicks: 1670 },
    { name: "Gemini", url: "https://gemini.google.com", category: "AI", tags: ["chat","google","multimodal"], description: "Google's AI assistant for writing, planning, learning, and creative tasks.", badge: "POPULAR", featured: false, is_new: false, trending_score: 91, clicks: 1980 },
    { name: "Canva", url: "https://www.canva.com", category: "Design", tags: ["design","templates","social","graphics"], description: "Design anything with templates for social posts, presentations, logos, and more.", badge: "TOP", featured: true, is_new: false, trending_score: 95, clicks: 3120 },
    { name: "Figma", url: "https://www.figma.com", category: "Design", tags: ["ui","design","collaboration","prototype"], description: "Collaborative interface design tool for teams building products.", badge: "PRO", featured: false, is_new: false, trending_score: 92, clicks: 2540 },
    { name: "Photopea", url: "https://www.photopea.com", category: "Design", tags: ["photo","editor","psd","free"], description: "Advanced browser-based photo editor compatible with PSD, XD, and Sketch files.", badge: "FREE", featured: false, is_new: false, trending_score: 88, clicks: 1890 },
    { name: "remove.bg", url: "https://www.remove.bg", category: "Design", tags: ["background","image","ai"], description: "Remove image backgrounds automatically in seconds.", badge: "AI", featured: false, is_new: false, trending_score: 86, clicks: 1750 },
    { name: "Notion", url: "https://www.notion.so", category: "Productivity", tags: ["notes","docs","wiki","tasks"], description: "All-in-one workspace for notes, docs, projects, and team knowledge.", badge: "TOP", featured: true, is_new: false, trending_score: 94, clicks: 3010 },
    { name: "TinyWow", url: "https://tinywow.com", category: "Productivity", tags: ["pdf","convert","files","utilities"], description: "Free tools for PDF, images, video, writing, and file conversions.", badge: "HANDY", featured: false, is_new: false, trending_score: 84, clicks: 1430 },
    { name: "Zapier", url: "https://zapier.com", category: "Productivity", tags: ["automation","integrations","workflow"], description: "Automate workflows by connecting your favorite apps without code.", badge: "PRO", featured: false, is_new: false, trending_score: 87, clicks: 1320 },
    { name: "Trello", url: "https://trello.com", category: "Productivity", tags: ["kanban","tasks","projects"], description: "Visual project management with boards, lists, and cards.", badge: "TEAM", featured: false, is_new: false, trending_score: 82, clicks: 1210 },
    { name: "GitHub", url: "https://github.com", category: "Development", tags: ["code","git","repos","collaboration"], description: "Host, review, and ship code with the world's leading developer platform.", badge: "ESSENTIAL", featured: false, is_new: false, trending_score: 97, clicks: 4200 },
    { name: "CodePen", url: "https://codepen.io", category: "Development", tags: ["frontend","playground","css","js"], description: "Social development environment for front-end designers and developers.", badge: "DEV", featured: false, is_new: false, trending_score: 85, clicks: 1560 },
    { name: "JSFiddle", url: "https://jsfiddle.net", category: "Development", tags: ["playground","js","html","css"], description: "Test and share JavaScript, CSS, and HTML code snippets online.", badge: "CLASSIC", featured: false, is_new: false, trending_score: 74, clicks: 860 },
    { name: "Regex101", url: "https://regex101.com", category: "Development", tags: ["regex","testing","debug"], description: "Build, test, and debug regular expressions with real-time explanations.", badge: "DEV", featured: false, is_new: false, trending_score: 83, clicks: 990 },
    { name: "JSON Formatter", url: "https://jsonformatter.org", category: "Development", tags: ["json","format","validate"], description: "Format, validate, and beautify JSON with a clean browser interface.", badge: "UTILITY", featured: false, is_new: false, trending_score: 80, clicks: 1100 },
    { name: "Squoosh", url: "https://squoosh.app", category: "Images", tags: ["compress","images","webp","optimize"], description: "Compress and compare images right in your browser.", badge: "FAST", featured: false, is_new: false, trending_score: 89, clicks: 1675 },
    { name: "TinyPNG", url: "https://tinypng.com", category: "Images", tags: ["compress","png","webp","optimize"], description: "Smart PNG and WebP compression for faster websites.", badge: "POPULAR", featured: false, is_new: false, trending_score: 90, clicks: 2100 },
    { name: "Unsplash", url: "https://unsplash.com", category: "Images", tags: ["photos","free","stock"], description: "Beautiful free images and photos you can download and use.", badge: "FREE", featured: false, is_new: false, trending_score: 88, clicks: 1940 },
    { name: "Pixabay", url: "https://pixabay.com", category: "Images", tags: ["photos","vectors","free"], description: "Free stock photos, illustrations, and vectors for creative projects.", badge: "LIBRARY", featured: false, is_new: false, trending_score: 79, clicks: 980 },
    { name: "Google Fonts", url: "https://fonts.google.com", category: "Design", tags: ["fonts","typography","free"], description: "Browse and use free, open-source fonts for web and design.", badge: "ESSENTIAL", featured: false, is_new: false, trending_score: 92, clicks: 2600 },
    { name: "Coolors", url: "https://coolors.co", category: "Design", tags: ["colors","palette","generator"], description: "Fast color palette generator for designers and developers.", badge: "FUN", featured: false, is_new: false, trending_score: 87, clicks: 1490 },
    { name: "CapCut", url: "https://www.capcut.com", category: "Video", tags: ["video","editing","social"], description: "Browser-friendly video editor for quick, polished content.", badge: "NEW", featured: false, is_new: true, trending_score: 90, clicks: 1380 },
    { name: "Veed.io", url: "https://www.veed.io", category: "Video", tags: ["video","subtitles","editor"], description: "Online video editor with subtitles, templates, and quick exports.", badge: "CREATOR", featured: false, is_new: false, trending_score: 84, clicks: 1120 },
    { name: "Loom", url: "https://www.loom.com", category: "Video", tags: ["screen-recording","sharing","work"], description: "Record your screen and camera to share quick video messages.", badge: "WORK", featured: false, is_new: false, trending_score: 86, clicks: 1280 },
    { name: "Grammarly", url: "https://www.grammarly.com", category: "Writing", tags: ["grammar","writing","editing"], description: "AI writing assistance for clarity, grammar, and tone.", badge: "TOP", featured: false, is_new: false, trending_score: 89, clicks: 2050 },
    { name: "Hemingway Editor", url: "https://hemingwayapp.com", category: "Writing", tags: ["writing","clarity","editor"], description: "Make your writing bold and clear with readability highlights.", badge: "FOCUS", featured: false, is_new: false, trending_score: 75, clicks: 760 },
    { name: "QuillBot", url: "https://quillbot.com", category: "Writing", tags: ["paraphrase","writing","ai"], description: "Paraphrasing and writing tools to refine your text.", badge: "AI", featured: false, is_new: false, trending_score: 83, clicks: 1330 },
    { name: "Google Drive", url: "https://drive.google.com", category: "Productivity", tags: ["storage","files","cloud","google"], description: "Store, share, and collaborate on files from anywhere.", badge: "ESSENTIAL", featured: false, is_new: false, trending_score: 93, clicks: 3400 },
    { name: "WeTransfer", url: "https://wetransfer.com", category: "Productivity", tags: ["share","files","transfer"], description: "Send large files simply and reliably.", badge: "SIMPLE", featured: false, is_new: false, trending_score: 81, clicks: 990 },
    { name: "Speedtest", url: "https://www.speedtest.net", category: "Utilities", tags: ["internet","speed","network"], description: "Test your internet connection speed and performance.", badge: "UTILITY", featured: false, is_new: false, trending_score: 85, clicks: 1500 },
    { name: "VirusTotal", url: "https://www.virustotal.com", category: "Security", tags: ["security","scan","malware"], description: "Analyze files and URLs for malware with multiple engines.", badge: "TRUST", featured: false, is_new: false, trending_score: 84, clicks: 1180 },
    { name: "Have I Been Pwned", url: "https://haveibeenpwned.com", category: "Security", tags: ["security","breach","email"], description: "Check if your email or accounts have appeared in data breaches.", badge: "SECURE", featured: false, is_new: false, trending_score: 86, clicks: 1275 },
    { name: "DeepSeek", url: "https://chat.deepseek.com", category: "AI", tags: ["ai","chat","coding","reasoning"], description: "Open-weight AI assistant for reasoning, coding help, and everyday questions.", badge: "NEW", featured: false, is_new: true, trending_score: 94, clicks: 1820, pricing: "freemium" },
    { name: "Grok", url: "https://grok.com", category: "AI", tags: ["ai","chat","search","social"], description: "Conversational AI assistant with real-time web and social context.", badge: "TRENDING", featured: false, is_new: true, trending_score: 90, clicks: 1420, pricing: "freemium" },
    { name: "Le Chat", url: "https://chat.mistral.ai", category: "AI", tags: ["ai","chat","writing","research"], description: "Mistral's fast AI assistant for drafting, coding, and document analysis.", badge: "AI", featured: false, is_new: false, trending_score: 85, clicks: 760, pricing: "freemium" },
    { name: "Hugging Face", url: "https://huggingface.co", category: "AI", tags: ["ai","models","datasets","open-source"], description: "Explore, test, and host open-source AI models, datasets, and demos.", badge: "OPEN", featured: false, is_new: false, trending_score: 88, clicks: 1340, pricing: "freemium" },
    { name: "NotebookLM", url: "https://notebooklm.google.com", category: "AI", tags: ["ai","research","notes","study"], description: "Upload sources and get an AI research notebook with grounded summaries.", badge: "STUDY", featured: false, is_new: true, trending_score: 91, clicks: 1680, pricing: "freemium" },
    { name: "Suno", url: "https://suno.com", category: "AI", tags: ["ai","music","audio","generator"], description: "Generate original songs and music with AI from a text prompt.", badge: "MUSIC", featured: false, is_new: false, trending_score: 86, clicks: 1150, pricing: "freemium" },
    { name: "ElevenLabs", url: "https://elevenlabs.io", category: "AI", tags: ["ai","audio","voice","transcription"], description: "Turn text into lifelike AI voiceovers in dozens of languages.", badge: "VOICE", featured: false, is_new: false, trending_score: 87, clicks: 1210, pricing: "freemium" },
    { name: "Framer", url: "https://www.framer.com", category: "Design", tags: ["website","design","no-code","builder"], description: "Design and publish responsive websites with a visual canvas and AI helpers.", badge: "WEB", featured: false, is_new: false, trending_score: 89, clicks: 1540, pricing: "freemium" },
    { name: "Penpot", url: "https://penpot.app", category: "Design", tags: ["design","prototype","open-source","collaboration"], description: "Open-source design and prototyping platform for product teams.", badge: "OPEN", featured: false, is_new: false, trending_score: 82, clicks: 680, pricing: "free", open_source: true },
    { name: "Excalidraw", url: "https://excalidraw.com", category: "Design", tags: ["whiteboard","diagram","collaboration","sketch"], description: "Hand-drawn style whiteboard for diagrams, wireframes, and brainstorming.", badge: "WHITEBOARD", featured: false, is_new: false, trending_score: 88, clicks: 1720, pricing: "free", open_source: true },
    { name: "Color Hunt", url: "https://colorhunt.co", category: "Design", tags: ["colors","palette","design"], description: "Curated color palettes to copy and use in your next design.", badge: "COLORS", featured: false, is_new: false, trending_score: 78, clicks: 820, pricing: "free" },
    { name: "Lucide", url: "https://lucide.dev", category: "Design", tags: ["icons","svg","open-source","developer"], description: "Beautiful open-source icon library with a searchable browser and SVG copy.", badge: "ICONS", featured: false, is_new: false, trending_score: 80, clicks: 690, pricing: "free", open_source: true },
    { name: "iLoveIMG", url: "https://www.iloveimg.com", category: "Images", tags: ["image","compress","resize","convert"], description: "Compress, resize, crop, and convert images online in seconds.", badge: "HANDY", featured: false, is_new: false, trending_score: 86, clicks: 1490, pricing: "freemium" },
    { name: "Cleanup.pictures", url: "https://cleanup.pictures", category: "Images", tags: ["image","background","ai","editor"], description: "Erase unwanted objects, people, or text from photos with AI.", badge: "AI", featured: false, is_new: false, trending_score: 84, clicks: 980, pricing: "freemium" },
    { name: "Pixlr", url: "https://pixlr.com", category: "Images", tags: ["photo","editor","image","ai"], description: "Quick browser photo editor with AI tools, filters, and layers.", badge: "EDITOR", featured: false, is_new: false, trending_score: 81, clicks: 1100, pricing: "freemium" },
    { name: "CloudConvert", url: "https://cloudconvert.com", category: "Utilities", tags: ["converter","files","pdf","video"], description: "Convert files between 200+ formats including PDF, video, audio, and images.", badge: "CONVERT", featured: false, is_new: false, trending_score: 87, clicks: 1370, pricing: "freemium" },
    { name: "Clipchamp", url: "https://clipchamp.com", category: "Video", tags: ["video","editing","templates"], description: "Easy video editor with templates, auto-captions, and screen recording.", badge: "VIDEO", featured: false, is_new: false, trending_score: 83, clicks: 1040, pricing: "freemium" },
    { name: "Kapwing", url: "https://www.kapwing.com", category: "Video", tags: ["video","subtitles","resize","ai"], description: "Edit videos, add subtitles, and resize clips for every social platform.", badge: "CREATOR", featured: false, is_new: false, trending_score: 85, clicks: 1230, pricing: "freemium" },
    { name: "Descript", url: "https://www.descript.com", category: "Video", tags: ["video","transcription","podcast","editing"], description: "Edit video and podcasts by editing the transcript, with AI voices and clips.", badge: "STUDIO", featured: false, is_new: false, trending_score: 84, clicks: 900, pricing: "freemium" },
    { name: "DeepL", url: "https://www.deepl.com/translator", category: "Writing", tags: ["translation","writing","language","ai"], description: "High-accuracy translations and a writer editor for clearer text.", badge: "TRANSLATE", featured: false, is_new: false, trending_score: 90, clicks: 2480, pricing: "freemium" },
    { name: "LanguageTool", url: "https://languagetool.org", category: "Writing", tags: ["grammar","writing","editing","open-source"], description: "Grammar, spelling, and style checker for many languages and apps.", badge: "GRAMMAR", featured: false, is_new: false, trending_score: 81, clicks: 1010, pricing: "freemium" },
    { name: "Wordtune", url: "https://www.wordtune.com", category: "Writing", tags: ["writing","paraphrase","ai","editing"], description: "Rewrite and rephrase sentences with AI while keeping your meaning.", badge: "REWRITE", featured: false, is_new: false, trending_score: 79, clicks: 840, pricing: "freemium" },
    { name: "ClickUp", url: "https://clickup.com", category: "Productivity", tags: ["tasks","project","docs","workflow"], description: "All-in-one work platform for tasks, docs, goals, and team collaboration.", badge: "TEAM", featured: false, is_new: false, trending_score: 85, clicks: 1380, pricing: "freemium" },
    { name: "Asana", url: "https://asana.com", category: "Productivity", tags: ["tasks","project","team","planning"], description: "Plan projects, assign tasks, and track team goals on one board.", badge: "PLAN", featured: false, is_new: false, trending_score: 82, clicks: 1120, pricing: "freemium" },
    { name: "Airtable", url: "https://airtable.com", category: "Productivity", tags: ["database","spreadsheet","no-code","tables"], description: "Build flexible databases and workflow apps with a spreadsheet-style UI.", badge: "NO-CODE", featured: false, is_new: false, trending_score: 84, clicks: 1260, pricing: "freemium" },
    { name: "Miro", url: "https://miro.com", category: "Design", tags: ["whiteboard","collaboration","diagram","workshop"], description: "Collaborative online whiteboard for workshops, journey maps, and planning.", badge: "TEAM", featured: false, is_new: false, trending_score: 84, clicks: 1320, pricing: "freemium" },
    { name: "Calendly", url: "https://calendly.com", category: "Productivity", tags: ["calendar","scheduling","meetings"], description: "Share a link to book meetings without the back-and-forth emails.", badge: "SCHEDULE", featured: false, is_new: false, trending_score: 80, clicks: 970, pricing: "freemium" },
    { name: "Toggl Track", url: "https://toggl.com/track", category: "Productivity", tags: ["time-tracking","timer","work","remote"], description: "Simple time tracking for projects, teams, and billing.", badge: "TIME", featured: false, is_new: false, trending_score: 77, clicks: 720, pricing: "freemium" },
    { name: "Dropbox", url: "https://www.dropbox.com", category: "Productivity", tags: ["storage","files","cloud","share"], description: "Cloud storage for syncing, sharing, and sending large files.", badge: "CLOUD", featured: false, is_new: false, trending_score: 83, clicks: 2100, pricing: "freemium" },
    { name: "StackBlitz", url: "https://stackblitz.com", category: "Development", tags: ["playground","code","frontend","node"], description: "Instant full-stack dev environments in the browser - no install needed.", badge: "DEV", featured: false, is_new: false, trending_score: 87, clicks: 1410, pricing: "freemium" },
    { name: "CodeSandbox", url: "https://codesandbox.io", category: "Development", tags: ["playground","code","frontend","collaboration"], description: "Cloud development environments for building, previewing, and sharing web apps.", badge: "SANDBOX", featured: false, is_new: false, trending_score: 81, clicks: 980, pricing: "freemium" },
    { name: "Hoppscotch", url: "https://hoppscotch.io", category: "Development", tags: ["api","testing","http","open-source"], description: "Open-source API client to test REST, GraphQL, and realtime requests.", badge: "API", featured: false, is_new: false, trending_score: 80, clicks: 760, pricing: "free", open_source: true },
    { name: "Postman", url: "https://www.postman.com", category: "Development", tags: ["api","testing","collaboration","http"], description: "Design, test, and document APIs with a collaborative toolkit.", badge: "API", featured: false, is_new: false, trending_score: 86, clicks: 1560, pricing: "freemium" },
    { name: "Vercel", url: "https://vercel.com", category: "Development", tags: ["hosting","deploy","frontend","website"], description: "Deploy front-end projects and serverless functions with zero config.", badge: "DEPLOY", featured: false, is_new: false, trending_score: 90, clicks: 1890, pricing: "freemium" },
    { name: "Carbon", url: "https://carbon.now.sh", category: "Development", tags: ["code","screenshot","share","design"], description: "Create beautiful images of your source code to share anywhere.", badge: "SNIP", featured: false, is_new: false, trending_score: 76, clicks: 640, pricing: "free", open_source: true },
    { name: "Transform", url: "https://transform.tools", category: "Development", tags: ["converter","code","json","developer"], description: "Convert JSON, TypeScript, HTML, and many other code formats instantly.", badge: "CONVERT", featured: false, is_new: false, trending_score: 79, clicks: 710, pricing: "free", open_source: true },
    { name: "Bitwarden", url: "https://bitwarden.com", category: "Security", tags: ["password","security","open-source","privacy"], description: "Open-source password manager that syncs logins across every device.", badge: "SECURE", featured: false, is_new: false, trending_score: 86, clicks: 1460, pricing: "freemium", open_source: true },
    { name: "urlscan.io", url: "https://urlscan.io", category: "Security", tags: ["security","scan","url","phishing"], description: "Scan and analyze any website for malicious behavior and phishing.", badge: "SCAN", featured: false, is_new: false, trending_score: 78, clicks: 540, pricing: "freemium" },
    { name: "PDF24", url: "https://tools.pdf24.org", category: "Productivity", tags: ["pdf","convert","compress","documents"], description: "Free PDF tools to merge, split, compress, and convert documents.", badge: "PDF", featured: false, is_new: false, trending_score: 84, clicks: 1620, pricing: "free" },
    { name: "Omni Calculator", url: "https://www.omnicalculator.com", category: "Utilities", tags: ["calculator","math","finance","convert"], description: "Thousands of free calculators for math, finance, health, and everyday tasks.", badge: "CALC", featured: false, is_new: false, trending_score: 80, clicks: 1180, pricing: "free" },
    { name: "QR Code Monkey", url: "https://www.qrcode-monkey.com", category: "Utilities", tags: ["qrcode","generator","design","marketing"], description: "Generate custom QR codes with logos, colors, and high-res downloads.", badge: "QR", featured: false, is_new: false, trending_score: 79, clicks: 930, pricing: "free" },
    { name: "Wayback Machine", url: "https://web.archive.org", category: "Utilities", tags: ["archive","research","history","website"], description: "Explore archived snapshots of websites and pages from across the web.", badge: "ARCHIVE", featured: false, is_new: false, trending_score: 85, clicks: 2040, pricing: "free" },
    { name: "Google Trends", url: "https://trends.google.com", category: "Marketing", tags: ["trends","research","seo","marketing"], description: "See what the world is searching for with real-time trend data.", badge: "TRENDS", featured: false, is_new: false, trending_score: 83, clicks: 1390, pricing: "free" }
  ];
}

async function seedAdminUser() {
  const email = (process.env.ADMIN_EMAIL || 'admin@usekit.local').toLowerCase().trim();
  const password = process.env.ADMIN_PASSWORD || 'ChangeMeNow123!';
  const name = process.env.ADMIN_NAME || 'Admin';
  const existing = await db.getUserByEmail(email);
  if (existing) {
    console.log('[seed] Admin user exists:', email);
    return existing;
  }
  const user = await db.createUser({
    name,
    email,
    password_hash: hashPassword(password),
    role: 'admin'
  });
  console.log('[seed] Admin user created:', email);
  if (!process.env.ADMIN_PASSWORD) {
    console.log('[seed] WARNING: Using default admin password. Set ADMIN_PASSWORD in .env for production.');
  }
  return user;
}

async function seedToolsIfNeeded() {
  const seedEnabled = String(process.env.SEED_TOOLS ?? 'true').toLowerCase() !== 'false';
  if (!seedEnabled) {
    console.log('[seed] SEED_TOOLS=false, skipping default tool seeding.');
    return;
  }
  // Only seed once ever. If admin deleted all tools, do NOT re-seed.
  const alreadySeeded = await db.getSetting('starter_seeded');
  if (alreadySeeded === '1') {
    console.log('[seed] Starter tools were already seeded before. Skipping.');
    return;
  }
  const count = await db.countTools({});
  if (count > 0) {
    await db.setSetting('starter_seeded', '1');
    console.log(`[seed] Tools already present (${count}). Marked starter_seeded and skipping.`);
    return;
  }
  const seeds = seedTools();
  for (const t of seeds) {
    await db.createTool({ ...t, status: 'approved' });
  }
  await db.setSetting('starter_seeded', '1');
  console.log(`[seed] Seeded ${seeds.length} tools.`);
}

/* ----------------------------- Live uptime / speed health checker ----------------------------- */

async function checkToolHealth(tool) {
  const url = normalizeUrl(tool && tool.url);
  if (!url) {
    const res = { uptime_status: 'unknown', uptime_ms: 0, uptime_checked_at: Date.now() };
    if (tool && tool.id) await db.updateToolHealth(tool.id, 'unknown', 0);
    return res;
  }
  const started = Date.now();
  let status = 'offline';
  let ms = 0;
  const timeoutFetch = async (method) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      return await fetch(url, {
        method,
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; UseKitHealth/1.0)',
          'Accept': '*/*',
          ...(method === 'GET' ? { Range: 'bytes=0-1023' } : {})
        }
      });
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    let res;
    try {
      res = await timeoutFetch('HEAD');
      if (res && [405, 501, 403].includes(res.status)) {
        try { res = await timeoutFetch('GET'); } catch { /* keep HEAD response */ }
      }
    } catch {
      res = await timeoutFetch('GET');
    }
    ms = Date.now() - started;
    if (res && res.status < 500) status = ms > 1500 ? 'slow' : 'online';
    else status = 'offline';
  } catch {
    ms = Date.now() - started;
    status = 'offline';
  }
  await db.updateToolHealth(tool.id, status, ms);
  return { uptime_status: status, uptime_ms: ms, uptime_checked_at: Date.now() };
}

let healthCheckBusy = false;
async function runHealthCheckBatch() {
  if (healthCheckBusy) return;
  healthCheckBusy = true;
  try {
    const stale = await db.getStaleTools(5, 6 * 60 * 60 * 1000);
    for (const tool of stale) {
      try { await checkToolHealth(tool); } catch { /* never block the app for health checks */ }
    }
  } catch (e) {
    console.warn('[health] Batch skipped:', e.message);
  } finally {
    healthCheckBusy = false;
  }
}

function startHealthChecker() {
  const boot = setTimeout(() => { runHealthCheckBatch(); }, 4000);
  if (boot.unref) boot.unref();
  const interval = setInterval(() => { runHealthCheckBatch(); }, 15 * 60 * 1000);
  if (interval.unref) interval.unref();
}

/* ----------------------------- Public API ----------------------------- */

app.get('/api/health', (req, res) => {
  // Keep-alive endpoint for free uptime monitors: no DB queries, instant reply.
  res.json({ ok: true, db: db.mode, ts: Date.now(), mode: db.mode, time: new Date().toISOString(), cors: { allowedOrigins: ALLOWED_ORIGINS }, cookies: { secure: COOKIE_SECURE, sameSite: COOKIE_SAMESITE } });
});

// Auth
app.post('/api/auth/register', async (req, res) => {
  try {
    const name = safeStr(req.body.name, 60);
    const email = safeStr(req.body.email, 120).toLowerCase();
    const password = String(req.body.password || '');
    if (name.length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters.' });
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    const existing = await db.getUserByEmail(email);
    if (existing) return res.status(409).json({ error: 'An account with this email already exists.' });
    const user = await db.createUser({
      name,
      email,
      password_hash: hashPassword(password),
      role: 'user'
    });
    setSessionCookie(res, user.id);
    res.json({ user: { id: user.id, name: user.name, username: user.username, email: user.email, role: user.role } });
  } catch (e) {
    console.error('Register error:', e);
    res.status(500).json({ error: 'Could not create account.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const email = safeStr(req.body.email, 120).toLowerCase();
    const password = String(req.body.password || '');
    if (!isValidEmail(email) || !password) return res.status(400).json({ error: 'Email and password are required.' });
    const user = await db.getUserByEmail(email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    setSessionCookie(res, user.id);
    res.json({ user: { id: user.id, name: user.name, username: user.username, email: user.email, role: user.role } });
  } catch (e) {
    console.error('Login error:', e);
    res.status(500).json({ error: 'Login failed.' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', async (req, res) => {
  const user = await getAuthUser(req);
  res.json({ user: user || null });
});

// Public tools
function toolCard(t) {
  return {
    id: t.id,
    name: t.name,
    slug: t.slug,
    url: t.url,
    description: t.description,
    category: t.category,
    tags: Array.isArray(t.tags) ? t.tags : [],
    logo: t.logo || googleFaviconUrl(t.url) || '',
    badge: t.badge || '',
    featured: !!t.featured,
    is_new: !!t.is_new,
    trending_score: Number(t.trending_score || 0),
    clicks: Number(t.clicks || 0),
    pricing: parsePricing(t.pricing),
    no_login: parseBool(t.no_login, true),
    no_watermark: parseBool(t.no_watermark, true),
    open_source: parseBool(t.open_source, false),
    uptime_status: ['online', 'slow', 'offline', 'unknown'].includes(String(t.uptime_status || '')) ? t.uptime_status : 'unknown',
    uptime_ms: Number(t.uptime_ms || 0),
    uptime_checked_at: Number(t.uptime_checked_at || 0),
    submitted_by: t.submitted_by || null,
    status: t.status || 'approved',
    is_my_tool: !!t.is_my_tool,
    source_type: t.source_type || 'manual',
    reports_count: Number(t.reports_count || 0),
    upvotes: Number(t.upvotes || 0),
    trust_score: seo.computeTrustScore(t),
    free_limit: t.free_limit || '100% Free',
    is_verified_maker: !!t.is_verified_maker,
    maker_changelog: t.maker_changelog || '',
    is_promoted: !!t.is_promoted,
    created_at: t.created_at
  };
}

app.get('/api/tools', async (req, res) => {
  try {
    const tools = await db.listTools({ status: 'approved' });
    res.json({ tools: tools.map(toolCard) });
  } catch (e) {
    console.error('List tools error:', e);
    res.status(500).json({ error: 'Failed to load tools.' });
  }
});

app.get('/api/tools/:id', async (req, res) => {
  try {
    const tool = await db.getToolById(req.params.id);
    if (!tool || tool.status !== 'approved') return res.status(404).json({ error: 'Tool not found.' });
    res.json({ tool: toolCard(tool) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load tool.' });
  }
});

app.post('/api/tools/:id/click', async (req, res) => {
  try {
    const tool = await db.getToolById(req.params.id);
    if (!tool || tool.status !== 'approved') return res.status(404).json({ error: 'Tool not found.' });
    const clicks = await db.incrementToolClicks(tool.id);
    res.json({ ok: true, clicks });
  } catch (e) {
    res.status(500).json({ error: 'Failed to track click.' });
  }
});

// Official "My Tools" built by UseKit - public for every visitor.
app.get('/api/my-tools', async (req, res) => {
  try {
    const tools = await db.listTools({ status: 'approved' });
    const official = tools.filter(t => t.is_my_tool).map(toolCard);
    res.json({ tools: official });
  } catch (e) {
    console.error('List official tools error:', e);
    res.status(500).json({ error: 'Failed to load My Tools.' });
  }
});

/* ----------------------------- Prompts & cheat-sheets (public) ----------------------------- */

app.get('/api/prompts', async (req, res) => {
  try {
    const prompts = await db.listPrompts();
    res.json({ prompts });
  } catch (e) {
    console.error('List prompts error:', e);
    res.status(500).json({ error: 'Failed to load prompts.' });
  }
});

app.post('/api/prompts/:id/copy', async (req, res) => {
  try {
    const copies = await db.incrementPromptCopies(req.params.id);
    res.json({ ok: true, copies });
  } catch (e) {
    res.status(500).json({ error: 'Failed to track copy.' });
  }
});

/* ----------------------------- Maker claim (public) ----------------------------- */

app.post('/api/tools/:id/claim', async (req, res) => {
  try {
    const tool = await db.getToolById(req.params.id);
    if (!tool || tool.status !== 'approved') return res.status(404).json({ error: 'Tool not found.' });
    const maker_name = safeStr(req.body && req.body.maker_name, 120);
    const maker_email = safeStr(req.body && req.body.maker_email, 160).toLowerCase();
    const backlink_url_raw = safeStr(req.body && req.body.backlink_url, 500);
    const notes = safeStr(req.body && req.body.notes, 1000);
    if (maker_name.length < 2) return res.status(400).json({ error: 'Please enter your name or company.' });
    if (!isValidEmail(maker_email)) return res.status(400).json({ error: 'Please enter a valid contact email.' });
    const backlink_url = backlink_url_raw ? normalizeUrl(backlink_url_raw) : '';
    if (backlink_url_raw && !backlink_url) return res.status(400).json({ error: 'That backlink URL is not valid.' });
    const claim = await db.createToolClaim({ tool_id: tool.id, maker_name, maker_email, backlink_url, notes });
    res.json({ ok: true, claim: { id: claim.id, status: claim.status }, message: 'Claim submitted. An admin will review it shortly.' });
  } catch (e) {
    console.error('Tool claim error:', e);
    res.status(500).json({ error: 'Could not submit your claim.' });
  }
});

/* ----------------------------- Sponsor inquiries (public) ----------------------------- */

app.post('/api/sponsor-inquiries', async (req, res) => {
  try {
    const tool_name = safeStr(req.body && req.body.tool_name, 120);
    const website_url_raw = safeStr(req.body && req.body.website_url, 500);
    const contact_email = safeStr(req.body && req.body.contact_email, 160).toLowerCase();
    const message = safeStr(req.body && req.body.message, 2000);
    if (tool_name.length < 2) return res.status(400).json({ error: 'Tool name is required.' });
    const website_url = website_url_raw ? normalizeUrl(website_url_raw) : '';
    if (website_url_raw && !website_url) return res.status(400).json({ error: 'That website URL is not valid.' });
    if (!isValidEmail(contact_email)) return res.status(400).json({ error: 'Please enter a valid contact email.' });
    if (message.length < 10) return res.status(400).json({ error: 'Tell us a little about what you want to promote (10+ characters).' });
    await db.createSponsorInquiry({ tool_name, website_url, contact_email, message });
    res.json({ ok: true, message: 'Thanks! We received your inquiry and will reply by email.' });
  } catch (e) {
    console.error('Sponsor inquiry error:', e);
    res.status(500).json({ error: 'Could not send your inquiry.' });
  }
});

// Regular-user tool publishing is retired. Only admins can add, edit, or
// delete catalog tools through the protected admin dashboard/API.
function rejectUserPublishing(res) {
  return res.status(403).json({
    error: 'Tool publishing is managed by UseKit admins. Use the Advertise page to suggest or promote a tool.'
  });
}
app.post('/api/tools/submit', (req, res) => rejectUserPublishing(res));
app.all('/api/my/tools', (req, res) => rejectUserPublishing(res));
app.all('/api/my/tools/:id', (req, res) => rejectUserPublishing(res));

// Reviews
app.get('/api/tools/:id/reviews', async (req, res) => {
  try {
    const tool = await db.getToolById(req.params.id);
    if (!tool || tool.status !== 'approved') return res.status(404).json({ error: 'Tool not found.' });
    const reviews = await db.listReviewsByTool(tool.id);
    res.json({
      reviews: reviews.map(r => ({
        id: r.id,
        tool_id: r.tool_id,
        user_name: r.user_name,
        rating: Number(r.rating),
        comment: r.comment,
        helpful_count: Number(r.helpful_count || 0),
        created_at: r.created_at,
        verified: true
      }))
    });
  } catch (e) {
    console.error('List reviews error:', e);
    res.status(500).json({ error: 'Failed to load reviews.' });
  }
});

app.post('/api/tools/:id/reviews', requireAuth, async (req, res) => {
  try {
    const tool = await db.getToolById(req.params.id);
    if (!tool || tool.status !== 'approved') return res.status(404).json({ error: 'Tool not found.' });
    const rating = Number(req.body.rating);
    const comment = safeStr(req.body.comment, 1000);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Rating must be between 1 and 5.' });
    }
    if (comment.length < 5) return res.status(400).json({ error: 'Review comment is too short.' });

    // one review per user per tool (simple rule) - update if exists
    const existing = (await db.listReviewsByTool(tool.id)).find(r => r.user_id === req.user.id);
    if (existing) {
      // update by delete+create for simplicity across both DBs
      await db.deleteReview(existing.id);
    }

    const review = await db.createReview({
      tool_id: tool.id,
      user_id: req.user.id,
      user_name: req.user.name,
      rating,
      comment
    });
    res.json({ ok: true, review: { ...review, verified: true } });
  } catch (e) {
    console.error('Create review error:', e);
    res.status(500).json({ error: 'Could not post review.' });
  }
});

app.post('/api/reviews/:id/helpful', requireAuth, async (req, res) => {
  try {
    const review = await db.getReviewById(req.params.id);
    if (!review) return res.status(404).json({ error: 'Review not found.' });
    const result = await db.addReviewHelpful(review.id, req.user.id);
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error('Helpful vote error:', e);
    res.status(500).json({ error: 'Could not record vote.' });
  }
});

// Pins
app.get('/api/pins', requireAuth, async (req, res) => {
  try {
    const [pins, pin_details] = await Promise.all([
      db.getUserPins(req.user.id),
      db.getUserPinDetails(req.user.id)
    ]);
    res.json({ pins, pin_details });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load pins.' });
  }
});

app.post('/api/pins/:toolId', requireAuth, async (req, res) => {
  try {
    const tool = await db.getToolById(req.params.toolId);
    if (!tool) return res.status(404).json({ error: 'Tool not found.' });
    const folder = safeStr(req.body && req.body.folder_name, 40) || 'General';
    const result = await db.togglePin(req.user.id, tool.id, folder);
    const [pins, pin_details] = await Promise.all([
      db.getUserPins(req.user.id),
      db.getUserPinDetails(req.user.id)
    ]);
    res.json({ ok: true, ...result, pins, pin_details });
  } catch (e) {
    res.status(500).json({ error: 'Failed to update pin.' });
  }
});

// Move an existing pin into a folder (Work, College, Coding, ...)
app.put('/api/pins/:toolId/folder', requireAuth, async (req, res) => {
  try {
    const folder = safeStr(req.body && req.body.folder_name, 40) || 'General';
    const result = await db.setPinFolder(req.user.id, req.params.toolId, folder);
    if (!result.ok) return res.status(404).json({ error: 'Pin not found.' });
    const pin_details = await db.getUserPinDetails(req.user.id);
    res.json({ ok: true, folder_name: result.folder_name, pin_details });
  } catch (e) {
    res.status(500).json({ error: 'Failed to move pin.' });
  }
});

// Report a broken / dead tool link
app.post('/api/tools/:id/report', async (req, res) => {
  try {
    const tool = await db.getToolById(req.params.id);
    if (!tool || tool.status !== 'approved') return res.status(404).json({ error: 'Tool not found.' });
    const reason = safeStr(req.body && req.body.reason, 300) || 'Broken or dead link';
    const auth = await getAuthUser(req);
    await db.createBrokenReport({ tool_id: tool.id, user_id: auth ? auth.id : null, reason });
    const updated = await db.getToolById(tool.id);
    res.json({ ok: true, reports_count: Number(updated && updated.reports_count || 0), message: 'Thanks! We will check this link.' });
  } catch (e) {
    console.error('Report tool error:', e);
    res.status(500).json({ error: 'Could not send your report.' });
  }
});

// Product Hunt style upvotes. Signed-in users get one persistent vote per tool;
// guests are tracked in localStorage by the client (no anonymous DB writes).
app.post('/api/tools/:id/upvote', async (req, res) => {
  try {
    const tool = await db.getToolById(req.params.id);
    if (!tool || tool.status !== 'approved') return res.status(404).json({ error: 'Tool not found.' });
    const auth = await getAuthUser(req);
    if (!auth) {
      return res.status(401).json({ error: 'Sign in to save your upvote.', requiresAuth: true, upvotes: Number(tool.upvotes || 0) });
    }
    const result = await db.upvoteTool(auth.id, tool.id);
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error('Upvote error:', e);
    res.status(500).json({ error: 'Could not record upvote.' });
  }
});

app.get('/api/upvotes', requireAuth, async (req, res) => {
  try {
    const upvoted = await db.getUserUpvotes(req.user.id);
    res.json({ upvoted });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load upvotes.' });
  }
});

/* ----------------------------- Workflow Stacks (public) ----------------------------- */

app.get('/api/stacks', async (req, res) => {
  try {
    const [stacks, tools] = await Promise.all([
      db.listStacks(),
      db.listTools({ status: 'approved' })
    ]);
    const byId = new Map(tools.map(t => [t.id, toolCard(t)]));
    res.json({
      stacks: stacks.map(s => ({
        ...s,
        tools: (s.tool_ids || []).map(id => byId.get(id)).filter(Boolean)
      }))
    });
  } catch (e) {
    console.error('List stacks error:', e);
    res.status(500).json({ error: 'Failed to load workflow stacks.' });
  }
});

app.post('/api/stacks/:id/click', async (req, res) => {
  try {
    const stack = await db.getStackById(req.params.id);
    if (!stack) return res.status(404).json({ error: 'Stack not found.' });
    const clicks = await db.incrementStackClicks(stack.id);
    res.json({ ok: true, clicks });
  } catch (e) {
    res.status(500).json({ error: 'Failed to track stack launch.' });
  }
});

/* ----------------------------- Missing-tool requests (public) ----------------------------- */

app.post('/api/requests', async (req, res) => {
  try {
    const query = safeStr(req.body.query, 160);
    const notes = safeStr(req.body.notes, 500);
    if (query.length < 2) return res.status(400).json({ error: 'Tell us which tool or task you are looking for.' });
    const auth = await getAuthUser(req);
    const request = await db.createToolRequest({ query, notes, user_id: auth ? auth.id : null });
    res.json({ ok: true, request, message: 'Request sent to the UseKit team.' });
  } catch (e) {
    console.error('Create tool request error:', e);
    res.status(500).json({ error: 'Could not send your request.' });
  }
});

/* ----------------------------- Public user toolkits ----------------------------- */

app.get('/api/u/:username', async (req, res) => {
  try {
    const user = await db.getUserByUsername(req.params.username);
    if (!user) return res.status(404).json({ error: 'Toolkit not found.' });
    const [pinIds, tools, ownedTools] = await Promise.all([
      db.getUserPins(user.id),
      db.listTools({ status: 'approved' }),
      db.listToolsBySubmitter(user.id)
    ]);
    const byId = new Map(tools.map(t => [t.id, toolCard(t)]));
    const pinnedTools = pinIds.map(id => byId.get(id)).filter(Boolean);
    const owned = ownedTools.filter(t => t.status === 'approved').map(toolCard);
    res.json({
      user: {
        name: user.name,
        username: user.username,
        created_at: user.created_at,
        owned_count: owned.length,
        pinned_count: pinnedTools.length
      },
      tools: pinnedTools,
      owned_tools: owned
    });
  } catch (e) {
    console.error('Public toolkit error:', e);
    res.status(500).json({ error: 'Failed to load toolkit.' });
  }
});

/* ----------------------------- Creator embed badge (SVG) ----------------------------- */

app.get('/badge/:slug.svg', async (req, res) => {
  try {
    const tool = await db.getToolBySlug(req.params.slug);
    if (!tool || tool.status !== 'approved') return res.status(404).type('text/plain').send('Badge not found');
    const reviews = await db.listReviewsByTool(tool.id);
    let rating = 4.9;
    if (reviews.length) {
      const avg = reviews.reduce((s, r) => s + Number(r.rating || 0), 0) / reviews.length;
      rating = Math.round(((avg + 4.9 * 5) / (reviews.length + 5)) * 10) / 10;
    }
    const name = escapeHtml(String(tool.name || 'Tool').slice(0, 24));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="280" height="58" viewBox="0 0 280 58" role="img" aria-label="Featured on UseKit, rated ${rating} out of 5">
  <rect x="1" y="1" width="278" height="56" rx="14" fill="#FFFFFF" stroke="#E2E8F0"/>
  <rect x="10" y="11" width="36" height="36" rx="11" fill="#0B0F19"/>
  <path d="M19 20v8a9 9 0 0 0 18 0v-8" fill="none" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round"/>
  <circle cx="38" cy="19" r="2.4" fill="#2563EB"/>
  <text x="56" y="24" font-family="'Plus Jakarta Sans',Inter,Arial,sans-serif" font-size="12.5" font-weight="700" fill="#0B0F19">Featured on UseKit</text>
  <text x="56" y="42" font-family="Inter,Arial,sans-serif" font-size="11" fill="#64748B">${name} · ★ ${rating.toFixed(1)}</text>
  <path d="m258 18 2.6 5.3 5.9.8-4.3 4.2 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.2 5.9-.8z" fill="#2563EB"/>
</svg>`;
    res.set('Content-Type', 'image/svg+xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=3600');
    res.send(svg);
  } catch (e) {
    console.error('Badge error:', e);
    res.status(500).type('text/plain').send('Error');
  }
});

/* ----------------------------- Admin API ----------------------------- */

app.get('/api/admin/summary', requireAdmin, async (req, res) => {
  try {
    const stats = await db.getStats();
    res.json({ stats });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load summary.' });
  }
});

app.get('/api/admin/tools', requireAdmin, async (req, res) => {
  try {
    const tools = await db.listTools({});
    res.json({ tools });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load tools.' });
  }
});

app.post('/api/admin/tools', requireAdmin, async (req, res) => {
  try {
    const name = safeStr(req.body.name, 80);
    const url = normalizeUrl(req.body.url);
    const description = safeStr(req.body.description, 800);
    const requestedCategory = safeStr(req.body.category, 40);
    const requestedTags = parseTags(req.body.tags);
    const badge = safeStr(req.body.badge, 20);
    const featured = !!req.body.featured;
    const is_new = !!req.body.is_new;
    const isMyTool = !!req.body.is_my_tool;
    const isPromoted = !!req.body.is_promoted;
    const isVerifiedMaker = !!req.body.is_verified_maker;
    const freeLimit = safeStr(req.body.free_limit, 80) || '100% Free';
    const makerChangelog = safeStr(req.body.maker_changelog, 2000);
    const trending_score = Math.max(0, Math.min(100, Number(req.body.trending_score || 0)));
    let logo = safeStr(req.body.logo, 1000);
    if (logo) logo = normalizeUrl(logo) || '';
    if (!name || !url) return res.status(400).json({ error: 'Name and a valid URL are required.' });

    if (!logo) {
      try { logo = (await scrapeLogoForUrl(url)).logo || ''; } catch { /* ignore */ }
    }

    const { category, tags } = withAutoSeo({
      name, description, url, category: requestedCategory, tags: requestedTags
    });

    const tool = await db.createTool({
      name, url, description, category, tags, logo, badge, featured, is_new, trending_score,
      status: 'approved',
      submitted_by: req.user.id,
      pricing: parsePricing(req.body.pricing),
      no_login: parseBool(req.body.no_login, true),
      no_watermark: parseBool(req.body.no_watermark, true),
      open_source: parseBool(req.body.open_source, false),
      is_my_tool: isMyTool,
      source_type: adminSourceType(req.body, isMyTool),
      is_promoted: isPromoted,
      is_verified_maker: isVerifiedMaker,
      free_limit: freeLimit,
      maker_changelog: makerChangelog
    });
    res.json({ ok: true, tool });
  } catch (e) {
    console.error('Admin create tool error:', e);
    res.status(500).json({ error: 'Failed to create tool.' });
  }
});

app.put('/api/admin/tools/:id', requireAdmin, async (req, res) => {
  try {
    const existing = await db.getToolById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Tool not found.' });

    const patch = {};
    if (req.body.name !== undefined) patch.name = safeStr(req.body.name, 80);
    if (req.body.url !== undefined) {
      const url = normalizeUrl(req.body.url);
      if (!url) return res.status(400).json({ error: 'Invalid URL.' });
      patch.url = url;
    }
    if (req.body.description !== undefined) patch.description = safeStr(req.body.description, 800);
    if (req.body.category !== undefined) patch.category = seo.normalizeCategory(safeStr(req.body.category, 40)) || 'Other';
    if (req.body.tags !== undefined) patch.tags = parseTags(req.body.tags);
    if (req.body.badge !== undefined) patch.badge = safeStr(req.body.badge, 20);
    if (req.body.featured !== undefined) patch.featured = !!req.body.featured;
    if (req.body.is_new !== undefined) patch.is_new = !!req.body.is_new;
    if (req.body.status !== undefined) patch.status = safeStr(req.body.status, 20);
    if (req.body.trending_score !== undefined) patch.trending_score = Math.max(0, Math.min(100, Number(req.body.trending_score || 0)));
    if (req.body.pricing !== undefined) patch.pricing = parsePricing(req.body.pricing);
    if (req.body.no_login !== undefined) patch.no_login = parseBool(req.body.no_login, true);
    if (req.body.no_watermark !== undefined) patch.no_watermark = parseBool(req.body.no_watermark, true);
    if (req.body.open_source !== undefined) patch.open_source = parseBool(req.body.open_source, false);
    if (req.body.free_limit !== undefined) patch.free_limit = safeStr(req.body.free_limit, 80) || '100% Free';
    if (req.body.is_promoted !== undefined) patch.is_promoted = !!req.body.is_promoted;
    if (req.body.is_verified_maker !== undefined) patch.is_verified_maker = !!req.body.is_verified_maker;
    if (req.body.maker_changelog !== undefined) patch.maker_changelog = safeStr(req.body.maker_changelog, 2000);
    if (req.body.is_my_tool !== undefined) {
      patch.is_my_tool = !!req.body.is_my_tool;
      // Official tools are always live: a marked "My Tool" must never sit hidden in pending.
      if (patch.is_my_tool) patch.status = 'approved';
    }
    if (req.body.source_type !== undefined) {
      const effectiveMyTool = patch.is_my_tool !== undefined ? patch.is_my_tool : !!existing.is_my_tool;
      patch.source_type = adminSourceType(req.body, effectiveMyTool);
    } else if (patch.is_my_tool !== undefined) {
      patch.source_type = patch.is_my_tool ? 'my_tool' : (existing.source_type === 'my_tool' ? 'manual' : (existing.source_type || 'manual'));
    }
    if (req.body.logo !== undefined) {
      const logo = safeStr(req.body.logo, 1000);
      patch.logo = logo ? (normalizeUrl(logo) || '') : '';
    }
    if (req.body.slug !== undefined) patch.slug = slugify(req.body.slug);

    // Auto-SEO tagger fills tags whenever the admin leaves them blank, when the
    // category is empty/Other, or when auto_seo is explicitly requested.
    const autoSeoRequested = req.body.auto_seo === true
      || (req.body.tags !== undefined && (!patch.tags || !patch.tags.length))
      || (req.body.category !== undefined && (!patch.category || patch.category === 'Other'));
    if (autoSeoRequested) {
      const auto = seo.autoGenerateSeoTags(
        patch.name || existing.name,
        patch.description !== undefined ? patch.description : existing.description,
        patch.url || existing.url,
        safeStr(req.body.keywords, 400)
      );
      if (req.body.tags === undefined || !patch.tags || !patch.tags.length) patch.tags = auto.tags;
      if ((req.body.category === undefined || !patch.category || patch.category === 'Other') && auto.category && auto.category !== 'Other') {
        patch.category = auto.category;
      }
    }

    // auto-scrape logo if explicitly requested by flag or if URL changed and logo empty
    if (req.body.autofetch_logo) {
      const target = patch.url || existing.url;
      try { patch.logo = (await scrapeLogoForUrl(target)).logo || (patch.logo || existing.logo || ''); } catch { /* ignore */ }
    }

    const tool = await db.updateTool(existing.id, patch);
    res.json({ ok: true, tool });
  } catch (e) {
    console.error('Admin update tool error:', e);
    res.status(500).json({ error: 'Failed to update tool.' });
  }
});

app.delete('/api/admin/tools/:id', requireAdmin, async (req, res) => {
  try {
    const result = await db.deleteTool(req.params.id);
    res.json({ ok: true, ...(result || {}) });
  } catch (e) {
    console.error('Admin delete tool error:', e);
    res.status(500).json({ error: e.message || 'Failed to delete tool.' });
  }
});

// Bulk delete tools: { ids: [...] } or { mode: 'all' }
app.post('/api/admin/tools/bulk-delete', requireAdmin, async (req, res) => {
  try {
    const mode = req.body && req.body.mode === 'all' ? 'all' : undefined;
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (mode !== 'all' && ids.length === 0) {
      return res.status(400).json({ error: 'Select at least one tool to delete.' });
    }
    const result = await db.deleteToolsBulk({ ids, mode });
    res.json({ ok: true, ...(result || {}) });
  } catch (e) {
    console.error('Admin bulk delete error:', e);
    res.status(500).json({ error: e.message || 'Failed to delete tools.' });
  }
});

app.post('/api/admin/tools/:id/approve', requireAdmin, async (req, res) => {
  try {
    const tool = await db.updateTool(req.params.id, { status: 'approved', badge: 'NEW', is_new: true });
    if (!tool) return res.status(404).json({ error: 'Tool not found.' });
    res.json({ ok: true, tool });
  } catch (e) {
    res.status(500).json({ error: 'Failed to approve tool.' });
  }
});

app.post('/api/admin/tools/:id/check-health', requireAdmin, async (req, res) => {
  try {
    const tool = await db.getToolById(req.params.id);
    if (!tool) return res.status(404).json({ error: 'Tool not found.' });
    const health = await checkToolHealth(tool);
    res.json({ ok: true, health });
  } catch (e) {
    console.error('Health check error:', e);
    res.status(500).json({ error: 'Health check failed.' });
  }
});

/* ----------------------------- Admin: Workflow Stacks ----------------------------- */

app.post('/api/admin/stacks', requireAdmin, async (req, res) => {
  try {
    const title = safeStr(req.body.title, 80);
    const description = safeStr(req.body.description, 400);
    const tool_ids = parseToolIds(req.body.tool_ids, 8);
    if (title.length < 3) return res.status(400).json({ error: 'Stack title must be at least 3 characters.' });
    if (tool_ids.length < 2) return res.status(400).json({ error: 'Choose at least two tools for a workflow stack.' });
    const existing = await db.listTools({});
    const validIds = new Set(existing.map(t => t.id));
    const missing = tool_ids.filter(id => !validIds.has(id));
    if (missing.length) return res.status(400).json({ error: 'One or more selected tools no longer exist.' });
    const stack = await db.createStack({ title, description, tool_ids });
    res.json({ ok: true, stack });
  } catch (e) {
    console.error('Admin create stack error:', e);
    res.status(500).json({ error: 'Failed to create workflow stack.' });
  }
});

app.delete('/api/admin/stacks/:id', requireAdmin, async (req, res) => {
  try {
    await db.deleteStack(req.params.id);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to delete workflow stack.' });
  }
});

/* ----------------------------- Admin: Tool Requests ----------------------------- */

app.get('/api/admin/requests', requireAdmin, async (req, res) => {
  try {
    const requests = await db.listToolRequests();
    res.json({ requests });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load tool requests.' });
  }
});

app.delete('/api/admin/requests/:id', requireAdmin, async (req, res) => {
  try {
    await db.deleteToolRequest(req.params.id);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to delete tool request.' });
  }
});

app.post('/api/admin/scrape-logo', requireAdmin, async (req, res) => {
  try {
    const url = normalizeUrl(req.body.url);
    if (!url) return res.status(400).json({ error: 'A valid URL is required.' });
    const result = await scrapeLogoForUrl(url);
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error('Scrape logo error:', e.message);
    res.status(400).json({ error: 'Could not fetch logo from that site. You can paste a logo URL manually.' });
  }
});

// Fetch + persist real logos for a batch of tools (admin batch tool + startup backfill).
async function fetchLogosForTools({ ids = [], missingOnly = true, force = false, limit = 25 } = {}) {
  const all = await db.listTools({});
  const wantedIds = new Set((Array.isArray(ids) ? ids : []).map(String));
  let targets = all.filter(t => {
    if (wantedIds.size) return wantedIds.has(String(t.id));
    if (force) return true;
    return missingOnly ? !t.logo : true;
  });
  const total = targets.length;
  const cap = Math.max(1, Math.min(60, Number(limit) || 25));
  targets = targets.slice(0, cap);

  const results = [];
  let updated = 0;
  let failed = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < targets.length) {
      const tool = targets[cursor++];
      try {
        const url = normalizeUrl(tool.url);
        if (!url) throw new Error('Invalid URL');
        const scraped = await scrapeLogoForUrl(url);
        const logo = scraped.logo || googleFaviconUrl(url) || '';
        if (!logo) throw new Error('No logo found');
        await db.updateTool(tool.id, { logo });
        updated++;
        results.push({ id: tool.id, name: tool.name, ok: true, logo });
      } catch (e) {
        failed++;
        results.push({ id: tool.id, name: tool.name, ok: false, error: e.message || 'Failed' });
      }
    }
  }
  const workers = Math.min(4, Math.max(1, targets.length));
  await Promise.all(Array.from({ length: workers }, () => worker()));

  const after = await db.listTools({});
  const remaining = after.filter(t => !t.logo).length;
  return { total, processed: targets.length, updated, failed, remaining, results };
}

app.post('/api/admin/tools/fetch-logos', requireAdmin, async (req, res) => {
  try {
    const result = await fetchLogosForTools({
      ids: Array.isArray(req.body && req.body.ids) ? req.body.ids : [],
      missingOnly: !(req.body && req.body.missingOnly === false),
      force: !!(req.body && req.body.force),
      limit: Number(req.body && req.body.limit) || 25
    });
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error('Batch logo fetch error:', e);
    res.status(500).json({ error: 'Could not fetch logos right now.' });
  }
});

// Admin: auto-generate SEO tags/category from the current form values.
app.post('/api/admin/seo-tags', requireAdmin, (req, res) => {
  const name = safeStr(req.body.name, 120);
  const description = safeStr(req.body.description, 800);
  const url = normalizeUrl(req.body.url) || safeStr(req.body.url, 300);
  const keywords = safeStr(req.body.keywords, 400);
  if (!name && !description) return res.status(400).json({ error: 'Add a name or description first.' });
  const result = seo.autoGenerateSeoTags(name, description, url, keywords);
  res.json({ ok: true, ...result });
});

// Admin: users
app.get('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    const users = await db.listUsers();
    res.json({ users });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load users.' });
  }
});

// Admin: reviews moderation
app.get('/api/admin/reviews', requireAdmin, async (req, res) => {
  try {
    // gather all reviews across tools (simple approach; fine for this scale)
    const tools = await db.listTools({});
    const all = [];
    for (const t of tools) {
      const revs = await db.listReviewsByTool(t.id);
      for (const r of revs) all.push({ ...r, tool_name: t.name, tool_slug: t.slug });
    }
    all.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    res.json({ reviews: all.slice(0, 300) });
  } catch (e) {
    console.error('Admin reviews error:', e);
    res.status(500).json({ error: 'Failed to load reviews.' });
  }
});

app.delete('/api/admin/reviews/:id', requireAdmin, async (req, res) => {
  try {
    await db.deleteReview(req.params.id);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to delete review.' });
  }
});

// Admin: post an "Official Reply" under a review.
app.put('/api/admin/reviews/:id/reply', requireAdmin, async (req, res) => {
  try {
    const reply = safeStr(req.body.reply, 1000);
    const saved = await db.setReviewReply(req.params.id, reply);
    if (!saved) return res.status(404).json({ error: 'Review not found.' });
    res.json({ ok: true, admin_reply: reply });
  } catch (e) {
    console.error('Review reply error:', e);
    res.status(500).json({ error: 'Failed to save reply.' });
  }
});

/* ----------------------------- Admin: discovery, settings, reports ----------------------------- */

app.get('/api/admin/settings', requireAdmin, async (req, res) => {
  try {
    const [enabled, publish, lastDiscover] = await Promise.all([
      db.getSetting('auto_discover_enabled'),
      db.getSetting('auto_discover_publish'),
      db.getSetting('last_discover_at')
    ]);
    res.json({
      settings: {
        auto_discover_enabled: enabled === undefined ? '1' : String(enabled),
        auto_discover_publish: publish === undefined ? '1' : String(publish),
        last_discover_at: lastDiscover === undefined ? '0' : String(lastDiscover)
      }
    });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load settings.' });
  }
});

app.post('/api/admin/settings', requireAdmin, async (req, res) => {
  try {
    const body = req.body || {};
    if (body.auto_discover_enabled !== undefined) {
      await db.setSetting('auto_discover_enabled', parseBool(body.auto_discover_enabled, true) ? '1' : '0');
    }
    if (body.auto_discover_publish !== undefined) {
      await db.setSetting('auto_discover_publish', parseBool(body.auto_discover_publish, true) ? '1' : '0');
    }
    const [enabled, publish, lastDiscover] = await Promise.all([
      db.getSetting('auto_discover_enabled'),
      db.getSetting('auto_discover_publish'),
      db.getSetting('last_discover_at')
    ]);
    res.json({
      ok: true,
      settings: {
        auto_discover_enabled: enabled === undefined ? '1' : String(enabled),
        auto_discover_publish: publish === undefined ? '1' : String(publish),
        last_discover_at: lastDiscover === undefined ? '0' : String(lastDiscover)
      }
    });
  } catch (e) {
    console.error('Save settings error:', e);
    res.status(500).json({ error: 'Failed to save settings.' });
  }
});

app.post('/api/admin/discover-now', requireAdmin, async (req, res) => {
  try {
    const result = await discover.runTrendingDiscovery(db);
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error('Discover now error:', e);
    res.status(500).json({ error: e.message || 'Trending discovery failed.' });
  }
});

app.get('/api/admin/reports', requireAdmin, async (req, res) => {
  try {
    const reports = await db.listBrokenReports();
    res.json({ reports });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load reports.' });
  }
});

app.delete('/api/admin/reports/:id', requireAdmin, async (req, res) => {
  try {
    const removed = await db.deleteBrokenReport(req.params.id);
    if (!removed) return res.status(404).json({ error: 'Report not found.' });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to delete report.' });
  }
});

/* ----------------------------- Admin: creator claims ----------------------------- */

app.get('/api/admin/claims', requireAdmin, async (req, res) => {
  try {
    const claims = await db.listToolClaims();
    res.json({ claims });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load claims.' });
  }
});

app.post('/api/admin/claims/:id/approve', requireAdmin, async (req, res) => {
  try {
    const claim = await db.getToolClaimById(req.params.id);
    if (!claim) return res.status(404).json({ error: 'Claim not found.' });
    await db.setToolClaimStatus(claim.id, 'approved');
    const tool = await db.updateTool(claim.tool_id, { is_verified_maker: true });
    if (!tool) return res.status(404).json({ error: 'Tool for this claim no longer exists.' });
    res.json({ ok: true, tool: toolCard(tool), message: 'Claim approved - maker badge enabled.' });
  } catch (e) {
    console.error('Approve claim error:', e);
    res.status(500).json({ error: 'Failed to approve claim.' });
  }
});

app.post('/api/admin/claims/:id/reject', requireAdmin, async (req, res) => {
  try {
    const claim = await db.getToolClaimById(req.params.id);
    if (!claim) return res.status(404).json({ error: 'Claim not found.' });
    await db.setToolClaimStatus(claim.id, 'rejected');
    res.json({ ok: true, message: 'Claim rejected.' });
  } catch (e) {
    res.status(500).json({ error: 'Failed to reject claim.' });
  }
});

/* ----------------------------- Admin: prompts & cheat-sheets ----------------------------- */

app.post('/api/admin/prompts', requireAdmin, async (req, res) => {
  try {
    const title = safeStr(req.body && req.body.title, 140);
    const prompt_text = safeStr(req.body && req.body.prompt_text, 4000);
    const category = safeStr(req.body && req.body.category, 40) || 'General';
    const role_tag = safeStr(req.body && req.body.role_tag, 30) || 'all';
    if (title.length < 3) return res.status(400).json({ error: 'Give the prompt a title (3+ characters).' });
    if (prompt_text.length < 10) return res.status(400).json({ error: 'Prompt text is too short.' });
    const prompt = await db.createPrompt({ title, category, role_tag, prompt_text });
    res.json({ ok: true, prompt });
  } catch (e) {
    console.error('Create prompt error:', e);
    res.status(500).json({ error: 'Failed to create prompt.' });
  }
});

app.delete('/api/admin/prompts/:id', requireAdmin, async (req, res) => {
  try {
    const removed = await db.deletePrompt(req.params.id);
    if (!removed) return res.status(404).json({ error: 'Prompt not found.' });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to delete prompt.' });
  }
});

/* ----------------------------- Admin: sponsor inquiries ----------------------------- */

app.get('/api/admin/inquiries', requireAdmin, async (req, res) => {
  try {
    const inquiries = await db.listSponsorInquiries();
    res.json({ inquiries });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load inquiries.' });
  }
});

app.delete('/api/admin/inquiries/:id', requireAdmin, async (req, res) => {
  try {
    const removed = await db.deleteSponsorInquiry(req.params.id);
    if (!removed) return res.status(404).json({ error: 'Inquiry not found.' });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to delete inquiry.' });
  }
});
/* ----------------------------- SEO: sitemap + robots ----------------------------- */

function getBaseUrl(req) {
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

app.get('/robots.txt', (req, res) => {
  const base = getBaseUrl(req);
  res.type('text/plain').send(`User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`);
});

app.get('/sitemap.xml', async (req, res) => {
  try {
    const base = getBaseUrl(req);
    const tools = await db.listTools({ status: 'approved' });
    const staticUrls = [
      { loc: `${base}/`, changefreq: 'daily', priority: '1.0' },
      { loc: `${base}/my-tools`, changefreq: 'daily', priority: '0.95' },
      { loc: `${base}/trending`, changefreq: 'daily', priority: '0.9' },
      { loc: `${base}/start`, changefreq: 'monthly', priority: '0.5' },
      { loc: `${base}/advertise`, changefreq: 'monthly', priority: '0.5' },
      { loc: `${base}/?sort=top`, changefreq: 'daily', priority: '0.8' },
      { loc: `${base}/?sort=new`, changefreq: 'daily', priority: '0.8' }
    ];
    for (const topic of seo.BEST_TOPICS) {
      staticUrls.push({ loc: `${base}/best/${topic.slug}`, changefreq: 'daily', priority: '0.8' });
    }
    const cardsForPairs = tools.map(toolCard);
    for (const [a, b] of seo.compareSitemapPairs(cardsForPairs, 30)) {
      staticUrls.push({ loc: `${base}/compare/${encodeURIComponent(a.slug || a.id)}-vs-${encodeURIComponent(b.slug || b.id)}`, changefreq: 'weekly', priority: '0.6' });
    }
    const categories = [...new Set(tools.map(t => t.category).filter(Boolean))];
    for (const c of categories) {
      staticUrls.push({ loc: `${base}/category/${encodeURIComponent(c)}`, changefreq: 'weekly', priority: '0.6' });
      staticUrls.push({ loc: `${base}/?category=${encodeURIComponent(c)}`, changefreq: 'weekly', priority: '0.6' });
    }
    const tags = [...new Set(tools.flatMap(t => (t.tags || [])).filter(Boolean))].slice(0, 200);
    for (const tag of tags) {
      staticUrls.push({ loc: `${base}/tag/${encodeURIComponent(tag)}`, changefreq: 'weekly', priority: '0.5' });
    }
    const urls = [
      ...staticUrls,
      ...tools.map(t => {
        const rawDate = t.updated_at || t.created_at;
        const parsedDate = rawDate ? new Date(rawDate) : new Date();
        const lastmod = Number.isNaN(parsedDate.getTime()) ? nowISO().slice(0, 10) : parsedDate.toISOString().slice(0, 10);
        return {
          loc: `${base}/tool/${encodeURIComponent(t.slug || t.id)}`,
          lastmod,
          changefreq: 'weekly',
          priority: t.featured ? '0.9' : '0.7'
        };
      })
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      urls.map(u => `  <url>\n    <loc>${escapeHtml(u.loc)}</loc>${u.lastmod ? `\n    <lastmod>${u.lastmod}</lastmod>` : ''}\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`).join('\n') +
      `\n</urlset>`;
    res.type('application/xml').send(xml);
  } catch (e) {
    console.error('Sitemap error:', e);
    res.status(500).type('text/plain').send('Could not generate sitemap');
  }
});

/* ----------------------------- Tool detail page (SSR/meta) ----------------------------- */

function relatedToolsFor(tool, allTools, limit = 4) {
  const baseTags = new Set((tool.tags || []).map(t => String(t).toLowerCase()));
  return (allTools || [])
    .filter(t => t.id !== tool.id && t.status === 'approved')
    .map(t => {
      let score = 0;
      if (t.category && t.category === tool.category) score += 3;
      score += (t.tags || []).filter(tag => baseTags.has(String(tag).toLowerCase())).length;
      return { t, score };
    })
    .filter(x => x.score > 0)
    .sort((a, b) =>
      (Number(b.t.is_my_tool) - Number(a.t.is_my_tool))
      || (b.score - a.score)
      || (Number(b.t.trending_score || 0) - Number(a.t.trending_score || 0))
      || (Number(b.t.clicks || 0) - Number(a.t.clicks || 0)))
    .slice(0, limit)
    .map(x => x.t);
}

function renderToolNotFoundPage(baseUrl, slug) {
  const readable = escapeHtml(String(slug || '').replace(/[-_]+/g, ' ').trim() || 'this tool');
  const home = escapeHtml(baseUrl || '');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>Tool not found — UseKit</title>
  <meta name="robots" content="noindex,follow" />
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />
  <link rel="stylesheet" href="/css/style.css" />
  <script>document.documentElement.classList.add('js');</script>
</head>
<body class="tp-body tool-view">
  <div class="page-bg" aria-hidden="true"><div class="page-glow page-glow-a"></div><div class="page-glow page-glow-b"></div></div>
  <header class="site-header scrolled tp-header">
    <div class="container nav-wrap">
      <a class="brand" href="/" aria-label="UseKit home">
        <span class="brand-mark" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="2.5" y="2.5" width="19" height="19" rx="6" fill="#0B0F19"/><path d="M7.5 8.2v4.4a4.5 4.5 0 0 0 9 0V8.2" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/><circle cx="16.6" cy="7.4" r="1.4" fill="#2563EB"/></svg></span>
        <span class="brand-name">UseKit</span>
      </a>
      <nav class="nav-links"><a href="/">Home</a><a href="/#directory">Directory</a><a href="/trending">Trending</a><a href="/my-tools">Official Tools</a><a href="/advertise">Advertise</a></nav>
    </div>
  </header>
  <main class="tp-main">
    <div class="container">
      <section class="tp-notfound">
        <span class="tp-notfound-code">404</span>
        <h1>We couldn't find “${readable}”</h1>
        <p>This tool may have been renamed or removed from the catalog. Browse the directory to discover something just as useful.</p>
        <div class="tp-notfound-actions">
          <a class="btn btn-dark" href="/#directory">Browse all tools</a>
          <a class="btn btn-soft" href="/trending">See what's trending</a>
        </div>
      </section>
    </div>
  </main>
  <footer class="tp-footer">
    <div class="container tp-footer-inner">
      <div><strong>UseKit</strong><span class="tp-muted">Curated browser tools — open, compare, and get things done.</span></div>
      <div class="tp-footer-links"><a href="${home}/#directory">Directory</a><a href="${home}/trending">Trending</a><a href="${home}/advertise">Advertise</a></div>
    </div>
  </footer>
</body>
</html>`;
}

app.get('/tool/:slug', async (req, res) => {
  const slug = String(req.params.slug || '').trim();
  const base = getBaseUrl(req);
  try {
    const tool = await db.getToolBySlug(slug);
    if (!tool || tool.status !== 'approved') {
      res.status(404).set('Cache-Control', 'no-store');
      return res.type('html').send(versionAssets(renderToolNotFoundPage(base, slug)));
    }
    const [allTools, reviewsRaw, user] = await Promise.all([
      db.listTools({ status: 'approved' }).catch(() => []),
      db.listReviewsByTool(tool.id).catch(() => []),
      getAuthUser(req).catch(() => null)
    ]);
    const reviews = (Array.isArray(reviewsRaw) ? reviewsRaw : []).filter(r => !r.deleted_at);
    const related = relatedToolsFor(tool, allTools, 4);
    const html = toolPage.renderToolPage(tool, { baseUrl: base, related, reviews, user });
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(versionAssets(html));
  } catch (e) {
    console.error('Tool page error:', e);
    res.status(500).set('Cache-Control', 'no-store').type('html').send(versionAssets(renderToolNotFoundPage(base, slug)));
  }
});

// Convenience: tool by slug (API)
app.get('/api/tools/slug/:slug', async (req, res) => {
  try {
    const tool = await db.getToolBySlug(req.params.slug);
    if (!tool || tool.status !== 'approved') return res.status(404).json({ error: 'Tool not found.' });
    res.json({ tool: toolCard(tool) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load tool.' });
  }
});

/* ----------------------------- SSR storefront (SEO-first, hydrated by app.js) ----------------------------- */

const INDEX_HTML_PATH = path.join(__dirname, 'public', 'index.html');

async function getSsrTools() {
  return (await db.listTools({ status: 'approved' })).map(toolCard);
}

async function sendSsrIndex(req, res, opts = {}) {
  const base = getBaseUrl(req);
  try {
    const all = await getSsrTools();
    const list = typeof opts.toolFilter === 'function' ? all.filter(opts.toolFilter) : all;
    const canonicalPath = opts.canonicalPath || '/';
    const seoOut = seo.buildSeoHeadAndSchema(list, {
      title: opts.title,
      description: opts.description,
      url: base + canonicalPath,
      canonical: base + canonicalPath,
      origin: base,
      keywords: opts.keywords,
      listName: opts.listName,
      breadcrumbs: opts.breadcrumbs
        ? opts.breadcrumbs.map(b => ({ ...b, url: base + b.path }))
        : [{ name: 'Home', url: base + '/' }]
    });
    // Crawlers get the pre-rendered tool cards inside the grid. Real browsers get
    // the same head/schema/counts and hydrate the interactive cards themselves, so
    // there is never an empty "0 tools" shell served to Googlebot.
    const ua = String(req.headers['user-agent'] || '');
    const isCrawler = /googlebot|bingbot|yandex|duckduckbot|baiduspider|slurp|facebookexternalhit|twitterbot|linkedinbot|embedly|pinterest|slackbot|discordbot|whatsapp|telegrambot|applebot|petalbot|curl|wget|python-requests|\bnode\b/i.test(ua);
    const wantsGrid = isCrawler || String(req.query.ssr || '') === '1';
    const toolsHtml = wantsGrid ? seo.renderSsrToolListHtml(list) : '';
    const counts = {
      heroToolCount: all.length.toLocaleString('en-US'),
      resultsCount: String(list.length),
      metricTools: all.length.toLocaleString('en-US'),
      metricCategories: String(new Set(all.map(t => t.category)).size),
      officialToolsCount: String(all.filter(t => t.is_my_tool).length)
    };
    const html = seo.injectIndexHtml(fs.readFileSync(INDEX_HTML_PATH, 'utf8'), { seo: seoOut, toolsHtml, counts });
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(versionAssets(html));
  } catch (e) {
    console.error('SSR page error:', e);
    sendVersionedHtml(res, 'index.html');
  }
}

app.get('/', (req, res) => sendSsrIndex(req, res, {
  title: 'UseKit — Elevate Your Web Workflow',
  description: 'UseKit is a curated directory of the best browser-native web tools: AI, design, PDF, developer, writing and productivity apps you can launch in one click.',
  keywords: ['web tools', 'browser tools', 'online tools', 'ai tools', 'free tools']
}));

app.get('/my-tools', (req, res) => sendSsrIndex(req, res, {
  title: 'My Tools (Built by Us) — Official UseKit Tools',
  description: 'Official browser tools and websites built by the UseKit team. Launch every My Tool instantly, free in your browser.',
  toolFilter: t => t.is_my_tool,
  listName: 'Official tools built by UseKit',
  canonicalPath: '/my-tools',
  keywords: ['my tools', 'official tools', 'usekit tools', 'built by usekit'],
  breadcrumbs: [{ name: 'Home', path: '/' }, { name: 'My Tools', path: '/my-tools' }]
}));

app.get('/tag/:tag', (req, res) => {
  const tag = String(req.params.tag || '').slice(0, 40);
  return sendSsrIndex(req, res, {
    title: `#${tag} Tools — UseKit`,
    description: `Browser tools tagged #${tag}. Free, hand-reviewed web apps you can launch instantly on UseKit.`,
    toolFilter: t => (t.tags || []).some(x => String(x).toLowerCase() === tag.toLowerCase()),
    listName: `Tools tagged ${tag}`,
    canonicalPath: `/tag/${encodeURIComponent(tag)}`,
    keywords: [tag, `${tag} tools`, 'web tools'],
    breadcrumbs: [{ name: 'Home', path: '/' }, { name: `#${tag}`, path: `/tag/${encodeURIComponent(tag)}` }]
  });
});

app.get('/category/:cat', (req, res) => {
  const cat = String(req.params.cat || '').slice(0, 40);
  return sendSsrIndex(req, res, {
    title: `${cat} Tools — UseKit`,
    description: `The best ${cat} browser tools and web apps, curated and free to launch on UseKit.`,
    toolFilter: t => String(t.category || '').toLowerCase() === cat.toLowerCase(),
    listName: `${cat} tools`,
    canonicalPath: `/category/${encodeURIComponent(cat)}`,
    keywords: [cat, `${cat} tools`, 'web tools'],
    breadcrumbs: [{ name: 'Home', path: '/' }, { name: cat, path: `/category/${encodeURIComponent(cat)}` }]
  });
});

// Admin page: versioned assets so a deploy never mixes old CSS with new HTML.
app.get('/admin', (req, res) => sendVersionedHtml(res, 'admin.html'));

/* ----------------------------- SEO landing pages: /best, /compare, /trending ----------------------------- */

const BRAND_MARK_SVG = `<span class="brand-mark" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="2.5" y="2.5" width="19" height="19" rx="6" fill="#0B0F19"/><path d="M7.5 8.2v4.4a4.5 4.5 0 0 0 9 0V8.2" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/><circle cx="16.6" cy="7.4" r="1.4" fill="#2563EB"/></svg></span>`;

function weeklyUsers(tool, ratingCount) {
  return Math.max(120, Number(tool.clicks || 0) + Math.round(Number(ratingCount || 0) * 2.5));
}

function formatNumberServer(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function renderLandingPage(req, {
  title, description, canonicalPath, h1, sub, tools = [], relatedLinks = [], bodyExtra = '', listName = '', faq = null
}) {
  const base = getBaseUrl(req);
  const canonical = base + canonicalPath;
  const cards = (tools || []).map(toolCard);
  const seoOut = seo.buildSeoHeadAndSchema(cards, {
    title,
    description,
    url: canonical,
    canonical,
    origin: base,
    listName: listName || h1,
    breadcrumbs: [{ name: 'Home', url: base + '/' }, { name: h1, url: canonical }],
    faq: faq || undefined
  });
  const cardsHtml = seo.renderSsrToolListHtml(cards);
  const related = relatedLinks.map(l => `<a class="landing-related-link" href="${escapeHtml(l.href)}">${escapeHtml(l.label)}</a>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover" />
  <title>${escapeHtml(seoOut.title)}</title>
  <meta name="description" content="${escapeHtml(seoOut.description)}" />
  <meta name="theme-color" content="#EEF4FF" />
  <link rel="manifest" href="/manifest.json" />
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />
  <link rel="apple-touch-icon" href="/icon-192.png" />
  <link rel="alternate" type="application/rss+xml" title="UseKit RSS" href="/rss.xml" />
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
  ${seoOut.headHtml}
</head>
<body class="landing-body">
  <div class="page-bg" aria-hidden="true"><div class="page-glow page-glow-a"></div><div class="page-glow page-glow-b"></div><div class="page-grid"></div></div>
  <header class="site-header scrolled">
    <div class="container nav-wrap">
      <a class="brand" href="/" aria-label="UseKit home">
        ${BRAND_MARK_SVG}
        <span class="brand-name">UseKit</span>
      </a>
      <nav class="nav-links landing-nav" aria-label="UseKit pages">
        <a href="/">Directory</a>
        <a href="/my-tools">My Tools</a>
        <a href="/trending">Trending</a>
        <a href="/start">Start Page</a>
        <a href="/advertise">Advertise</a>
      </nav>
      <div class="nav-actions"><a class="btn btn-dark btn-small" href="/">Open Store</a></div>
    </div>
  </header>
  <main class="landing-main">
    <div class="container">
      <nav class="landing-breadcrumbs" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">/</span><span aria-current="page">${escapeHtml(h1)}</span></nav>
      <header class="landing-head">
        <p class="eyebrow"><span class="eyebrow-dot" aria-hidden="true"></span>${escapeHtml(listName || 'Curated on UseKit')}</p>
        <h1 class="landing-title">${escapeHtml(h1)}</h1>
        <p class="landing-sub">${escapeHtml(sub)}</p>
      </header>
      ${bodyExtra}
      ${cardsHtml
        ? `<div class="tools-grid landing-grid">${cardsHtml}</div>`
        : `<div class="empty-state"><h3>No tools here yet</h3><p>Check the full directory for more tools.</p><a class="btn btn-dark" href="/">Browse all tools</a></div>`}
      ${related ? `<section class="landing-related" aria-label="Related pages"><h2 class="landing-related-title">Keep exploring</h2><div class="landing-related-links">${related}</div></section>` : ''}
    </div>
  </main>
  <footer class="site-footer simple-footer">
    <div class="container footer-bottom">
      <span>© ${new Date().getFullYear()} UseKit. Built for the web.</span>
      <span class="muted"><a href="/rss.xml">RSS</a> · <a href="/sitemap.xml">Sitemap</a> · <a href="/advertise">Advertise</a></span>
    </div>
  </footer>
</body>
</html>`;
}

function sendLanding(req, res, opts, status = 200) {
  try {
    const html = renderLandingPage(req, opts);
    res.set('Cache-Control', 'no-cache');
    res.status(status).type('html').send(versionAssets(html));
  } catch (e) {
    console.error('Landing page error:', e);
    res.status(500).type('html').send('<h1>Something went wrong</h1><p><a href="/">Back to UseKit</a></p>');
  }
}

app.get('/best/:topic', async (req, res) => {
  const topic = seo.bestTopicBySlug(req.params.topic);
  const relatedLinks = seo.BEST_TOPICS
    .filter(t => !topic || t.slug !== topic.slug)
    .slice(0, 8)
    .map(t => ({ href: `/best/${t.slug}`, label: t.h1 }));
  if (!topic) {
    return sendLanding(req, res, {
      title: 'Topic Not Found — UseKit',
      description: 'That topic page does not exist. Browse the best free browser tools on UseKit instead.',
      canonicalPath: `/best/${encodeURIComponent(req.params.topic)}`,
      h1: 'Topic not found',
      sub: 'Try one of our curated topics below.',
      tools: [],
      relatedLinks
    }, 404);
  }
  try {
    const all = await db.listTools({ status: 'approved' });
    const tools = seo.toolsForBestTopic(topic, all);
    const ratings = await db.getRatingSummary(tools.map(t => t.id));
    const enriched = tools.map(t => ({ ...t, rating_avg: ratings[t.id] ? ratings[t.id].avg : 0, rating_count: ratings[t.id] ? ratings[t.id].count : 0 }));
    sendLanding(req, res, {
      title: `${topic.h1} (${enriched.length}) — UseKit`,
      description: topic.description,
      canonicalPath: `/best/${topic.slug}`,
      h1: topic.h1,
      sub: topic.description,
      tools: enriched,
      listName: `${topic.label} · ${enriched.length} tool${enriched.length === 1 ? '' : 's'}`,
      relatedLinks
    });
  } catch (e) {
    console.error('Best topic error:', e);
    res.status(500).type('html').send('<h1>Could not load this page</h1><p><a href="/">Back to UseKit</a></p>');
  }
});

app.get('/compare/:pair', async (req, res) => {
  const pair = String(req.params.pair || '');
  const splitAt = pair.toLowerCase().indexOf('-vs-');
  const aSlug = splitAt > 0 ? pair.slice(0, splitAt) : '';
  const bSlug = splitAt > 0 ? pair.slice(splitAt + 4) : '';
  let a = null;
  let b = null;
  if (aSlug && bSlug) {
    a = await db.getToolBySlug(aSlug).catch(() => null);
    b = await db.getToolBySlug(bSlug).catch(() => null);
  }
  const canonicalPath = `/compare/${encodeURIComponent(pair)}`;
  if (!a || !b || a.status !== 'approved' || b.status !== 'approved' || a.id === b.id) {
    return sendLanding(req, res, {
      title: 'Comparison Not Found — UseKit',
      description: 'We could not find both tools for that comparison. Browse all browser tools on UseKit.',
      canonicalPath,
      h1: 'Comparison not found',
      sub: 'Both tools need to exist for a side-by-side comparison.',
      tools: [],
      relatedLinks: [{ href: '/', label: 'Browse all tools' }, { href: '/trending', label: 'Trending tools' }]
    }, 404);
  }
  const ratings = await db.getRatingSummary([a.id, b.id]);
  const ra = ratings[a.id] || { avg: 0, count: 0 };
  const rb = ratings[b.id] || { avg: 0, count: 0 };
  const row = (label, va, vb) => `<tr><th scope="row">${escapeHtml(label)}</th><td>${va}</td><td>${vb}</td></tr>`;
  const yesNo = v => v ? '<span class="compare-yes">Yes</span>' : '<span class="compare-no">No</span>';
  const table = `
    <div class="compare-ssr-wrap">
      <table class="compare-table compare-ssr-table">
        <thead><tr><th class="compare-row-label">Feature</th><th>${escapeHtml(a.name)}</th><th>${escapeHtml(b.name)}</th></tr></thead>
        <tbody>
          ${row('Pricing', escapeHtml(a.pricing || 'free'), escapeHtml(b.pricing || 'free'))}
          ${row('Free Limit', escapeHtml(a.free_limit || '100% Free'), escapeHtml(b.free_limit || '100% Free'))}
          ${row('No Signup Required', yesNo(a.no_login), yesNo(b.no_login))}
          ${row('No Watermark', yesNo(a.no_watermark), yesNo(b.no_watermark))}
          ${row('Open Source', yesNo(a.open_source), yesNo(b.open_source))}
          ${row('Trust Score', `${seo.computeTrustScore(a)}/100`, `${seo.computeTrustScore(b)}/100`)}
          ${row('Rating', ra.count ? `★ ${ra.avg.toFixed(1)} (${ra.count})` : '★ New', rb.count ? `★ ${rb.avg.toFixed(1)} (${rb.count})` : '★ New')}
          ${row('Uptime Speed', escapeHtml(a.uptime_status === 'online' ? `Online${a.uptime_ms ? ` · ${a.uptime_ms}ms` : ''}` : a.uptime_status === 'slow' ? 'Slow' : a.uptime_status === 'offline' ? 'Offline' : 'Not checked'), escapeHtml(b.uptime_status === 'online' ? `Online${b.uptime_ms ? ` · ${b.uptime_ms}ms` : ''}` : b.uptime_status === 'slow' ? 'Slow' : b.uptime_status === 'offline' ? 'Offline' : 'Not checked'))}
          ${row('Weekly Users', formatNumberServer(weeklyUsers(a, ra.count)), formatNumberServer(weeklyUsers(b, rb.count)))}
          ${row('Launch', `<a class="btn btn-dark btn-small" href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer">Launch ↗</a>`, `<a class="btn btn-dark btn-small" href="${escapeHtml(b.url)}" target="_blank" rel="noopener noreferrer">Launch ↗</a>`)}
        </tbody>
      </table>
    </div>`;
  sendLanding(req, res, {
    title: `${a.name} vs ${b.name} — Compare on UseKit`,
    description: `Side-by-side comparison of ${a.name} and ${b.name}: pricing, free limits, trust score, uptime speed and more.`,
    canonicalPath,
    h1: `${a.name} vs ${b.name}`,
    sub: 'Honest facts side by side so you can pick the right tool for the job.',
    tools: [{ ...a, rating_avg: ra.avg, rating_count: ra.count }, { ...b, rating_avg: rb.avg, rating_count: rb.count }],
    listName: 'Side-by-side comparison',
    bodyExtra: table,
    relatedLinks: [
      { href: `/tool/${encodeURIComponent(a.slug)}`, label: `${a.name} details` },
      { href: `/tool/${encodeURIComponent(b.slug)}`, label: `${b.name} details` },
      { href: `/best/${(a.category || 'Other').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-tools`, label: `More ${a.category || 'web'} tools` }
    ]
  });
});

app.get('/trending', async (req, res) => {
  try {
    const tools = await getSsrTools();
    const ranked = tools.slice()
      .sort((a, b) => ((b.upvotes * 10 + b.clicks) - (a.upvotes * 10 + a.clicks)) || String(b.created_at || '').localeCompare(String(a.created_at || '')))
      .slice(0, 24);
    sendLanding(req, res, {
      title: 'Trending Browser Tools This Week — UseKit',
      description: 'The fastest-rising web tools this week on UseKit, ranked by upvotes, launches and freshness.',
      canonicalPath: '/trending',
      h1: 'Trending this week',
      sub: 'Rising tools ranked by upvotes, launches and freshness. Updated continuously.',
      tools: ranked,
      listName: 'Weekly trending tools',
      relatedLinks: [
        { href: '/', label: 'Full directory' },
        { href: '/my-tools', label: 'My Tools' },
        { href: '/best/ai-tools', label: 'Best AI tools' },
        { href: '/best/developer-tools', label: 'Best developer tools' }
      ]
    });
  } catch (e) {
    console.error('Trending page error:', e);
    res.status(500).type('html').send('<h1>Could not load trending tools</h1><p><a href="/">Back to UseKit</a></p>');
  }
});

app.get('/rss.xml', async (req, res) => {
  try {
    const base = getBaseUrl(req);
    const tools = await db.listTools({ status: 'approved' });
    const latest = tools.slice()
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      .slice(0, 25);
    res.set('Cache-Control', 'public, max-age=600');
    res.type('application/rss+xml').send(seo.buildRssXml(latest, base));
  } catch (e) {
    console.error('RSS error:', e);
    res.status(500).type('text/plain').send('Could not generate feed');
  }
});

app.get('/start', (req, res) => sendVersionedHtml(res, 'start.html'));
app.get('/advertise', (req, res) => sendVersionedHtml(res, 'advertise.html'));

/* ----------------------------- Static + fallback ----------------------------- */

app.use(express.static(path.join(__dirname, 'public'), {
  extensions: ['html'],
  etag: true,
  maxAge: IS_PROD ? '1h' : 0
}));

// Public user toolkit URLs (/u/:username) are rendered by the storefront app.
app.get('/u/:username', (req, res) => {
  sendVersionedHtml(res, 'index.html');
});

// 404 fallback for unknown API
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

// SPA-ish fallback
app.get('*', (req, res) => {
  sendVersionedHtml(res, 'index.html');
});

/* ----------------------------- Prompt library seeding ----------------------------- */

const DEFAULT_PROMPTS = [
  {
    title: 'Essay outline builder',
    category: 'Writing',
    role_tag: 'student',
    prompt_text: 'Build a detailed essay outline about [TOPIC]. Give: a hook, thesis statement, 3 body paragraphs (each with a claim, 2 pieces of evidence to find, and a counter-argument), and a conclusion. Keep it neutral and academic, and list the sources I should look for.'
  },
  {
    title: 'Summarize any article',
    category: 'Research',
    role_tag: 'student',
    prompt_text: 'Summarize the following text in 5 bullet points (max 20 words each), then give one sentence of "why it matters". Finish with 3 open questions I should verify.\n\nTEXT:\n[PASTE HERE]'
  },
  {
    title: 'Explain code like a teacher',
    category: 'Development',
    role_tag: 'developer',
    prompt_text: 'Explain this code step by step for a beginner. For each block say what it does, why it exists, and what could break. Then suggest one concrete improvement.\n\nCODE:\n[PASTE HERE]'
  },
  {
    title: 'Debug an error message',
    category: 'Development',
    role_tag: 'developer',
    prompt_text: 'I got this error: [ERROR MESSAGE]. Here is the relevant code: [CODE]. List the 3 most likely causes ranked by probability, how to confirm each, and the minimal fix. Do not rewrite the whole file.'
  },
  {
    title: 'Flashcards from my notes',
    category: 'Study',
    role_tag: 'student',
    prompt_text: 'Turn these notes into 12 active-recall flashcards. Each card: one clear question on the front, a short answer on the back, and a difficulty label (easy/medium/hard). Avoid yes/no questions.\n\nNOTES:\n[PASTE HERE]'
  },
  {
    title: 'Professional email reply',
    category: 'Productivity',
    role_tag: 'freelancer',
    prompt_text: 'Draft a short, warm, professional reply to this email. Match the sender\'s tone, answer every question, and end with one clear next step. Keep it under 120 words.\n\nEMAIL:\n[PASTE HERE]'
  },
  {
    title: 'Regex helper',
    category: 'Development',
    role_tag: 'developer',
    prompt_text: 'Write a JavaScript regular expression that matches [WHAT I WANT]. Explain it piece by piece, list 3 example strings it should match and 3 it should reject, and warn about edge cases like unicode and empty strings.'
  },
  {
    title: 'SQL query builder',
    category: 'Development',
    role_tag: 'developer',
    prompt_text: 'Given this schema: [SCHEMA], write a SQL query that [GOAL]. Use clear aliases and comments, avoid SELECT *, and suggest an index that would make it fast. Show the expected result shape.'
  },
  {
    title: 'Resume bullet improver',
    category: 'Career',
    role_tag: 'freelancer',
    prompt_text: 'Rewrite these resume bullets using the formula: action verb + what I did + measurable result. Keep them honest, one line each, and do not invent numbers - mark [ADD METRIC] where I should.\n\nBULLETS:\n[PASTE HERE]'
  },
  {
    title: 'Git commit message',
    category: 'Development',
    role_tag: 'developer',
    prompt_text: 'Write a conventional-commit message for this diff: [PASTE DIFF]. Format: type(scope): short summary, then 2-4 bullet points explaining what changed and why. Choose the type carefully (feat, fix, refactor, docs, test...).'
  },
  {
    title: 'Meeting notes to action items',
    category: 'Productivity',
    role_tag: 'freelancer',
    prompt_text: 'Convert these meeting notes into a table: Owner | Action | Due date | Priority. Then list decisions made and open questions. Do not invent owners or dates that are not in the notes.\n\nNOTES:\n[PASTE HERE]'
  },
  {
    title: 'Step-by-step math tutor',
    category: 'Study',
    role_tag: 'student',
    prompt_text: 'Solve this math problem step by step: [PROBLEM]. After each step explain the rule you used. At the end, give a one-line check and create a similar practice problem with its answer hidden below.'
  }
];

async function seedPromptsIfNeeded() {
  const seeded = await db.getSetting('prompts_seeded');
  if (seeded === '1') return;
  const existing = await db.listPrompts();
  if (existing.length > 0) {
    // Respect an admin's own library; just remember that seeding is done.
    await db.setSetting('prompts_seeded', '1');
    return;
  }
  for (const prompt of DEFAULT_PROMPTS) {
    await db.createPrompt(prompt);
  }
  await db.setSetting('prompts_seeded', '1');
  console.log(`[seed] Seeded ${DEFAULT_PROMPTS.length} AI prompts & cheat-sheets.`);
}

/* ----------------------------- Discovery scheduler ----------------------------- */

async function runDiscoveryIfDue() {
  try {
    const enabled = await db.getSetting('auto_discover_enabled');
    if (String(enabled === undefined ? '1' : enabled) === '0') return;
    const last = Number(await db.getSetting('last_discover_at') || 0);
    if (last && Date.now() - last < 12 * 60 * 60 * 1000) return;
    console.log('[discover] Trending radar due - discovering new browser tools...');
    const result = await discover.runTrendingDiscovery(db);
    console.log(`[discover] Radar added ${result.addedCount} tool(s) after checking ${result.checkedCount} candidate(s).`);
  } catch (e) {
    console.warn('[discover] Scheduled run skipped:', e.message);
  }
}

function startDiscoveryScheduler() {
  // First check after 5 minutes (keeps boot instant), then every 30 minutes.
  // The 12-hour freshness window is enforced inside runDiscoveryIfDue.
  const boot = setTimeout(runDiscoveryIfDue, 5 * 60 * 1000);
  if (boot.unref) boot.unref();
  const interval = setInterval(runDiscoveryIfDue, 30 * 60 * 1000);
  if (interval.unref) interval.unref();
}

/* ----------------------------- Start ----------------------------- */

// Non-blocking startup pass: fill logos for catalog tools that don't have one yet.
// Runs at most once every 12h; set ENABLE_LOGO_BACKFILL=false to disable.
function startLogoBackfill() {
  if (String(process.env.ENABLE_LOGO_BACKFILL || 'true').toLowerCase() === 'false') return;
  const timer = setTimeout(async () => {
    try {
      const missing = (await db.listTools({})).filter(t => !t.logo && t.url);
      if (!missing.length) return;
      const last = Number(await db.getSetting('logo_backfill_at') || 0);
      if (last && Date.now() - last < 12 * 60 * 60 * 1000) return;
      await db.setSetting('logo_backfill_at', String(Date.now()));
      console.log(`[logos] Backfilling logos for ${missing.length} tools without one...`);
      let remaining = missing.length;
      for (let round = 0; round < 30 && remaining > 0; round++) {
        const r = await fetchLogosForTools({ missingOnly: true, limit: 12 });
        remaining = r.remaining;
        console.log(`[logos] Batch ${round + 1}: ${r.updated} updated, ${r.failed} failed, ${remaining} remaining.`);
        if (r.processed === 0 || r.updated === 0) break;
      }
    } catch (e) {
      console.warn('[logos] Backfill skipped:', e.message);
    }
  }, 8000);
  if (timer.unref) timer.unref();
}

function validateProductionConfig() {
  const warnings = [];
  if (IS_PROD) {
    if (!process.env.SESSION_SECRET || SESSION_SECRET === 'dev-insecure-session-secret-change-me') {
      throw new Error('SESSION_SECRET must be set to a strong secret in production.');
    }
    if (COOKIE_SAMESITE === 'none' && !COOKIE_SECURE) {
      throw new Error('COOKIE_SECURE must be true when COOKIE_SAME_SITE=none (required by browsers).');
    }
    if (!process.env.FRONTEND_URL && !process.env.FRONTEND_URLS && !process.env.CORS_ORIGINS) {
      warnings.push('FRONTEND_URL/FRONTEND_URLS not set; defaulting to https://usekit.site.je (+www).');
    }
  }
  warnings.forEach((w) => console.warn('[config]', w));
  console.log('[config] CORS allowed origins:', ALLOWED_ORIGINS.join(', '));
  console.log('[config] Cookie secure=%s sameSite=%s domain=%s', COOKIE_SECURE, COOKIE_SAMESITE, COOKIE_DOMAIN || '(host-only)');
}

async function start() {
  validateProductionConfig();
  await db.init();
  await seedAdminUser();
  await seedToolsIfNeeded();
  await seedPromptsIfNeeded();
  // Defaults for the trending radar toggles (admin can change them later).
  for (const [key, value] of [['auto_discover_enabled', '1'], ['auto_discover_publish', '1']]) {
    try {
      if (await db.getSetting(key) === undefined) await db.setSetting(key, value);
    } catch { /* settings are best-effort */ }
  }
  app.listen(PORT, () => {
    console.log(`[server] UseKit running on http://localhost:${PORT} (db: ${db.mode})`);
    startHealthChecker();
    startDiscoveryScheduler();
    startLogoBackfill();
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

