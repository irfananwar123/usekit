/**
 * seo.js - UseKit automatic SEO engine
 * - Smart keyword-to-tag/category assignment for every tool
 * - Server-side rendered <head> metadata + JSON-LD @graph
 * - Pre-rendered semantic tool cards for crawlers (hydrated by app.js)
 *
 * Pure functions only: no network, no DOM, no side effects.
 */
'use strict';

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clip(str, max) {
  const s = String(str == null ? '' : str).trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

/* ----------------------------- Keyword dictionary ----------------------------- */

// Each entry: tag emitted, category it votes for, and match patterns.
// Order matters only for tie-breaks; scoring decides the winner.
const KEYWORD_MAP = [
  { tag: 'pdf', category: 'Productivity', patterns: [/\bpdf\b/i, /pdf/i, /\bdocument\b/i] },
  { tag: 'ai', category: 'AI', patterns: [/\bai\b/i, /artificial intelligence/i, /\bchatbot\b/i, /\bllm\b/i, /\bgpt\b/i, /\bgenerate\b/i, /\bprompt\b/i] },
  { tag: 'image', category: 'Images', patterns: [/\bimage\b/i, /\bphoto\b/i, /\bpicture\b/i, /\bgraphic\b/i, /\bpng\b/i, /\bjpg\b/i, /\bicon\b/i] },
  { tag: 'video', category: 'Video', patterns: [/\bvideo\b/i, /\bclip\b/i, /\bsubtitle\b/i, /\bmp4\b/i, /\breels?\b/i] },
  { tag: 'audio', category: 'Video', patterns: [/\baudio\b/i, /\bmp3\b/i, /\bvoice\b/i, /\bspeech\b/i, /\bpodcast\b/i, /\btranscri/i] },
  { tag: 'developer', category: 'Development', patterns: [/\bdeveloper\b/i, /\bprogramming\b/i, /\bgit\b/i, /\bapi\b/i, /\bregex\b/i, /\bterminal\b/i, /\bcompile\b/i] },
  { tag: 'json', category: 'Development', patterns: [/\bjson\b/i, /\bxml\b/i, /\byaml\b/i, /\bformatter\b/i, /\bvalidat/i] },
  { tag: 'code', category: 'Development', patterns: [/\bcode\b/i, /\bcoding\b/i, /\bjavascript\b/i, /\bpython\b/i, /\bsnippet\b/i, /\bhtml\b/i, /\bcss\b/i] },
  { tag: 'seo', category: 'Marketing', patterns: [/\bseo\b/i, /\bkeyword\b/i, /\branking\b/i, /\bbacklink\b/i] },
  { tag: 'student', category: 'Productivity', patterns: [/\bstudent\b/i, /\bstudy\b/i, /\bessay\b/i, /\bhomework\b/i, /\bnotes?\b/i, /\bschool\b/i] },
  { tag: 'converter', category: 'Utilities', patterns: [/\bconvert/i, /\bconverter\b/i, /\btransform\b/i, /\bto mp4\b/i, /\bto pdf\b/i] },
  { tag: 'compressor', category: 'Utilities', patterns: [/\bcompress/i, /\bcompressor\b/i, /\boptimi[sz]e\b/i, /\bshrink\b/i, /\breduce size\b/i] },
  { tag: 'design', category: 'Design', patterns: [/\bdesign\b/i, /\bui\b/i, /\bux\b/i, /\bmockup\b/i, /\bprototype\b/i, /\bwireframe\b/i, /\bcolor/i, /\bpalette\b/i] },
  { tag: 'writing', category: 'Writing', patterns: [/\bwriting\b/i, /\bwriter\b/i, /\bgrammar\b/i, /\bparaphrase\b/i, /\beditor\b/i, /\bproofread/i, /\bessay\b/i] },
  { tag: 'qrcode', category: 'Utilities', patterns: [/\bqr\b/i, /qr code/i, /\bbarcode\b/i] },
  { tag: 'security', category: 'Security', patterns: [/\bsecurity\b/i, /\bpassword\b/i, /\bencrypt/i, /\bmalware\b/i, /\bprivacy\b/i, /\bhash\b/i] },
  { tag: 'productivity', category: 'Productivity', patterns: [/\bproductivity\b/i, /\btask\b/i, /\bworkflow\b/i, /\bworkspace\b/i, /\bnotes?\b/i, /\borganize\b/i] },
  { tag: 'marketing', category: 'Marketing', patterns: [/\bmarketing\b/i, /\bsocial media\b/i, /\bcampaign\b/i, /\bcopywriting\b/i] },
  { tag: 'free-online', category: '', patterns: [/free/i, /\bonline\b/i, /\bweb\b/i, /browser/i] },
  { tag: 'no-signup', category: '', patterns: [/no (login|signup|sign up|account)/i, /\bwithout (login|account|signup)\b/i] },
  { tag: 'utilities', category: 'Utilities', patterns: [/\butility\b/i, /\butilities\b/i, /\btool\b/i, /\bgenerator\b/i, /\bcalculator\b/i] }
];

const CATEGORY_FALLBACK_TAGS = {
  AI: ['ai', 'productivity', 'writing'],
  Design: ['design', 'productivity', 'free-online'],
  Productivity: ['productivity', 'utilities', 'free-online'],
  Development: ['developer', 'code', 'json'],
  Images: ['image', 'design', 'free-online'],
  Video: ['video', 'audio', 'design'],
  Writing: ['writing', 'ai', 'student'],
  Marketing: ['marketing', 'seo', 'productivity'],
  Security: ['security', 'developer', 'utilities'],
  Utilities: ['utilities', 'converter', 'free-online'],
  Other: ['utilities', 'productivity', 'free-online']
};

function cleanTags(list, max = 6) {
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const tag = String(raw || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Analyze a tool's text against the keyword dictionary and return
 * { category, tags } with 3-6 clean SEO tags.
 */
function autoGenerateSeoTags(name, description, url, scrapedKeywords) {
  const keywords = Array.isArray(scrapedKeywords) ? scrapedKeywords.join(' ') : String(scrapedKeywords || '');
  let domain = '';
  try { domain = new URL(/^https?:\/\//i.test(String(url || '')) ? url : 'https://' + url).hostname; } catch { domain = ''; }
  const haystack = [name, description, domain.replace(/[-.]/g, ' '), keywords].join(' \n ').toLowerCase();

  const scores = new Map(); // category -> score
  const matchedTags = [];
  for (const entry of KEYWORD_MAP) {
    let hits = 0;
    for (const re of entry.patterns) if (re.test(haystack)) hits++;
    if (!hits) continue;
    matchedTags.push({ tag: entry.tag, hits });
    if (entry.category) scores.set(entry.category, (scores.get(entry.category) || 0) + hits);
  }

  let category = 'Other';
  let best = 0;
  for (const [cat, score] of scores.entries()) {
    if (score > best) { best = score; category = cat; }
  }

  matchedTags.sort((a, b) => b.hits - a.hits);
  const tags = cleanTags(matchedTags.map(m => m.tag), 6);
  const fallback = CATEGORY_FALLBACK_TAGS[category] || CATEGORY_FALLBACK_TAGS.Other;
  for (const tag of fallback) {
    if (tags.length >= 3 && tags.length >= 6) break;
    if (tags.length >= 6) break;
    if (!tags.includes(tag)) tags.push(tag);
    if (tags.length >= 3) break;
  }
  // Guarantee the promised 3-6 range.
  for (const tag of ['utilities', 'productivity', 'free-online']) {
    if (tags.length >= 3) break;
    if (!tags.includes(tag)) tags.push(tag);
  }
  return { category, tags: tags.slice(0, 6) };
}

/* ----------------------------- JSON-LD + head ----------------------------- */

function toWebApplicationItem(tool, position, origin) {
  const slug = tool.slug || tool.id;
  const item = {
    '@type': 'WebApplication',
    name: tool.name,
    description: clip(tool.description || '', 300),
    url: tool.url || `${origin}/tool/${encodeURIComponent(slug)}`,
    applicationCategory: tool.category || 'Utilities',
    operatingSystem: 'Web',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }
  };
  if (tool.logo) item.image = tool.logo;
  item.position = position;
  return item;
}

/**
 * Build dynamic head metadata + a JSON-LD @graph for any storefront page.
 * pageMeta: { title, description, url, canonical, keywords, breadcrumbs, faq, image, siteName }
 */
function buildSeoHeadAndSchema(tools, pageMeta = {}) {
  const list = Array.isArray(tools) ? tools : [];
  const siteName = pageMeta.siteName || 'UseKit';
  const origin = String(pageMeta.origin || pageMeta.url || '').replace(/\/+$/, '');
  const canonical = pageMeta.canonical || pageMeta.url || origin + '/';
  const title = pageMeta.title || `${siteName} — Elevate Your Web Workflow`;
  const description = clip(pageMeta.description || 'Discover, pin, and launch the best browser-native web tools on UseKit.', 300);

  const keywordSet = new Set();
  for (const t of list) {
    if (t.category) keywordSet.add(String(t.category).toLowerCase());
    for (const tag of (t.tags || [])) keywordSet.add(String(tag).toLowerCase());
  }
  for (const k of (Array.isArray(pageMeta.keywords) ? pageMeta.keywords : String(pageMeta.keywords || '').split(','))) {
    const v = String(k || '').trim().toLowerCase();
    if (v) keywordSet.add(v);
  }
  const keywords = [...keywordSet].slice(0, 30).join(', ');

  const faq = Array.isArray(pageMeta.faq) && pageMeta.faq.length ? pageMeta.faq : [
    { q: 'What is UseKit?', a: 'UseKit is a curated directory of the best browser-based tools across AI, design, development, and productivity.' },
    { q: 'Are the tools free?', a: 'Every listed tool is free to start or has a generous free tier.' },
    { q: 'Do I need an account?', a: 'No account is needed to browse and launch tools. An account syncs pins and lets you publish your own tools.' }
  ];

  const graph = [
    {
      '@type': 'WebSite',
      '@id': `${origin}/#website`,
      url: `${origin}/`,
      name: siteName,
      description,
      potentialAction: {
        '@type': 'SearchAction',
        target: { '@type': 'EntryPoint', urlTemplate: `${origin}/?q={search_term_string}` },
        'query-input': 'required name=search_term_string'
      }
    },
    {
      '@type': 'Organization',
      '@id': `${origin}/#organization`,
      name: siteName,
      url: `${origin}/`,
      logo: { '@type': 'ImageObject', url: `${origin}/icon-512.png`, width: 512, height: 512 }
    }
  ];

  if (list.length) {
    graph.push({
      '@type': 'ItemList',
      '@id': canonical + '#tool-list',
      name: pageMeta.listName || 'Browser tools on UseKit',
      numberOfItems: list.length,
      itemListElement: list.slice(0, 50).map((t, i) => toWebApplicationItem(t, i + 1, origin))
    });
  }

  const breadcrumbs = Array.isArray(pageMeta.breadcrumbs) && pageMeta.breadcrumbs.length
    ? pageMeta.breadcrumbs
    : [{ name: 'Home', url: `${origin}/` }];
  graph.push({
    '@type': 'BreadcrumbList',
    '@id': canonical + '#breadcrumbs',
    itemListElement: breadcrumbs.map((b, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: b.name,
      item: b.url
    }))
  });

  graph.push({
    '@type': 'FAQPage',
    '@id': canonical + '#faq',
    mainEntity: faq.slice(0, 8).map(f => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a }
    }))
  });

  const jsonLd = { '@context': 'https://schema.org', '@graph': graph };
  const safeJson = JSON.stringify(jsonLd).replace(/</g, '\\u003c');

  const image = pageMeta.image || `${origin}/icon-512.png`;
  const headHtml = [
    `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
    `<meta name="keywords" content="${escapeHtml(keywords)}" />`,
    `<meta property="og:site_name" content="${escapeHtml(siteName)}" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:type" content="${escapeHtml(pageMeta.type || 'website')}" />`,
    `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    `<meta property="og:image" content="${escapeHtml(image)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(image)}" />`,
    `<script type="application/ld+json">${safeJson}</script>`
  ].join('\n  ');

  return { title, description, keywords, jsonLd, headHtml };
}

/* ----------------------------- SSR tool list ----------------------------- */

/**
 * Semantic, style-compatible tool cards for the initial HTML.
 * app.js replaces this grid with the hydrated client render on load.
 */
function renderSsrToolListHtml(tools) {
  const list = Array.isArray(tools) ? tools.slice(0, 12) : [];
  if (!list.length) return '';
  return list.map(tool => {
    const letter = escapeHtml((tool.name || '?').trim().charAt(0).toUpperCase() || '?');
    const tags = (tool.tags || []).slice(0, 3).map(t => `<span class="tool-tag">#${escapeHtml(t)}</span>`).join('');
    const official = tool.is_my_tool ? '<span class="mini-badge official">OFFICIAL</span>' : '';
    const badge = escapeHtml(tool.badge || '');
    const badgeHtml = badge && badge !== 'PENDING' ? `<span class="mini-badge">${badge}</span>` : '';
    return `
      <article class="tool-card ssr-tool-card" data-tool-id="${escapeHtml(tool.id)}">
        <div class="tool-card-top">
          <div class="tool-card-icon-wrap">
            <div class="tool-icon">
              <span class="tool-icon-fallback" style="display:flex">${letter}</span>
            </div>
            <div class="tool-card-heading">
              <div class="tool-name">${escapeHtml(tool.name)}</div>
              <div class="tool-category">${escapeHtml(tool.category || 'Other')}</div>
            </div>
          </div>
          <div class="card-badges">${official}${badgeHtml}</div>
        </div>
        <p class="tool-desc">${escapeHtml(clip(tool.description || '', 160))}</p>
        <div class="tool-tags">${tags}</div>
        <div class="tool-card-bottom">
          <div class="tool-meta"><div class="tool-meta-line"><span class="meta-launches">Web tool</span></div></div>
          <div class="card-actions">
            <a class="btn-open" href="${escapeHtml(tool.url || '#')}" target="_blank" rel="nofollow noopener noreferrer">Open <span aria-hidden="true">↗</span></a>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

/**
 * Inject SSR head metadata, tool cards and real counts into public/index.html.
 * All replacements are anchored on stable ids/classes in the template.
 */
function injectIndexHtml(html, { seo, toolsHtml, counts = {}, gridId = 'toolsGrid' } = {}) {
  let out = String(html || '');
  if (seo) {
    out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(seo.title)}</title>`);
    out = out.replace(/<meta\s+name="description"[^>]*>/i, `<meta name="description" content="${escapeHtml(seo.description)}" />`);
    if (seo.headHtml) out = out.replace(/<\/head>/i, `  ${seo.headHtml}\n</head>`);
  }
  if (toolsHtml) {
    const emptyGrid = new RegExp(`(<div[^>]*id="${gridId}"[^>]*>)\\s*(</div>)`, 'i');
    if (emptyGrid.test(out)) out = out.replace(emptyGrid, (m, open, close) => `${open}${toolsHtml}${close}`);
    else out = out.replace(new RegExp(`(<div[^>]*id="${gridId}"[^>]*>)[\\s\\S]*?(</div>\\s*<div class="empty-state")`, 'i'), `$1${toolsHtml}$2`);
  }
  for (const [id, value] of Object.entries(counts)) {
    const re = new RegExp(`(id="${id}"[^>]*>)\\s*\\d[\\d,]*\\s*(<)`, 'g');
    out = out.replace(re, (m, open, close) => `${open}${value}${close}`);
  }
  return out;
}

/* ----------------------------- Trust score ----------------------------- */

/**
 * Honest 0-100 trust score from verifiable signals:
 * HTTPS, live uptime speed, no-login, no-watermark, open source, free pricing.
 */
function computeTrustScore(tool) {
  const t = tool || {};
  let score = 40;
  try {
    const u = new URL(String(t.url || ''));
    if (u.protocol === 'https:') score += 20;
  } catch { /* no URL = no SSL points */ }
  if (t.no_login) score += 12;
  if (t.no_watermark) score += 10;
  const uptime = String(t.uptime_status || 'unknown');
  if (uptime === 'online') score += 18;
  else if (uptime === 'slow') score += 8;
  else if (uptime === 'offline') score -= 10;
  else score += 4;
  if (t.open_source) score += 4;
  if (String(t.pricing || 'free') === 'free') score += 4;
  return Math.max(0, Math.min(100, Math.round(score)));
}

module.exports = {
  autoGenerateSeoTags,
  buildSeoHeadAndSchema,
  renderSsrToolListHtml,
  injectIndexHtml,
  computeTrustScore,
  cleanTags,
  CATEGORY_FALLBACK_TAGS,
  KEYWORD_MAP
};
