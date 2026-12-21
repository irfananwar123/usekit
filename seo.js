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
  { tag: 'productivity', category: 'Productivity', patterns: [/\bproductivity\b/i, /\btask/i, /\bworkflow\b/i, /\bworkspace\b/i, /\bnotes?\b/i, /\borganize\b/i, /\bplanner\b/i, /\bto-?do\b/i] },
  { tag: 'marketing', category: 'Marketing', patterns: [/\bmarketing\b/i, /\bsocial media\b/i, /\bcampaign\b/i, /\bcopywriting\b/i, /\bnewsletter\b/i, /\bads?\b/i] },
  { tag: 'notes', category: 'Productivity', patterns: [/\bnote[- ]?taking\b/i, /\bnotes?\b/i, /\bnotebook\b/i, /\bjournal\b/i] },
  { tag: 'presentation', category: 'Design', patterns: [/\bpresentation\b/i, /\bslides?\b/i, /\bdeck\b/i, /\bpitch\b/i] },
  { tag: 'spreadsheet', category: 'Productivity', patterns: [/\bspreadsheet\b/i, /\bexcel\b/i, /\bcsv\b/i, /\btable\b/i, /\bformula\b/i] },
  { tag: 'background', category: 'Images', patterns: [/\bbackground[- ]?remov/i, /\bremove\.? ?bg\b/i, /\bcut ?out\b/i, /\btransparent\b/i] },
  { tag: 'transcription', category: 'Productivity', patterns: [/\btranscri/i, /\bspeech[- ]to[- ]text\b/i, /\bmeeting\b/i, /\bsubtitles?\b/i, /\bcaptions?\b/i] },
  { tag: 'research', category: 'AI', patterns: [/\bresearch\b/i, /\bsummariz/i, /\bcitations?\b/i, /\bsources?\b/i, /\bsearch engine\b/i] },
  { tag: 'chat', category: 'AI', patterns: [/\bchat(bot|gpt)?\b/i, /\bassistant\b/i, /\bconversation/i, /\banswers?\b/i] },
  { tag: 'screenshot', category: 'Utilities', patterns: [/\bscreenshot\b/i, /\bscreen record/i, /\bcapture\b/i, /\brecorder\b/i] },
  { tag: 'translation', category: 'Productivity', patterns: [/\btranslat/i, /\blanguage\b/i, /\bdictionar/i] },
  { tag: 'website', category: 'Development', patterns: [/\bwebsite\b/i, /\blanding page\b/i, /\bweb ?site\b/i, /\bno-?code\b/i, /\bbuilder\b/i] },
  { tag: 'resume', category: 'Writing', patterns: [/\bresume\b/i, /\bcv\b/i, /\bcover letter\b/i, /\bjob application\b/i] },
  { tag: 'database', category: 'Development', patterns: [/\bdatabase\b/i, /\bsql\b/i, /\bquery\b/i, /\btable schema\b/i] },
  { tag: 'whiteboard', category: 'Design', patterns: [/\bwhiteboard\b/i, /\bmind ?map\b/i, /\bdiagram\b/i, /\bflowchart\b/i] },
  { tag: 'calendar', category: 'Productivity', patterns: [/\bcalendar\b/i, /\bschedul/i, /\btime tracking\b/i, /\btimer\b/i] },
  { tag: 'collaboration', category: 'Productivity', patterns: [/\bcollaborat/i, /\bteam\b/i, /\bshared\b/i, /\breal-?time\b/i] },
  { tag: 'free-online', category: '', patterns: [/free/i, /\bonline\b/i, /\bweb\b/i, /browser/i] },
  { tag: 'no-signup', category: '', patterns: [/no (login|signup|sign up|account)/i, /\bwithout (login|account|signup)\b/i] },
  { tag: 'utilities', category: 'Utilities', patterns: [/\butility\b/i, /\butilities\b/i, /\btool\b/i, /\bgenerator\b/i, /\bcalculator\b/i] }
];

const CATEGORY_ALIASES = {
  ai: 'AI', 'artificial intelligence': 'AI', chatbot: 'AI', 'ai tools': 'AI',
  design: 'Design', graphic: 'Design', graphics: 'Design', 'design tools': 'Design', ui: 'Design', ux: 'Design',
  productivity: 'Productivity', 'productivity tools': 'Productivity', organization: 'Productivity',
  development: 'Development', developer: 'Development', developer_tools: 'Development', dev: 'Development', code: 'Development', coding: 'Development', programming: 'Development',
  images: 'Images', image: 'Images', photo: 'Images', photos: 'Images', 'image tools': 'Images',
  video: 'Video', video_tools: 'Video', audio: 'Video', 'video tools': 'Video',
  writing: 'Writing', 'writing tools': 'Writing', text: 'Writing', editing: 'Writing',
  marketing: 'Marketing', seo: 'Marketing', 'marketing tools': 'Marketing',
  security: 'Security', privacy: 'Security', 'security tools': 'Security',
  utilities: 'Utilities', utility: 'Utilities', tools: 'Utilities', other: 'Other'
};

function normalizeCategory(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  const lower = clean.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  for (const cat of Object.keys(CATEGORY_FALLBACK_TAGS)) {
    if (cat.toLowerCase() === lower) return cat;
  }
  return CATEGORY_ALIASES[lower] || (CATEGORY_ALIASES[lower.replace(/\s+/g, '_')] || clean.slice(0, 40));
}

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
    if (tags.length >= 6) break;
    if (!tags.includes(tag)) tags.push(tag);
    if (tags.length >= 4) break;
  }
  // Guarantee a healthy 3-6 tag range.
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
    { q: 'Do I need an account?', a: 'No account is needed to browse and launch tools. An optional free account syncs pins across devices, tracks recently used tools, and lets you post reviews.' }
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
    const promoted = tool.is_promoted ? '<span class="mini-badge promoted">PROMOTED</span>' : '';
    const badge = escapeHtml(tool.badge || '');
    const badgeHtml = badge && badge !== 'PENDING' ? `<span class="mini-badge">${badge}</span>` : '';
    const trust = tool.trust_score !== undefined ? `<span class="ssr-chip">Trust ${escapeHtml(String(tool.trust_score))}/100</span>` : '';
    const freeLimit = tool.free_limit ? `<span class="ssr-chip">${escapeHtml(tool.free_limit)}</span>` : '';
    const rating = tool.rating_avg
      ? `<span class="ssr-chip">★ ${Number(tool.rating_avg).toFixed(1)} (${Number(tool.rating_count || 0)})</span>`
      : '<span class="ssr-chip">★ New</span>';
    const uptime = tool.uptime_status && tool.uptime_status !== 'unknown'
      ? `<span class="ssr-chip">${tool.uptime_status === 'online' ? '● Online' : tool.uptime_status === 'slow' ? '● Slow' : '● Offline'}${tool.uptime_ms ? ` · ${Number(tool.uptime_ms)}ms` : ''}</span>`
      : '';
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
          <div class="card-badges">${official}${promoted}${badgeHtml}</div>
        </div>
        <p class="tool-desc">${escapeHtml(clip(tool.description || '', 160))}</p>
        <div class="tool-tags">${tags}</div>
        <div class="ssr-chips">${freeLimit}${trust}${rating}${uptime}</div>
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

/* ----------------------------- Programmatic topics ----------------------------- */

function toolHaystack(tool) {
  return [tool.name, tool.description, tool.category, ...(tool.tags || [])].join(' ').toLowerCase();
}

function matchesAny(tool, words) {
  const hay = toolHaystack(tool);
  return words.some(w => hay.includes(w));
}

const BEST_TOPICS = [
  { slug: 'pdf-tools', label: 'PDF Tools', h1: 'Best Free PDF Tools', description: 'Compress, convert, edit, merge and shrink PDF files online for free.', match: t => matchesAny(t, ['pdf', 'document', 'compress']) },
  { slug: 'ai-tools', label: 'AI Tools', h1: 'Best Free AI Tools', description: 'AI writing assistants, chatbots and generators you can use in the browser.', match: t => matchesAny(t, ['ai', 'chat', 'writing', 'essay', 'generate']) || t.category === 'AI' },
  { slug: 'developer-tools', label: 'Developer Tools', h1: 'Best Developer Tools', description: 'JSON formatters, code playgrounds, regex testers and developer utilities.', match: t => matchesAny(t, ['code', 'json', 'developer', 'regex', 'api']) || t.category === 'Development' },
  { slug: 'no-signup-tools', label: 'No Signup Tools', h1: 'Best No-Signup Tools', description: 'Tools that work instantly with no login, account or email required.', match: t => !!t.no_login },
  { slug: 'student-tools', label: 'Student Tools', h1: 'Best Student Tools', description: 'Study planners, flashcards, note takers and writing helpers for students.', match: t => matchesAny(t, ['student', 'study', 'notes', 'essay', 'flashcard', 'writing']) },
  { slug: 'image-tools', label: 'Image Tools', h1: 'Best Image Tools', description: 'Compress, convert and clean up images right in your browser.', match: t => matchesAny(t, ['image', 'photo', 'png', 'jpg', 'background']) || t.category === 'Images' },
  { slug: 'video-tools', label: 'Video Tools', h1: 'Best Video Tools', description: 'Edit, caption and convert video without installing anything.', match: t => matchesAny(t, ['video', 'subtitle', 'mp4', 'clip']) || t.category === 'Video' },
  { slug: 'writing-tools', label: 'Writing Tools', h1: 'Best Writing Tools', description: 'Grammar checkers, paraphrasers and AI writing assistants for cleaner text.', match: t => matchesAny(t, ['writing', 'grammar', 'paraphrase', 'editor']) || t.category === 'Writing' },
  { slug: 'my-tools', label: 'My Tools', h1: 'My Tools - Built by UseKit', description: 'Official tools and websites built by the UseKit team.', match: t => !!t.is_my_tool },
  { slug: 'free-tools', label: 'Free Tools', h1: 'Best Free Forever Tools', description: 'Tools with a genuinely free plan - no credit card, no trial timer.', match: t => String(t.pricing || 'free') === 'free' }
];

function bestTopicBySlug(slug) {
  const clean = String(slug || '').toLowerCase().trim();
  return BEST_TOPICS.find(t => t.slug === clean) || null;
}

function toolsForBestTopic(topic, tools) {
  if (!topic) return [];
  const list = (Array.isArray(tools) ? tools : []).filter(t => topic.match(t));
  return list.sort((a, b) => (Number(b.is_my_tool) - Number(a.is_my_tool)) || (b.upvotes - a.upvotes) || (b.trust_score - a.trust_score) || (b.clicks - a.clicks));
}

function compareSitemapPairs(tools, maxPairs = 40) {
  const byCat = new Map();
  for (const t of tools) {
    const c = t.category || 'Other';
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c).push(t);
  }
  const pairs = [];
  for (const list of byCat.values()) {
    const sorted = list.slice().sort((a, b) => (b.upvotes - a.upvotes) || (b.clicks - a.clicks)).slice(0, 6);
    for (let i = 0; i < sorted.length - 1 && pairs.length < maxPairs; i++) {
      pairs.push([sorted[i], sorted[i + 1]]);
    }
  }
  return pairs.slice(0, maxPairs);
}

/* ----------------------------- RSS 2.0 ----------------------------- */

function xmlEscape(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildRssXml(tools, baseUrl) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  const list = (Array.isArray(tools) ? tools : []).slice(0, 25);
  const items = list.map(t => {
    const link = `${base}/tool/${encodeURIComponent(t.slug || t.id)}`;
    return `    <item>
      <title>${xmlEscape(t.name)}</title>
      <link>${xmlEscape(link)}</link>
      <guid isPermaLink="true">${xmlEscape(link)}</guid>
      <description>${xmlEscape(t.description || '')}</description>
      <category>${xmlEscape(t.category || 'Other')}</category>
      <pubDate>${new Date(t.created_at || Date.now()).toUTCString()}</pubDate>
    </item>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>UseKit - New Browser Tools</title>
    <link>${xmlEscape(base)}/</link>
    <description>The latest browser tools, AI prompts and web utilities on UseKit.</description>
    <language>en</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
    <atom:link href="${xmlEscape(base)}/rss.xml" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>`;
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
  let score = 42;
  try {
    const u = new URL(String(t.url || ''));
    if (u.protocol === 'https:') score += 18;
  } catch { /* no URL = no SSL points */ }
  if (t.no_login) score += 8;
  if (t.no_watermark) score += 7;
  const uptime = String(t.uptime_status || 'unknown');
  if (uptime === 'online') score += 15;
  else if (uptime === 'slow') score += 6;
  else if (uptime === 'offline') score -= 12;
  else score += 2;
  if (t.open_source) score += 4;
  if (String(t.pricing || 'free') === 'free') score += 3;
  return Math.max(0, Math.min(100, Math.round(score)));
}

module.exports = {
  autoGenerateSeoTags,
  buildSeoHeadAndSchema,
  renderSsrToolListHtml,
  injectIndexHtml,
  computeTrustScore,
  normalizeCategory,
  buildRssXml,
  bestTopicBySlug,
  toolsForBestTopic,
  compareSitemapPairs,
  BEST_TOPICS,
  cleanTags,
  CATEGORY_FALLBACK_TAGS,
  KEYWORD_MAP
};
