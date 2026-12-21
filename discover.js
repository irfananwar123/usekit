/**
 * discover.js - Automated "Trending Browser Tools" radar for UseKit
 * - Hacker News "Show HN" launches (free Firebase JSON API, no key)
 * - GitHub trending web-app / developer-tools repos with a live homepage (no key)
 * - Zero duplicates: every candidate domain is checked against the catalog
 * - Scrapes real <title>, description, keywords and HD logo with a 4s timeout
 * - Runs the Auto-SEO Tagger before saving
 *
 * No scheduler lives here; server.js owns the 12-hour timer and admin toggle.
 */
'use strict';

const seo = require('./seo');

const DEFAULT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; UseKitBot/1.0; +https://usekit.site.je)',
  'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8'
};

const HN_TOP_URL = 'https://hacker-news.firebaseio.com/v0/showstories.json';
const HN_ITEM_URL = (id) => `https://hacker-news.firebaseio.com/v0/item/${id}.json`;
const GITHUB_SEARCH_URL = (q, perPage = 15) =>
  `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=updated&per_page=${perPage}`;
const GITHUB_QUERIES = ['topic:web-app stars:>25', 'topic:developer-tools stars:>25'];

function normalizeUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  const withProto = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
  try {
    const u = new URL(withProto);
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    u.hash = '';
    return u.toString();
  } catch {
    return '';
  }
}

function domainOf(url) {
  try { return new URL(normalizeUrl(url)).hostname.replace(/^www\./i, '').toLowerCase(); } catch { return ''; }
}

async function fetchWithTimeout(url, { timeoutMs = 4000, headers = DEFAULT_HEADERS, as = 'text' } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow', headers });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    if (as === 'json') return await res.json();
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function decodeEntities(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (m, num) => String.fromCharCode(parseInt(num, 10)))
    .replace(/\s+/g, ' ')
    .trim();
}

function metaContent(html, attr, value) {
  const esc = String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(`<meta[^>]+${attr}=["']${esc}["'][^>]+content=["']([^"']*)["'][^>]*>`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+${attr}=["']${esc}["'][^>]*>`, 'i');
  const m = html.match(re1) || html.match(re2);
  return m ? decodeEntities(m[1]) : '';
}

function resolveMaybe(baseUrl, maybe) {
  const raw = decodeEntities(maybe).trim();
  if (!raw || /^data:/i.test(raw)) return '';
  try { return new URL(raw, baseUrl).toString(); } catch { return ''; }
}

function googleFaviconFor(baseUrl) {
  try {
    const host = new URL(baseUrl).hostname.replace(/^www\./i, '');
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=256`;
  } catch { return ''; }
}

/** Parse <head> metadata: real title, description, keywords and best HD icon. */
function parseHead(html, baseUrl) {
  const head = String(html || '');
  const titleMatch = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  let title = titleMatch ? decodeEntities(titleMatch[1]) : '';
  title = title.replace(/\s*[|\-–—·]\s*(home|homepage|official site|official website)\s*$/i, '').trim();
  const description = metaContent(head, 'name', 'description')
    || metaContent(head, 'property', 'og:description')
    || metaContent(head, 'name', 'twitter:description');
  const keywords = metaContent(head, 'name', 'keywords') || metaContent(head, 'property', 'og:keywords') || '';
  const icons = [];
  const addIcon = (rawHref, rel, sizes) => {
    if (!rawHref || /^data:/i.test(rawHref)) return;
    const abs = resolveMaybe(baseUrl, rawHref);
    if (!abs) return;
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
    if (/\.(png|webp)($|\?)/i.test(abs)) score += 12;
    else if (/\.svg($|\?)/i.test(abs)) score += 8;
    else if (/\.ico($|\?)/i.test(abs)) score += 2;
    icons.push({ href: abs, score });
  };
  const linkRe = /<link\b[^>]*>/gi;
  let m;
  while ((m = linkRe.exec(head))) {
    const tag = m[0];
    const rel = (tag.match(/\brel\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const href = (tag.match(/\bhref\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const sizes = (tag.match(/\bsizes\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    addIcon(href, rel, sizes);
  }
  // msapplication tile and social images are useful fallbacks when no icon link exists.
  const tile = metaContent(head, 'name', 'msapplication-TileImage');
  if (tile) addIcon(tile, 'icon', '144x144');
  const ogImage = metaContent(head, 'property', 'og:image') || metaContent(head, 'name', 'twitter:image');
  if (ogImage) {
    const abs = resolveMaybe(baseUrl, ogImage);
    if (abs) icons.push({ href: abs, score: 10 });
  }
  icons.sort((a, b) => b.score - a.score);
  let logo = icons.length ? icons[0].href : '';
  if (!logo || (icons.length && icons[0].score <= 10)) {
    // Social images are often banners; prefer a real favicon fallback for tool tiles.
    logo = googleFaviconFor(baseUrl) || logo;
  }
  if (!logo) {
    try { logo = new URL(baseUrl).origin + '/favicon.ico'; } catch { logo = ''; }
  }
  return {
    title: title.slice(0, 120),
    description: description.slice(0, 500),
    keywords: keywords ? keywords.split(',').map(k => decodeEntities(k)).filter(Boolean) : [],
    logo
  };
}

/* ----------------------------- Sources ----------------------------- */

async function discoverHackerNews({ limit = 20 } = {}) {
  const ids = await fetchWithTimeout(HN_TOP_URL, { timeoutMs: 8000, as: 'json' });
  if (!Array.isArray(ids)) return [];
  const sample = ids.slice(0, 30);
  const items = await Promise.all(sample.map(id =>
    fetchWithTimeout(HN_ITEM_URL(id), { timeoutMs: 6000, as: 'json' }).catch(() => null)
  ));
  return items
    .filter(it => it && !it.dead && !it.deleted && it.url && Number(it.score || 0) >= 15)
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
    .slice(0, limit)
    .map(it => ({
      name: String(it.title || '').replace(/^show hn:\s*/i, '').trim(),
      url: it.url,
      description: '',
      source: 'hacker-news',
      score: Number(it.score || 0)
    }));
}

async function discoverGitHub({ limit = 15 } = {}) {
  const out = [];
  for (const query of GITHUB_QUERIES) {
    let data;
    try {
      data = await fetchWithTimeout(GITHUB_SEARCH_URL(query, limit), {
        timeoutMs: 9000,
        as: 'json',
        headers: { ...DEFAULT_HEADERS, 'Accept': 'application/vnd.github+json' }
      });
    } catch {
      continue;
    }
    for (const repo of (data && data.items) || []) {
      const homepage = normalizeUrl(repo.homepage || '');
      if (!homepage) continue;
      if (/github\.com|github\.io$/i.test(domainOf(homepage))) continue;
      out.push({
        name: repo.name || '',
        url: homepage,
        description: String(repo.description || '').slice(0, 300),
        source: 'github',
        score: Number(repo.stargazers_count || 0)
      });
    }
  }
  return out
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/* ----------------------------- Main runner ----------------------------- */

async function runTrendingDiscovery(db, { maxAdd = 10, sources = ['hacker-news', 'github'] } = {}) {
  if (!db || typeof db.createTool !== 'function') throw new Error('runTrendingDiscovery requires the db module.');
  const existing = await db.listTools({});
  const knownDomains = new Set(existing.map(t => domainOf(t.url)).filter(Boolean));
  const knownPaths = new Set(existing.map(t => String(t.url || '').replace(/\/+$/, '').toLowerCase()).filter(Boolean));

  const candidates = [];
  if (sources.includes('hacker-news')) {
    try { candidates.push(...(await discoverHackerNews())); } catch (e) { console.warn('[discover] Hacker News source skipped:', e.message); }
  }
  if (sources.includes('github')) {
    try { candidates.push(...(await discoverGitHub())); } catch (e) { console.warn('[discover] GitHub source skipped:', e.message); }
  }

  const publish = String(await db.getSetting('auto_discover_publish') ?? '1') !== '0';
  const seenRun = new Set();
  const toolsAdded = [];
  let checkedCount = 0;

  for (const candidate of candidates) {
    if (toolsAdded.length >= maxAdd) break;
    const url = normalizeUrl(candidate.url);
    if (!url) continue;
    const domain = domainOf(url);
    if (!domain || knownDomains.has(domain) || seenRun.has(domain)) continue;
    const pathKey = url.replace(/\/+$/, '').toLowerCase();
    if (knownPaths.has(pathKey)) continue;
    seenRun.add(domain);
    checkedCount++;

    let head = { title: '', description: '', keywords: [], logo: '' };
    try {
      const html = await fetchWithTimeout(url, { timeoutMs: 4000 });
      head = parseHead(html, url);
    } catch {
      // Site may block bots; still list it with the source-provided name.
    }

    const name = (head.title || candidate.name || domain).slice(0, 80);
    const description = (head.description || candidate.description || `${name} is a newly discovered browser tool, freshly launched and trending across the web.`).slice(0, 500);
    const { category, tags } = seo.autoGenerateSeoTags(name, description, url, head.keywords);

    try {
      const tool = await db.createTool({
        name,
        url,
        description,
        category,
        tags,
        logo: head.logo,
        badge: 'TRENDING',
        featured: false,
        is_new: true,
        trending_score: Math.max(60, Math.min(95, 60 + Math.round(Math.log10(Math.max(1, candidate.score)) * 8))),
        status: publish ? 'approved' : 'pending',
        submitted_by: null,
        pricing: 'free',
        no_login: true,
        no_watermark: true,
        open_source: candidate.source === 'github',
        is_my_tool: false,
        source_type: 'auto_trending',
        trust_score: seo.computeTrustScore({
          url,
          no_login: true,
          no_watermark: true,
          open_source: candidate.source === 'github',
          pricing: 'free',
          uptime_status: 'unknown'
        })
      });
      knownDomains.add(domain);
      knownPaths.add(pathKey);
      toolsAdded.push({ id: tool.id, name: tool.name, url: tool.url, category: tool.category, tags: tool.tags, status: tool.status, source: candidate.source });
    } catch (e) {
      console.warn('[discover] Could not save', url, '-', e.message);
    }
  }

  await db.setSetting('last_discover_at', String(Date.now()));
  return {
    addedCount: toolsAdded.length,
    checkedCount,
    published: publish,
    toolsAdded
  };
}

module.exports = {
  runTrendingDiscovery,
  discoverHackerNews,
  discoverGitHub,
  parseHead,
  normalizeUrl,
  domainOf
};
