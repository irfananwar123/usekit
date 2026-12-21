/**
 * app.js - UseKit storefront
 * Data loading, auth, rendering, search/filter/sort, pins, reviews, modal,
 * and zero-lag scroll behaviour (no scroll listeners, no rAF loops).
 */
(() => {
  'use strict';

  // ----------------------------- State -----------------------------
  const state = {
    user: null,
    tools: [],
    filtered: [],
    pins: new Set(),
    recent: [],
    category: 'All',
    tag: '',
    search: '',
    sort: 'featured',
    view: 'grid',
    quick: '',
    visibleCount: 12,
    activeToolId: null,
    activeToolReviews: [],
    stacks: [],
    compareIds: new Set(),
    paletteItems: [],
    paletteIndex: 0,
    paletteQuery: '',
    toolkitUser: null,
    toolkitTools: [],
    toolkitOwned: [],
    requestedQueries: new Set(),
    pendingToolSlug: '',
    pendingComparePair: '',
    deferredInstallPrompt: null,
    officialTools: [],
    pinFolders: new Map(),
    pinFolderFilter: '',
    qrSvg: '',
    upvoted: new Set(),
    bentoTab: 'featured',
    wizardRole: 'student',
    wizardGoal: 'save_time',
    wizardStack: [],
    roleMode: 'all',
    prompts: [],
    promptSearch: '',
    promptCategory: '',
    dropTerms: [],
    toolsMeta: { source: '', savedAt: 0, syncing: false, error: '' },
    toolsSyncPromise: null,
    toolsRetryTimer: null,
    toolsRetryCount: 0
  };

  const IS_PHONE_VIEW = !!(window.matchMedia && window.matchMedia('(max-width: 720px)').matches);
  const INITIAL_VISIBLE = IS_PHONE_VIEW ? 24 : 12;
  const MAX_COMPARE = 3;
  const RECENT_KEY = 'usekit_recent_tools';
  const PINS_KEY = 'usekit_guest_pins';
  const VIEW_KEY = 'usekit_view_mode';
  const UPVOTES_KEY = 'usekit_upvotes';
  const SCRATCH_KEY = 'usekit_scratchpad';
  const ROLE_KEY = 'usekit_role_mode';
  const POMODORO_SECONDS = 25 * 60;

  // Resilient catalog cache: shows tools instantly, refreshes in background,
  // and falls back to the bundled static snapshot when the API is unreachable.
  const TOOLS_CACHE_KEY = 'usekit_tools_cache_v2';
  const TOOLS_CACHE_SCHEMA = 2;
  const TOOLS_FETCH_TIMEOUT = 30000;
  const TOOLS_REFRESH_AFTER = 5 * 60 * 1000;
  const TOOLS_RETRY_DELAYS = [10000, 30000, 60000, 120000];

  const ROLE_TERMS = {
    student: ['student', 'study', 'notes', 'essay', 'flashcard', 'pdf', 'writing', 'homework'],
    developer: ['code', 'coding', 'json', 'developer', 'regex', 'api', 'git', 'terminal'],
    creator: ['video', 'image', 'photo', 'design', 'audio', 'creator', 'edit'],
    freelancer: ['writing', 'productivity', 'marketing', 'seo', 'design', 'invoice', 'client', 'email']
  };

  // Drop-router knowledge: file extensions and URL domains -> intent terms.
  const DROP_FILE_MAP = [
    { ext: ['pdf'], label: 'PDF file', terms: ['pdf', 'compress', 'document', 'edit'] },
    { ext: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp'], label: 'Image file', terms: ['image', 'compress', 'background', 'photo'] },
    { ext: ['mp4', 'mov', 'webm', 'mkv', 'avi'], label: 'Video file', terms: ['video', 'edit', 'subtitle', 'compress'] },
    { ext: ['mp3', 'wav', 'm4a', 'ogg', 'flac'], label: 'Audio file', terms: ['audio', 'transcribe', 'voice'] },
    { ext: ['json', 'csv', 'xml', 'yaml', 'txt', 'md'], label: 'Text / data file', terms: ['json', 'format', 'developer', 'text'] },
    { ext: ['doc', 'docx', 'odt', 'rtf'], label: 'Document file', terms: ['document', 'writing', 'convert', 'pdf'] },
    { ext: ['zip', 'rar', '7z', 'tar', 'gz'], label: 'Archive file', terms: ['convert', 'compress', 'file'] }
  ];
  const DROP_DOMAIN_MAP = [
    { match: ['youtube.com', 'youtu.be'], terms: ['video', 'subtitle', 'edit'], label: 'YouTube link' },
    { match: ['github.com', 'gitlab.com', 'stackoverflow.com'], terms: ['developer', 'code', 'json'], label: 'Developer link' },
    { match: ['figma.com', 'dribbble.com', 'behance.net'], terms: ['design', 'image', 'prototype'], label: 'Design link' },
    { match: ['docs.google.com', 'notion.so', 'medium.com'], terms: ['writing', 'document', 'productivity'], label: 'Document link' },
    { match: ['openai.com', 'chatgpt.com', 'claude.ai', 'gemini.google.com'], terms: ['ai', 'chat', 'writing'], label: 'AI link' },
    { match: ['canva.com', 'photopea.com'], terms: ['design', 'image', 'photo'], label: 'Design link' },
    { match: ['x.com', 'twitter.com', 'linkedin.com'], terms: ['writing', 'marketing', 'social'], label: 'Social link' }
  ];

  const INTENT_SYNONYMS = {
    'pdf smaller': ['compress', 'pdf', 'shrink', 'optimize', 'convert'],
    'compress pdf': ['compress', 'pdf', 'shrink', 'optimize'],
    'smaller pdf': ['compress', 'pdf', 'shrink', 'optimize'],
    'remove bg': ['background', 'erase', 'remove.bg', 'photo', 'image'],
    'remove background': ['background', 'erase', 'remove.bg', 'photo', 'image'],
    'background remover': ['background', 'erase', 'remove.bg', 'photo'],
    'write essay': ['writer', 'writing', 'ai', 'text', 'essay'],
    'essay': ['writing', 'writer', 'ai', 'text'],
    'student': ['notes', 'study', 'pdf', 'writing', 'productivity'],
    'students': ['notes', 'study', 'pdf', 'writing', 'productivity'],
    'make video': ['video', 'editor', 'editing', 'creator'],
    'edit video': ['video', 'editor', 'editing', 'subtitles'],
    'design logo': ['design', 'logo', 'templates', 'graphics'],
    'fix grammar': ['writing', 'grammar', 'editing', 'clarity'],
    'code help': ['code', 'coding', 'developer', 'regex', 'json'],
    'organize notes': ['notes', 'docs', 'workspace', 'tasks', 'study']
  };

  const QUICK_LABELS = {
    top: 'Top Apps',
    new: 'New Apps',
    pinned: 'Pinned',
    free: 'Free Forever',
    no_login: 'No Signup Needed',
    no_watermark: 'No Watermark',
    open_source: 'Open Source',
    my_tools: 'My Tools'
  };

  const GOAL_CONFIG = {
    pdf: { search: 'pdf compress', stackTerms: ['pdf', 'compress', 'document', 'edit'] },
    bg: { search: 'remove background', stackTerms: ['background', 'image', 'photo', 'remove'] },
    writing: { search: 'writing ai', stackTerms: ['writing', 'ai', 'essay', 'study', 'student'] },
    json: { search: 'json format', stackTerms: ['json', 'format', 'code', 'developer'] },
    convert: { search: 'convert', stackTerms: ['convert', 'converter', 'file'] },
    my_tools: { quick: 'my_tools', stackTerms: ['official', 'usekit'] }
  };

  // Smart role + goal matrix used by the "Build My Stack" wizard.
  const WIZARD_MATRIX = {
    student: {
      label: 'Student',
      goals: {
        save_time: ['notes', 'pdf', 'writing', 'productivity'],
        media: ['pdf', 'video', 'image', 'convert'],
        writing: ['writing', 'essay', 'ai', 'notes'],
        code: ['code', 'json', 'developer', 'student']
      }
    },
    developer: {
      label: 'Developer',
      goals: {
        save_time: ['developer', 'productivity', 'json', 'code'],
        media: ['image', 'video', 'convert', 'compress'],
        writing: ['writing', 'docs', 'ai', 'notes'],
        code: ['code', 'json', 'developer', 'regex']
      }
    },
    designer: {
      label: 'Designer',
      goals: {
        save_time: ['design', 'productivity', 'image', 'color'],
        media: ['image', 'photo', 'video', 'compress'],
        writing: ['writing', 'ai', 'design', 'docs'],
        code: ['code', 'design', 'json', 'developer']
      }
    },
    creator: {
      label: 'Creator',
      goals: {
        save_time: ['video', 'productivity', 'image', 'writing'],
        media: ['video', 'image', 'audio', 'convert'],
        writing: ['writing', 'ai', 'essay', 'notes'],
        code: ['code', 'design', 'json', 'developer']
      }
    },
    marketer: {
      label: 'Marketer',
      goals: {
        save_time: ['marketing', 'seo', 'productivity', 'writing'],
        media: ['image', 'video', 'design', 'convert'],
        writing: ['writing', 'copywriting', 'ai', 'seo'],
        code: ['seo', 'json', 'developer', 'code']
      }
    }
  };
  const WIZARD_GOAL_LABELS = { save_time: 'Save Time', media: 'Edit Media & PDF', writing: 'Write & Research', code: 'Build Code' };

  // ----------------------------- Helpers -----------------------------
  const $ = (id) => document.getElementById(id);
  const qs = (sel, root = document) => root.querySelector(sel);
  const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function debounce(fn, ms) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }

  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

  function setText(id, value) {
    const el = $(id);
    if (el) el.textContent = value;
  }

  function readStore(key, legacyKey) {
    try {
      const raw = localStorage.getItem(key);
      if (raw != null) return raw;
      if (legacyKey) return localStorage.getItem(legacyKey);
    } catch { /* ignore */ }
    return null;
  }

  function writeStore(key, value) {
    try { localStorage.setItem(key, value); } catch { /* ignore */ }
  }

  function domainFromUrl(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString('en-US');
  }

  function formatCompact(n) {
    const num = Number(n || 0);
    if (num >= 1000000) return (num / 1000000).toFixed(1).replace(/\.0$/, '') + 'm';
    if (num >= 1000) return (num / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(num);
  }

  // Deterministic weekly audience estimate blended from real launches and rating volume.
  function weeklyUsersFor(tool, rating) {
    const launches = Number(tool.clicks || 0);
    const ratings = Number((rating && rating.count) || 0);
    return Math.max(120, launches + Math.round(ratings * 2.5));
  }

  function pricingLabel(tool) {
    const p = tool && tool.pricing;
    if (p === 'paid') return 'Paid';
    if (p === 'freemium') return 'Freemium';
    return 'Free';
  }

  function pricingClass(tool) {
    const p = tool && tool.pricing;
    return p === 'paid' ? 'paid' : p === 'freemium' ? 'freemium' : 'free';
  }

  function trustBadgesHtml(tool, limit = 4) {
    const badges = [];
    const priceText = pricingClass(tool) === 'free' ? 'Free Forever' : pricingLabel(tool);
    badges.push(`<span class="trust-badge pricing-${pricingClass(tool)}">${escapeHtml(priceText)}</span>`);
    if (tool.no_login) badges.push('<span class="trust-badge no-login">No Signup Needed</span>');
    if (tool.no_watermark) badges.push('<span class="trust-badge no-watermark">No Watermark</span>');
    if (tool.open_source) badges.push('<span class="trust-badge open-source">Open Source</span>');
    return badges.slice(0, limit).join('');
  }

  function uptimeHtml(tool, alwaysShow = false) {
    const s = tool && tool.uptime_status;
    const ms = Number(tool && tool.uptime_ms || 0);
    const checked = Number(tool && tool.uptime_checked_at || 0);
    const title = checked ? `Live health check · ${new Date(checked).toLocaleTimeString()}` : 'Live health check pending';
    if (s === 'online') return `<span class="uptime-pill online" title="${escapeHtml(title)}">● Online${ms ? ` · ${ms}ms` : ''}</span>`;
    if (s === 'slow') return `<span class="uptime-pill slow" title="${escapeHtml(title)}">● Slow${ms ? ` · ${ms}ms` : ''}</span>`;
    if (s === 'offline') return `<span class="uptime-pill offline" title="${escapeHtml(title)}">● Offline</span>`;
    if (alwaysShow) return `<span class="uptime-pill unknown" title="${escapeHtml(title)}">● Not checked yet</span>`;
    return '';
  }

  function smartSearchTerms(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const terms = new Set([q]);
    const words = q.split(/\s+/).filter(w => w.length > 2);
    for (const [intent, synonyms] of Object.entries(INTENT_SYNONYMS)) {
      if (q.includes(intent) || intent.includes(q)) {
        synonyms.forEach(s => terms.add(s));
      }
    }
    if (terms.size === 1 && words.length > 1) {
      // Allow partial phrase intent, e.g. "pdf smaller file" -> "pdf smaller"
      for (const [intent, synonyms] of Object.entries(INTENT_SYNONYMS)) {
        if (words.every(w => intent.includes(w) || w.length <= 3)) {
          synonyms.forEach(s => terms.add(s));
        }
      }
    }
    return [...terms];
  }

  function searchHaystack(tool) {
    return [tool.name, tool.description, tool.category, ...(tool.tags || []), domainFromUrl(tool.url), tool.pricing].join(' ').toLowerCase();
  }

  function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function toolPath(tool) {
    return `/tool/${encodeURIComponent(tool.slug || tool.id)}`;
  }

  function toolPageUrl(tool) {
    return `${window.location.origin}${toolPath(tool)}`;
  }

  function badgeSvgUrl(tool) {
    const base = apiBase() || window.location.origin;
    return `${base}/badge/${encodeURIComponent(tool.slug || tool.id)}.svg`;
  }

  function embedSnippet(tool) {
    const page = toolPageUrl(tool);
    const badge = badgeSvgUrl(tool);
    return `<a href="${page}" target="_blank" rel="noopener" title="Featured on UseKit">\n  <img src="${badge}" alt="Featured on UseKit — ${escapeHtml(tool.name)}" height="40" />\n</a>`;
  }

  // Logos: explicit logo -> Google S2 (large) -> DuckDuckGo -> own favicon -> monogram.
  // Tiny Google globes are rejected in attachLogoFallbacks and the chain advances.
  function logoCandidates(tool) {
    const d = domainFromUrl(tool.url);
    const list = [];
    if (tool.logo) list.push(tool.logo);
    if (d) {
      list.push(`https://logo.clearbit.com/${encodeURIComponent(d)}`);
      list.push(`https://unavatar.io/${encodeURIComponent(d)}?fallback=false`);
      list.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(d)}&sz=256`);
      list.push(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(d)}.ico`);
      list.push(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(d)}.png`);
      list.push(`https://${d}/favicon.ico`);
      list.push(`https://${d}/favicon.svg`);
      list.push(`https://${d}/apple-touch-icon.png`);
      list.push(`https://simple-icons.now.sh/${encodeURIComponent(d)}?size=256&color=fff`);
    }
    const seen = new Set();
    return list.filter(url => {
      if (!url || seen.has(url) || !/^https?:/i.test(url)) return false;
      seen.add(url);
      return true;
    });
  }

  function iconMarkup(tool, className = 'tool-icon', imgClass = '') {
    const candidates = logoCandidates(tool);
    const first = candidates[0] || '';
    const data = encodeURIComponent(JSON.stringify(candidates.slice(1)));
    const letter = escapeHtml((tool.name || '?').trim().charAt(0).toUpperCase() || '?');
    return `
      <div class="${className}" data-logo-wrap>
        ${first ? `<img src="${escapeHtml(first)}" alt="${escapeHtml(tool.name)} logo" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-logo-candidates="${data}" data-logo-index="0" class="${imgClass}">` : ''}
        <span class="tool-icon-fallback" style="${first ? 'display:none' : 'display:flex'}">${letter}</span>
      </div>
    `;
  }

  function attachLogoFallbacks(root = document) {
    qsa('img[data-logo-candidates]', root).forEach((img) => {
      if (img.dataset.fallbackBound === '1') return;
      img.dataset.fallbackBound = '1';

      const candidatesList = () => {
        try { return JSON.parse(decodeURIComponent(img.dataset.logoCandidates || '%5B%5D')); } catch { return []; }
      };

      const tryNext = () => {
        const candidates = candidatesList();
        const idx = Number(img.dataset.logoIndex || '0');
        if (idx < candidates.length) {
          img.dataset.logoIndex = String(idx + 1);
          img.src = candidates[idx];
        } else {
          img.style.display = 'none';
          const fb = img.parentElement && img.parentElement.querySelector('.tool-icon-fallback');
          if (fb) fb.style.display = 'flex';
        }
      };

      img.addEventListener('error', tryNext);
      img.addEventListener('load', () => {
        const width = img.naturalWidth || 0;
        const height = img.naturalHeight || 0;
        if ((width > 0 && width <= 16) || (height > 0 && height <= 16)) tryNext();
      });
      if (img.complete) {
        if (!img.naturalWidth || img.naturalWidth <= 16) tryNext();
      }
    });
  }

  function ratingForTool(tool) {
    const baseline = window.TFReviews.getBaselineForTool(tool);
    const real = tool._realReviews || [];
    if (!real.length) {
      return { avg: baseline.ratingAvg, count: baseline.ratingCount, histogram: baseline.histogram, reviews: baseline.reviews, source: 'baseline' };
    }
    const realSum = real.reduce((s, r) => s + Number(r.rating || 0), 0);
    const totalCount = baseline.ratingCount + real.length;
    const blendedAvg = ((baseline.ratingAvg * baseline.ratingCount) + realSum) / totalCount;
    const hist = { ...baseline.histogram };
    real.forEach(r => { const k = clamp(Number(r.rating || 5), 1, 5); hist[k] = (hist[k] || 0) + 1; });
    const mergedReviews = real.map(r => ({ ...r, verified: true })).concat(baseline.reviews);
    return { avg: Math.round(blendedAvg * 10) / 10, count: totalCount, histogram: hist, reviews: mergedReviews, source: 'mixed' };
  }

  function renderStars(avg) {
    const full = Math.floor(avg);
    let out = '';
    for (let i = 0; i < 5; i++) out += i < full ? '★' : '☆';
    return out;
  }

  function showToast(message, type = '') {
    const wrap = $('toastWrap');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`.trim();
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => { el.remove(); }, 3000);
  }

  function apiBase() {
    return String(window.USEKIT_API_BASE || '').replace(/\/+$/, '');
  }
  function apiUrl(path) {
    const p = String(path || '');
    if (/^https?:\/\//i.test(p)) return p;
    const base = apiBase();
    return base ? base + (p.startsWith('/') ? p : '/' + p) : p;
  }

  function api(path, options = {}) {
    const { timeout = 0, ...rest } = options;
    const opts = { headers: { 'Content-Type': 'application/json' }, credentials: 'include', ...rest };
    const isPlainObject = opts.body && typeof opts.body === 'object' && !(opts.body instanceof FormData) && !(opts.body instanceof Blob) && !(opts.body instanceof URLSearchParams);
    if (isPlainObject && typeof opts.body !== 'string') opts.body = JSON.stringify(opts.body);
    let timer = null;
    if (timeout > 0 && typeof AbortController !== 'undefined' && !opts.signal) {
      const controller = new AbortController();
      opts.signal = controller.signal;
      timer = setTimeout(() => controller.abort(), timeout);
    }
    return fetch(apiUrl(path), opts)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = new Error(data.error || 'Request failed');
          err.status = res.status;
          err.data = data;
          throw err;
        }
        return data;
      })
      .catch((err) => {
        if (err && err.name === 'AbortError') throw new Error('Request timed out');
        throw err;
      })
      .finally(() => { if (timer) clearTimeout(timer); });
  }

  function setFeedback(el, msg, type = '') {
    if (!el) return;
    el.textContent = msg || '';
    el.className = `form-feedback ${msg ? 'show' : ''} ${type}`.trim();
  }

  // ----------------------------- Auth -----------------------------
  async function loadMe() {
    try {
      const data = await api('/api/auth/me', { method: 'GET', headers: {} });
      state.user = data.user;
    } catch {
      state.user = null;
    }
    renderAuthSlot();
    syncPinsFromServer();
  }

  function renderAuthSlot() {
    const slot = $('authSlot');
    const footerAdmin = $('footerAdminLink');
    if (!slot) return;
    if (!state.user) {
      slot.innerHTML = `
        <button class="btn btn-ghost btn-small" id="btnSignIn">Log in</button>
        <button class="btn btn-white btn-small" id="btnJoin">Sign up</button>
      `;
      $('btnSignIn').addEventListener('click', () => openAuthModal('login'));
      $('btnJoin').addEventListener('click', () => openAuthModal('register'));
      if (footerAdmin) footerAdmin.style.display = 'none';
      return;
    }

    const initial = (state.user.name || state.user.email || 'U').trim().charAt(0).toUpperCase();
    const adminLink = state.user.role === 'admin'
      ? `<a class="admin-link-pill" href="/admin">Admin</a>`
      : '';
    const shareToolkit = state.user.username
      ? `<button class="btn btn-ghost btn-small share-kit-btn" id="btnShareKit" type="button" title="Copy your public toolkit link">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M10 14a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L11 5.93M14 10a5 5 0 0 0-7.07 0L4.8 12.12a5 5 0 0 0 7.07 7.07L13 18.07" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
          <span class="share-kit-label">Share My Toolkit</span>
        </button>`
      : '';
    slot.innerHTML = `
      ${adminLink}
      ${shareToolkit}
      <div class="user-badge" title="${escapeHtml(state.user.email)}">
        <span class="user-avatar">${escapeHtml(initial)}</span>
        <span class="user-name">${escapeHtml(state.user.name || 'User')}</span>
      </div>
      <button class="btn btn-ghost btn-small" id="btnLogout">Log out</button>
    `;
    $('btnLogout').addEventListener('click', handleLogout);
    const shareBtn = $('btnShareKit');
    if (shareBtn) shareBtn.addEventListener('click', shareMyToolkit);
    if (footerAdmin) footerAdmin.style.display = state.user.role === 'admin' ? 'block' : 'none';
  }

  async function shareMyToolkit() {
    if (!state.user || !state.user.username) { showToast('Your toolkit link is not ready yet.', 'error'); return; }
    const url = `${window.location.origin}/u/${encodeURIComponent(state.user.username)}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast(`Toolkit link copied: ${url}`, 'success');
    } catch {
      window.prompt('Copy your public toolkit link:', url);
    }
  }

  function syncBodyLock() {
    const ids = ['appModal', 'authModal', 'compareModal', 'commandPalette', 'stackDrawer', 'previewDrawer', 'quickUtilsDrawer', 'shortcutsModal'];
    const anyOpen = ids.some(id => $(id) && $(id).classList.contains('open'));
    document.body.classList.toggle('modal-open', anyOpen);
  }

  function openAuthModal(tab = 'login') {
    $('authModal').classList.add('open');
    $('authModal').setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    switchAuthTab(tab);
  }
  function closeAuthModal() {
    $('authModal').classList.remove('open');
    $('authModal').setAttribute('aria-hidden', 'true');
    syncBodyLock();
    setFeedback($('loginFeedback'), '');
    setFeedback($('registerFeedback'), '');
  }
  function switchAuthTab(tab) {
    const isLogin = tab === 'login';
    $('authTabLogin').classList.toggle('active', isLogin);
    $('authTabRegister').classList.toggle('active', !isLogin);
    $('loginForm').style.display = isLogin ? 'flex' : 'none';
    $('registerForm').style.display = isLogin ? 'none' : 'flex';
    $('authModalTitle').textContent = isLogin ? 'Welcome back' : 'Create your account';
    $('authModalSub').textContent = isLogin
      ? 'Sign in to sync your pins and post reviews.'
      : 'Join UseKit to save favorites and review tools.';
  }

  async function handleLogin(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const email = form.email.value.trim();
    const password = form.password.value;
    const btn = $('loginBtn');
    setFeedback($('loginFeedback'), '');
    btn.disabled = true;
    btn.textContent = 'Signing in...';
    try {
      const data = await api('/api/auth/login', { method: 'POST', body: { email, password } });
      state.user = data.user;
      renderAuthSlot();
      loadUpvotes();
      await syncPinsFromServer(true);
      closeAuthModal();
      showToast(`Welcome back, ${state.user.name.split(' ')[0]}!`, 'success');
      renderTools();
      renderTopApps();
      renderRecent();
    } catch (err) {
      setFeedback($('loginFeedback'), err.message || 'Login failed.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Log in';
    }
  }

  async function handleRegister(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const name = form.name.value.trim();
    const email = form.email.value.trim();
    const password = form.password.value;
    const btn = $('registerBtn');
    setFeedback($('registerFeedback'), '');
    btn.disabled = true;
    btn.textContent = 'Creating account...';
    try {
      const data = await api('/api/auth/register', { method: 'POST', body: { name, email, password } });
      state.user = data.user;
      await migrateGuestPins();
      renderAuthSlot();
      loadUpvotes();
      await syncPinsFromServer(true);
      closeAuthModal();
      showToast(`Welcome to UseKit, ${state.user.name.split(' ')[0]}!`, 'success');
      renderTools();
      renderTopApps();
      renderRecent();
    } catch (err) {
      setFeedback($('registerFeedback'), err.message || 'Could not create account.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create account';
    }
  }

  async function handleLogout() {
    try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch { /* ignore */ }
    state.user = null;
    loadGuestPins();
    loadUpvotes();
    renderAuthSlot();
    renderTools();
    renderTopApps();
    showToast('Signed out.');
  }

  function loadGuestPins() {
    try {
      const raw = readStore(PINS_KEY, 'tf_guest_pins');
      const arr = raw ? JSON.parse(raw) : [];
      state.pins = new Set(Array.isArray(arr) ? arr : []);
    } catch { state.pins = new Set(); }
  }
  function saveGuestPins() {
    writeStore(PINS_KEY, JSON.stringify([...state.pins]));
  }
  async function migrateGuestPins() {
    const guest = [...state.pins];
    if (!guest.length || !state.user) return;
    for (const toolId of guest) {
      try { await api(`/api/pins/${encodeURIComponent(toolId)}`, { method: 'POST', body: {} }); } catch { /* ignore */ }
    }
  }
  async function syncPinsFromServer(force = false) {
    if (!state.user) { loadGuestPins(); return; }
    try {
      const data = await api('/api/pins', { method: 'GET', headers: {} });
      state.pins = new Set(data.pins || []);
      state.pinFolders = new Map((data.pin_details || []).map(p => [p.tool_id, p.folder_name || 'General']));
    } catch {
      if (!force) loadGuestPins();
    }
  }

  async function togglePin(toolId, folderName) {
    if (state.user) {
      try {
        const data = await api(`/api/pins/${encodeURIComponent(toolId)}`, { method: 'POST', body: folderName ? { folder_name: folderName } : {} });
        state.pins = new Set(data.pins || []);
        if (Array.isArray(data.pin_details)) state.pinFolders = new Map(data.pin_details.map(p => [p.tool_id, p.folder_name || 'General']));
        renderTools();
        renderTopApps();
        renderOfficialTools();
        renderPinFolders();
        if (state.activeToolId === toolId) renderAppModal(toolId);
        renderCompareBar();
        if (state.toolkitUser) renderToolkit();
        showToast(data.pinned ? 'Pinned to your favorites.' : 'Removed from pins.');
      } catch (err) {
        showToast(err.message || 'Could not update pin.', 'error');
      }
    } else {
      if (state.pins.has(toolId)) state.pins.delete(toolId); else state.pins.add(toolId);
      saveGuestPins();
      renderTools();
      renderTopApps();
      renderOfficialTools();
      renderPinFolders();
      if (state.activeToolId === toolId) renderAppModal(toolId);
      if (state.toolkitUser) renderToolkit();
    }
  }

  // ----------------------------- Upvotes -----------------------------
  function loadUpvotes() {
    if (state.user) {
      api('/api/upvotes', { method: 'GET', headers: {} })
        .then(data => {
          state.upvoted = new Set(data.upvoted || []);
          renderTools();
          renderTopApps();
        })
        .catch(() => {});
      return;
    }
    try {
      const raw = readStore(UPVOTES_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      state.upvoted = new Set(Array.isArray(arr) ? arr : []);
    } catch { state.upvoted = new Set(); }
  }

  function saveGuestUpvotes() {
    writeStore(UPVOTES_KEY, JSON.stringify([...state.upvoted]));
  }

  async function toggleUpvote(toolId) {
    const tool = state.tools.find(t => t.id === toolId);
    if (!tool) return;
    if (state.user) {
      try {
        const data = await api(`/api/tools/${encodeURIComponent(toolId)}/upvote`, { method: 'POST', body: {} });
        if (data.upvoted) state.upvoted.add(toolId); else state.upvoted.delete(toolId);
        tool.upvotes = Number(data.upvotes || 0);
        renderTools();
        renderTopApps();
        if (state.activeToolId === toolId) renderAppModal(toolId);
        showToast(data.upvoted ? 'Upvoted!' : 'Upvote removed.');
      } catch (err) {
        showToast(err.message || 'Could not upvote.', 'error');
      }
      return;
    }
    if (state.upvoted.has(toolId)) {
      state.upvoted.delete(toolId);
      tool.upvotes = Math.max(0, Number(tool.upvotes || 0) - 1);
    } else {
      state.upvoted.add(toolId);
      tool.upvotes = Number(tool.upvotes || 0) + 1;
      showToast('Upvoted! Sign in to keep it forever.');
    }
    saveGuestUpvotes();
    renderTools();
    renderTopApps();
    if (state.activeToolId === toolId) renderAppModal(toolId);
  }

  function upvotePillHtml(tool) {
    const active = state.upvoted.has(tool.id);
    return `<button class="upvote-pill ${active ? 'active' : ''}" data-upvote-id="${escapeHtml(tool.id)}" type="button" aria-pressed="${active}" aria-label="${active ? 'Remove upvote from' : 'Upvote'} ${escapeHtml(tool.name)}" title="Upvote">
      <span class="upvote-arrow" aria-hidden="true">▲</span><span class="upvote-count">${formatCompact(Number(tool.upvotes || 0))}</span>
    </button>`;
  }

  function bindUpvoteButtons(root) {
    qsa('[data-upvote-id]', root).forEach(btn => btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleUpvote(btn.dataset.upvoteId);
    }));
  }

  // ----------------------------- Pin folders & bookmarks export -----------------------------
  const PIN_FOLDER_PRESETS = ['General', 'Study', 'Work', 'Dev'];

  function renderPinFolders() {
    const row = $('pinFolderRow');
    const chips = $('pinFolderChips');
    if (!row || !chips) return;
    if (state.quick !== 'pinned') { row.hidden = true; return; }
    row.hidden = false;
    const folders = [...new Set(['', 'General', ...state.pinFolders.values(), ...PIN_FOLDER_PRESETS])].filter((f, i, arr) => arr.indexOf(f) === i);
    chips.innerHTML = folders.map(f => `
      <button class="pin-folder-chip ${state.pinFolderFilter === f ? 'active' : ''}" data-folder="${escapeHtml(f)}" type="button">
        ${f ? escapeHtml(f) : 'All'}
        ${f ? `<span class="pin-folder-count">${[...state.pinFolders.values()].filter(v => v === f).length}</span>` : ''}
      </button>
    `).join('');
    qsa('[data-folder]', chips).forEach(btn => btn.addEventListener('click', () => {
      state.pinFolderFilter = btn.dataset.folder;
      applyFilters();
      renderPinFolders();
      renderTools();
    }));
  }

  function exportPinsAsBookmarks() {
    const pinned = state.tools.filter(t => state.pins.has(t.id));
    if (!pinned.length) { showToast('Pin a few tools first, then export them.', 'error'); return; }
    const byFolder = new Map();
    for (const t of pinned) {
      const folder = state.pinFolders.get(t.id) || 'General';
      if (!byFolder.has(folder)) byFolder.set(folder, []);
      byFolder.get(folder).push(t);
    }
    const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const stamp = Math.floor(Date.now() / 1000);
    let html = '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n'
      + '<!-- This is an automatically generated file. It will be read and overwritten. DO NOT EDIT! -->\n'
      + '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n'
      + '<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n'
      + '    <DT><H3>UseKit Pins</H3>\n    <DL><p>\n';
    for (const [folder, tools] of byFolder) {
      html += `        <DT><H3>${esc(folder)}</H3>\n        <DL><p>\n`;
      for (const t of tools) {
        html += `            <DT><A HREF="${esc(t.url)}" ADD_DATE="${stamp}">${esc(t.name)}</A>\n`;
      }
      html += '        </DL><p>\n';
    }
    html += '    </DL><p>\n</DL><p>\n';
    const blob = new Blob([html], { type: 'text/html' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'usekit-pins.html';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    showToast('Pins exported as browser bookmarks.', 'success');
  }

  function pinFolderOptions(toolId) {
    const current = state.pinFolders.get(toolId) || 'General';
    const folders = [...new Set([...PIN_FOLDER_PRESETS, ...state.pinFolders.values()])].filter(Boolean);
    return folders.map(f => `<option value="${escapeHtml(f)}" ${f === current ? 'selected' : ''}>${escapeHtml(f)}</option>`).join('');
  }

  async function reportTool(toolId) {
    try {
      const data = await api(`/api/tools/${encodeURIComponent(toolId)}/report`, { method: 'POST', body: { reason: 'Broken or dead link' } });
      showToast(data.message || 'Report sent. Thank you!', 'success');
    } catch (err) {
      showToast(err.message || 'Could not send your report.', 'error');
    }
  }

  // ----------------------------- Official My Tools & cross-promotion -----------------------------
  async function loadOfficialTools() {
    try {
      const data = await api('/api/my-tools', { method: 'GET', headers: {}, credentials: 'omit' });
      state.officialTools = (data.tools || []).map(normalizeTool);
    } catch {
      state.officialTools = [];
    }
    renderOfficialTools();
  }

  function officialBadgeHtml() {
    return `<span class="official-badge"><span class="official-badge-star" aria-hidden="true">✦</span>Official</span>`;
  }

  function officialTrustChips(tool) {
    const chips = [];
    chips.push(`<span class="trust-badge pricing-${pricingClass(tool)}">${pricingClass(tool) === 'free' ? 'Free Forever' : escapeHtml(pricingLabel(tool))}</span>`);
    if (tool.no_login) chips.push('<span class="trust-badge no-login">No Signup Needed</span>');
    if (tool.open_source) chips.push('<span class="trust-badge open-source">Open Source</span>');
    return `<div class="official-trust">${chips.slice(0, 3).join('')}</div>`;
  }

  function officialToolCardHtml(tool) {
    const r = ratingForTool(tool);
    return `
      <article class="official-tool-card" data-official-id="${escapeHtml(tool.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(tool.name)}">
        <div class="official-card-top">
          ${iconMarkup(tool, 'app-icon official-icon')}
          ${officialBadgeHtml()}
        </div>
        <div class="official-name">${escapeHtml(tool.name)}</div>
        <div class="official-meta-line">
          <span class="official-cat">${escapeHtml(tool.category || 'Other')}</span>
          <span class="official-rating"><span class="star" aria-hidden="true">★</span>${r.avg.toFixed(1)}</span>
        </div>
        <p class="official-desc">${escapeHtml((tool.description || '').slice(0, 110))}</p>
        ${officialTrustChips(tool)}
        <div class="official-actions">
          <button class="btn-xs btn-xs-ghost" data-official-open="${escapeHtml(tool.id)}" type="button">Details</button>
          <a class="btn-xs btn-xs-primary" href="${escapeHtml(tool.url)}" target="_blank" rel="noopener noreferrer" data-official-launch="${escapeHtml(tool.id)}">Launch ↗</a>
        </div>
      </article>
    `;
  }

  function officialSpotlightHtml(tool) {
    const r = ratingForTool(tool);
    const speed = uptimeHtml(tool, false);
    return `
      <article class="official-spotlight-card" data-official-id="${escapeHtml(tool.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(tool.name)}">
        <div class="official-spotlight-top">
          ${iconMarkup(tool, 'app-icon official-spotlight-icon')}
          ${officialBadgeHtml()}
        </div>
        <span class="official-spotlight-kicker">Official spotlight · ${escapeHtml(tool.category || 'Other')}</span>
        <h3 class="official-spotlight-name">${escapeHtml(tool.name)}</h3>
        <p class="official-spotlight-desc">${escapeHtml(tool.description || '')}</p>
        <div class="official-spotlight-meta">
          <span class="rating-line"><span class="star" aria-hidden="true">★</span>${r.avg.toFixed(1)} <span class="muted">(${formatNumber(r.count)})</span></span>
          <span class="muted">${formatCompact(weeklyUsersFor(tool, r))} weekly users</span>
          ${speed}
        </div>
        <div class="official-spotlight-actions">
          <a class="btn btn-dark btn-small" href="${escapeHtml(tool.url)}" target="_blank" rel="noopener noreferrer" data-official-launch="${escapeHtml(tool.id)}">Launch Official Tool <span aria-hidden="true">↗</span></a>
          <button class="btn btn-soft btn-small" data-official-open="${escapeHtml(tool.id)}" type="button">View details</button>
        </div>
      </article>
    `;
  }

  function renderOfficialTools() {
    const rail = $('officialToolsRail');
    const spotlight = $('officialSpotlight');
    const empty = $('officialToolsEmpty');
    const count = $('officialToolsCount');
    if (!rail) return;
    if (count) count.textContent = String(state.officialTools.length);
    if (!state.officialTools.length) {
      rail.innerHTML = '';
      if (spotlight) spotlight.innerHTML = '';
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    const sorted = state.officialTools.slice().sort((a, b) =>
      (Number(b.featured) - Number(a.featured)) || (b.trending_score - a.trending_score) || (b.clicks - a.clicks)
    );
    const hero = sorted[0];
    const rest = sorted.slice(1);
    if (spotlight) spotlight.innerHTML = officialSpotlightHtml(hero);
    rail.innerHTML = (rest.length ? rest : sorted).map(officialToolCardHtml).join('');
    const root = $('official-tools') || rail;
    attachLogoFallbacks(root);
    qsa('[data-official-id]', root).forEach(card => {
      const id = card.dataset.officialId;
      const open = () => navigateToTool(id);
      card.addEventListener('click', (e) => {
        if (e.target.closest('a')) return;
        if (e.target.closest('[data-official-open]')) { e.preventDefault(); e.stopPropagation(); open(); return; }
        open();
      });
      card.addEventListener('keydown', (e) => {
        if (e.target !== card) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      });
    });
    qsa('[data-official-launch]', root).forEach(a => a.addEventListener('click', () => {
      trackLaunch(a.dataset.officialLaunch);
      addRecent(a.dataset.officialLaunch);
    }));
  }

  function recommendedOfficialTool(tool) {
    if (!state.officialTools.length) return null;
    const same = state.officialTools.find(t => t.category === tool.category);
    return same || state.officialTools[0];
  }

  function officialPromoHtml(tool) {
    const rec = recommendedOfficialTool(tool);
    if (!rec || rec.id === tool.id) return '';
    return `
      <div class="official-promo">
        <div class="official-promo-mark" aria-hidden="true">✦</div>
        <div class="official-promo-copy">
          <span class="official-promo-kicker">Recommended Official Tool</span>
          <strong class="official-promo-name">${escapeHtml(rec.name)}</strong>
          <span class="official-promo-desc">${escapeHtml((rec.description || '').slice(0, 130))}</span>
        </div>
        <div class="official-promo-actions">
          <button class="btn-xs btn-xs-ghost" data-promo-open="${escapeHtml(rec.id)}" type="button">View</button>
          <a class="btn-xs btn-xs-primary" href="${escapeHtml(rec.url)}" target="_blank" rel="noopener noreferrer" data-promo-launch="${escapeHtml(rec.id)}" title="Try Our Official Tool">Try Our Official Tool ↗</a>
        </div>
      </div>
    `;
  }

  function bindPromoActions(root) {
    qsa('[data-promo-open]', root).forEach(btn => btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      navigateToTool(btn.dataset.promoOpen);
    }));
    qsa('[data-promo-launch]', root).forEach(a => a.addEventListener('click', () => {
      trackLaunch(a.dataset.promoLaunch);
      addRecent(a.dataset.promoLaunch);
    }));
  }

  // ----------------------------- Guided goal helper -----------------------------
  function applyGoal(goal) {
    const cfg = GOAL_CONFIG[goal];
    if (!cfg) return;
    qsa('[data-goal]').forEach(btn => btn.classList.toggle('active', btn.dataset.goal === goal));
    if (cfg.quick) {
      state.quick = cfg.quick;
      state.search = '';
    } else {
      state.quick = '';
      state.search = cfg.search;
    }
    state.category = 'All';
    state.tag = '';
    if ($('searchInput')) $('searchInput').value = state.search;
    resetVisible();
    applyFilters();
    renderQuickFilters();
    renderActiveFilters();
    renderTools();
    syncUrlState();
    highlightStacks(goal);
    scrollToSection('directory');
    showToast(`Showing the best tools for “${(document.querySelector(`[data-goal="${goal}"]`) || {}).textContent || goal}”.`);
  }

  function highlightStacks(goal) {
    const cfg = GOAL_CONFIG[goal];
    const terms = (cfg && cfg.stackTerms) || [];
    qsa('[data-stack-id]').forEach(card => {
      const stack = state.stacks.find(s => s.id === card.dataset.stackId);
      const hay = stack ? `${stack.title || ''} ${stack.description || ''} ${(stack.tools || []).map(t => `${t.name || ''} ${t.category || ''} ${(t.tags || []).join(' ')}`).join(' ')}`.toLowerCase() : '';
      const match = terms.some(term => hay.includes(term));
      card.classList.toggle('goal-highlight', !!match);
    });
  }

  // ----------------------------- Data loading + resilient catalog cache -----------------------------
  // The storefront must never be blank: saved tools render instantly, fresh tools
  // replace them in the background, and a bundled snapshot covers first visits.
  function pruneOldToolCaches() {
    try {
      const stale = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && /^usekit_tools_cache(?:_v\d+)?$/i.test(key) && key !== TOOLS_CACHE_KEY) stale.push(key);
      }
      stale.forEach(key => { try { localStorage.removeItem(key); } catch { /* ignore */ } });
    } catch { /* ignore */ }
  }

  function cacheTimeAgo(ts) {
    const time = Number(ts) || 0;
    if (!time) return 'recently';
    const diff = Math.max(0, Date.now() - time);
    if (diff < 45000) return 'just now';
    const mins = Math.round(diff / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.round(hours / 24);
    return `${days}d ago`;
  }

  function getSnapshotPayload() {
    const snap = window.USEKIT_TOOLS_SNAPSHOT;
    if (!snap || !Array.isArray(snap.tools) || !snap.tools.length) return null;
    return {
      tools: snap.tools,
      savedAt: Date.parse(snap.generatedAt || '') || 0,
      source: 'snapshot'
    };
  }

  function readToolsCache() {
    try {
      const raw = localStorage.getItem(TOOLS_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.schema !== TOOLS_CACHE_SCHEMA || !Array.isArray(parsed.tools) || !parsed.tools.length) {
        try { localStorage.removeItem(TOOLS_CACHE_KEY); } catch { /* ignore */ }
        return null;
      }
      return { tools: parsed.tools, savedAt: Number(parsed.savedAt) || 0, source: 'cache' };
    } catch {
      try { localStorage.removeItem(TOOLS_CACHE_KEY); } catch { /* ignore */ }
      return null;
    }
  }

  function writeToolsCache(tools, source = 'live', timestamp = 0) {
    if (!Array.isArray(tools) || !tools.length) return false;
    const payload = {
      schema: TOOLS_CACHE_SCHEMA,
      savedAt: Number(timestamp) || Date.now(),
      source,
      count: tools.length,
      tools
    };
    try {
      localStorage.setItem(TOOLS_CACHE_KEY, JSON.stringify(payload));
      return true;
    } catch {
      pruneOldToolCaches();
      try {
        localStorage.setItem(TOOLS_CACHE_KEY, JSON.stringify(payload));
        return true;
      } catch { return false; }
    }
  }

  function catalogSignature(tools) {
    return (tools || [])
      .map(t => `${t.id}~${t.name || ''}~${t.url || ''}~${t.category || ''}~${t.status || ''}`)
      .sort()
      .join('|');
  }

  function applyToolsDataset(rawTools, meta = {}, opts = {}) {
    const normalized = (rawTools || []).map(t => {
      try { return normalizeTool(t); } catch { return null; }
    }).filter(t => t && t.id && t.name);
    if (!normalized.length) return false;
    const changed = state.tools.length > 0 && catalogSignature(state.tools) !== catalogSignature(normalized);
    state.tools = normalized;
    state.toolsMeta.source = meta.source || state.toolsMeta.source;
    state.toolsMeta.savedAt = Number(meta.savedAt) || state.toolsMeta.savedAt || Date.now();
    state.toolsMeta.error = '';
    state.toolsMeta.syncing = false;
    applyFilters();
    renderAll();
    updateSyncUI();
    if (changed && opts.notify) showToast(`Catalog updated — ${normalized.length} tools synced.`, 'success');
    return true;
  }

  function hydrateToolsFromCache() {
    pruneOldToolCaches();
    const cached = readToolsCache();
    if (cached && applyToolsDataset(cached.tools, { source: 'cache', savedAt: cached.savedAt })) return true;
    const snap = getSnapshotPayload();
    if (snap) {
      const savedAt = snap.savedAt || Date.now();
      writeToolsCache(snap.tools, 'snapshot', savedAt);
      if (applyToolsDataset(snap.tools, { source: 'snapshot', savedAt })) return true;
    }
    return false;
  }

  function updateSyncUI() {
    const meta = state.toolsMeta || {};
    const hasTools = state.tools.length > 0;
    const online = typeof navigator === 'undefined' || navigator.onLine !== false;
    let mode = 'loading';
    if (meta.syncing) mode = hasTools ? 'syncing' : 'loading';
    else if (hasTools && !online) mode = 'offline';
    else if (meta.source === 'live' && hasTools) mode = 'live';
    else if (hasTools && meta.source === 'snapshot') mode = 'snapshot';
    else if (hasTools) mode = 'cached';

    const copy = {
      loading: ['Loading tools…', 'Connecting'],
      live: ['Live catalog', 'Auto-synced'],
      syncing: ['Syncing…', meta.savedAt ? `Saved ${cacheTimeAgo(meta.savedAt)}` : 'Fetching latest'],
      offline: ['Offline mode', meta.savedAt ? `Saved ${cacheTimeAgo(meta.savedAt)}` : 'Saved copy'],
      snapshot: ['Built-in catalog', `${state.tools.length} tools ready`],
      cached: ['Cached catalog', meta.savedAt ? `Saved ${cacheTimeAgo(meta.savedAt)}` : 'Saved copy']
    }[mode] || ['Loading tools…', 'Connecting'];

    const titles = {
      loading: 'Loading tools…',
      live: 'Live from the server — click to refresh',
      syncing: 'Syncing the latest tools…',
      offline: 'You are offline — showing saved tools',
      snapshot: 'Built-in fallback catalog — click to refresh',
      cached: 'Showing saved tools — click to refresh'
    };

    const pill = $('syncPill');
    if (pill) {
      pill.dataset.state = mode;
      pill.classList.toggle('is-spinning', !!meta.syncing);
      pill.setAttribute('aria-busy', meta.syncing ? 'true' : 'false');
      pill.title = titles[mode] || 'Catalog status';
      setText('syncLabel', copy[0]);
      setText('syncSub', copy[1]);
    }

    const banner = $('cacheBanner');
    if (banner) {
      const showBanner = hasTools && !meta.syncing && (mode === 'offline' || mode === 'snapshot' || mode === 'cached');
      banner.hidden = !showBanner;
      if (showBanner) {
        banner.dataset.state = mode;
        let title = 'Showing saved tools';
        let text = `Live sync is unavailable. Your saved catalog stays available automatically${meta.savedAt ? ` (updated ${cacheTimeAgo(meta.savedAt)})` : ''}.`;
        if (mode === 'offline') {
          title = 'You are offline';
          text = `Showing your saved catalog${meta.savedAt ? ` from ${cacheTimeAgo(meta.savedAt)}` : ''}. It will sync automatically when the connection returns.`;
        } else if (mode === 'snapshot') {
          title = 'Built-in catalog active';
          text = `Live sync is unavailable right now. Showing ${state.tools.length} saved tools — retrying automatically.`;
        } else if (meta.error) {
          text = `Live sync is unavailable (${meta.error}). Showing ${state.tools.length} saved tools from ${cacheTimeAgo(meta.savedAt)} — retrying automatically.`;
        }
        setText('cacheBannerTitle', title);
        setText('cacheBannerText', text);
        const retry = $('cacheRetryBtn');
        if (retry) retry.textContent = 'Retry sync';
      }
    }
  }

  function scheduleToolsRetry() {
    if (state.toolsRetryTimer) return;
    const index = Math.min(state.toolsRetryCount, TOOLS_RETRY_DELAYS.length - 1);
    const delay = TOOLS_RETRY_DELAYS[index];
    state.toolsRetryCount = Math.min(state.toolsRetryCount + 1, TOOLS_RETRY_DELAYS.length);
    state.toolsRetryTimer = setTimeout(() => {
      state.toolsRetryTimer = null;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        updateSyncUI();
        return;
      }
      loadTools({ background: true, notify: false });
    }, delay);
  }

  function initToolsSyncControls() {
    const pill = $('syncPill');
    if (pill) pill.addEventListener('click', () => {
      if (state.toolsMeta.syncing) return;
      loadTools({ manual: true, notify: true });
    });
    const retry = $('cacheRetryBtn');
    if (retry) retry.addEventListener('click', () => {
      if (state.toolsMeta.syncing) return;
      loadTools({ manual: true, notify: true });
    });
    window.addEventListener('online', () => {
      updateSyncUI();
      if (!state.toolsMeta.syncing) loadTools({ background: true, notify: false });
    });
    window.addEventListener('offline', updateSyncUI);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || state.toolsMeta.syncing) return;
      const age = Date.now() - (state.toolsMeta.savedAt || 0);
      if (state.toolsMeta.source !== 'live' || age > TOOLS_REFRESH_AFTER) {
        loadTools({ background: true, notify: false });
      }
    });
    setInterval(() => {
      if (!document.hidden && state.tools.length) updateSyncUI();
    }, 60000);
  }

  function loadTools(options = {}) {
    if (state.toolsSyncPromise) return state.toolsSyncPromise;
    const manual = !!options.manual;
    const notify = manual || !!options.notify;
    if (state.toolsRetryTimer) {
      clearTimeout(state.toolsRetryTimer);
      state.toolsRetryTimer = null;
    }
    state.toolsMeta.syncing = true;
    state.toolsMeta.error = '';
    updateSyncUI();
    state.toolsSyncPromise = (async () => {
      try {
        const data = await api('/api/tools', { method: 'GET', headers: {}, credentials: 'omit', timeout: TOOLS_FETCH_TIMEOUT });
        const rawTools = Array.isArray(data.tools) ? data.tools : [];
        if (!rawTools.length) throw new Error('Server returned no tools');
        const fresh = rawTools.map(normalizeTool).filter(t => t && t.id && t.name);
        if (!fresh.length) throw new Error('Server returned no valid tools');
        const changed = state.tools.length > 0 && catalogSignature(state.tools) !== catalogSignature(fresh);
        state.tools = fresh;
        state.toolsMeta.source = 'live';
        state.toolsMeta.savedAt = Date.now();
        state.toolsMeta.error = '';
        state.toolsMeta.syncing = false;
        state.toolsRetryCount = 0;
        writeToolsCache(fresh, 'live');
        applyFilters();
        renderAll();
        updateSyncUI();
        if (notify) {
          showToast(manual ? `Catalog synced — ${fresh.length} tools live.` : `Catalog updated — ${fresh.length} tools synced.`, 'success');
        } else if (changed && options.announce) {
          showToast(`Catalog updated — ${fresh.length} tools synced.`, 'success');
        }
        return { ok: true, count: fresh.length, source: 'live' };
      } catch (err) {
        console.warn('Failed to load tools:', err);
        state.toolsMeta.syncing = false;
        state.toolsMeta.error = (err && err.message) ? err.message : 'Request failed';
        if (!state.tools.length) {
          const snap = getSnapshotPayload();
          if (snap) {
            state.tools = snap.tools.map(normalizeTool);
            state.toolsMeta.source = 'snapshot';
            state.toolsMeta.savedAt = snap.savedAt || Date.now();
            writeToolsCache(state.tools, 'snapshot', state.toolsMeta.savedAt);
            applyFilters();
            renderAll();
          }
        }
        if (state.tools.length) {
          updateSyncUI();
          scheduleToolsRetry();
          if (manual) showToast('Live sync unavailable — showing saved tools.', 'error');
          return { ok: false, usedCache: true, count: state.tools.length, source: state.toolsMeta.source };
        }
        updateSyncUI();
        const grid = $('toolsGrid');
        if (grid) {
          grid.innerHTML = `
            <div class="error-card">
              <h3>Could not load tools</h3>
              <p class="muted">Please make sure the server is running and try refreshing the page.</p>
            </div>
          `;
        }
        if (manual) showToast('Could not sync tools. Please try again.', 'error');
        return { ok: false, count: 0 };
      } finally {
        state.toolsMeta.syncing = false;
        state.toolsSyncPromise = null;
      }
    })();
    return state.toolsSyncPromise;
  }

  function normalizeTool(t) {
    return {
      id: t.id,
      name: t.name,
      slug: t.slug,
      url: t.url,
      description: t.description || '',
      category: t.category || 'Other',
      tags: Array.isArray(t.tags) ? t.tags : [],
      logo: t.logo || '',
      badge: t.badge || '',
      featured: !!t.featured,
      is_new: !!t.is_new,
      trending_score: Number(t.trending_score || 0),
      clicks: Number(t.clicks || 0),
      pricing: ['free', 'freemium', 'paid'].includes(t.pricing) ? t.pricing : 'free',
      no_login: t.no_login === undefined ? true : !!t.no_login,
      no_watermark: t.no_watermark === undefined ? true : !!t.no_watermark,
      open_source: !!t.open_source,
      uptime_status: t.uptime_status || 'unknown',
      uptime_ms: Number(t.uptime_ms || 0),
      uptime_checked_at: Number(t.uptime_checked_at || 0),
      submitted_by: t.submitted_by || null,
      status: t.status || 'approved',
      is_my_tool: !!t.is_my_tool,
      source_type: t.source_type || 'manual',
      reports_count: Number(t.reports_count || 0),
      upvotes: Number(t.upvotes || 0),
      trust_score: Number(t.trust_score === undefined || t.trust_score === null ? 92 : t.trust_score),
      free_limit: t.free_limit || '100% Free',
      is_verified_maker: !!t.is_verified_maker,
      maker_changelog: t.maker_changelog || '',
      is_promoted: !!t.is_promoted,
      created_at: t.created_at || null,
      _realReviews: null
    };
  }

  function getCategories() {
    const counts = new Map();
    for (const t of state.tools) {
      counts.set(t.category, (counts.get(t.category) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }

  function getTopTags(limit = 12) {
    const counts = new Map();
    for (const t of state.tools) {
      for (const tag of (t.tags || [])) {
        const k = tag.toLowerCase();
        counts.set(k, (counts.get(k) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(x => x[0]);
  }

  function featuredTool() {
    const featured = state.tools.filter(t => t.featured);
    if (featured.length) return featured.sort((a, b) => (b.trending_score - a.trending_score) || (b.clicks - a.clicks))[0];
    return state.tools.slice().sort((a, b) => (b.trending_score - a.trending_score) || (b.clicks - a.clicks))[0] || null;
  }

  // ----------------------------- Filtering / sorting -----------------------------
  function applyFilters() {
    const q = state.search.trim().toLowerCase();
    let list = state.tools.slice();

    if (state.category && state.category !== 'All') {
      list = list.filter(t => t.category === state.category);
    }
    if (state.tag) {
      list = list.filter(t => (t.tags || []).some(tag => tag.toLowerCase() === state.tag.toLowerCase()));
    }
    if (state.quick === 'top') {
      list = list.filter(t => t.trending_score >= 85 || t.badge === 'TOP' || t.badge === 'HOT' || t.clicks >= 1500);
    } else if (state.quick === 'new') {
      list = list.filter(t => t.is_new || t.badge === 'NEW');
    } else if (state.quick === 'pinned') {
      list = list.filter(t => state.pins.has(t.id));
      if (state.pinFolderFilter) {
        list = list.filter(t => (state.pinFolders.get(t.id) || 'General') === state.pinFolderFilter);
      }
    } else if (state.quick === 'my_tools') {
      list = list.filter(t => t.is_my_tool);
    } else if (state.quick === 'free') {
      list = list.filter(t => t.pricing === 'free');
    } else if (state.quick === 'no_login') {
      list = list.filter(t => !!t.no_login);
    } else if (state.quick === 'no_watermark') {
      list = list.filter(t => !!t.no_watermark);
    } else if (state.quick === 'open_source') {
      list = list.filter(t => !!t.open_source);
    }
    if (q) {
      const terms = smartSearchTerms(q);
      list = list.filter(t => {
        const hay = searchHaystack(t);
        return terms.some(term => hay.includes(term));
      });
    }

    if (state.roleMode && state.roleMode !== 'all') {
      const terms = ROLE_TERMS[state.roleMode] || [];
      const roleScore = (t) => {
        const hay = searchHaystack(t);
        return terms.reduce((s, term) => s + (hay.includes(term) ? 1 : 0), 0);
      };
      list.sort((a, b) => (roleScore(b) - roleScore(a)) || sortComparator(a, b, state.sort));
    } else {
      list.sort((a, b) => sortComparator(a, b, state.sort));
    }
    state.filtered = list;
  }

  function sortComparator(a, b, sort) {
    const ra = ratingForTool(a).avg;
    const rb = ratingForTool(b).avg;
    switch (sort) {
      case 'top':
        return (b.clicks - a.clicks) || (b.trending_score - a.trending_score) || (rb - ra);
      case 'upvotes':
        return (b.upvotes - a.upvotes) || (b.clicks - a.clicks) || (rb - ra);
      case 'new':
        return (Number(b.is_new) - Number(a.is_new)) || (new Date(b.created_at || 0) - new Date(a.created_at || 0)) || (b.trending_score - a.trending_score);
      case 'az':
        return a.name.localeCompare(b.name);
      case 'rating':
        return (rb - ra) || (ratingForTool(b).count - ratingForTool(a).count) || (b.clicks - a.clicks);
      case 'featured':
      default:
        return (Number(b.featured) - Number(a.featured)) || (b.trending_score - a.trending_score) || (b.clicks - a.clicks) || (rb - ra);
    }
  }

  function resetVisible() {
    state.visibleCount = INITIAL_VISIBLE;
  }

  function setCategory(cat) {
    state.category = cat;
    resetVisible();
    applyFilters();
    renderCategoryPills();
    renderActiveFilters();
    renderTools();
    syncUrlState();
  }

  function setTag(tag) {
    state.tag = (state.tag === tag) ? '' : tag;
    resetVisible();
    applyFilters();
    renderTagBar();
    renderActiveFilters();
    renderTools();
    syncUrlState();
  }

  function setQuick(quick) {
    state.quick = state.quick === quick ? '' : quick;
    if (state.quick === 'top') state.sort = 'top';
    if (state.quick === 'new') state.sort = 'new';
    if (state.quick !== 'pinned') state.pinFolderFilter = '';
    const sortSel = $('sortSelect');
    if (sortSel) sortSel.value = state.sort;
    resetVisible();
    applyFilters();
    renderQuickFilters();
    renderActiveFilters();
    renderPinFolders();
    renderTools();
    syncUrlState();
  }

  function setSort(sort) {
    state.sort = sort;
    const keepQuick = ['pinned', 'free', 'no_login', 'no_watermark', 'open_source'].includes(state.quick);
    if (sort === 'top' && !keepQuick) state.quick = '';
    if (sort === 'new' && !keepQuick) state.quick = '';
    applyFilters();
    renderQuickFilters();
    renderTools();
    syncUrlState();
  }

  function setSearch(value) {
    state.search = value;
    resetVisible();
    applyFilters();
    renderActiveFilters();
    renderTools();
    syncUrlState();
  }

  function clearAllFilters() {
    state.category = 'All';
    state.tag = '';
    state.search = '';
    state.quick = '';
    state.pinFolderFilter = '';
    state.sort = 'featured';
    resetVisible();
    $('searchInput').value = '';
    $('sortSelect').value = 'featured';
    applyFilters();
    renderCategoryPills();
    renderTagBar();
    renderQuickFilters();
    renderActiveFilters();
    renderPinFolders();
    renderTools();
    syncUrlState();
  }

  function syncUrlState() {
    const params = new URLSearchParams();
    if (state.category && state.category !== 'All') params.set('category', state.category);
    if (state.tag) params.set('tag', state.tag);
    if (state.search) params.set('q', state.search);
    if (state.sort && state.sort !== 'featured') params.set('sort', state.sort);
    if (state.quick) params.set('quick', state.quick);
    const q = params.toString();
    const url = q ? `${location.pathname}?${q}` : location.pathname;
    history.replaceState(null, '', url);
  }

  function loadUrlState() {
    const params = new URLSearchParams(location.search);
    const cat = params.get('category');
    const tag = params.get('tag');
    const q = params.get('q');
    const sort = params.get('sort');
    const quick = params.get('quick');
    if (cat) state.category = cat;
    if (tag) state.tag = tag;
    if (q) state.search = q;
    if (sort) state.sort = sort;
    if (quick) state.quick = quick;
  }

  // ----------------------------- Rendering -----------------------------
  function renderAll() {
    renderCategoryPills();
    renderTagBar();
    renderQuickFilters();
    renderActiveFilters();
    renderStats();
    renderHeroBento();
    renderStacks();
    renderFeatured();
    renderTopApps();
    renderOfficialTools();
    renderTools();
    renderRecent();
    renderCompareBar();
    renderPinFolders();
    const search = $('searchInput');
    const sort = $('sortSelect');
    if (search) search.value = state.search;
    if (sort) sort.value = state.sort;
  }

  function renderStats() {
    const toolsCount = state.tools.length;
    const users = 10420;
    setText('heroActiveUsers', formatNumber(users) + '+');
    setText('heroToolCount', formatNumber(toolsCount));
    setText('metricUsers', formatNumber(users));
    setText('metricTools', formatNumber(toolsCount));
    setText('metricCategories', formatNumber(new Set(state.tools.map(t => t.category)).size));
  }

  function renderHeroBento() {
    const body = $('heroBentoBody');
    if (!body) return;
    const tab = state.bentoTab;
    qsa('[data-bento-tab]').forEach(btn => {
      const active = btn.dataset.bentoTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    const metric = (num, label) => `<div class="mini-metric"><span class="mini-metric-num">${num}</span><span class="mini-metric-plus">+</span><span class="mini-metric-label">${label}</span></div>`;

    if (tab === 'official') {
      const tools = state.officialTools.slice(0, 3);
      body.innerHTML = `
        <p class="mini-desc">Official tools made by the UseKit team.</p>
        <div class="bento-list">
          ${tools.length
            ? tools.map(t => `<button class="bento-list-item" data-bento-open="${escapeHtml(t.id)}" type="button"><span class="bento-list-dot" aria-hidden="true">✦</span><span class="bento-list-name">${escapeHtml(t.name)}</span><span class="bento-list-arrow" aria-hidden="true">↗</span></button>`).join('')
            : '<p class="muted small">No official tools published yet.</p>'}
        </div>
        <div class="bento-foot"><a class="link-btn" href="/my-tools" id="bentoMyToolsLink">See all My Tools →</a></div>
      `;
      const link = $('bentoMyToolsLink');
      if (link && apiBase()) link.setAttribute('href', '/?view=my-tools');
    } else if (tab === 'trending') {
      const tools = state.tools.slice()
        .sort((a, b) => (b.upvotes - a.upvotes) || (b.trending_score - a.trending_score))
        .slice(0, 3);
      body.innerHTML = `
        <p class="mini-desc">Rising today - the most upvoted tools right now.</p>
        <div class="bento-list">
          ${tools.map(t => `<button class="bento-list-item" data-bento-open="${escapeHtml(t.id)}" type="button"><span class="bento-list-dot trending" aria-hidden="true">▲</span><span class="bento-list-name">${escapeHtml(t.name)}</span><span class="bento-list-count">▲ ${formatCompact(t.upvotes)}</span></button>`).join('')}
        </div>
        <div class="bento-foot"><button class="link-btn" data-bento-sort="upvotes" type="button">Sort directory by Most Upvoted →</button></div>
      `;
    } else {
      const tool = featuredTool();
      const r = tool ? ratingForTool(tool) : null;
      body.innerHTML = `
        <p class="mini-desc">${tool ? escapeHtml((tool.description || '').slice(0, 140)) : 'Every tool is reviewed, safe to launch, and runs right in your browser.'}</p>
        ${tool ? `<div class="bento-featured" data-bento-open="${escapeHtml(tool.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(tool.name)}">
          <span class="bento-featured-name">${escapeHtml(tool.name)}</span>
          <span class="bento-featured-meta"><span class="star" aria-hidden="true">★</span>${r.avg.toFixed(1)} · <span aria-hidden="true">▲</span> ${formatCompact(tool.upvotes)}</span>
        </div>` : ''}
        ${metric(formatNumber(state.tools.length), 'Available tools')}
      `;
    }

    qsa('[data-bento-open]', body).forEach(el => {
      const open = () => navigateToTool(el.dataset.bentoOpen);
      el.addEventListener('click', open);
      el.addEventListener('keydown', (e) => {
        if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); }
      });
    });
    qsa('[data-bento-sort]', body).forEach(btn => btn.addEventListener('click', () => {
      setSort(btn.dataset.bentoSort || 'upvotes');
      scrollToSection('directory');
    }));
  }

  function renderFeatured() {
    const wrap = $('featuredInner');
    if (!wrap) return;
    const tool = featuredTool();
    if (!tool) {
      wrap.innerHTML = '';
      return;
    }
    const r = ratingForTool(tool);
    const logo = logoCandidates(tool)[0] || '';
    const letter = escapeHtml((tool.name || '?').charAt(0).toUpperCase());
    const domain = domainFromUrl(tool.url);
    wrap.innerHTML = `
      <article class="featured-card">
        <div class="featured-visual">
          ${logo
            ? `<img src="${escapeHtml(logo)}" alt="${escapeHtml(tool.name)} logo" class="featured-logo" data-logo-candidates="${encodeURIComponent(JSON.stringify(logoCandidates(tool).slice(1)))}" data-logo-index="0" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
            : ''}
          <div class="featured-logo-fallback tool-icon-fallback" style="${logo ? 'display:none' : 'display:flex'}">${letter}</div>
        </div>
        <div class="featured-copy">
          <span class="featured-kicker">Editor's pick · ${escapeHtml(tool.category)}</span>
          <h3 class="featured-name">${escapeHtml(tool.name)}</h3>
          <p class="featured-desc">${escapeHtml(tool.description)}</p>
          <div class="featured-meta">
            <span class="rating-line"><span class="star" aria-hidden="true">★</span>${r.avg.toFixed(1)} <span class="muted">(${formatNumber(r.count)})</span></span>
            <span class="muted">${formatCompact(weeklyUsersFor(tool, r))} weekly users</span>
            <span class="muted mono">${escapeHtml(domain)}</span>
          </div>
          <div class="featured-actions">
            <a class="btn btn-dark btn-small" href="${toolPath(tool)}">View tool</a>
            <a class="link-arrow" href="${escapeHtml(tool.url)}" target="_blank" rel="noopener noreferrer" data-launch-id="${escapeHtml(tool.id)}">Launch <span aria-hidden="true">↗</span></a>
          </div>
        </div>
      </article>
    `;
    attachLogoFallbacks(wrap);
    const launch = wrap.querySelector('[data-launch-id]');
    if (launch) launch.addEventListener('click', () => { trackLaunch(tool.id); addRecent(tool.id); });
  }

  function renderCategoryPills() {
    const wrap = $('categoryPills');
    if (!wrap) return;
    const cats = getCategories();
    const allActive = state.category === 'All';
    const pills = [`<button class="category-pill ${allActive ? 'active' : ''}" data-cat="All">All Apps <span class="count">${state.tools.length}</span></button>`];
    for (const [name, count] of cats) {
      const active = state.category === name;
      pills.push(`<button class="category-pill ${active ? 'active' : ''}" data-cat="${escapeHtml(name)}">${escapeHtml(name)} <span class="count">${count}</span></button>`);
    }
    wrap.innerHTML = pills.join('');
    qsa('[data-cat]', wrap).forEach(btn => btn.addEventListener('click', () => setCategory(btn.dataset.cat)));
  }

  function renderTagBar() {
    const wrap = $('tagBar');
    if (!wrap) return;
    const tags = getTopTags(12);
    wrap.innerHTML = tags.map(tag => `
      <button class="tag-chip ${state.tag.toLowerCase() === tag.toLowerCase() ? 'active' : ''}" data-tag="${escapeHtml(tag)}">#${escapeHtml(tag)}</button>
    `).join('');
    qsa('[data-tag]', wrap).forEach(btn => btn.addEventListener('click', () => setTag(btn.dataset.tag)));
  }

  function renderQuickFilters() {
    const top = $('filterTop');
    const fresh = $('filterNew');
    const pinned = $('filterPinned');
    const myTools = $('filterMyTools');
    if (top) top.classList.toggle('active', state.quick === 'top' || state.sort === 'top');
    if (fresh) fresh.classList.toggle('active', state.quick === 'new' || state.sort === 'new');
    if (pinned) pinned.classList.toggle('active', state.quick === 'pinned');
    if (myTools) myTools.classList.toggle('active', state.quick === 'my_tools');
    const trustMap = { free: 'filterFree', no_login: 'filterNoLogin', no_watermark: 'filterNoWatermark', open_source: 'filterOpenSource' };
    for (const [quick, id] of Object.entries(trustMap)) {
      const btn = $(id);
      if (btn) {
        const active = state.quick === quick;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
    }
    const banner = $('officialTabBanner');
    if (banner) banner.hidden = state.quick !== 'my_tools';
  }

  function renderActiveFilters() {
    const wrap = $('activeFilters');
    if (!wrap) return;
    const chips = [];
    if (state.category && state.category !== 'All') {
      chips.push(`<span class="active-filter-chip">Category: ${escapeHtml(state.category)} <button data-clear="category" aria-label="Clear category">×</button></span>`);
    }
    if (state.tag) {
      chips.push(`<span class="active-filter-chip">Tag: #${escapeHtml(state.tag)} <button data-clear="tag" aria-label="Clear tag">×</button></span>`);
    }
    if (state.search) {
      chips.push(`<span class="active-filter-chip">Search: ${escapeHtml(state.search)} <button data-clear="search" aria-label="Clear search">×</button></span>`);
    }
    if (state.quick) {
      const label = QUICK_LABELS[state.quick] || state.quick;
      chips.push(`<span class="active-filter-chip">${escapeHtml(label)} <button data-clear="quick" aria-label="Clear filter">×</button></span>`);
    }
    wrap.innerHTML = chips.join('') + (chips.length > 1 ? `<button class="active-filter-clear" data-clear="all" type="button">Clear All</button>` : '');
    qsa('[data-clear]', wrap).forEach(btn => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.clear;
        if (k === 'all') { clearAllFilters(); return; }
        if (k === 'category') state.category = 'All';
        if (k === 'tag') state.tag = '';
        if (k === 'search') { state.search = ''; if ($('searchInput')) $('searchInput').value = ''; }
        if (k === 'quick') state.quick = '';
        resetVisible();
        applyFilters();
        renderAll();
        syncUrlState();
      });
    });
  }

  function renderTopApps() {
    const rail = $('topAppsRail');
    if (!rail) return;
    const top = state.tools.slice()
      .sort((a, b) => (b.upvotes - a.upvotes) || (b.clicks - a.clicks) || (b.trending_score - a.trending_score))
      .slice(0, 8);
    const topUpvotedId = top.length ? top.slice().sort((a, b) => b.upvotes - a.upvotes)[0].id : '';
    rail.innerHTML = top.map((tool, idx) => {
      const r = ratingForTool(tool);
      const rank = idx + 1;
      const rankClass = rank <= 3 ? `rank-${rank}` : '';
      const badge = tool.is_my_tool
        ? '<span class="mini-badge official">OFFICIAL</span>'
        : tool.is_new
          ? '<span class="mini-badge new">NEW</span>'
          : (tool.badge ? `<span class="mini-badge">${escapeHtml(tool.badge)}</span>` : '');
      const upvotedFlag = tool.id === topUpvotedId && tool.upvotes > 0
        ? '<span class="top-upvoted-flag">▲ Most upvoted</span>'
        : '';
      return `
        <article class="top-app-card" data-tool-id="${escapeHtml(tool.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(tool.name)} details">
          <div class="top-app-top">
            <span class="rank-badge ${rankClass}">#${rank}</span>
            ${upvotedFlag}
            ${badge}
          </div>
          <div class="top-app-main">
            ${iconMarkup(tool, 'app-icon')}
            <div class="top-app-info">
              <div class="top-app-name">${escapeHtml(tool.name)}</div>
              <div class="top-app-cat">${escapeHtml(tool.category)}</div>
            </div>
            <span class="circle-arrow small" aria-hidden="true">↗</span>
          </div>
          <p class="top-app-desc">${escapeHtml(tool.description)}</p>
          <div class="top-app-footer">
            <span class="rating-line"><span class="star" aria-hidden="true">★</span>${r.avg.toFixed(1)} <span class="rating-count">(${formatNumber(r.count)})</span></span>
            <span class="top-app-footer-actions">
              ${upvotePillHtml(tool)}
              <span class="muted">${formatCompact(weeklyUsersFor(tool, r))} weekly</span>
            </span>
          </div>
        </article>
      `;
    }).join('');
    attachLogoFallbacks(rail);
    bindToolCards(rail);
    bindUpvoteButtons(rail);
  }

  function renderTools() {
    const grid = $('toolsGrid');
    const empty = $('emptyState');
    const loadMoreWrap = $('loadMoreWrap');
    const countEl = $('resultsCount');
    if (!grid) return;

    const list = state.filtered;
    if (countEl) countEl.textContent = String(list.length);

    if (!list.length) {
      grid.innerHTML = '';
      if (empty) empty.style.display = 'block';
      if (loadMoreWrap) loadMoreWrap.style.display = 'none';
      renderEmptyRequest();
      return;
    }

    if (empty) empty.style.display = 'none';
    const visible = list.slice(0, state.visibleCount);
    grid.innerHTML = visible.map(tool => toolCardHtml(tool)).join('');
    attachLogoFallbacks(grid);
    bindToolCards(grid);
    bindPinButtons(grid);
    bindCompareButtons(grid);
    bindPreviewButtons(grid);
    bindUpvoteButtons(grid);

    if (loadMoreWrap) loadMoreWrap.style.display = list.length > state.visibleCount ? 'flex' : 'none';
  }

  function renderEmptyRequest() {
    const q = state.search.trim();
    const btn = $('btnRequestTool');
    const card = $('requestToolCard');
    const queryEl = $('requestToolQuery');
    const title = $('emptyStateTitle');
    const text = $('emptyStateText');
    if (q) {
      if (title) title.textContent = `No tools match “${q}” yet`;
      if (text) text.textContent = 'Try a different search or filter — or send this missing tool straight to the UseKit review queue.';
      if (queryEl) queryEl.textContent = q;
      if (card) card.hidden = false;
      if (btn) {
        const done = state.requestedQueries.has(q.toLowerCase());
        btn.hidden = false;
        btn.disabled = done;
        btn.textContent = done ? 'Request sent ✓' : 'Request This Tool';
      }
    } else {
      if (title) title.textContent = 'No tools found';
      if (text) text.textContent = 'Try a different search, category, or filter. The right tool is probably one click away.';
      if (card) card.hidden = true;
      if (btn) { btn.hidden = true; btn.disabled = false; btn.textContent = 'Request This Tool'; }
    }
  }

  function toolCardHtml(tool) {
    const r = ratingForTool(tool);
    const pinned = state.pins.has(tool.id);
    const comparing = state.compareIds.has(tool.id);
    const badge = toolBadgeHtml(tool);
    const promoted = tool.is_promoted ? '<span class="mini-badge promoted">PROMOTED</span>' : '';
    const tags = (tool.tags || []).slice(0, 3).map(t => `<span class="tool-tag">#${escapeHtml(t)}</span>`).join('');
    const uptime = uptimeHtml(tool, false);
    return `
      <article class="tool-card" data-tool-id="${escapeHtml(tool.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(tool.name)} details">
        <div class="tool-card-top">
          <div class="tool-card-icon-wrap">
            ${iconMarkup(tool, 'tool-icon')}
            <div class="tool-card-heading">
              <div class="tool-name" title="${escapeHtml(tool.name)}">${escapeHtml(tool.name)}</div>
              <div class="tool-category">${escapeHtml(tool.category)}</div>
            </div>
          </div>
          <div class="card-badges">${promoted}${badge}</div>
        </div>
        <p class="tool-desc">${escapeHtml(tool.description)}</p>
        <div class="tool-tags">${tags}</div>
        <div class="tool-trust-row">${trustBadgesHtml(tool)}<span class="free-limit-pill" title="Free limit">${escapeHtml(tool.free_limit || '100% Free')}</span></div>
        <div class="tool-card-bottom">
          <div class="tool-meta">
            <div class="tool-meta-line">
              <span class="rating-line"><span class="star" aria-hidden="true">★</span>${r.avg.toFixed(1)} <span class="rating-count">(${formatNumber(r.count)})</span></span>
              <span class="meta-launches">${formatCompact(weeklyUsersFor(tool, r))} weekly users</span>
            </div>
            <div class="tool-meta-line">
              ${uptime}
              ${tool.submitted_by ? '<span class="community-tag">Community pick</span>' : ''}
            </div>
          </div>
          <div class="card-actions">
            ${upvotePillHtml(tool)}
            <button class="preview-mini-btn" data-preview-id="${escapeHtml(tool.id)}" type="button" title="Quick Preview">Quick Preview</button>
            <button class="compare-toggle ${comparing ? 'active' : ''}" data-compare-id="${escapeHtml(tool.id)}" aria-label="${comparing ? 'Remove from compare' : 'Add to compare'} ${escapeHtml(tool.name)}" aria-pressed="${comparing ? 'true' : 'false'}" title="Compare tool (up to 3)">⇄</button>
            <button class="pin-btn ${pinned ? 'pinned' : ''}" data-pin-id="${escapeHtml(tool.id)}" aria-label="${pinned ? 'Unpin' : 'Pin'} ${escapeHtml(tool.name)}" aria-pressed="${pinned ? 'true' : 'false'}" title="${pinned ? 'Unpin' : 'Pin'}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="${pinned ? 'currentColor' : 'none'}" aria-hidden="true"><path d="m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1L6.2 21l1.1-6.6L2.6 9.8l6.5-.9L12 3z" stroke="currentColor" stroke-width="1.5"/></svg>
            </button>
            <a class="btn-open" href="${toolPath(tool)}">Open <span aria-hidden="true">↗</span></a>
          </div>
        </div>
      </article>
    `;
  }

  function toolBadgeHtml(tool) {
    if (tool.is_my_tool) return '<span class="mini-badge official">OFFICIAL</span>';
    if (tool.featured) return '<span class="mini-badge featured">FEATURED</span>';
    if (tool.is_new) return '<span class="mini-badge new">NEW</span>';
    if (tool.badge && tool.badge !== 'PENDING') {
      const cls = tool.badge.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      return `<span class="mini-badge ${escapeHtml(cls)}">${escapeHtml(tool.badge)}</span>`;
    }
    if (tool.trending_score >= 90) return '<span class="mini-badge top">TOP</span>';
    return '';
  }

  function bindToolCards(root) {
    qsa('[data-tool-id]', root).forEach(card => {
      const id = card.dataset.toolId;
      if (!id) return;
      const open = () => navigateToTool(id);
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-pin-id]') || e.target.closest('[data-open-tool]') || e.target.closest('a') || e.target.closest('button:not([data-open-tool])')) {
          if (e.target.closest('[data-open-tool]')) { e.preventDefault(); e.stopPropagation(); open(); }
          return;
        }
        open();
      });
      card.addEventListener('keydown', (e) => {
        if (e.target !== card) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      });
    });
    qsa('[data-open-tool]', root).forEach(btn => {
      btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); navigateToTool(btn.dataset.openTool); });
    });
  }

  function bindPinButtons(root) {
    qsa('[data-pin-id]', root).forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        await togglePin(btn.dataset.pinId);
      });
    });
  }

  function bindCompareButtons(root) {
    qsa('[data-compare-id]', root).forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleCompare(btn.dataset.compareId);
      });
    });
  }

  function bindPreviewButtons(root) {
    qsa('[data-preview-id]', root).forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openPreview(btn.dataset.previewId);
      });
    });
    qsa('[data-preview-tool]', root).forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openPreview(btn.dataset.previewTool);
      });
    });
  }

  // ----------------------------- App modal / details -----------------------------
  async function openAppModal(toolId) {
    const tool = state.tools.find(t => t.id === toolId);
    if (!tool) return;
    state.activeToolId = toolId;
    $('appModal').classList.add('open');
    $('appModal').setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    renderAppModal(toolId);
    loadToolReviews(toolId);
  }

  function closeAppModal() {
    $('appModal').classList.remove('open');
    $('appModal').setAttribute('aria-hidden', 'true');
    syncBodyLock();
    state.activeToolId = null;
  }

  async function loadToolReviews(toolId) {
    try {
      const data = await api(`/api/tools/${encodeURIComponent(toolId)}/reviews`, { method: 'GET', headers: {} });
      const tool = state.tools.find(t => t.id === toolId);
      if (tool) tool._realReviews = data.reviews || [];
      if (state.activeToolId === toolId) renderAppModal(toolId);
    } catch { /* keep baseline */ }
  }

  function renderAppModal(toolId) {
    const tool = state.tools.find(t => t.id === toolId);
    if (!tool) return;
    const r = ratingForTool(tool);
    const pinned = state.pins.has(tool.id);
    const logo = logoCandidates(tool)[0] || '';
    const letter = escapeHtml((tool.name || '?').charAt(0).toUpperCase());
    const domain = domainFromUrl(tool.url);

    const histMax = Math.max(...Object.values(r.histogram), 1);
    const bars = [5, 4, 3, 2, 1].map(star => {
      const count = r.histogram[star] || 0;
      const pct = (count / histMax) * 100;
      return `
        <div class="rating-bar-row">
          <span class="rating-bar-label">${star}</span>
          <div class="rating-bar-track"><div class="rating-bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
          <span class="rating-bar-count">${count}</span>
        </div>
      `;
    }).join('');

    const reviewsHtml = r.reviews.slice(0, 12).map(rev => reviewCardHtml(rev)).join('');
    const snippet = embedSnippet(tool);
    const badgeUrl = badgeSvgUrl(tool);

    $('appModalBody').innerHTML = `
      <div class="app-detail-hero">
        <div class="app-detail-icon">
          ${logo ? `<img src="${escapeHtml(logo)}" alt="${escapeHtml(tool.name)} logo" data-logo-candidates="${encodeURIComponent(JSON.stringify(logoCandidates(tool).slice(1)))}" data-logo-index="0" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}
          <span class="tool-icon-fallback" style="${logo ? 'display:none' : 'display:flex'}">${letter}</span>
        </div>
        <div class="app-detail-main">
          <div class="app-detail-topline">
            <span class="pill pill-blue">${escapeHtml(tool.category)}</span>
            <span class="pill pill-trust pricing-${pricingClass(tool)}">${escapeHtml(pricingLabel(tool))}</span>
            ${tool.featured ? '<span class="pill pill-gold">FEATURED</span>' : ''}
            ${tool.is_new ? '<span class="pill pill-cyan">NEW</span>' : ''}
          </div>
          <h2 class="app-detail-name" id="appModalTitle">${escapeHtml(tool.name)}${tool.is_verified_maker ? ' <span class="verified-maker-badge">Verified Maker ✓</span>' : ''}</h2>
          <p class="app-detail-desc">${escapeHtml(tool.description)}</p>
          <div class="app-detail-meta">
            <span><span class="star" aria-hidden="true">★</span> ${r.avg.toFixed(1)} (${formatNumber(r.count)} ratings)</span>
            <span>${formatNumber(tool.clicks)} launches</span>
            <span class="mono">${escapeHtml(domain)}</span>
            ${uptimeHtml(tool, true)}
          </div>
        </div>
        <div class="app-detail-actions">
          <a class="btn btn-dark" href="${escapeHtml(tool.url)}" target="_blank" rel="noopener noreferrer" id="modalLaunchBtn" data-launch-id="${escapeHtml(tool.id)}">Launch App <span aria-hidden="true">↗</span></a>
          <button class="btn btn-soft" id="modalPreviewBtn" data-preview-tool="${escapeHtml(tool.id)}" type="button">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="4" width="18" height="14" rx="2.5" stroke="currentColor" stroke-width="1.6"/><path d="M3 9h18M8 21h8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
            Quick Preview
          </button>
          <button class="btn btn-soft" id="modalPinBtn" data-pin-id="${escapeHtml(tool.id)}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="${pinned ? 'currentColor' : 'none'}" aria-hidden="true"><path d="m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1L6.2 21l1.1-6.6L2.6 9.8l6.5-.9L12 3z" stroke="currentColor" stroke-width="1.5"/></svg>
            <span>${pinned ? 'Pinned' : 'Pin'}</span>
          </button>
          ${pinned ? `<select class="input input-tiny pin-folder-select" id="modalPinFolder" aria-label="Pin folder">${pinFolderOptions(tool.id)}</select>` : ''}
          <button class="btn btn-ghost" id="modalCopyBtn" type="button">Copy Link</button>
          <button class="btn btn-ghost" id="modalShareBtn" type="button">Share</button>
          <button class="btn btn-ghost report-link-btn" id="modalReportBtn" type="button" title="Flag a dead or broken link">Report broken link</button>
        </div>
      </div>

      <div class="app-detail-content">
        <div class="rating-panel">
          <div class="panel-title">Ratings &amp; reviews</div>
          <div class="rating-summary">
            <div class="rating-big">
              <div class="rating-big-num">${r.avg.toFixed(1)}</div>
              <div class="rating-big-stars" aria-label="${r.avg.toFixed(1)} out of 5">${renderStars(r.avg)}</div>
              <div class="rating-big-count">${formatNumber(r.count)} ratings</div>
            </div>
            <div class="rating-bars">${bars}</div>
          </div>
          <div class="panel-title panel-title-sm">About</div>
          <p class="about-text">${escapeHtml(tool.description)}</p>
          <div class="tool-tags">${(tool.tags || []).map(t => `<span class="tool-tag">#${escapeHtml(t)}</span>`).join('')}</div>

          <div class="detail-trust-grid" aria-label="Tool facts">
            <div class="detail-trust-item"><span class="detail-trust-label">Pricing</span><strong>${escapeHtml(pricingLabel(tool))}</strong></div>
            <div class="detail-trust-item"><span class="detail-trust-label">Free limit</span><strong>${escapeHtml(tool.free_limit || '100% Free')}</strong></div>
            <div class="detail-trust-item"><span class="detail-trust-label">Login required</span><strong>${tool.no_login ? 'No' : 'Yes'}</strong></div>
            <div class="detail-trust-item"><span class="detail-trust-label">Watermark</span><strong>${tool.no_watermark ? 'None' : 'Possible'}</strong></div>
            <div class="detail-trust-item"><span class="detail-trust-label">Open source</span><strong>${tool.open_source ? 'Yes' : 'No'}</strong></div>
            <div class="detail-trust-item"><span class="detail-trust-label">Live speed</span><strong>${escapeHtml(uptimeHtml(tool, true).replace(/<[^>]+>/g, '').trim())}</strong></div>
            <div class="detail-trust-item"><span class="detail-trust-label">Community</span><strong>${tool.submitted_by ? 'User submitted' : 'Curated'}</strong></div>
          </div>

          ${trustCardHtml(tool)}

          ${tool.maker_changelog ? `<div class="maker-changelog"><strong>Maker update note</strong><p>${escapeHtml(tool.maker_changelog)}</p></div>` : ''}

          ${claimBoxHtml(tool)}

          <details class="embed-box" id="embedBox">
            <summary>
              <span>Creator Embed Badge</span>
              <span class="embed-summary-hint">Copy HTML badge</span>
            </summary>
            <div class="embed-box-body">
              <div class="embed-preview">
                <img src="${escapeHtml(badgeUrl)}" alt="Featured on UseKit — ${escapeHtml(tool.name)}" class="embed-preview-img" loading="lazy" decoding="async" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex';">
                <span class="embed-fallback-badge" style="display:none;"><span class="embed-fallback-mark">U</span> Featured on UseKit <strong>★ ${r.avg.toFixed(1)}</strong></span>
              </div>
              <pre class="embed-snippet" id="embedSnippet">${escapeHtml(snippet)}</pre>
              <div class="embed-actions">
                <button class="btn btn-dark btn-small" id="copyEmbedBtn" type="button">Copy HTML Badge</button>
                <span class="muted small">Links back to ${escapeHtml(tool.name)} on UseKit.</span>
              </div>
            </div>
          </details>
        </div>

        <div class="reviews-panel">
          <div class="panel-title">Community reviews</div>
          <div class="reviews-list" id="reviewsList">${reviewsHtml}</div>
          ${renderReviewForm(tool)}
        </div>
      </div>
      ${officialPromoHtml(tool)}
      ${similarToolsHtml(tool)}
    `;

    attachLogoFallbacks($('appModalBody'));
    bindPromoActions($('appModalBody'));
    qsa('[data-similar-open]', $('appModalBody')).forEach(btn => btn.addEventListener('click', () => openAppModal(btn.dataset.similarOpen)));

    const reportBtn = $('modalReportBtn');
    if (reportBtn) reportBtn.addEventListener('click', () => reportTool(tool.id));

    const folderSel = $('modalPinFolder');
    if (folderSel) folderSel.addEventListener('change', async () => {
      try {
        const data = await api(`/api/pins/${encodeURIComponent(tool.id)}/folder`, { method: 'PUT', body: { folder_name: folderSel.value } });
        if (Array.isArray(data.pin_details)) state.pinFolders = new Map(data.pin_details.map(p => [p.tool_id, p.folder_name || 'General']));
        renderPinFolders();
        showToast(`Moved to ${folderSel.value}.`, 'success');
      } catch (err) {
        showToast(err.message || 'Could not move pin.', 'error');
      }
    });

    const previewBtn = $('modalPreviewBtn');
    if (previewBtn) previewBtn.addEventListener('click', () => openPreview(tool.id));

    const embedCopy = $('copyEmbedBtn');
    if (embedCopy) embedCopy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(snippet);
        embedCopy.textContent = 'Copied ✓';
        setTimeout(() => { if (embedCopy.isConnected) embedCopy.textContent = 'Copy HTML Badge'; }, 1800);
        showToast('HTML badge copied.', 'success');
      } catch {
        showToast('Could not copy badge snippet.', 'error');
      }
    });

    const pinBtn = $('modalPinBtn');
    if (pinBtn) pinBtn.addEventListener('click', () => togglePin(tool.id));

    const copyBtn = $('modalCopyBtn');
    if (copyBtn) copyBtn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(tool.url); showToast('Link copied.', 'success'); }
      catch { showToast('Could not copy link.', 'error'); }
    });

    const shareBtn = $('modalShareBtn');
    if (shareBtn) shareBtn.addEventListener('click', async () => {
      const shareData = { title: `${tool.name} on UseKit`, text: tool.description, url: tool.url };
      try {
        if (navigator.share) { await navigator.share(shareData); return; }
        await navigator.clipboard.writeText(tool.url);
        showToast('Link copied — ready to share.', 'success');
      } catch { /* user cancelled */ }
    });

    const launchBtn = $('modalLaunchBtn');
    if (launchBtn) launchBtn.addEventListener('click', () => {
      trackLaunch(tool.id);
      addRecent(tool.id);
    });

    const reviewForm = $('reviewForm');
    if (reviewForm) reviewForm.addEventListener('submit', (e) => handleReviewSubmit(e, tool.id));

    bindStarPicker();
    bindHelpfulButtons(tool.id);
    const claimForm = $('claimForm');
    if (claimForm) claimForm.addEventListener('submit', handleClaimSubmit);
  }

  function reviewCardHtml(rev) {
    const initial = (rev.user_name || 'U').trim().charAt(0).toUpperCase();
    const dateLabel = window.TFReviews.timeAgo(rev.created_at);
    const verified = rev.verified ? `<span class="verified-badge">VERIFIED</span>` : '';
    const helpful = Number(rev.helpful_count || 0);
    const idAttr = rev.id ? `data-helpful-id="${escapeHtml(rev.id)}"` : '';
    const disabled = rev.baseline ? 'disabled' : '';
    return `
      <div class="review-card">
        <div class="review-top">
          <div class="review-author">
            <span class="review-avatar">${escapeHtml(initial)}</span>
            <div>
              <div class="review-name">${escapeHtml(rev.user_name || 'User')} ${verified}</div>
              <div class="review-date">${escapeHtml(dateLabel)}</div>
            </div>
          </div>
          <div class="review-stars" aria-label="${rev.rating} out of 5 stars">${'★'.repeat(rev.rating)}${'☆'.repeat(5 - rev.rating)}</div>
        </div>
        <p class="review-text">${escapeHtml(rev.comment || '')}</p>
        <div class="review-actions">
          <button class="helpful-btn" ${idAttr} ${disabled} title="Mark as helpful">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 10v10H4V10h3zm4-7 1 1-1 5h6a2 2 0 0 1 2 2l-1 7a2 2 0 0 1-2 2H7V10l4-7z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>
            <span>Helpful (${helpful})</span>
          </button>
        </div>
      </div>
    `;
  }

  function renderReviewForm(tool) {
    if (!state.user) {
      return `
        <div class="review-form">
          <div class="review-form-title">Write a review</div>
          <p class="review-login-hint"><button type="button" id="reviewSignInBtn">Sign in</button> to post a verified review for <strong>${escapeHtml(tool.name)}</strong>.</p>
        </div>
      `;
    }
    return `
      <form class="review-form" id="reviewForm" novalidate>
        <div class="review-form-title">Write a review</div>
        <div class="star-picker" id="starPicker" aria-label="Choose rating">
          ${[1, 2, 3, 4, 5].map(n => `<button type="button" class="star-pick" data-star="${n}" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`).join('')}
        </div>
        <input type="hidden" name="rating" id="reviewRating" value="5" />
        <div class="review-form-row">
          <input type="text" name="comment" class="input" id="reviewComment" placeholder="Share your experience..." maxlength="1000" required />
          <button type="submit" class="btn btn-dark" id="reviewSubmitBtn">Post</button>
        </div>
        <div class="form-feedback" id="reviewFeedback" aria-live="polite"></div>
      </form>
    `;
  }

  function bindStarPicker() {
    const picker = $('starPicker');
    const input = $('reviewRating');
    if (!picker || !input) return;
    const stars = qsa('.star-pick', picker);
    function paint(val) {
      stars.forEach(s => s.classList.toggle('active', Number(s.dataset.star) <= val));
    }
    paint(Number(input.value || 5));
    stars.forEach(star => {
      star.addEventListener('click', () => { input.value = star.dataset.star; paint(Number(input.value)); });
      star.addEventListener('mouseenter', () => paint(Number(star.dataset.star)));
    });
    picker.addEventListener('mouseleave', () => paint(Number(input.value || 5)));
  }

  function bindHelpfulButtons(toolId) {
    qsa('[data-helpful-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!state.user) { openAuthModal('login'); return; }
        const id = btn.dataset.helpfulId;
        if (!id || id.startsWith('base_')) return;
        try {
          const data = await api(`/api/reviews/${encodeURIComponent(id)}/helpful`, { method: 'POST', body: {} });
          const span = btn.querySelector('span');
          if (span) span.textContent = `Helpful (${data.helpful_count})`;
          btn.classList.add('voted');
        } catch (err) {
          showToast(err.message || 'Could not record vote.', 'error');
        }
      });
    });
    const signInBtn = $('reviewSignInBtn');
    if (signInBtn) signInBtn.addEventListener('click', () => openAuthModal('login'));
  }

  async function handleReviewSubmit(e, toolId) {
    e.preventDefault();
    const rating = Number($('reviewRating').value || 0);
    const comment = $('reviewComment').value.trim();
    const feedback = $('reviewFeedback');
    const btn = $('reviewSubmitBtn');
    if (!rating || rating < 1 || rating > 5) { setFeedback(feedback, 'Please choose a rating.', 'error'); return; }
    if (comment.length < 5) { setFeedback(feedback, 'Please write a short comment (at least 5 characters).', 'error'); return; }
    btn.disabled = true;
    btn.textContent = 'Posting...';
    setFeedback(feedback, '');
    try {
      await api(`/api/tools/${encodeURIComponent(toolId)}/reviews`, { method: 'POST', body: { rating, comment } });
      $('reviewComment').value = '';
      setFeedback(feedback, 'Thanks! Your review was posted.', 'success');
      await loadToolReviews(toolId);
      renderTools();
      renderTopApps();
      renderFeatured();
    } catch (err) {
      setFeedback(feedback, err.message || 'Could not post review.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Post';
    }
  }

  // ----------------------------- Click tracking & recent -----------------------------
  async function trackLaunch(toolId) {
    const tool = state.tools.find(t => t.id === toolId);
    if (tool) tool.clicks = Number(tool.clicks || 0) + 1;
    try {
      const data = await api(`/api/tools/${encodeURIComponent(toolId)}/click`, { method: 'POST', body: {} });
      if (tool && data && typeof data.clicks === 'number') tool.clicks = data.clicks;
    } catch { /* ignore tracking errors */ }
  }

  function loadRecent() {
    try {
      const raw = readStore(RECENT_KEY, 'tf_recent_tools');
      const arr = raw ? JSON.parse(raw) : [];
      state.recent = Array.isArray(arr) ? arr.filter(Boolean) : [];
    } catch { state.recent = []; }
  }
  function saveRecent() {
    writeStore(RECENT_KEY, JSON.stringify(state.recent.slice(0, 10)));
  }
  function addRecent(toolId) {
    state.recent = [toolId, ...state.recent.filter(id => id !== toolId)].slice(0, 10);
    saveRecent();
    renderRecent();
  }
  function clearRecent() {
    state.recent = [];
    saveRecent();
    renderRecent();
  }

  function renderRecent() {
    const section = $('recentlySection');
    const rail = $('recentRail');
    if (!section || !rail) return;
    const items = state.recent.map(id => state.tools.find(t => t.id === id)).filter(Boolean);
    if (!items.length) {
      section.style.display = 'none';
      rail.innerHTML = '';
      return;
    }
    section.style.display = 'block';
    rail.innerHTML = items.map(tool => `
      <article class="recent-card" data-tool-id="${escapeHtml(tool.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(tool.name)}">
        ${iconMarkup(tool, 'recent-icon')}
        <div class="recent-info">
          <div class="recent-name">${escapeHtml(tool.name)}</div>
          <div class="recent-meta">${escapeHtml(tool.category)}</div>
        </div>
        <span class="circle-arrow small" aria-hidden="true">↗</span>
      </article>
    `).join('');
    attachLogoFallbacks(rail);
    bindToolCards(rail);
  }

  // ----------------------------- Compare tools -----------------------------
  function toggleCompare(toolId) {
    if (!state.tools.some(t => t.id === toolId)) return;
    if (state.compareIds.has(toolId)) {
      state.compareIds.delete(toolId);
    } else {
      if (state.compareIds.size >= MAX_COMPARE) {
        showToast('You can compare up to 3 tools at a time.', 'error');
        return;
      }
      state.compareIds.add(toolId);
    }
    renderTools();
    if (state.toolkitUser) renderToolkit();
    renderCompareBar();
  }

  function clearCompare() {
    state.compareIds.clear();
    renderTools();
    if (state.toolkitUser) renderToolkit();
    renderCompareBar();
  }

  function renderCompareBar() {
    const bar = $('compareBar');
    if (!bar) return;
    const count = state.compareIds.size;
    bar.hidden = count < 2;
    const text = $('compareBarText');
    if (text) text.textContent = `${count} tool${count === 1 ? '' : 's'} selected — ready to compare`;
  }

  function uptimeText(tool) {
    const s = tool.uptime_status;
    const ms = Number(tool.uptime_ms || 0);
    if (s === 'online') return `Online${ms ? ` · ${ms}ms` : ''}`;
    if (s === 'slow') return `Slow${ms ? ` · ${ms}ms` : ''}`;
    if (s === 'offline') return 'Offline';
    return 'Not checked yet';
  }

  function openCompareModal() {
    const tools = [...state.compareIds]
      .map(id => state.tools.find(t => t.id === id))
      .filter(Boolean)
      .slice(0, MAX_COMPARE);
    if (tools.length < 2) {
      showToast('Select at least 2 tools with the ⇄ button to compare.', 'error');
      return;
    }
    const body = $('compareModalBody');
    if (!body) return;

    const rows = [
      ['Pricing', t => `<span class="compare-value pricing-${pricingClass(t)}">${escapeHtml(pricingLabel(t))}</span>`],
      ['Free limit', t => escapeHtml(t.free_limit || '100% Free')],
      ['Login required', t => t.no_login ? '<span class="compare-yes">No</span>' : '<span class="compare-no">Yes</span>'],
      ['No watermark', t => t.no_watermark ? '<span class="compare-yes">Yes</span>' : '<span class="compare-no">No</span>'],
      ['Open source', t => t.open_source ? '<span class="compare-yes">Yes</span>' : '<span class="compare-no">No</span>'],
      ['Star rating', t => { const r = ratingForTool(t); return `<span class="compare-rating"><span class="star" aria-hidden="true">★</span> ${r.avg.toFixed(1)} <span class="muted">(${formatNumber(r.count)})</span></span>`; }],
      ['Weekly users', t => { const r = ratingForTool(t); return `<strong>${formatNumber(weeklyUsersFor(t, r))}</strong>`; }],
      ['Live uptime & speed', t => `<span class="compare-uptime">${escapeHtml(uptimeText(t))}</span>`],
      ['Trust & privacy', t => `<span class="compare-trust"><strong>${Number(t.trust_score || 0)}</strong>/100</span>`],
      ['Category', t => escapeHtml(t.category || 'Other')],
      ['Launch', t => `<a class="btn btn-dark btn-small compare-launch-btn" href="${escapeHtml(t.url)}" target="_blank" rel="noopener noreferrer" data-compare-launch="${escapeHtml(t.id)}">Launch <span aria-hidden="true">↗</span></a>`]
    ];

    body.innerHTML = `
      <div class="compare-head">
        <p class="eyebrow"><span class="eyebrow-dot" aria-hidden="true"></span>Side-by-side matrix</p>
        <h2 class="compare-title" id="compareModalTitle">Compare tools</h2>
        <p class="compare-sub">Honest facts side by side so you can pick the right tool for the job.</p>
      </div>
      <div class="compare-scroll">
        <table class="compare-table">
          <thead>
            <tr>
              <th class="compare-row-label">Feature</th>
              ${tools.map(t => `
                <th>
                  <div class="compare-tool-head">
                    ${iconMarkup(t, 'tool-icon compare-tool-icon')}
                    <div>
                      <div class="compare-tool-name">${escapeHtml(t.name)}</div>
                      <button class="compare-remove-btn" data-compare-remove="${escapeHtml(t.id)}" type="button">Remove</button>
                    </div>
                  </div>
                </th>
              `).join('')}
            </tr>
          </thead>
          <tbody>
            ${rows.map(([label, render]) => `
              <tr>
                <th class="compare-row-label" scope="row">${escapeHtml(label)}</th>
                ${tools.map(t => `<td>${render(t)}</td>`).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;

    attachLogoFallbacks(body);
    qsa('[data-compare-launch]', body).forEach(link => link.addEventListener('click', () => {
      trackLaunch(link.dataset.compareLaunch);
      addRecent(link.dataset.compareLaunch);
    }));
    qsa('[data-compare-remove]', body).forEach(btn => btn.addEventListener('click', () => {
      state.compareIds.delete(btn.dataset.compareRemove);
      renderTools();
      if (state.toolkitUser) renderToolkit();
      renderCompareBar();
      if (state.compareIds.size >= 2) openCompareModal(); else closeCompareModal();
    }));

    $('compareModal').classList.add('open');
    $('compareModal').setAttribute('aria-hidden', 'false');
    syncBodyLock();
  }

  function closeCompareModal() {
    const modal = $('compareModal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    syncBodyLock();
  }

  // ----------------------------- Workflow stacks -----------------------------
  async function loadStacks() {
    try {
      const data = await api('/api/stacks', { method: 'GET', headers: {}, credentials: 'omit' });
      state.stacks = Array.isArray(data.stacks) ? data.stacks : [];
    } catch (err) {
      console.warn('Could not load workflow stacks:', err.message);
      state.stacks = [];
    }
    renderStacks();
  }

  function renderStacks() {
    const rail = $('stacksRail');
    const empty = $('stacksEmpty');
    if (!rail) return;
    const stacks = state.stacks.filter(s => Array.isArray(s.tools) && s.tools.length);
    if (!stacks.length) {
      rail.innerHTML = '';
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    rail.innerHTML = stacks.map(stack => {
      const tools = stack.tools;
      const chain = tools.map((t, i) => `
        <span class="stack-step-chip">
          <span class="stack-step-num">${i + 1}</span>${escapeHtml(t.name)}
        </span>${i < tools.length - 1 ? '<span class="stack-chain-arrow" aria-hidden="true">→</span>' : ''}
      `).join('');
      return `
        <article class="stack-card" data-stack-id="${escapeHtml(stack.id)}" tabindex="0" role="button" aria-label="Open workflow stack ${escapeHtml(stack.title)}">
          <div class="stack-card-top">
            <span class="stack-kicker">${tools.length} step${tools.length === 1 ? '' : 's'}</span>
            <span class="stack-launches">${formatNumber(stack.clicks || 0)} launches</span>
          </div>
          <h3 class="stack-title">${escapeHtml(stack.title)}</h3>
          <p class="stack-desc">${escapeHtml(stack.description || 'A curated chain of tools that work together.')}</p>
          <div class="stack-chain">${chain}</div>
          <div class="stack-card-foot">
            <span class="stack-open-link">Open stack <span aria-hidden="true">→</span></span>
          </div>
        </article>
      `;
    }).join('');
    qsa('[data-stack-id]', rail).forEach(card => {
      const stack = state.stacks.find(s => s.id === card.dataset.stackId);
      if (!stack) return;
      card.addEventListener('click', () => openStackDrawer(stack));
      card.addEventListener('keydown', (e) => {
        if (e.target !== card) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openStackDrawer(stack); }
      });
    });
  }

  function openStackDrawer(stack) {
    const overlay = $('stackDrawer');
    const body = $('stackDrawerBody');
    const title = $('stackDrawerTitle');
    if (!overlay || !body) return;
    const tools = (stack.tools || []).filter(Boolean);
    if (title) title.textContent = stack.title || 'Workflow stack';
    body.innerHTML = `
      <p class="stack-drawer-desc">${escapeHtml(stack.description || 'Launch each step in order to complete the workflow.')}</p>
      <div class="stack-drawer-top">
        <button class="btn btn-dark" id="stackLaunchAllBtn" type="button">Launch All Steps <span aria-hidden="true">↗</span></button>
        <span class="muted small">${tools.length} step${tools.length === 1 ? '' : 's'} · opens each tool in a new tab</span>
      </div>
      <ol class="stack-steps">
        ${tools.map((t, i) => `
          <li class="stack-step-item">
            <span class="stack-step-index">${i + 1}</span>
            ${iconMarkup(t, 'tool-icon stack-step-icon')}
            <div class="stack-step-info">
              <strong>${escapeHtml(t.name)}</strong>
              <span class="muted small">${escapeHtml(t.description || t.category || '')}</span>
            </div>
            <div class="stack-step-actions">
              <button class="btn-xs btn-xs-ghost" data-stack-preview="${escapeHtml(t.id)}" type="button">Preview</button>
              <a class="btn-xs btn-xs-primary" href="${escapeHtml(t.url)}" target="_blank" rel="noopener noreferrer" data-stack-launch="${escapeHtml(t.id)}">Launch ↗</a>
            </div>
          </li>
        `).join('')}
      </ol>
    `;
    attachLogoFallbacks(body);
    qsa('[data-stack-launch]', body).forEach(link => link.addEventListener('click', () => {
      trackLaunch(link.dataset.stackLaunch);
      addRecent(link.dataset.stackLaunch);
    }));
    qsa('[data-stack-preview]', body).forEach(btn => btn.addEventListener('click', () => openPreview(btn.dataset.stackPreview)));
    const launchAll = $('stackLaunchAllBtn');
    if (launchAll) launchAll.addEventListener('click', () => {
      api(`/api/stacks/${encodeURIComponent(stack.id)}/click`, { method: 'POST', body: {} }).catch(() => {});
      let opened = 0;
      tools.forEach(t => {
        trackLaunch(t.id);
        addRecent(t.id);
        const win = window.open(t.url, '_blank', 'noopener,noreferrer');
        if (win) opened++;
      });
      showToast(`Launching ${tools.length} step${tools.length === 1 ? '' : 's'}${opened < tools.length ? ' — allow popups for all tabs' : ''}.`, 'success');
    });
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    syncBodyLock();
  }

  function closeStackDrawer() {
    const overlay = $('stackDrawer');
    if (!overlay) return;
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    syncBodyLock();
  }

  // ----------------------------- Split workspace preview -----------------------------
  function openPreview(toolId) {
    const tool = state.tools.find(t => t.id === toolId);
    const overlay = $('previewDrawer');
    const frame = $('previewFrame');
    if (!tool || !overlay || !frame) return;
    const title = $('previewDrawerTitle');
    const pill = $('previewUrlPill');
    const external = $('previewOpenExternal');
    if (title) title.textContent = `${tool.name} — Quick Preview`;
    if (pill) { pill.textContent = tool.url; pill.title = tool.url; }
    if (external) {
      external.href = tool.url;
      external.onclick = () => { trackLaunch(tool.id); addRecent(tool.id); };
    }
    const promo = $('previewPromo');
    if (promo) {
      const promoHtml = officialPromoHtml(tool);
      promo.innerHTML = promoHtml;
      promo.hidden = !promoHtml;
      bindPromoActions(promo);
    }
    frame.src = tool.url;
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    syncBodyLock();
  }

  function closePreview() {
    const overlay = $('previewDrawer');
    const frame = $('previewFrame');
    if (!overlay) return;
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    if (frame) frame.src = 'about:blank';
    syncBodyLock();
  }

  // ----------------------------- Missing tool requests -----------------------------
  async function submitToolRequest(query) {
    const q = String(query || '').trim();
    if (q.length < 2) {
      showToast('Type what tool or task you need first.', 'error');
      return false;
    }
    try {
      await api('/api/requests', { method: 'POST', body: { query: q } });
      state.requestedQueries.add(q.toLowerCase());
      renderEmptyRequest();
      if ($('commandPalette') && $('commandPalette').classList.contains('open')) renderPalette();
      showToast(`Request sent for “${q}”.`, 'success');
      return true;
    } catch (err) {
      showToast(err.message || 'Could not send request.', 'error');
      return false;
    }
  }

  // ----------------------------- Command palette -----------------------------
  function scrollToSection(id) {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function paletteActions() {
    return [
      {
        type: 'action',
        id: 'cmd-no-signup',
        label: 'Show No-Signup Tools',
        sub: 'Filter the directory by no-login tools',
        glyph: '⚡',
        keywords: 'no signup login required filter',
        run: () => runPaletteQuick('no_login')
      },
      {
        type: 'action',
        id: 'cmd-free',
        label: 'Show 100% Free Tools',
        sub: 'Only honest free-forever tools',
        glyph: '◎',
        keywords: 'free forever pricing filter',
        run: () => runPaletteQuick('free')
      },
      {
        type: 'action',
        id: 'cmd-pinned',
        label: 'Open My Pinned',
        sub: 'Jump to tools you pinned',
        glyph: '★',
        keywords: 'pinned favorites saved',
        run: () => runPaletteQuick('pinned')
      },
      {
        type: 'action',
        id: 'cmd-my-tools',
        label: 'Open Official Tools',
        sub: 'See tools built by the UseKit team',
        glyph: '✦',
        keywords: 'my tools official usekit built',
        run: () => {
          closePalette();
          scrollToSection('official-tools');
        }
      },
      {
        type: 'action',
        id: 'cmd-compare',
        label: 'Compare Selected Tools',
        sub: 'Open the side-by-side comparison matrix',
        glyph: '⇄',
        keywords: 'compare matrix versus',
        run: () => { closePalette(); openCompareModal(); }
      },
      {
        type: 'action',
        id: 'cmd-request',
        label: 'Request a Missing Tool',
        sub: 'Search, then send a missing tool to the review queue',
        glyph: '＋',
        keywords: 'request missing add suggest tool',
        run: () => {
          closePalette();
          scrollToSection('directory');
          const input = $('searchInput');
          if (input) { input.focus(); input.select(); }
          showToast('Search what you need — if nothing matches, request it from the results.');
        }
      }
    ];
  }

  function runPaletteQuick(quick) {
    state.quick = quick;
    if (quick === 'top') state.sort = 'top';
    if (quick === 'new') state.sort = 'new';
    const sortSel = $('sortSelect');
    if (sortSel) sortSel.value = state.sort;
    resetVisible();
    applyFilters();
    renderQuickFilters();
    renderActiveFilters();
    renderTools();
    syncUrlState();
    closePalette();
    scrollToSection('directory');
    showToast(`Filtered: ${QUICK_LABELS[quick] || quick}`);
  }

  function openPalette(prefill = '') {
    const overlay = $('commandPalette');
    const input = $('paletteInput');
    if (!overlay || !input) return;
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    state.paletteQuery = prefill;
    state.paletteIndex = 0;
    input.value = prefill;
    renderPalette();
    try { input.focus(); input.select(); } catch { /* ignore */ }
    setTimeout(() => { if (document.activeElement !== input) { try { input.focus(); input.select(); } catch { /* ignore */ } } }, 0);
  }

  function closePalette() {
    const overlay = $('commandPalette');
    if (!overlay) return;
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    syncBodyLock();
  }

  function getPaletteItems(rawQuery) {
    const raw = String(rawQuery || '').trim();
    const lower = raw.toLowerCase();
    const actions = paletteActions();
    const items = [];

    if (lower.startsWith('>')) {
      const cmdQ = lower.slice(1).trim();
      actions
        .filter(a => !cmdQ || `${a.label} ${a.keywords}`.toLowerCase().includes(cmdQ))
        .forEach(a => items.push({ ...a, run: a.run }));
      return items.slice(0, 10);
    }

    const actionMatches = actions.filter(a => !lower || `${a.label} ${a.keywords}`.toLowerCase().includes(lower));
    const terms = lower ? smartSearchTerms(lower) : [];
    let toolMatches = state.tools.slice();
    if (lower) {
      toolMatches = toolMatches.filter(t => {
        const hay = searchHaystack(t);
        return terms.some(term => hay.includes(term));
      });
    }
    toolMatches.sort((a, b) => (Number(b.featured) - Number(a.featured)) || (b.trending_score - a.trending_score) || (b.clicks - a.clicks));
    const topTools = toolMatches.slice(0, lower ? 8 : 5);

    if (lower && !toolMatches.length) {
      items.push({
        type: 'action',
        id: 'cmd-request-current',
        label: `Request “${raw}”`,
        sub: 'Send this missing tool to the UseKit review queue',
        glyph: '＋',
        run: async () => { await submitToolRequest(raw); closePalette(); }
      });
    }

    if (!lower) actions.forEach(a => items.push(a));
    else if (actionMatches.length && lower.startsWith('>') === false) {
      // Only show matching actions when the query looks like an action keyword.
      const actionish = actionMatches.some(a => a.keywords.split(' ').some(k => k.length > 2 && lower.includes(k)));
      if (actionish && !toolMatches.length) actionMatches.forEach(a => items.push(a));
    }

    topTools.forEach(t => {
      items.push({
        type: 'tool',
        id: t.id,
        label: t.name,
        sub: `${t.category} · ${pricingLabel(t)}${t.no_login ? ' · No login' : ''}`,
        glyph: (t.name || '?').trim().charAt(0).toUpperCase(),
        run: () => { closePalette(); navigateToTool(t.id); }
      });
    });

    const stacks = state.stacks.filter(s => Array.isArray(s.tools) && s.tools.length);
    const stackMatches = lower
      ? stacks.filter(s => `${s.title || ''} ${s.description || ''} ${(s.tools || []).map(t => t.name).join(' ')}`.toLowerCase().includes(lower) || (s.tools || []).some(t => terms.some(term => searchHaystack(t).includes(term))))
      : stacks;
    stackMatches.slice(0, lower ? 4 : 3).forEach(s => {
      items.push({
        type: 'stack',
        id: s.id,
        label: s.title,
        sub: `Workflow stack · ${s.tools.length} steps`,
        glyph: '▤',
        run: () => { closePalette(); openStackDrawer(s); }
      });
    });

    return items.slice(0, 14);
  }

  function renderPalette() {
    const results = $('paletteResults');
    if (!results) return;
    const items = getPaletteItems(state.paletteQuery);
    state.paletteItems = items;
    if (!items.length) {
      state.paletteIndex = 0;
      results.innerHTML = `<div class="palette-empty">No matches for “${escapeHtml(state.paletteQuery)}”. Try <kbd>&gt;</kbd> for actions or search a task like “compress pdf”.</div>`;
      return;
    }
    if (state.paletteIndex >= items.length) state.paletteIndex = 0;
    if (state.paletteIndex < 0) state.paletteIndex = items.length - 1;
    results.innerHTML = items.map((item, idx) => `
      <button type="button" class="palette-item ${idx === state.paletteIndex ? 'active' : ''}" data-palette-index="${idx}" role="option" aria-selected="${idx === state.paletteIndex}">
        <span class="palette-glyph palette-glyph-${escapeHtml(item.type)}" aria-hidden="true">${escapeHtml(item.glyph || '›')}</span>
        <span class="palette-item-copy">
          <span class="palette-item-label">${escapeHtml(item.label)}</span>
          <span class="palette-item-sub">${escapeHtml(item.sub || '')}</span>
        </span>
        <span class="palette-item-type">${escapeHtml(item.type === 'action' ? 'action' : item.type === 'stack' ? 'stack' : 'tool')}</span>
      </button>
    `).join('');
    const active = results.querySelector('.palette-item.active');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
  }

  function runPaletteIndex(index) {
    const item = state.paletteItems[index];
    if (!item || typeof item.run !== 'function') return;
    item.run();
  }

  // ----------------------------- Public user toolkit -----------------------------
  async function loadPublicToolkit(username) {
    const section = $('publicToolkit');
    if (!section) return;
    document.body.classList.add('toolkit-view');
    section.hidden = false;
    try {
      const data = await api(`/api/u/${encodeURIComponent(username)}`, { method: 'GET', headers: {}, credentials: 'omit' });
      state.toolkitUser = data.user || null;
      state.toolkitTools = (data.tools || []).map(normalizeTool);
      state.toolkitOwned = (data.owned_tools || []).map(normalizeTool);
      for (const t of [...state.toolkitTools, ...state.toolkitOwned]) {
        if (!state.tools.some(x => x.id === t.id)) state.tools.push(t);
      }
      if (state.toolkitUser) document.title = `${state.toolkitUser.name}'s Toolkit - UseKit`;
    } catch (err) {
      state.toolkitUser = null;
      state.toolkitTools = [];
      state.toolkitOwned = [];
    }
    renderToolkit();
  }

  function renderToolkit() {
    const section = $('publicToolkit');
    if (!section || section.hidden) return;
    const title = $('toolkitTitle');
    const sub = $('toolkitSub');
    const chip = $('toolkitCountChip');
    const grid = $('toolkitGrid');
    const ownedBlock = $('toolkitOwnedBlock');
    const ownedGrid = $('toolkitOwnedGrid');
    const ownedTitle = $('toolkitOwnedTitle');
    const ownedChip = $('toolkitOwnedChip');
    const pinnedBlock = $('toolkitPinnedBlock');
    const pinnedChip = $('toolkitPinnedChip');
    const empty = $('toolkitEmpty');
    const emptyTitle = $('toolkitEmptyTitle');
    const emptyText = $('toolkitEmptyText');
    if (!state.toolkitUser) {
      if (title) title.textContent = 'Toolkit not found';
      if (sub) sub.textContent = 'This public toolkit link may have changed or the user has not set a username yet.';
      if (chip) chip.textContent = '0 tools';
      if (grid) grid.innerHTML = '';
      if (ownedGrid) ownedGrid.innerHTML = '';
      if (ownedBlock) ownedBlock.hidden = true;
      if (pinnedBlock) pinnedBlock.hidden = true;
      if (empty) empty.hidden = false;
      if (emptyTitle) emptyTitle.textContent = 'Toolkit not found';
      if (emptyText) emptyText.textContent = 'Try exploring the full UseKit directory instead.';
      return;
    }
    const user = state.toolkitUser;
    const tools = state.toolkitTools || [];
    const owned = state.toolkitOwned || [];
    if (title) title.textContent = `${user.name}'s Public Toolkit`;
    if (sub) sub.textContent = `@${user.username} · creator tools, websites, and pinned picks on UseKit`;
    if (chip) {
      const total = new Set([...tools, ...owned].map(t => t.id)).size;
      chip.textContent = `${total} item${total === 1 ? '' : 's'}`;
    }
    if (ownedBlock && ownedGrid) {
      if (owned.length) {
        ownedBlock.hidden = false;
        if (ownedTitle) ownedTitle.textContent = `Made by ${user.name}`;
        if (ownedChip) ownedChip.textContent = `${owned.length} item${owned.length === 1 ? '' : 's'}`;
        ownedGrid.innerHTML = owned.map(tool => toolCardHtml(tool)).join('');
        attachLogoFallbacks(ownedGrid);
        bindToolCards(ownedGrid);
        bindPinButtons(ownedGrid);
        bindCompareButtons(ownedGrid);
        bindPreviewButtons(ownedGrid);
      } else {
        ownedBlock.hidden = true;
        ownedGrid.innerHTML = '';
      }
    }
    if (pinnedBlock) pinnedBlock.hidden = false;
    if (pinnedChip) pinnedChip.textContent = `${tools.length} tool${tools.length === 1 ? '' : 's'}`;
    if (!grid) return;
    if (!tools.length) {
      grid.innerHTML = '';
      if (owned.length) {
        if (empty) empty.hidden = true;
        return;
      }
      if (empty) empty.hidden = false;
      if (emptyTitle) emptyTitle.textContent = `${user.name} has not published or pinned any tools yet`;
      if (emptyText) emptyText.textContent = 'Check back soon, or explore the full directory to build your own toolkit.';
      return;
    }
    if (empty) empty.hidden = true;
    grid.innerHTML = tools.map(tool => toolCardHtml(tool)).join('');
    attachLogoFallbacks(grid);
    bindToolCards(grid);
    bindPinButtons(grid);
    bindCompareButtons(grid);
    bindPreviewButtons(grid);
    bindUpvoteButtons(grid);
  }

  // ----------------------------- Installable PWA -----------------------------
  function initPWA() {
    const installBtn = $('installAppBtn');
    const hideInstall = () => { if (installBtn) installBtn.hidden = true; };
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) hideInstall();
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      if (installBtn) installBtn.hidden = false;
    });
    window.addEventListener('appinstalled', () => {
      state.deferredInstallPrompt = null;
      hideInstall();
      showToast('UseKit installed. Enjoy the app!', 'success');
    });
    if (installBtn) {
      installBtn.addEventListener('click', async () => {
        const prompt = state.deferredInstallPrompt;
        if (!prompt) { showToast('Use your browser menu to install UseKit.', 'success'); return; }
        prompt.prompt();
        try { await prompt.userChoice; } catch { /* ignore */ }
        state.deferredInstallPrompt = null;
        hideInstall();
      });
    }
    if ('serviceWorker' in navigator) {
      const isLocal = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
      if (window.location.protocol === 'https:' || isLocal) {
        const register = () => {
          navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('Service worker registration failed:', err.message));
        };
        if (document.readyState === 'complete') register();
        else window.addEventListener('load', register, { once: true });
      }
    }
  }

  // ----------------------------- Navigation / UI wiring -----------------------------
  function initHeader() {
    const header = $('siteHeader');
    const backToTop = $('backToTop');

    if ('IntersectionObserver' in window && header && backToTop) {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          const passed = !entry.isIntersecting && entry.boundingClientRect.top < 0;
          if (entry.target.dataset.scrollSentinel === 'header') header.classList.toggle('scrolled', passed);
          if (entry.target.dataset.scrollSentinel === 'backtop') backToTop.classList.toggle('show', passed);
        });
      }, { threshold: 0 });
      [['header', 10], ['backtop', 600]].forEach(([name, top]) => {
        const s = document.createElement('div');
        s.setAttribute('aria-hidden', 'true');
        s.dataset.scrollSentinel = name;
        s.style.cssText = 'position:absolute;left:0;width:1px;height:1px;pointer-events:none;opacity:0;top:' + top + 'px;';
        document.body.appendChild(s);
        io.observe(s);
      });
    } else if (header && backToTop) {
      header.classList.add('scrolled');
      backToTop.classList.add('show');
    }

    const toggle = $('mobileNavToggle');
    const nav = $('mainNav');
    if (toggle && nav) {
      toggle.addEventListener('click', () => {
        const open = nav.classList.toggle('open');
        toggle.setAttribute('aria-expanded', String(open));
      });
    }

    qsa('[data-scroll]').forEach(link => {
      link.addEventListener('click', (e) => {
        const id = link.dataset.scroll;
        const el = document.getElementById(id);
        if (el) {
          e.preventDefault();
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          if (nav) nav.classList.remove('open');
          if (toggle) toggle.setAttribute('aria-expanded', 'false');
        }
      });
    });

    const sections = ['home', 'top-apps', 'directory', 'official-tools', 'prompts', 'faq'];
    if ('IntersectionObserver' in window) {
      const dockMap = { directory: 'directory', 'official-tools': 'my-tools' };
      const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            qsa('.nav-link[data-scroll]').forEach(a => a.classList.toggle('active', a.dataset.scroll === entry.target.id));
            qsa('#mobileDock [data-dock]').forEach(b => b.classList.toggle('active', b.dataset.dock === (dockMap[entry.target.id] || '')));
          }
        });
      }, { rootMargin: '-30% 0px -55% 0px', threshold: 0 });
      sections.forEach(id => { const el = document.getElementById(id); if (el) observer.observe(el); });
    }
  }

  function initControls() {
    const search = $('searchInput');
    if (search) search.addEventListener('input', debounce((e) => setSearch(e.target.value), 180));

    const promptSearch = $('promptSearch');
    if (promptSearch) promptSearch.addEventListener('input', debounce((e) => {
      state.promptSearch = e.target.value;
      renderPrompts();
    }, 160));

    const paletteInput = $('paletteInput');
    const paletteResults = $('paletteResults');
    const paletteOverlay = $('commandPalette');
    if ($('openPaletteBtn')) $('openPaletteBtn').addEventListener('click', () => openPalette());
    if (paletteOverlay) paletteOverlay.addEventListener('click', (e) => { if (e.target === paletteOverlay) closePalette(); });
    if (paletteInput) {
      paletteInput.addEventListener('input', () => {
        state.paletteQuery = paletteInput.value;
        state.paletteIndex = 0;
        renderPalette();
      });
      paletteInput.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (!state.paletteItems.length) return;
          state.paletteIndex = (state.paletteIndex + 1) % state.paletteItems.length;
          renderPalette();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (!state.paletteItems.length) return;
          state.paletteIndex = (state.paletteIndex - 1 + state.paletteItems.length) % state.paletteItems.length;
          renderPalette();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          runPaletteIndex(state.paletteIndex);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closePalette();
        }
      });
    }
    if (paletteResults) paletteResults.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-palette-index]');
      if (!btn) return;
      e.preventDefault();
      runPaletteIndex(Number(btn.dataset.paletteIndex));
    });

    window.addEventListener('keydown', (e) => {
      const paletteOpen = paletteOverlay && paletteOverlay.classList.contains('open');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (paletteOpen) closePalette(); else openPalette();
        return;
      }
      if (e.key === '/' && !paletteOpen && !isFormField(document.activeElement)) {
        e.preventDefault();
        openPalette();
        return;
      }
      if (e.key === '?' && !isFormField(document.activeElement)) {
        e.preventDefault();
        openShortcuts();
        return;
      }
      if (e.key === 'Escape') {
        if (paletteOpen) { closePalette(); return; }
        if ($('shortcutsModal') && $('shortcutsModal').classList.contains('open')) { closeShortcuts(); return; }
        if ($('quickUtilsDrawer') && $('quickUtilsDrawer').classList.contains('open')) { $('quickUtilsDrawer').classList.remove('open'); $('quickUtilsDrawer').setAttribute('aria-hidden', 'true'); syncBodyLock(); return; }
        if ($('previewDrawer') && $('previewDrawer').classList.contains('open')) { closePreview(); return; }
        if ($('stackDrawer') && $('stackDrawer').classList.contains('open')) { closeStackDrawer(); return; }
        if ($('compareModal') && $('compareModal').classList.contains('open')) { closeCompareModal(); return; }
        if ($('appModal') && $('appModal').classList.contains('open')) closeAppModal();
        if ($('authModal') && $('authModal').classList.contains('open')) closeAuthModal();
        if (document.activeElement === search) search.blur();
      }
    });

    if ($('sortSelect')) $('sortSelect').addEventListener('change', (e) => setSort(e.target.value));
    if ($('gridViewBtn')) $('gridViewBtn').addEventListener('click', () => setView('grid'));
    if ($('listViewBtn')) $('listViewBtn').addEventListener('click', () => setView('list'));

    qsa('[data-goal]').forEach(btn => btn.addEventListener('click', () => applyGoal(btn.dataset.goal)));
    if ($('filterMyTools')) $('filterMyTools').addEventListener('click', () => setQuick('my_tools'));
    if ($('officialTabClear')) $('officialTabClear').addEventListener('click', () => setQuick('my_tools'));
    if ($('exportPinsBtn')) $('exportPinsBtn').addEventListener('click', exportPinsAsBookmarks);
    if ($('officialPrev')) $('officialPrev').addEventListener('click', () => { if ($('officialToolsRail')) $('officialToolsRail').scrollBy({ left: -340, behavior: 'smooth' }); });
    if ($('officialNext')) $('officialNext').addEventListener('click', () => { if ($('officialToolsRail')) $('officialToolsRail').scrollBy({ left: 340, behavior: 'smooth' }); });

    if ($('filterTop')) $('filterTop').addEventListener('click', () => setQuick('top'));
    if ($('filterNew')) $('filterNew').addEventListener('click', () => setQuick('new'));
    if ($('filterPinned')) $('filterPinned').addEventListener('click', () => setQuick('pinned'));
    [['filterFree', 'free'], ['filterNoLogin', 'no_login'], ['filterNoWatermark', 'no_watermark'], ['filterOpenSource', 'open_source']].forEach(([id, quick]) => {
      if ($(id)) $(id).addEventListener('click', () => setQuick(quick));
    });

    if ($('btnLoadMore')) $('btnLoadMore').addEventListener('click', () => {
      state.visibleCount += 12;
      renderTools();
    });

    if ($('btnClearFilters')) $('btnClearFilters').addEventListener('click', clearAllFilters);
    if ($('btnRequestTool')) $('btnRequestTool').addEventListener('click', async () => {
      const btn = $('btnRequestTool');
      if (btn.disabled) return;
      btn.disabled = true;
      const ok = await submitToolRequest(state.search.trim());
      if (!ok) btn.disabled = false;
    });

    if ($('topPrev')) $('topPrev').addEventListener('click', () => $('topAppsRail').scrollBy({ left: -340, behavior: 'smooth' }));
    if ($('topNext')) $('topNext').addEventListener('click', () => $('topAppsRail').scrollBy({ left: 340, behavior: 'smooth' }));
    if ($('stacksPrev')) $('stacksPrev').addEventListener('click', () => { if ($('stacksRail')) $('stacksRail').scrollBy({ left: -400, behavior: 'smooth' }); });
    if ($('stacksNext')) $('stacksNext').addEventListener('click', () => { if ($('stacksRail')) $('stacksRail').scrollBy({ left: 400, behavior: 'smooth' }); });

    if ($('compareNowBtn')) $('compareNowBtn').addEventListener('click', openCompareModal);
    if ($('compareClearBtn')) $('compareClearBtn').addEventListener('click', clearCompare);

    if ($('backToTop')) $('backToTop').addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    if ($('btnClearRecent')) $('btnClearRecent').addEventListener('click', clearRecent);

    if ($('footerSignIn')) $('footerSignIn').addEventListener('click', () => openAuthModal('login'));
    if ($('footerJoin')) $('footerJoin').addEventListener('click', () => openAuthModal('register'));
    if ($('footerMyTools')) $('footerMyTools').addEventListener('click', () => scrollToSection('official-tools'));
  }

  function isFormField(el) {
    if (!el) return false;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function setView(view) {
    state.view = view;
    writeStore(VIEW_KEY, view);
    if ($('gridViewBtn')) {
      $('gridViewBtn').classList.toggle('active', view === 'grid');
      $('gridViewBtn').setAttribute('aria-pressed', String(view === 'grid'));
    }
    if ($('listViewBtn')) {
      $('listViewBtn').classList.toggle('active', view === 'list');
      $('listViewBtn').setAttribute('aria-pressed', String(view === 'list'));
    }
    if ($('toolsGrid')) $('toolsGrid').classList.toggle('list-view', view === 'list');
  }

  function initModals() {
    if ($('appModalClose')) $('appModalClose').addEventListener('click', closeAppModal);
    if ($('appModal')) $('appModal').addEventListener('click', (e) => { if (e.target === $('appModal')) closeAppModal(); });

    if ($('authModalClose')) $('authModalClose').addEventListener('click', closeAuthModal);
    if ($('authModal')) $('authModal').addEventListener('click', (e) => { if (e.target === $('authModal')) closeAuthModal(); });
    if ($('authTabLogin')) $('authTabLogin').addEventListener('click', () => switchAuthTab('login'));
    if ($('authTabRegister')) $('authTabRegister').addEventListener('click', () => switchAuthTab('register'));
    if ($('loginForm')) $('loginForm').addEventListener('submit', handleLogin);
    if ($('registerForm')) $('registerForm').addEventListener('submit', handleRegister);

    if ($('compareModalClose')) $('compareModalClose').addEventListener('click', closeCompareModal);
    if ($('compareModal')) $('compareModal').addEventListener('click', (e) => { if (e.target === $('compareModal')) closeCompareModal(); });
    if ($('stackDrawerClose')) $('stackDrawerClose').addEventListener('click', closeStackDrawer);
    if ($('stackDrawer')) $('stackDrawer').addEventListener('click', (e) => { if (e.target === $('stackDrawer')) closeStackDrawer(); });
    if ($('previewBackBtn')) $('previewBackBtn').addEventListener('click', closePreview);
    if ($('previewDrawer')) $('previewDrawer').addEventListener('click', (e) => { if (e.target === $('previewDrawer')) closePreview(); });
  }

  function setFooterYear() {
    const el = $('footerYear');
    if (el) el.textContent = String(new Date().getFullYear());
  }

  // ----------------------------- Smart role & goal stack builder -----------------------------
  function pickWizardTools(role, goal) {
    const terms = (WIZARD_MATRIX[role] && WIZARD_MATRIX[role].goals[goal]) || [];
    const chosen = [];
    const chosenIds = new Set();
    for (const term of terms) {
      if (chosen.length >= 4) break;
      const best = state.tools
        .filter(t => !chosenIds.has(t.id))
        .map(t => {
          const hay = searchHaystack(t);
          if (!hay.includes(term.toLowerCase())) return { t, score: 0 };
          let score = 3;
          if (t.is_my_tool) score += 0.5;
          score += Math.min(2, Number(t.upvotes || 0) / 50);
          if (t.status === 'approved') score += 0.2;
          return { t, score };
        })
        .filter(x => x.score > 0)
        .sort((a, b) => b.score - a.score)[0];
      if (best) { chosen.push(best.t); chosenIds.add(best.t.id); }
    }
    if (chosen.length < 4) {
      const fallback = state.tools.slice()
        .sort((a, b) => (b.upvotes - a.upvotes) || (b.trending_score - a.trending_score))
        .filter(t => !chosenIds.has(t.id));
      for (const t of fallback) {
        if (chosen.length >= 4) break;
        chosen.push(t);
        chosenIds.add(t.id);
      }
    }
    return chosen.slice(0, 4);
  }

  function renderWizard() {
    qsa('[data-wizard-role]').forEach(btn => {
      const active = btn.dataset.wizardRole === state.wizardRole;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    qsa('[data-wizard-goal]').forEach(btn => {
      const active = btn.dataset.wizardGoal === state.wizardGoal;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    state.wizardStack = pickWizardTools(state.wizardRole, state.wizardGoal);
    const wrap = $('wizardResult');
    if (!wrap) return;
    const roleLabel = (WIZARD_MATRIX[state.wizardRole] || {}).label || state.wizardRole;
    const goalLabel = WIZARD_GOAL_LABELS[state.wizardGoal] || state.wizardGoal;
    wrap.innerHTML = `
      <div class="wizard-result-head">
        <span class="wizard-result-kicker">Your ${escapeHtml(roleLabel)} stack · ${escapeHtml(goalLabel)}</span>
        <span class="meta-chip">${state.wizardStack.length} tools</span>
      </div>
      <ol class="wizard-steps">
        ${state.wizardStack.map((t, i) => `
          <li class="wizard-step">
            <span class="wizard-step-num">${i + 1}</span>
            ${iconMarkup(t, 'tool-icon wizard-step-icon')}
            <div class="wizard-step-info"><strong>${escapeHtml(t.name)}</strong><span class="muted small">${escapeHtml(t.category || '')}</span></div>
            <a class="btn-xs btn-xs-primary" href="${escapeHtml(t.url)}" target="_blank" rel="noopener noreferrer" data-wizard-launch="${escapeHtml(t.id)}">Launch ↗</a>
          </li>`).join('')}
      </ol>
    `;
    attachLogoFallbacks(wrap);
    qsa('[data-wizard-launch]', wrap).forEach(a => a.addEventListener('click', () => {
      trackLaunch(a.dataset.wizardLaunch);
      addRecent(a.dataset.wizardLaunch);
    }));
  }

  function openStackWizard() {
    const overlay = $('stackWizard');
    if (!overlay) return;
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    renderWizard();
  }

  function closeStackWizard() {
    const overlay = $('stackWizard');
    if (!overlay) return;
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    syncBodyLock();
  }

  async function saveWizardStackToPins() {
    let saved = 0;
    for (const t of state.wizardStack) {
      if (state.pins.has(t.id)) continue;
      if (state.user) {
        try {
          const data = await api(`/api/pins/${encodeURIComponent(t.id)}`, { method: 'POST', body: { folder_name: 'Work' } });
          state.pins = new Set(data.pins || []);
          if (Array.isArray(data.pin_details)) state.pinFolders = new Map(data.pin_details.map(p => [p.tool_id, p.folder_name || 'General']));
          saved++;
        } catch { /* keep going */ }
      } else {
        state.pins.add(t.id);
        saved++;
      }
    }
    if (!state.user) saveGuestPins();
    renderTools();
    renderTopApps();
    renderPinFolders();
    showToast(saved ? `Saved ${saved} tool(s) to your Pinned folder "Work".` : 'These tools are already pinned.', 'success');
  }

  // ----------------------------- Trust score card -----------------------------
  function trustCardHtml(tool) {
    const score = Math.max(0, Math.min(100, Number(tool.trust_score || 0)));
    const level = score >= 85 ? 'Verified' : score >= 65 ? 'Good' : 'Caution';
    const isHttps = /^https:\/\//i.test(tool.url || '');
    const uptimeLabel = tool.uptime_status === 'online' ? 'Fast live uptime'
      : tool.uptime_status === 'slow' ? 'Responds slowly'
        : tool.uptime_status === 'offline' ? 'Offline right now'
          : 'Uptime not checked yet';
    const rows = [
      [isHttps, 'HTTPS secure link'],
      [tool.uptime_status === 'online' || tool.uptime_status === 'slow', uptimeLabel],
      [!!tool.no_login, 'No login required'],
      [!!tool.no_watermark, 'No watermark']
    ];
    return `
      <div class="trust-card">
        <div class="trust-card-head">
          <div class="trust-score-ring ${score >= 85 ? 'high' : score >= 65 ? 'mid' : 'low'}">
            <span class="trust-score-num">${score}<span class="trust-score-max">/100</span></span>
          </div>
          <div class="trust-card-copy">
            <span class="trust-card-kicker">Trust &amp; privacy score</span>
            <strong class="trust-card-level">${level}</strong>
            <span class="muted small">Scored from SSL, live speed, login and watermark signals - never paid placement.</span>
          </div>
        </div>
        <div class="trust-meter" role="img" aria-label="Trust score ${score} out of 100"><span class="trust-meter-fill" style="width:${score}%"></span></div>
        <ul class="trust-checklist">
          ${rows.map(([ok, label]) => `<li class="${ok ? 'ok' : 'warn'}"><span aria-hidden="true">${ok ? '✓' : '•'}</span>${escapeHtml(label)}</li>`).join('')}
        </ul>
      </div>
    `;
  }

  // ----------------------------- Claim listing -----------------------------
  function claimBoxHtml(tool) {
    if (tool.is_verified_maker) {
      return `<div class="claim-box claim-box-verified"><strong>Verified Maker ✓</strong><span>This listing is claimed and verified by its maker.</span></div>`;
    }
    return `
      <details class="claim-box" id="claimBox">
        <summary>
          <span>Own this tool? Claim listing</span>
          <span class="embed-summary-hint">Get a Verified Maker badge</span>
        </summary>
        <form class="claim-form" id="claimForm" data-claim-tool="${escapeHtml(tool.id)}" novalidate>
          <p class="muted small">Claim this listing to earn a <strong>Verified Maker ✓</strong> badge. Show the UseKit badge on your site and paste the link below.</p>
          <div class="claim-grid">
            <label class="field"><span class="field-label">Your name / company *</span><input class="input" name="maker_name" required maxlength="120" /></label>
            <label class="field"><span class="field-label">Contact email *</span><input class="input" name="maker_email" type="email" required maxlength="160" /></label>
          </div>
          <label class="field"><span class="field-label">Backlink URL (where you show the badge)</span><input class="input" name="backlink_url" placeholder="https://your-site.com" maxlength="500" /></label>
          <label class="field"><span class="field-label">Notes</span><textarea class="input textarea" name="notes" rows="2" maxlength="1000"></textarea></label>
          <div class="claim-badge-preview">
            <span class="embed-fallback-badge"><span class="embed-fallback-mark">U</span> Featured on UseKit</span>
            <pre class="embed-snippet">${escapeHtml(embedSnippet(tool))}</pre>
          </div>
          <div class="form-feedback" id="claimFeedback" aria-live="polite"></div>
          <div class="form-actions"><button class="btn btn-dark btn-small" type="submit" id="claimSubmitBtn">Submit claim</button></div>
        </form>
      </details>
    `;
  }

  async function handleClaimSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const toolId = form.dataset.claimTool;
    const feedback = $('claimFeedback');
    const btn = $('claimSubmitBtn');
    const payload = {
      maker_name: form.maker_name.value.trim(),
      maker_email: form.maker_email.value.trim(),
      backlink_url: form.backlink_url.value.trim(),
      notes: form.notes.value.trim()
    };
    if (btn) { btn.disabled = true; btn.textContent = 'Submitting...'; }
    try {
      const data = await api(`/api/tools/${encodeURIComponent(toolId)}/claim`, { method: 'POST', body: payload });
      setFeedback(feedback, data.message || 'Claim submitted.', 'success');
      showToast('Claim submitted for review.', 'success');
    } catch (err) {
      setFeedback(feedback, err.message || 'Could not submit claim.', 'error');
    } finally {
      if (btn && document.body.contains(btn)) { btn.disabled = false; btn.textContent = 'Submit claim'; }
    }
  }

  // ----------------------------- Similar alternatives -----------------------------
  function similarTools(tool, limit = 3) {
    const baseTags = new Set((tool.tags || []).map(t => String(t).toLowerCase()));
    return state.tools
      .filter(t => t.id !== tool.id)
      .map(t => {
        let score = 0;
        if (t.category === tool.category) score += 3;
        score += (t.tags || []).filter(tag => baseTags.has(String(tag).toLowerCase())).length;
        return { t, score };
      })
      .filter(x => x.score > 0)
      .sort((a, b) => (b.score - a.score) || (b.t.upvotes - a.t.upvotes) || (b.t.trending_score - a.t.trending_score))
      .slice(0, limit)
      .map(x => x.t);
  }

  function similarToolsHtml(tool) {
    const similar = similarTools(tool);
    if (!similar.length) return '';
    return `
      <div class="similar-row">
        <div class="similar-row-head"><strong>Similar alternatives</strong><span class="muted small">Same category or tags</span></div>
        <div class="similar-list">
          ${similar.map(t => `
            <button class="similar-item" type="button" data-similar-open="${escapeHtml(t.id)}">
              ${iconMarkup(t, 'tool-icon similar-icon')}
              <span class="similar-copy"><strong>${escapeHtml(t.name)}</strong><span class="muted small">${escapeHtml(t.category || '')} · ▲ ${formatCompact(t.upvotes)}</span></span>
              <span class="similar-arrow" aria-hidden="true">→</span>
            </button>`).join('')}
        </div>
      </div>
    `;
  }

  // ----------------------------- File & link drop router -----------------------------
  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }

  function showDropSuggestions(label, terms) {
    const wrap = $('dropRouterResults');
    if (!wrap) return;
    const lowerTerms = terms.map(t => String(t).toLowerCase());
    const matches = state.tools
      .map(t => {
        const hay = searchHaystack(t);
        const score = lowerTerms.reduce((s, term) => s + (hay.includes(term) ? 1 : 0), 0);
        return { t, score };
      })
      .filter(x => x.score > 0)
      .sort((a, b) => (Number(b.t.is_my_tool) - Number(a.t.is_my_tool)) || (b.score - a.score) || (b.t.upvotes - a.t.upvotes))
      .slice(0, 5)
      .map(x => x.t);
    state.dropTerms = terms;
    wrap.hidden = false;
    wrap.innerHTML = `
      <div class="drop-router-head"><strong>${escapeHtml(label)}</strong><span class="muted small">${matches.length ? 'Best matching tools' : 'No exact match yet'}</span></div>
      <div class="drop-router-chips">
        ${matches.map(t => `<button class="drop-suggestion" data-drop-open="${escapeHtml(t.id)}" type="button">${t.is_my_tool ? '<span class="drop-official" aria-hidden="true">✦</span>' : ''}${escapeHtml(t.name)}<span class="drop-suggestion-cat">${escapeHtml(t.category || '')}</span></button>`).join('')}
        ${!matches.length ? `<button class="drop-suggestion" data-drop-search="${escapeHtml(terms.join(' '))}" type="button">Search “${escapeHtml(terms.join(' '))}” in the directory</button>` : ''}
      </div>
    `;
    qsa('[data-drop-open]', wrap).forEach(btn => btn.addEventListener('click', () => navigateToTool(btn.dataset.dropOpen)));
    qsa('[data-drop-search]', wrap).forEach(btn => btn.addEventListener('click', () => {
      if ($('searchInput')) { $('searchInput').value = btn.dataset.dropSearch; setSearch(btn.dataset.dropSearch); }
      scrollToSection('directory');
    }));
  }

  function routeFile(file) {
    const ext = (String(file.name || '').split('.').pop() || '').toLowerCase();
    const entry = DROP_FILE_MAP.find(m => m.ext.includes(ext));
    const terms = entry ? entry.terms : [ext || 'tool', 'convert'];
    const label = `${entry ? entry.label : 'File'} · ${file.name}${file.size ? ` (${formatBytes(file.size)})` : ''}`;
    showDropSuggestions(label, terms);
  }

  function routeUrl(raw) {
    const value = String(raw || '').trim();
    if (!value) return;
    let host = '';
    try { host = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value).hostname.replace(/^www\./i, '').toLowerCase(); } catch { host = ''; }
    if (!host) { showToast('That does not look like a URL.', 'error'); return; }
    const entry = DROP_DOMAIN_MAP.find(m => m.match.some(d => host === d || host.endsWith('.' + d)));
    const terms = entry ? entry.terms : host.split(/[.-]/).filter(w => w.length > 2);
    showDropSuggestions(`${entry ? entry.label : 'Link'} · ${host}`, terms.length ? terms : ['web', 'tool']);
  }

  function initDropRouter() {
    const zone = $('dropRouterZone');
    const fileInput = $('dropRouterFile');
    const urlInput = $('dropRouterUrl');
    if (!zone) return;
    const openPicker = () => { if (fileInput) fileInput.click(); };
    zone.addEventListener('click', openPicker);
    zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPicker(); } });
    ['dragenter', 'dragover'].forEach(evt => zone.addEventListener(evt, (e) => { e.preventDefault(); zone.classList.add('dragging'); }));
    ['dragleave', 'drop'].forEach(evt => zone.addEventListener(evt, (e) => { e.preventDefault(); zone.classList.remove('dragging'); }));
    zone.addEventListener('drop', (e) => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) { routeFile(file); return; }
      const text = e.dataTransfer ? (e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')) : '';
      if (text) routeUrl(text);
    });
    if (fileInput) fileInput.addEventListener('change', () => {
      if (fileInput.files && fileInput.files[0]) routeFile(fileInput.files[0]);
      fileInput.value = '';
    });
    if (urlInput) {
      urlInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); routeUrl(urlInput.value); } });
      urlInput.addEventListener('paste', () => setTimeout(() => routeUrl(urlInput.value), 20));
    }
  }

  // ----------------------------- Role modes -----------------------------
  function initRoleModes() {
    let saved = '';
    try { saved = localStorage.getItem(ROLE_KEY) || ''; } catch { /* ignore */ }
    if (saved && (saved === 'all' || ROLE_TERMS[saved])) state.roleMode = saved;
    qsa('[data-role-mode]').forEach(btn => {
      const active = btn.dataset.roleMode === state.roleMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.addEventListener('click', () => {
        state.roleMode = btn.dataset.roleMode;
        try { localStorage.setItem(ROLE_KEY, state.roleMode); } catch { /* ignore */ }
        qsa('[data-role-mode]').forEach(b => {
          const on = b === btn;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', String(on));
        });
        applyFilters();
        renderTools();
        renderPrompts();
        highlightRoleStacks();
        syncUrlState();
      });
    });
  }

  function highlightRoleStacks() {
    const terms = state.roleMode === 'all' ? [] : (ROLE_TERMS[state.roleMode] || []);
    qsa('[data-stack-id]').forEach(card => {
      const stack = state.stacks.find(s => s.id === card.dataset.stackId);
      const hay = stack ? `${stack.title || ''} ${stack.description || ''} ${(stack.tools || []).map(t => `${t.name || ''} ${t.category || ''}`).join(' ')}`.toLowerCase() : '';
      card.classList.toggle('goal-highlight', terms.length > 0 && terms.some(term => hay.includes(term)));
    });
  }

  // ----------------------------- Prompts & cheat-sheets -----------------------------
  async function loadPrompts() {
    try {
      const data = await api('/api/prompts', { method: 'GET', headers: {}, credentials: 'omit' });
      state.prompts = data.prompts || [];
    } catch {
      state.prompts = [];
    }
    renderPrompts();
  }

  function renderPrompts() {
    const grid = $('promptsGrid');
    if (!grid) return;
    const filterWrap = $('promptFilters');
    if (filterWrap) {
      const cats = [...new Set(state.prompts.map(p => p.category))].sort();
      filterWrap.innerHTML = [''].concat(cats).map(c =>
        `<button class="pill-filter ${state.promptCategory === c ? 'active' : ''}" data-prompt-cat="${escapeHtml(c)}" type="button">${c ? escapeHtml(c) : 'All'}</button>`
      ).join('');
      qsa('[data-prompt-cat]', filterWrap).forEach(btn => btn.addEventListener('click', () => {
        state.promptCategory = btn.dataset.promptCat;
        renderPrompts();
      }));
    }
    const q = state.promptSearch.trim().toLowerCase();
    let list = state.prompts.slice();
    if (state.roleMode !== 'all') list = list.filter(p => p.role_tag === state.roleMode || p.role_tag === 'all');
    if (state.promptCategory) list = list.filter(p => p.category === state.promptCategory);
    if (q) list = list.filter(p => `${p.title} ${p.category} ${p.prompt_text} ${p.role_tag}`.toLowerCase().includes(q));
    const count = $('promptsCount');
    if (count) count.textContent = String(list.length);
    if (!list.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><h3>No prompts match</h3><p>Try another category or role mode.</p></div>`;
      return;
    }
    grid.innerHTML = list.map(p => `
      <article class="prompt-card" data-prompt-id="${escapeHtml(p.id)}">
        <div class="prompt-card-top">
          <span class="prompt-cat">${escapeHtml(p.category)}</span>
          <span class="prompt-role">${escapeHtml(p.role_tag || 'all')}</span>
        </div>
        <h3 class="prompt-title">${escapeHtml(p.title)}</h3>
        <p class="prompt-text">${escapeHtml(p.prompt_text)}</p>
        <div class="prompt-card-foot">
          <span class="muted small">${Number(p.copies || 0)} copies</span>
          <button class="btn-xs btn-xs-primary" data-copy-prompt="${escapeHtml(p.id)}" type="button">Copy</button>
        </div>
      </article>
    `).join('');
    qsa('[data-copy-prompt]', grid).forEach(btn => btn.addEventListener('click', () => copyPrompt(btn.dataset.copyPrompt, btn)));
  }

  async function copyPrompt(id, btn) {
    const prompt = state.prompts.find(p => p.id === id);
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt.prompt_text);
      prompt.copies = Number(prompt.copies || 0) + 1;
      if (btn) {
        btn.textContent = 'Copied ✓';
        setTimeout(() => { if (btn.isConnected) btn.textContent = 'Copy'; }, 1600);
      }
      const card = btn && btn.closest('.prompt-card');
      const foot = card ? card.querySelector('.prompt-card-foot .muted') : null;
      if (foot) foot.textContent = `${prompt.copies} copies`;
      api(`/api/prompts/${encodeURIComponent(id)}/copy`, { method: 'POST', body: {} }).catch(() => {});
      showToast('Prompt copied.', 'success');
    } catch {
      showToast('Could not copy - select the text manually.', 'error');
    }
  }

  // ----------------------------- Pomodoro focus timer -----------------------------
  let pomodoroRemaining = POMODORO_SECONDS;
  let pomodoroTimer = null;

  function pomodoroLabel() {
    const m = Math.floor(pomodoroRemaining / 60);
    const s = pomodoroRemaining % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function renderPomodoro() {
    setText('pomodoroTime', pomodoroLabel());
    const pill = $('pomodoroPill');
    const toggle = $('pomodoroToggle');
    if (pill) pill.classList.toggle('running', !!pomodoroTimer);
    if (toggle) toggle.setAttribute('aria-label', pomodoroTimer ? 'Pause focus timer' : 'Start focus timer');
  }

  function tickPomodoro() {
    pomodoroRemaining -= 1;
    if (pomodoroRemaining <= 0) {
      if (pomodoroTimer) { clearInterval(pomodoroTimer); pomodoroTimer = null; }
      pomodoroRemaining = POMODORO_SECONDS;
      showToast('Focus session complete! Take a 5-minute break.', 'success');
    }
    renderPomodoro();
  }

  function bindPomodoro() {
    if ($('pomodoroToggle')) $('pomodoroToggle').addEventListener('click', () => {
      if (pomodoroTimer) {
        clearInterval(pomodoroTimer);
        pomodoroTimer = null;
      } else {
        pomodoroTimer = setInterval(tickPomodoro, 1000);
      }
      renderPomodoro();
    });
    if ($('pomodoroReset')) $('pomodoroReset').addEventListener('click', () => {
      if (pomodoroTimer) { clearInterval(pomodoroTimer); pomodoroTimer = null; }
      pomodoroRemaining = POMODORO_SECONDS;
      renderPomodoro();
    });
    renderPomodoro();
  }

  // ----------------------------- Quick Utilities (100% client-side, zero-lag) -----------------------------
  const QR = (() => {
    const DATA_CODEWORDS = [0, 19, 34, 55, 80, 108, 136, 156, 194, 232, 274];
    const BLOCKS_L = {
      1: [[1, 26, 19]], 2: [[1, 44, 34]], 3: [[1, 70, 55]], 4: [[1, 100, 80]], 5: [[1, 134, 108]],
      6: [[2, 86, 68]], 7: [[2, 98, 78]], 8: [[2, 121, 97]], 9: [[2, 146, 116]], 10: [[2, 86, 68], [2, 87, 69]]
    };
    const ALIGNMENT = { 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };

    const EXP = new Array(512).fill(0);
    const LOG = new Array(256).fill(0);
    (() => {
      let x = 1;
      for (let i = 0; i < 255; i++) {
        EXP[i] = x;
        LOG[x] = i;
        x = ((x << 1) ^ (x & 0x80 ? 0x11D : 0)) & 0xFF;
      }
      for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
    })();
    const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

    function rsGenerator(degree) {
      let g = [1];
      for (let i = 0; i < degree; i++) {
        const ng = new Array(g.length + 1).fill(0);
        for (let j = 0; j < g.length; j++) {
          ng[j] ^= g[j];
          ng[j + 1] ^= mul(g[j], EXP[i]);
        }
        g = ng;
      }
      return g;
    }
    function rsEncode(data, eccLen) {
      const gen = rsGenerator(eccLen);
      const res = new Array(eccLen).fill(0);
      for (const byte of data) {
        const factor = byte ^ res[0];
        res.shift();
        res.push(0);
        for (let i = 0; i < eccLen; i++) res[i] ^= mul(gen[i + 1], factor);
      }
      return res;
    }
    const bitLength = (n) => { let l = 0; while (n) { l++; n >>>= 1; } return l; };

    function setup(version) {
      const size = 17 + version * 4;
      const modules = Array.from({ length: size }, () => new Array(size).fill(false));
      const isFn = Array.from({ length: size }, () => new Array(size).fill(false));
      const setFn = (r, c, val) => { if (r >= 0 && r < size && c >= 0 && c < size) { modules[r][c] = val; isFn[r][c] = true; } };
      const finder = (r0, c0) => {
        for (let dr = -1; dr <= 7; dr++) for (let dc = -1; dc <= 7; dc++) {
          const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const ring = inside && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
          setFn(r0 + dr, c0 + dc, ring);
        }
      };
      finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
      for (let i = 8; i < size - 8; i++) { setFn(6, i, i % 2 === 0); setFn(i, 6, i % 2 === 0); }
      for (const r of (ALIGNMENT[version] || [])) for (const c of (ALIGNMENT[version] || [])) {
        if (isFn[r][c]) continue;
        for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) setFn(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
      }
      setFn(size - 8, 8, true);
      for (let i = 0; i < 9; i++) {
        if (!isFn[8][i]) setFn(8, i, false);
        if (!isFn[i][8]) setFn(i, 8, false);
      }
      for (let i = 0; i < 8; i++) { setFn(8, size - 1 - i, false); setFn(size - 1 - i, 8, false); }
      if (version >= 7) {
        for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
          setFn(size - 11 + j, i, false);
          setFn(i, size - 11 + j, false);
        }
      }
      return { modules, isFn, size };
    }

    function placeData(modules, isFn, size, bits) {
      let idx = 0;
      let upward = true;
      for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let vert = 0; vert < size; vert++) {
          for (let j = 0; j < 2; j++) {
            const col = right - j;
            const row = upward ? size - 1 - vert : vert;
            if (isFn[row][col]) continue;
            modules[row][col] = idx < bits.length ? bits[idx] === 1 : false;
            idx++;
          }
        }
        upward = !upward;
      }
    }

    function encode(text) {
      const bytes = Array.from(new TextEncoder().encode(text));
      let version = 0;
      for (let v = 1; v <= 10; v++) {
        const countBits = v <= 9 ? 8 : 16;
        if (4 + countBits + bytes.length * 8 <= DATA_CODEWORDS[v] * 8) { version = v; break; }
      }
      if (!version) throw new Error('Text is too long for this QR generator (keep it under ~270 characters).');
      const countBits = version <= 9 ? 8 : 16;
      const bits = [];
      const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
      push(4, 4);
      push(bytes.length, countBits);
      bytes.forEach(b => push(b, 8));
      push(0, Math.min(4, DATA_CODEWORDS[version] * 8 - bits.length));
      while (bits.length % 8 !== 0) bits.push(0);
      const dataCodewords = [];
      for (let i = 0; i < bits.length; i += 8) {
        let val = 0;
        for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
        dataCodewords.push(val);
      }
      let pad = 0;
      while (dataCodewords.length < DATA_CODEWORDS[version]) { dataCodewords.push(pad % 2 === 0 ? 0xEC : 0x11); pad++; }

      const blocks = [];
      let offset = 0;
      for (const [count, total, dataLen] of BLOCKS_L[version]) {
        for (let i = 0; i < count; i++) {
          const data = dataCodewords.slice(offset, offset + dataLen);
          offset += dataLen;
          blocks.push({ data, ecc: rsEncode(data, total - dataLen) });
        }
      }
      const final = [];
      const maxData = Math.max(...blocks.map(b => b.data.length));
      for (let i = 0; i < maxData; i++) for (const b of blocks) if (i < b.data.length) final.push(b.data[i]);
      const maxEcc = Math.max(...blocks.map(b => b.ecc.length));
      for (let i = 0; i < maxEcc; i++) for (const b of blocks) if (i < b.ecc.length) final.push(b.ecc[i]);
      const dataBits = [];
      for (const cw of final) for (let i = 7; i >= 0; i--) dataBits.push((cw >> i) & 1);
      const remainderBits = version >= 2 && version <= 6 ? 7 : 0;
      for (let i = 0; i < remainderBits; i++) dataBits.push(0);

      const { modules, isFn, size } = setup(version);
      placeData(modules, isFn, size, dataBits);
      for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
        if (!isFn[r][c] && (r + c) % 2 === 0) modules[r][c] = !modules[r][c];
      }
      const format = 0x77C4; // ECC level L + mask 0
      for (let i = 0; i < 15; i++) {
        const mod = ((format >> i) & 1) === 1;
        if (i < 6) modules[i][8] = mod;
        else if (i < 8) modules[i + 1][8] = mod;
        else modules[size - 15 + i][8] = mod;
        if (i < 8) modules[8][size - i - 1] = mod;
        else if (i < 9) modules[8][15 - i] = mod;
        else modules[8][15 - i - 1] = mod;
      }
      modules[size - 8][8] = true;
      if (version >= 7) {
        let bch = version << 12;
        let len = bitLength(bch);
        while (len >= 13) { bch ^= 0x1F25 << (len - 13); len = bitLength(bch); }
        const vbits = (version << 12) | bch;
        for (let i = 0; i < 18; i++) {
          const mod = ((vbits >> i) & 1) === 1;
          modules[Math.floor(i / 3)][i % 3 + size - 11] = mod;
          modules[i % 3 + size - 11][Math.floor(i / 3)] = mod;
        }
      }
      return modules;
    }

    function toSvg(text, sizePx = 220) {
      const modules = encode(text);
      const n = modules.length;
      const margin = 4;
      const total = n + margin * 2;
      let d = '';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        if (modules[r][c]) d += `M${c + margin} ${r + margin}h1v1h-1z`;
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" role="img" aria-label="QR code"><rect width="${total}" height="${total}" fill="#FFFFFF"/><path d="${d}" fill="#0B0F19"/></svg>`;
    }

    return { encode, toSvg };
  })();

  function setQuickStatus(id, msg, type = '') {
    const el = $(id);
    if (!el) return;
    el.textContent = msg || '';
    el.className = `quick-status ${msg ? 'show' : ''} ${type}`.trim();
  }

  function randomInt(max) {
    if (window.crypto && window.crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      window.crypto.getRandomValues(buf);
      return buf[0] % max;
    }
    return Math.floor(Math.random() * max);
  }

  function bindQuickUtilities() {
    const drawer = $('quickUtilsDrawer');
    const open = () => {
      if (!drawer) return;
      drawer.classList.add('open');
      drawer.setAttribute('aria-hidden', 'false');
      syncBodyLock();
      const first = $('quJsonInput');
      if (first) setTimeout(() => first.focus(), 0);
    };
    const close = () => {
      if (!drawer) return;
      drawer.classList.remove('open');
      drawer.setAttribute('aria-hidden', 'true');
      syncBodyLock();
    };
    if ($('quickUtilsBtn')) $('quickUtilsBtn').addEventListener('click', open);
    if ($('quickUtilsClose')) $('quickUtilsClose').addEventListener('click', close);
    if (drawer) drawer.addEventListener('click', (e) => { if (e.target === drawer) close(); });

    qsa('[data-quick-tab]').forEach(tab => tab.addEventListener('click', () => {
      qsa('[data-quick-tab]').forEach(t => {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      qsa('[data-quick-pane]').forEach(p => p.classList.toggle('active', p.dataset.quickPane === tab.dataset.quickTab));
    }));

    // 1) JSON formatter & validator
    const jsonValue = () => {
      const raw = $('quJsonInput') ? $('quJsonInput').value : '';
      if (!raw.trim()) { setQuickStatus('quJsonStatus', 'Paste some JSON first.', 'error'); return undefined; }
      try { return JSON.parse(raw); } catch (err) { setQuickStatus('quJsonStatus', 'Invalid JSON: ' + err.message, 'error'); return undefined; }
    };
    const writeJson = (text) => {
      const out = $('quJsonOutput');
      if (out) { out.textContent = text; out.hidden = false; }
    };
    if ($('quJsonFormat')) $('quJsonFormat').addEventListener('click', () => {
      const v = jsonValue();
      if (v === undefined) return;
      writeJson(JSON.stringify(v, null, 2));
      setQuickStatus('quJsonStatus', 'Valid JSON ✓ formatted.', 'success');
    });
    if ($('quJsonMinify')) $('quJsonMinify').addEventListener('click', () => {
      const v = jsonValue();
      if (v === undefined) return;
      writeJson(JSON.stringify(v));
      setQuickStatus('quJsonStatus', 'Valid JSON ✓ minified.', 'success');
    });
    if ($('quJsonValidate')) $('quJsonValidate').addEventListener('click', () => {
      const v = jsonValue();
      if (v === undefined) return;
      const summary = Array.isArray(v) ? `array with ${v.length} items` : typeof v === 'object' && v ? `object with ${Object.keys(v).length} keys` : typeof v;
      setQuickStatus('quJsonStatus', `Valid JSON ✓ (${summary}).`, 'success');
    });
    if ($('quJsonClear')) $('quJsonClear').addEventListener('click', () => {
      if ($('quJsonInput')) $('quJsonInput').value = '';
      const out = $('quJsonOutput');
      if (out) { out.textContent = ''; out.hidden = true; }
      setQuickStatus('quJsonStatus', '', '');
    });

    // 2) QR code generator (pure SVG, no external API)
    if ($('quQrGenerate')) $('quQrGenerate').addEventListener('click', () => {
      const raw = $('quQrInput') ? $('quQrInput').value.trim() : '';
      const text = raw || 'https://usekit.site.je';
      try {
        state.qrSvg = QR.toSvg(text, 220);
        const preview = $('quQrPreview');
        if (preview) preview.innerHTML = state.qrSvg;
        const dl = $('quQrDownload');
        if (dl) dl.disabled = false;
        setQuickStatus('quQrStatus', `QR ready for ${text.length} character${text.length === 1 ? '' : 's'}.`, 'success');
      } catch (err) {
        setQuickStatus('quQrStatus', err.message, 'error');
      }
    });
    if ($('quQrDownload')) $('quQrDownload').addEventListener('click', () => {
      if (!state.qrSvg) return;
      const blob = new Blob([state.qrSvg], { type: 'image/svg+xml' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'usekit-qr.svg';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });

    // 3) Word, character & reading-time counter
    const countInput = $('quCountInput');
    if (countInput) countInput.addEventListener('input', () => {
      const text = countInput.value;
      const words = text.trim() ? text.trim().split(/\s+/).length : 0;
      const sentences = (text.match(/[.!?]+(\s|$)/g) || []).length;
      const minutes = words / 200;
      setText('quCountWords', String(words));
      setText('quCountChars', String(text.length));
      setText('quCountCharsNoSpace', String(text.replace(/\s/g, '').length));
      setText('quCountSentences', String(sentences));
      setText('quCountRead', minutes < 1 ? `${Math.round(minutes * 60)}s` : `${Math.round(minutes)}m`);
    });

    // 4) Case converter & URL encoder/decoder
    qsa('[data-case]').forEach(btn => btn.addEventListener('click', () => {
      const raw = $('quCaseInput') ? $('quCaseInput').value : '';
      const mode = btn.dataset.case;
      let out = raw;
      if (mode === 'upper') out = raw.toUpperCase();
      else if (mode === 'lower') out = raw.toLowerCase();
      else if (mode === 'title') out = raw.replace(/\w\S*/g, w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
      else if (mode === 'sentence') out = raw.toLowerCase().replace(/(^\s*\w|[.!?]\s*\w)/g, ch => ch.toUpperCase());
      else if (mode === 'urlencode') out = encodeURIComponent(raw);
      else if (mode === 'urldecode') { try { out = decodeURIComponent(raw); } catch { out = raw; setQuickStatus('quCaseStatus', 'That is not valid percent-encoding; showing the original text.', 'error'); } }
      const pre = $('quCaseOutput');
      if (pre) { pre.textContent = out; pre.hidden = false; }
      if (mode !== 'urldecode') setQuickStatus('quCaseStatus', 'Converted.', 'success');
    }));

    // 5) Strong password generator
    const generatePassword = () => {
      const len = clamp(Number($('quPassLength') ? $('quPassLength').value : 20) || 20, 8, 64);
      const sets = [];
      if ($('quPassUpper') && $('quPassUpper').checked) sets.push('ABCDEFGHJKLMNPQRSTUVWXYZ');
      if ($('quPassLower') && $('quPassLower').checked) sets.push('abcdefghijkmnopqrstuvwxyz');
      if ($('quPassNumbers') && $('quPassNumbers').checked) sets.push('23456789');
      if ($('quPassSymbols') && $('quPassSymbols').checked) sets.push('!@#$%^&*()-_=+[]{};:,.?');
      if (!sets.length) { setQuickStatus('quPassStatus', 'Pick at least one character set.', 'error'); return; }
      const all = sets.join('');
      const chars = sets.map(set => set[randomInt(set.length)]);
      while (chars.length < len) chars.push(all[randomInt(all.length)]);
      for (let i = chars.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
      }
      const out = $('quPassOutput');
      if (out) out.value = chars.join('');
      setQuickStatus('quPassStatus', 'Generated with cryptographic randomness.', 'success');
    };
    if ($('quPassGenerate')) $('quPassGenerate').addEventListener('click', generatePassword);
    if ($('quPassCopy')) $('quPassCopy').addEventListener('click', async () => {
      const val = $('quPassOutput') ? $('quPassOutput').value : '';
      if (!val) { setQuickStatus('quPassStatus', 'Generate a password first.', 'error'); return; }
      try { await navigator.clipboard.writeText(val); setQuickStatus('quPassStatus', 'Copied to clipboard.', 'success'); }
      catch { setQuickStatus('quPassStatus', 'Could not copy automatically - select and copy it.', 'error'); }
    });

    // 6) Colour picker & CSS gradient generator
    const gradientCss = () => {
      const a = $('quColorA') ? $('quColorA').value : '#EEF4FF';
      const b = $('quColorB') ? $('quColorB').value : '#C8DAFF';
      const angle = clamp(Number($('quGradientAngle') ? $('quGradientAngle').value : 135) || 135, 0, 360);
      return `linear-gradient(${angle}deg, ${a}, ${b})`;
    };
    const renderGradient = () => {
      const css = gradientCss();
      const preview = $('quGradientPreview');
      if (preview) preview.style.background = css;
      const out = $('quGradientOutput');
      if (out) { out.textContent = `background: ${css};`; out.hidden = false; }
    };
    ['quColorA', 'quColorB', 'quGradientAngle'].forEach(id => {
      if ($(id)) $(id).addEventListener('input', renderGradient);
    });
    if ($('quGradientCopy')) $('quGradientCopy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(`background: ${gradientCss()};`);
        setQuickStatus('quColorStatus', 'CSS gradient copied.', 'success');
      } catch {
        setQuickStatus('quColorStatus', 'Could not copy - select the CSS below.', 'error');
      }
    });
    if ($('quColorRandom')) $('quColorRandom').addEventListener('click', () => {
      const rand = () => '#' + Math.floor(Math.random() * 0xFFFFFF).toString(16).padStart(6, '0');
      if ($('quColorA')) $('quColorA').value = rand();
      if ($('quColorB')) $('quColorB').value = rand();
      renderGradient();
      setQuickStatus('quColorStatus', 'Fresh palette generated.', 'success');
    });
    renderGradient();

    // 7) Persistent scratchpad notes
    const scratch = $('quScratch');
    if (scratch) {
      scratch.value = readStore(SCRATCH_KEY) || '';
      scratch.addEventListener('input', debounce(() => {
        writeStore(SCRATCH_KEY, scratch.value);
        setQuickStatus('quScratchStatus', 'Saved locally ✓', 'success');
      }, 400));
    }
    if ($('quScratchCopy')) $('quScratchCopy').addEventListener('click', async () => {
      const val = $('quScratch') ? $('quScratch').value : '';
      if (!val) { setQuickStatus('quScratchStatus', 'Nothing to copy yet.', 'error'); return; }
      try {
        await navigator.clipboard.writeText(val);
        setQuickStatus('quScratchStatus', 'Notes copied.', 'success');
      } catch {
        setQuickStatus('quScratchStatus', 'Could not copy automatically.', 'error');
      }
    });
    if ($('quScratchClear')) $('quScratchClear').addEventListener('click', () => {
      if ($('quScratch')) $('quScratch').value = '';
      writeStore(SCRATCH_KEY, '');
      setQuickStatus('quScratchStatus', 'Scratchpad cleared.', 'success');
    });

    // Keyboard shortcuts overlay
    const shortcuts = $('shortcutsModal');
    if (shortcuts) {
      const closeShortcuts = () => {
        shortcuts.classList.remove('open');
        shortcuts.setAttribute('aria-hidden', 'true');
        syncBodyLock();
      };
      if ($('shortcutsClose')) $('shortcutsClose').addEventListener('click', closeShortcuts);
      shortcuts.addEventListener('click', (e) => { if (e.target === shortcuts) closeShortcuts(); });
    }
  }

  function openShortcuts() {
    const m = $('shortcutsModal');
    if (!m) return;
    m.classList.add('open');
    m.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
  }

  function closeShortcuts() {
    const m = $('shortcutsModal');
    if (!m) return;
    m.classList.remove('open');
    m.setAttribute('aria-hidden', 'true');
    syncBodyLock();
  }

  function bindGrowthFeatures() {
    qsa('[data-bento-tab]').forEach(btn => btn.addEventListener('click', () => {
      state.bentoTab = btn.dataset.bentoTab;
      renderHeroBento();
    }));
    const dock = $('mobileDock');
    if (dock) {
      qsa('[data-dock]', dock).forEach(btn => btn.addEventListener('click', () => {
        qsa('[data-dock]', dock).forEach(b => b.classList.toggle('active', b === btn));
        const action = btn.dataset.dock;
        if (action === 'directory') { scrollToSection('directory'); return; }
        if (action === 'search') {
          scrollToSection('directory');
          const input = $('searchInput');
          if (input) setTimeout(() => { try { input.focus(); } catch { /* ignore */ } }, 80);
          return;
        }
        if (action === 'my-tools') { scrollToSection('official-tools'); return; }
        if (action === 'utilities') { if ($('quickUtilsBtn')) $('quickUtilsBtn').click(); return; }
        if (action === 'top') { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      }));
    }
    if ($('openStackWizardBtn')) $('openStackWizardBtn').addEventListener('click', openStackWizard);
    if ($('stackWizardClose')) $('stackWizardClose').addEventListener('click', closeStackWizard);
    if ($('stackWizard')) $('stackWizard').addEventListener('click', (e) => { if (e.target === $('stackWizard')) closeStackWizard(); });
    qsa('[data-wizard-role]').forEach(btn => btn.addEventListener('click', () => { state.wizardRole = btn.dataset.wizardRole; renderWizard(); }));
    qsa('[data-wizard-goal]').forEach(btn => btn.addEventListener('click', () => { state.wizardGoal = btn.dataset.wizardGoal; renderWizard(); }));
    if ($('wizardLaunchAll')) $('wizardLaunchAll').addEventListener('click', () => {
      let opened = 0;
      state.wizardStack.forEach(t => {
        trackLaunch(t.id);
        addRecent(t.id);
        const win = window.open(t.url, '_blank', 'noopener,noreferrer');
        if (win) opened++;
      });
      showToast(`Launching ${state.wizardStack.length} tools${opened < state.wizardStack.length ? ' - allow popups for all tabs' : ''}.`, 'success');
    });
    if ($('wizardSavePins')) $('wizardSavePins').addEventListener('click', saveWizardStackToPins);
    bindPomodoro();
  }

  // ----------------------------- Init -----------------------------
  // ----------------------------- Full-page tool route (/tool/:slug) -----------------------------
  // The same `.tp-*` markup that tool-page.js renders on Express is built here
  // for static hosts (InfinityFree), where /tool/:slug is rewritten to index.html.
  function clientClip(str, max) {
    const s = String(str == null ? '' : str).trim();
    return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
  }

  function clientStars(avg) {
    const full = Math.max(0, Math.min(5, Math.round(Number(avg || 0))));
    return '★'.repeat(full) + '☆'.repeat(5 - full);
  }

  function clientTrustScore(tool) {
    let score = 42;
    try { if (new URL(String(tool.url || '')).protocol === 'https:') score += 18; } catch { /* no URL */ }
    if (tool.no_login) score += 8;
    if (tool.no_watermark) score += 7;
    const uptime = String(tool.uptime_status || 'unknown');
    if (uptime === 'online') score += 15;
    else if (uptime === 'slow') score += 6;
    else if (uptime === 'offline') score -= 12;
    else score += 2;
    if (tool.open_source) score += 4;
    if (String(tool.pricing || 'free') === 'free') score += 3;
    return Math.max(0, Math.min(100, Math.round(score)));
  }

  function clientHumanTag(tag) {
    return String(tag || '').replace(/[-_]+/g, ' ').trim();
  }

  function clientReviewDate(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function clientTpHighlights(tool) {
    const domain = domainFromUrl(tool.url);
    const pricing = pricingClass(tool);
    const items = [];
    if (tool.no_login) items.push({ title: 'No signup wall', body: 'Open the site and start working right away — no account needed for basic use.' });
    else items.push({ title: 'Save your work', body: 'Create a free account to keep projects, history, and preferences in sync.' });
    if (pricing === 'free') items.push({ title: 'Free to use', body: `${tool.free_limit || 'Free plan'} — no credit card required.` });
    else if (pricing === 'freemium') items.push({ title: 'Free tier available', body: `Start free: ${tool.free_limit || 'core features are free to try'}.` });
    else items.push({ title: 'Paid plan', body: 'A paid subscription is required for full access.' });
    if (tool.no_watermark) items.push({ title: 'Clean results', body: 'No forced watermark or branded overlay on your exports.' });
    else items.push({ title: 'Export options', body: 'Some free exports may include a watermark or usage limit.' });
    if (tool.open_source) items.push({ title: 'Open source', body: 'The source code is publicly available to inspect or self-host.' });
    else items.push({ title: 'Runs in your browser', body: `Open ${domain || 'the site'} on desktop, tablet, or phone — nothing to install.` });
    return items.slice(0, 4);
  }

  function clientTpUseCases(tool) {
    const tags = (tool.tags || []).map(clientHumanTag).filter(Boolean);
    const name = tool.name || 'This tool';
    const out = [];
    if (tool.description) out.push({ title: 'What it does', body: tool.description });
    if (tags.length) {
      out.push({
        title: 'Best for',
        body: `Practical ${tags.slice(0, 3).join(', ')} tasks when you need results quickly without installing desktop software.`
      });
    }
    out.push({
      title: 'How to use it',
      body: `Open ${name} in a browser tab, sign in only if you need saved work, and export or share your result when finished.`
    });
    if (tool.is_my_tool) out.push({ title: 'Official UseKit tool', body: 'Built and maintained by the UseKit team and offered to every visitor without an account.' });
    return out.slice(0, 3);
  }

  function clientTpFaqs(tool) {
    const name = tool.name || 'This tool';
    const pricing = pricingClass(tool);
    const limit = tool.free_limit ? ` (${tool.free_limit})` : '';
    const pricingAnswer = pricing === 'free'
      ? `Yes. ${name} is listed as free to use${limit}. No credit card is required to get started.`
      : pricing === 'freemium'
        ? `${name} has a free plan${limit}, with optional paid upgrades for heavier use.`
        : `${name} is a paid tool; check the official website for current pricing and trials.`;
    const loginAnswer = tool.no_login
      ? `No account is required for the core browser experience. Some optional features may ask you to sign in.`
      : `${name} may ask you to create an account to save your work or unlock all features.`;
    const tags = (tool.tags || []).map(clientHumanTag).filter(Boolean);
    return [
      { q: `Is ${name} free to use?`, a: pricingAnswer },
      { q: `Do I need an account to use ${name}?`, a: loginAnswer },
      {
        q: `What is ${name} best for?`,
        a: `${clientClip(tool.description || `${name} is a browser-based web tool.`, 220)}${tags.length ? ` Commonly used for ${tags.slice(0, 4).join(', ')}.` : ''}`
      },
      {
        q: `Does ${name} add a watermark?`,
        a: tool.no_watermark ? 'No — the listing notes no forced watermark on standard results.' : 'Free exports may include a watermark depending on the plan.'
      },
      {
        q: `Can I use ${name} on mobile?`,
        a: `Yes. ${name} runs in the browser at ${domainFromUrl(tool.url) || 'its website'}, so it works on phones, tablets, and desktop without an install.`
      }
    ];
  }

  function clientTpReviewCard(rev) {
    const initial = escapeHtml(String(rev.user_name || 'U').trim().charAt(0).toUpperCase() || 'U');
    const dateLabel = clientReviewDate(rev.created_at) || (window.TFReviews ? window.TFReviews.timeAgo(rev.created_at) : '');
    const verified = rev.baseline ? '' : '<span class="tp-verified">Verified</span>';
    const helpful = Number(rev.helpful_count || 0);
    const helpfulBtn = rev.baseline
      ? `<span class="tp-helpful-static">Helpful (${helpful})</span>`
      : `<button class="tp-helpful-btn" type="button" data-tp-helpful="${escapeHtml(rev.id || '')}">Helpful (<span>${helpful}</span>)</button>`;
    const rating = Math.max(1, Math.min(5, Number(rev.rating || 5)));
    return `
      <article class="tp-review-card">
        <div class="tp-review-head">
          <span class="tp-review-avatar" aria-hidden="true">${initial}</span>
          <div class="tp-review-author">
            <strong>${escapeHtml(rev.user_name || 'UseKit member')} ${verified}</strong>
            <span>${escapeHtml(dateLabel)}</span>
          </div>
          <span class="tp-review-stars" aria-label="${rating} out of 5 stars">${clientStars(rating)}</span>
        </div>
        <p class="tp-review-text">${escapeHtml(rev.comment || '')}</p>
        <div class="tp-review-foot">${helpfulBtn}</div>
      </article>
    `;
  }

  function clientRelatedTools(tool, limit = 4) {
    const baseTags = new Set((tool.tags || []).map(t => String(t).toLowerCase()));
    const seen = new Set([tool.id]);
    const pool = [];
    for (const t of [...(state.officialTools || []), ...state.tools]) {
      if (!t || seen.has(t.id)) continue;
      seen.add(t.id);
      pool.push(t);
    }
    return pool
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

  function clientRelatedHtml(related, current) {
    const items = (Array.isArray(related) ? related : []).filter(t => t && t.id !== current.id).slice(0, 4);
    if (!items.length) {
      return '<p class="tp-muted">More tools are added every week. Browse the full directory to explore alternatives.</p>';
    }
    return items.map(t => {
      const logo = logoCandidates(t)[0] || '';
      const letter = escapeHtml((t.name || '?').charAt(0).toUpperCase());
      const domain = domainFromUrl(t.url);
      return `
        <a class="tp-related-item" href="/tool/${encodeURIComponent(t.slug || t.id)}">
          <span class="tp-related-logo">
            ${logo ? `<img src="${escapeHtml(logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextElementSibling.style.display='grid';">` : ''}
            <span class="tp-related-letter" style="${logo ? 'display:none' : ''}">${letter}</span>
          </span>
          <span class="tp-related-copy">
            <strong>${escapeHtml(t.name)}</strong>
            <span>${escapeHtml(t.category || 'Other')}${domain ? ` · ${escapeHtml(domain)}` : ''}</span>
          </span>
          <span class="tp-related-arrow" aria-hidden="true">→</span>
        </a>
      `;
    }).join('');
  }

  function clientToolPageChrome(innerHtml) {
    return `
      <header class="site-header scrolled tp-header" id="tpSiteHeader">
        <div class="container nav-wrap">
          <a class="brand" href="/" aria-label="UseKit home">
            <span class="brand-mark" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                <rect x="2.5" y="2.5" width="19" height="19" rx="6" fill="#0B0F19"/>
                <path d="M7.5 8.2v4.4a4.5 4.5 0 0 0 9 0V8.2" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/>
                <circle cx="16.6" cy="7.4" r="1.4" fill="#2563EB"/>
              </svg>
            </span>
            <span class="brand-name">UseKit</span>
          </a>
          <button class="mobile-nav-toggle" id="tpMobileNavToggle" aria-label="Open menu" aria-expanded="false" aria-controls="tpMainNav">
            <span></span><span></span>
          </button>
          <nav class="nav-links" id="tpMainNav">
            <a href="/">Home</a>
            <a href="/#directory">Directory</a>
            <a href="/trending">Trending</a>
            <a href="/my-tools">Official Tools</a>
            <a href="/advertise">Advertise</a>
          </nav>
          <div class="nav-actions">
            <a class="btn btn-soft btn-small" href="/#directory">Browse all tools</a>
          </div>
        </div>
      </header>
      ${innerHtml}
      <footer class="tp-footer">
        <div class="container tp-footer-inner">
          <div>
            <strong>UseKit</strong>
            <span class="tp-muted">Curated browser tools — open, compare, and get things done.</span>
          </div>
          <div class="tp-footer-links">
            <a href="/#directory">Directory</a>
            <a href="/trending">Trending</a>
            <a href="/start">Start page</a>
            <a href="/advertise">Advertise</a>
            <a href="/sitemap.xml">Sitemap</a>
          </div>
        </div>
      </footer>
    `;
  }

  function clientToolPageHtml(tool, related) {
    const name = tool.name || 'Web tool';
    const slug = tool.slug || tool.id;
    const domain = domainFromUrl(tool.url);
    const desc = clientClip(
      tool.description || `Discover ${name} on UseKit — a curated browser tool you can open in one click.`,
      170
    );
    const tagList = (Array.isArray(tool.tags) ? tool.tags : []).filter(Boolean);
    const pricing = pricingClass(tool);
    const pricingText = pricingLabel(tool);
    const r = ratingForTool(tool);
    const trustScore = clientTrustScore(tool);
    const logoList = logoCandidates(tool);
    const logo = logoList[0] || `${location.origin}/icon-512.png`;
    const letter = escapeHtml(String(name).trim().charAt(0).toUpperCase() || '?');
    const badgeBase = apiBase() || location.origin;
    const badgeUrl = `${badgeBase}/badge/${encodeURIComponent(slug)}.svg`;
    const pageUrl = `${location.origin}/tool/${encodeURIComponent(slug)}`;
    const embedSnippet = `<a href="${pageUrl}" target="_blank" rel="noopener" title="Featured on UseKit">\n  <img src="${badgeUrl}" alt="Featured on UseKit — ${String(name).replace(/"/g, '&quot;')}" height="40" />\n</a>`;
    const screenshotUrl = `https://api.microlink.io/?url=${encodeURIComponent(tool.url)}&screenshot=true&meta=false&embed=screenshot.url`;
    const faqs = clientTpFaqs(tool);
    const highlights = clientTpHighlights(tool);
    const useCases = clientTpUseCases(tool);

    const tagChips = tagList.map(t => `<a class="tp-tag" href="/tag/${encodeURIComponent(t)}">#${escapeHtml(t)}</a>`).join('');
    const highlightsHtml = highlights.map(h => `
      <div class="tp-highlight">
        <span class="tp-highlight-check" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="m5 12.5 4.2 4.2L19 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </span>
        <div><strong>${escapeHtml(h.title)}</strong><p>${escapeHtml(h.body)}</p></div>
      </div>
    `).join('');
    const useCasesHtml = useCases.map(u => `
      <div class="tp-usecase">
        <h3>${escapeHtml(u.title)}</h3>
        <p>${escapeHtml(u.body)}</p>
      </div>
    `).join('');
    const faqHtml = faqs.map((f, i) => `
      <details class="tp-faq" ${i === 0 ? 'open' : ''}>
        <summary>${escapeHtml(f.q)}<span class="tp-faq-plus" aria-hidden="true"></span></summary>
        <p>${escapeHtml(f.a)}</p>
      </details>
    `).join('');
    const reviewsHtml = r.reviews.slice(0, 10).map(clientTpReviewCard).join('');
    const reviewFormHtml = state.user
      ? `
        <form class="tp-review-form" id="tpReviewForm" novalidate>
          <h3>Share your experience with ${escapeHtml(name)}</h3>
          <div class="tp-star-picker" id="tpStarPicker" role="radiogroup" aria-label="Choose rating">
            ${[1, 2, 3, 4, 5].map(n => `<button type="button" class="tp-star-pick active" data-star="${n}" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`).join('')}
          </div>
          <input type="hidden" name="rating" id="tpReviewRating" value="5" />
          <div class="tp-review-form-row">
            <textarea class="tp-textarea" id="tpReviewComment" rows="2" maxlength="1000" placeholder="What did you like? How did it help your workflow?" required></textarea>
            <button class="btn btn-dark" id="tpReviewSubmit" type="submit">Post review</button>
          </div>
          <p class="tp-form-note" id="tpReviewFeedback" aria-live="polite"></p>
        </form>
      `
      : `
        <div class="tp-review-signin">
          <p>Have you used ${escapeHtml(name)}? Sign in and share what worked for you.</p>
          <a class="btn btn-dark btn-small" href="/?auth=login" data-tp-signin>Sign in to write a review</a>
        </div>
      `;
    const relatedHtml = clientRelatedHtml(related, tool);

    const mainHtml = `
      <main class="tp-main">
        <div class="container">
          <nav class="tp-crumbs" aria-label="Breadcrumb">
            <a href="/">Home</a>
            <span aria-hidden="true">/</span>
            <a href="/category/${encodeURIComponent(tool.category || 'Other')}">${escapeHtml(tool.category || 'Other')}</a>
            <span aria-hidden="true">/</span>
            <span aria-current="page">${escapeHtml(name)}</span>
          </nav>

          <section class="tp-hero">
            <div class="tp-hero-main">
              <div class="tp-identity">
                <div class="tp-logo" data-logo-wrap>
                  <img src="${escapeHtml(logo)}" alt="${escapeHtml(name)} logo" width="80" height="80" loading="eager" decoding="async" referrerpolicy="no-referrer"
                    data-logo-candidates="${escapeHtml(encodeURIComponent(JSON.stringify(logoList.slice(1))))}" data-logo-index="0" />
                  <span class="tool-icon-fallback" style="display:none">${letter}</span>
                </div>
                <div class="tp-identity-copy">
                  <div class="tp-kicker">
                    <a href="/category/${encodeURIComponent(tool.category || 'Other')}">${escapeHtml(tool.category || 'Other')}</a>
                    <span class="tp-dot" aria-hidden="true"></span>
                    <span>Curated web tool</span>
                    ${tool.is_verified_maker ? '<span class="tp-pill tp-pill-verified">Verified maker</span>' : ''}
                    ${tool.is_my_tool ? '<span class="tp-pill tp-pill-official">Official</span>' : ''}
                    ${tool.is_new ? '<span class="tp-pill tp-pill-new">New</span>' : ''}
                  </div>
                  <h1>${escapeHtml(name)}</h1>
                  <p class="tp-tagline">${escapeHtml(tool.description || `A browser-based tool listed on UseKit.`)}</p>
                </div>
              </div>

              <div class="tp-proof-row">
                <div class="tp-proof">
                  <span class="tp-proof-label">Community rating</span>
                  <span class="tp-proof-value"><span class="tp-stars" aria-hidden="true">★</span> ${r.avg.toFixed(1)} <span class="tp-muted">(${Number(r.count).toLocaleString('en-US')} ratings)</span></span>
                </div>
                <div class="tp-proof">
                  <span class="tp-proof-label">Launches</span>
                  <span class="tp-proof-value">${Number(tool.clicks || 0).toLocaleString('en-US')}</span>
                </div>
                <div class="tp-proof">
                  <span class="tp-proof-label">Trust score</span>
                  <span class="tp-proof-value">${trustScore}<span class="tp-muted">/100</span></span>
                </div>
                <div class="tp-proof">
                  <span class="tp-proof-label">Pricing</span>
                  <span class="tp-proof-value">${escapeHtml(pricingText)}</span>
                </div>
              </div>

              <div class="tp-tags">${tagChips}</div>
            </div>

            <aside class="tp-launch-card" aria-label="Open ${escapeHtml(name)}">
              <div class="tp-launch-status"><span class="tp-live-dot" aria-hidden="true"></span> Listed at <strong>${escapeHtml(domain || 'external site')}</strong></div>
              <a class="btn btn-dark tp-launch-btn" href="${escapeHtml(tool.url)}" target="_blank" rel="noopener noreferrer" data-tp-launch>
                Open ${escapeHtml(name)} <span aria-hidden="true">↗</span>
              </a>
              <p class="tp-launch-note">${pricing === 'free' ? 'Free to use' : pricing === 'freemium' ? 'Free tier available' : 'Paid tool'}${tool.no_login ? ' · No signup needed' : ''} · Opens in a new tab</p>
              <div class="tp-launch-actions">
                <button class="tp-icon-btn" type="button" data-tp-copy="${escapeHtml(pageUrl)}" title="Copy link" aria-label="Copy link">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5" stroke="currentColor" stroke-width="1.7"/><path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" stroke="currentColor" stroke-width="1.7"/></svg>
                  <span class="tp-btn-label">Copy link</span>
                </button>
                <button class="tp-icon-btn" type="button" data-tp-share title="Share tool" aria-label="Share tool">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="18" cy="5" r="2.5" stroke="currentColor" stroke-width="1.7"/><circle cx="6" cy="12" r="2.5" stroke="currentColor" stroke-width="1.7"/><circle cx="18" cy="19" r="2.5" stroke="currentColor" stroke-width="1.7"/><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4" stroke="currentColor" stroke-width="1.7"/></svg>
                  <span class="tp-btn-label">Share</span>
                </button>
                <button class="tp-icon-btn" type="button" data-tp-report title="Report a broken link" aria-label="Report a broken link">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 21V4m0 0h11l-2 4 2 4H5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
                  <span class="tp-btn-label">Report</span>
                </button>
              </div>
              <dl class="tp-facts">
                <div><dt>Category</dt><dd><a href="/category/${encodeURIComponent(tool.category || 'Other')}">${escapeHtml(tool.category || 'Other')}</a></dd></div>
                <div><dt>Free limit</dt><dd>${escapeHtml(tool.free_limit || '100% Free')}</dd></div>
                <div><dt>Login required</dt><dd>${tool.no_login ? 'No' : 'Yes'}</dd></div>
                <div><dt>Watermark</dt><dd>${tool.no_watermark ? 'None' : 'Possible'}</dd></div>
                <div><dt>Open source</dt><dd>${tool.open_source ? 'Yes' : 'No'}</dd></div>
              </dl>
            </aside>
          </section>

          <div class="tp-layout">
            <div class="tp-content">
              <section class="tp-panel">
                <div class="tp-panel-head">
                  <div>
                    <span class="tp-section-kicker">Overview</span>
                    <h2>Why ${escapeHtml(name)} is on UseKit</h2>
                  </div>
                </div>
                <p class="tp-lead">${escapeHtml(tool.description || `${name} is a browser-based tool designed to help you get work done faster without installing software.`)}</p>
                <div class="tp-highlights">${highlightsHtml}</div>
              </section>

              <section class="tp-panel">
                <div class="tp-panel-head">
                  <div>
                    <span class="tp-section-kicker">At a glance</span>
                    <h2>What you can do with ${escapeHtml(name)}</h2>
                  </div>
                </div>
                <div class="tp-usecases">${useCasesHtml}</div>
              </section>

              <section class="tp-panel tp-preview-panel">
                <div class="tp-panel-head">
                  <div>
                    <span class="tp-section-kicker">Live preview</span>
                    <h2>A look inside ${escapeHtml(name)}</h2>
                  </div>
                  <a class="tp-text-link" href="${escapeHtml(tool.url)}" target="_blank" rel="noopener noreferrer" data-tp-launch>Open live site ↗</a>
                </div>
                <div class="tp-browser">
                  <div class="tp-browser-bar">
                    <span class="tp-browser-dots" aria-hidden="true"><i></i><i></i><i></i></span>
                    <span class="tp-browser-url">${escapeHtml(domain || tool.url)}</span>
                  </div>
                  <div class="tp-browser-body">
                    <div class="tp-browser-fallback">
                      <strong>${escapeHtml(name)}</strong>
                      <span>${escapeHtml(domain || 'Visit the official site to explore the app.')}</span>
                      <a class="btn btn-dark btn-small" href="${escapeHtml(tool.url)}" target="_blank" rel="noopener noreferrer" data-tp-launch>Open ${escapeHtml(name)} ↗</a>
                    </div>
                    <img src="${escapeHtml(screenshotUrl)}" alt="Preview of ${escapeHtml(name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" id="tpPreviewImg" />
                  </div>
                </div>
              </section>

              <section class="tp-panel" id="tpFaq">
                <div class="tp-panel-head">
                  <div>
                    <span class="tp-section-kicker">FAQ</span>
                    <h2>Questions about ${escapeHtml(name)}</h2>
                  </div>
                </div>
                <div class="tp-faq-list">${faqHtml}</div>
              </section>

              <section class="tp-panel tp-reviews-panel" id="tpReviews">
                <div class="tp-panel-head">
                  <div>
                    <span class="tp-section-kicker">Community</span>
                    <h2>Ratings &amp; reviews</h2>
                  </div>
                  <div class="tp-rating-summary">
                    <strong>${r.avg.toFixed(1)}</strong>
                    <span class="tp-stars" aria-hidden="true">★★★★★</span>
                    <span class="tp-muted">${Number(r.count).toLocaleString('en-US')} ratings</span>
                  </div>
                </div>
                <div class="tp-reviews-list" id="tpReviewsList">${reviewsHtml || '<p class="tp-muted">No reviews yet. Be the first to share your experience.</p>'}</div>
                ${reviewFormHtml}
              </section>
            </div>

            <aside class="tp-sidebar">
              <section class="tp-side-card">
                <h3>Similar tools</h3>
                <div class="tp-related-list">${relatedHtml}</div>
                <a class="tp-side-link" href="/category/${encodeURIComponent(tool.category || 'Other')}">Browse all ${escapeHtml(tool.category || 'tools')} tools →</a>
              </section>

              <section class="tp-side-card">
                <h3>Creator badge</h3>
                <p class="tp-muted">Add this badge to your website to show ${escapeHtml(name)} is featured on UseKit.</p>
                <div class="tp-badge-preview"><img src="${escapeHtml(badgeUrl)}" alt="Featured on UseKit — ${escapeHtml(name)}" height="40" loading="lazy" /></div>
                <pre class="tp-embed-snippet" id="tpEmbedSnippet">${escapeHtml(embedSnippet)}</pre>
                <button class="btn btn-soft btn-small" type="button" id="tpCopyEmbed">Copy HTML badge</button>
              </section>

              <section class="tp-side-card tp-side-card-quiet">
                <h3>Know a better tool?</h3>
                <p class="tp-muted">Suggestions are reviewed by the UseKit team. Advertisers can also promote a listing.</p>
                <a class="btn btn-ghost btn-small" href="/advertise">Suggest or promote →</a>
              </section>
            </aside>
          </div>
        </div>
      </main>
    `;
    return clientToolPageChrome(mainHtml);
  }

  function clientToolNotFoundHtml(slug) {
    const readable = escapeHtml(String(slug || '').replace(/[-_]+/g, ' ').trim() || 'this tool');
    return clientToolPageChrome(`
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
    `);
  }

  function setMetaTag(attr, key, content) {
    let el = document.head.querySelector(`meta[${attr}="${key}"]`);
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute(attr, key);
      document.head.appendChild(el);
    }
    el.setAttribute('content', content || '');
  }

  function setCanonicalLink(href) {
    let el = document.head.querySelector('link[rel="canonical"]');
    if (!el) {
      el = document.createElement('link');
      el.setAttribute('rel', 'canonical');
      document.head.appendChild(el);
    }
    if (href) el.setAttribute('href', href);
    else el.removeAttribute('href');
  }

  function applyToolPageSeo(tool) {
    setMetaTag('name', 'robots', tool ? 'index,follow,max-image-preview:large' : 'noindex,follow');
    if (!tool) {
      document.title = 'Tool not found — UseKit';
      setMetaTag('name', 'description', 'The requested tool could not be found on UseKit.');
      setCanonicalLink('');
      const old = document.getElementById('tpJsonLd');
      if (old) old.remove();
      return;
    }
    const name = tool.name || 'Web tool';
    const slug = tool.slug || tool.id;
    const r = ratingForTool(tool);
    const desc = clientClip(
      tool.description || `Discover ${name} on UseKit — a curated browser tool you can open in one click.`,
      170
    );
    const tagList = (Array.isArray(tool.tags) ? tool.tags : []).filter(Boolean);
    const pricing = pricingClass(tool);
    const pageUrl = `${location.origin}/tool/${encodeURIComponent(slug)}`;
    const logo = logoCandidates(tool)[0] || `${location.origin}/icon-512.png`;
    const title = `${name} — Features, Pricing & Alternatives | UseKit`;
    const keywords = [...new Set([name, tool.category || '', ...tagList, `${name} free`, `${name} online`, `${name} alternatives`])]
      .filter(Boolean).join(', ');
    document.title = title;
    setMetaTag('name', 'description', desc);
    setMetaTag('name', 'keywords', keywords);
    setMetaTag('property', 'og:type', 'website');
    setMetaTag('property', 'og:site_name', 'UseKit');
    setMetaTag('property', 'og:title', title);
    setMetaTag('property', 'og:description', desc);
    setMetaTag('property', 'og:url', pageUrl);
    setMetaTag('property', 'og:image', logo);
    setMetaTag('name', 'twitter:card', 'summary_large_image');
    setMetaTag('name', 'twitter:title', title);
    setMetaTag('name', 'twitter:description', desc);
    setMetaTag('name', 'twitter:image', logo);
    setCanonicalLink(pageUrl);

    const faqs = clientTpFaqs(tool);
    const graph = [
      {
        '@type': 'WebApplication',
        '@id': `${pageUrl}#app`,
        name,
        url: tool.url,
        description: tool.description || desc,
        applicationCategory: tool.category || 'WebApplication',
        operatingSystem: 'Web',
        browserRequirements: 'Requires JavaScript. Works in modern browsers.',
        image: logo,
        featureList: tagList.length ? tagList : undefined,
        aggregateRating: {
          '@type': 'AggregateRating',
          ratingValue: Number(r.avg.toFixed(1)),
          ratingCount: Number(r.count),
          bestRating: 5,
          worstRating: 1
        },
        offers: { '@type': 'Offer', price: pricing === 'free' ? '0' : undefined, priceCurrency: 'USD', availability: 'https://schema.org/InStock' },
        publisher: { '@type': 'Organization', name: 'UseKit', url: `${location.origin}/` }
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${location.origin}/` },
          { '@type': 'ListItem', position: 2, name: tool.category || 'Directory', item: `${location.origin}/category/${encodeURIComponent(tool.category || 'Other')}` },
          { '@type': 'ListItem', position: 3, name, item: pageUrl }
        ]
      },
      {
        '@type': 'FAQPage',
        mainEntity: faqs.map(f => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: f.a }
        }))
      }
    ];
    let ld = document.getElementById('tpJsonLd');
    if (!ld) {
      ld = document.createElement('script');
      ld.type = 'application/ld+json';
      ld.id = 'tpJsonLd';
      document.head.appendChild(ld);
    }
    ld.textContent = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
  }

  function bindClientToolNav(root = document) {
    const toggle = root.querySelector('#tpMobileNavToggle');
    const nav = root.querySelector('#tpMainNav');
    if (toggle && nav) toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    });
  }

  function bindToolPageScrollSpy(root = document) {
    const links = Array.from(root.querySelectorAll('[data-tp-jump]'));
    const sections = links
      .map(a => root.querySelector('#' + a.getAttribute('data-tp-jump')))
      .filter(Boolean);
    if (!links.length || !sections.length) return;
    let ticking = false;
    const update = () => {
      ticking = false;
      let current = sections[0];
      sections.forEach((section) => {
        if (section.getBoundingClientRect().top - 150 <= 0) current = section;
      });
      links.forEach(a => a.classList.toggle('is-active', a.getAttribute('data-tp-jump') === current.id));
    };
    const queue = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(update);
    };
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue, { passive: true });
    update();
  }

  function bindClientToolPage(tool) {
    const root = $('toolPageRoot');
    if (!root) return;
    // The cross-origin SSR fetch may not carry the API session cookie, so the
    // server can render a sign-in prompt even when this browser is logged in.
    // Swap in the review form locally in that case.
    if (state.user && !root.querySelector('#tpReviewForm')) {
      const signin = root.querySelector('.tp-review-signin');
      if (signin) {
        signin.outerHTML = `
          <form class="tp-review-form" id="tpReviewForm" novalidate>
            <h3>Share your experience with ${escapeHtml(tool.name || 'this tool')}</h3>
            <div class="tp-star-picker" id="tpStarPicker" role="radiogroup" aria-label="Choose rating">
              ${[1, 2, 3, 4, 5].map(n => `<button type="button" class="tp-star-pick active" data-star="${n}" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`).join('')}
            </div>
            <input type="hidden" name="rating" id="tpReviewRating" value="5" />
            <div class="tp-review-form-row">
              <textarea class="tp-textarea" id="tpReviewComment" rows="2" maxlength="1000" placeholder="What did you like? How did it help your workflow?" required></textarea>
              <button class="btn btn-dark" id="tpReviewSubmit" type="submit">Post review</button>
            </div>
            <p class="tp-form-note" id="tpReviewFeedback" aria-live="polite"></p>
          </form>`;
      }
    }
    bindClientToolNav(root);
    bindToolPageScrollSpy(root);
    attachLogoFallbacks(root);
    const pageUrl = `${location.origin}/tool/${encodeURIComponent(tool.slug || tool.id)}`;

    qsa('[data-tp-launch]', root).forEach(el => el.addEventListener('click', () => {
      trackLaunch(tool.id);
      addRecent(tool.id);
    }));

    const copyBtn = root.querySelector('[data-tp-copy]');
    if (copyBtn) copyBtn.addEventListener('click', async () => {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(pageUrl);
        else window.prompt('Copy link:', pageUrl);
        const label = copyBtn.querySelector('.tp-btn-label');
        if (label) {
          const old = label.textContent;
          label.textContent = 'Copied';
          setTimeout(() => { label.textContent = old; }, 1600);
        }
      } catch { window.prompt('Copy link:', pageUrl); }
    });

    const shareBtn = root.querySelector('[data-tp-share]');
    if (shareBtn) shareBtn.addEventListener('click', async () => {
      const shareData = { title: document.title, text: (tool.description || '').slice(0, 180), url: pageUrl };
      if (navigator.share) { try { await navigator.share(shareData); } catch { /* cancelled */ } return; }
      try {
        await navigator.clipboard.writeText(pageUrl);
        const label = shareBtn.querySelector('.tp-btn-label');
        if (label) {
          const old = label.textContent;
          label.textContent = 'Copied';
          setTimeout(() => { label.textContent = old; }, 1600);
        }
        showToast('Link copied — ready to share.', 'success');
      } catch { window.prompt('Copy link:', pageUrl); }
    });

    const reportBtn = root.querySelector('[data-tp-report]');
    if (reportBtn) reportBtn.addEventListener('click', () => reportTool(tool.id));

    const embedBtn = root.querySelector('#tpCopyEmbed');
    const embedPre = root.querySelector('#tpEmbedSnippet');
    if (embedPre && tool.name) embedPre.textContent = embedSnippet(tool);
    if (embedBtn && embedPre) embedBtn.addEventListener('click', async () => {
      const text = embedPre.textContent || '';
      try {
        await navigator.clipboard.writeText(text);
        embedBtn.textContent = 'Copied ✓';
        setTimeout(() => { embedBtn.textContent = 'Copy HTML badge'; }, 1800);
      } catch { window.prompt('Copy badge HTML:', text); }
    });

    const previewImg = root.querySelector('#tpPreviewImg');
    if (previewImg) {
      previewImg.addEventListener('error', () => { previewImg.style.display = 'none'; });
      previewImg.addEventListener('load', () => { if (!previewImg.naturalWidth) previewImg.style.display = 'none'; });
    }

    qsa('[data-tp-helpful]', root).forEach(btn => btn.addEventListener('click', async () => {
      const id = btn.dataset.tpHelpful;
      if (!id) return;
      if (!state.user) { openAuthModal('login'); return; }
      btn.disabled = true;
      try {
        const data = await api(`/api/reviews/${encodeURIComponent(id)}/helpful`, { method: 'POST', body: {} });
        const span = btn.querySelector('span');
        if (span) span.textContent = String(data.helpful_count != null ? data.helpful_count : Number(span.textContent || 0) + 1);
        btn.classList.add('is-voted');
      } catch (err) {
        showToast(err.message || 'Could not record your vote.', 'error');
      } finally { btn.disabled = false; }
    }));

    const picker = root.querySelector('#tpStarPicker');
    const ratingInput = root.querySelector('#tpReviewRating');
    if (picker && ratingInput) {
      const stars = Array.from(picker.querySelectorAll('.tp-star-pick'));
      const paint = (val) => stars.forEach(s => s.classList.toggle('active', Number(s.dataset.star) <= val));
      paint(Number(ratingInput.value || 5));
      stars.forEach(s => {
        s.addEventListener('click', () => { ratingInput.value = s.dataset.star; paint(Number(ratingInput.value)); });
        s.addEventListener('mouseenter', () => paint(Number(s.dataset.star)));
      });
      picker.addEventListener('mouseleave', () => paint(Number(ratingInput.value || 5)));
    }

    const form = root.querySelector('#tpReviewForm');
    if (form) form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const feedback = root.querySelector('#tpReviewFeedback');
      const submitBtn = root.querySelector('#tpReviewSubmit');
      const commentEl = root.querySelector('#tpReviewComment');
      const rating = Number(ratingInput ? ratingInput.value : 0);
      const comment = commentEl ? commentEl.value.trim() : '';
      if (!rating || rating < 1 || rating > 5) { if (feedback) feedback.textContent = 'Please choose a rating.'; return; }
      if (comment.length < 5) { if (feedback) feedback.textContent = 'Please write a short comment (at least 5 characters).'; return; }
      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Posting…'; }
      try {
        await api(`/api/tools/${encodeURIComponent(tool.id)}/reviews`, { method: 'POST', body: { rating, comment } });
        showToast('Review posted — thank you!', 'success');
        window.setTimeout(() => window.location.reload(), 350);
      } catch (err) {
        if (feedback) feedback.textContent = err.message || 'Could not post review.';
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Post review'; }
      }
    });

    const signin = root.querySelector('[data-tp-signin]');
    if (signin) signin.addEventListener('click', (e) => {
      if ($('authModal')) { e.preventDefault(); openAuthModal('login'); }
    });
    root.dataset.toolBound = '1';
  }

  async function loadToolReviewsForClient(tool) {
    if (!tool || !tool.id) return [];
    try {
      const data = await api(`/api/tools/${encodeURIComponent(tool.id)}/reviews`, { method: 'GET', headers: {} });
      tool._realReviews = Array.isArray(data.reviews) ? data.reviews : [];
    } catch {
      tool._realReviews = Array.isArray(tool._realReviews) ? tool._realReviews : [];
    }
    return tool._realReviews;
  }

  function renderToolPageIntoRoot(tool, opts = {}) {
    const root = $('toolPageRoot');
    if (!root) return;
    const related = clientRelatedTools(tool, 4);
    root.innerHTML = clientToolPageHtml(tool, related);
    root.hidden = false;
    document.body.classList.add('tool-view', 'tp-body');
    document.documentElement.classList.add('tool-route');
    applyToolPageSeo(tool);
    bindClientToolPage(tool);
    if (!opts.keepScroll) window.scrollTo(0, 0);
  }

  function renderToolPageNotFound(slug) {
    const root = $('toolPageRoot');
    if (!root) return;
    root.innerHTML = clientToolNotFoundHtml(slug);
    root.hidden = false;
    document.body.classList.add('tool-view', 'tp-body');
    document.documentElement.classList.add('tool-route');
    applyToolPageSeo(null);
    bindClientToolNav(root);
  }

  async function fetchServerToolPageHtml(slug) {
    const base = apiBase();
    if (!base) return '';
    try {
      const res = await fetch(`${base}/tool/${encodeURIComponent(slug)}`, {
        headers: { Accept: 'text/html' },
        credentials: 'include'
      });
      if (!res.ok) return '';
      const type = res.headers.get('content-type') || '';
      if (!/text\/html/i.test(type)) return '';
      return await res.text();
    } catch { return ''; }
  }

  function syncToolPageHead(doc, tool) {
    const pageUrl = `${location.origin}/tool/${encodeURIComponent(tool.slug || tool.id)}`;
    document.title = doc.title || document.title;
    document.head.querySelectorAll('meta[name="description"], meta[name="keywords"], meta[name="robots"], link[rel="canonical"], meta[property^="og:"], meta[name^="twitter:"]').forEach(el => el.remove());
    ['meta[name="description"]', 'meta[name="keywords"]', 'meta[name="robots"]', 'meta[property^="og:"]', 'meta[name^="twitter:"]']
      .forEach(sel => doc.head.querySelectorAll(sel).forEach(el => document.head.appendChild(el.cloneNode(true))));
    const canonical = doc.head.querySelector('link[rel="canonical"]');
    if (canonical) {
      const link = document.createElement('link');
      link.rel = 'canonical';
      link.href = pageUrl;
      document.head.appendChild(link);
    }
    const ogUrl = document.head.querySelector('meta[property="og:url"]');
    if (ogUrl) ogUrl.setAttribute('content', pageUrl);
    const oldLd = document.getElementById('tpJsonLd');
    if (oldLd) oldLd.remove();
    const ld = doc.querySelector('script[type="application/ld+json"]');
    if (ld) {
      let text = ld.textContent || '';
      try { const apiOrigin = new URL(apiBase()).origin; text = text.split(apiOrigin).join(location.origin); } catch { /* no api base */ }
      const copy = document.createElement('script');
      copy.type = 'application/ld+json';
      copy.id = 'tpJsonLd';
      copy.textContent = text;
      document.head.appendChild(copy);
    }
  }

  function mountServerToolPage(html, knownTool) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const main = doc.querySelector('.tp-main');
    if (!main) return false;
    const root = $('toolPageRoot');
    if (!root) return false;
    const body = doc.body.cloneNode(true);
    body.querySelectorAll('script, noscript').forEach(n => n.remove());
    body.querySelectorAll('img[data-tp-logo-candidates]').forEach(img => {
      img.setAttribute('data-logo-candidates', img.getAttribute('data-tp-logo-candidates') || '');
      img.removeAttribute('data-tp-logo-candidates');
    });
    const idMap = { siteHeader: 'tpSiteHeader', mobileNavToggle: 'tpMobileNavToggle', mainNav: 'tpMainNav' };
    Object.entries(idMap).forEach(([from, to]) => {
      const el = body.querySelector('#' + from);
      if (el) el.id = to;
      body.querySelectorAll(`[aria-controls="${from}"]`).forEach(n => n.setAttribute('aria-controls', to));
      body.querySelectorAll(`[href="#${from}"]`).forEach(n => n.setAttribute('href', '#' + to));
    });
    const tool = knownTool || {
      id: body.getAttribute('data-tool-id') || '',
      slug: body.getAttribute('data-tool-slug') || '',
      name: (main.querySelector('h1') || {}).textContent || 'Web tool',
      url: '',
      category: ''
    };
    if (!tool.id) return false;
    root.innerHTML = body.innerHTML;
    root.hidden = false;
    document.body.classList.add('tool-view', 'tp-body');
    document.documentElement.classList.add('tool-route');
    syncToolPageHead(doc, tool);
    bindClientToolPage(tool);
    window.scrollTo(0, 0);
    return true;
  }

  async function renderToolRoutePage(rawSlug) {
    const slug = String(rawSlug || '').trim();
    if (!slug) { renderToolPageNotFound(slug); return; }
    let tool = [...(state.officialTools || []), ...state.tools]
      .find(t => t && (t.slug === slug || t.id === slug));
    const serverHtml = await fetchServerToolPageHtml(slug);
    if (serverHtml && mountServerToolPage(serverHtml, tool)) return;
    if (!tool) {
      try {
        const data = await api(`/api/tools/slug/${encodeURIComponent(slug)}`, { method: 'GET', headers: {} });
        if (data && data.tool) tool = normalizeTool(data.tool);
      } catch { /* missing or offline */ }
    }
    if (!tool) {
      renderToolPageNotFound(slug);
      return;
    }
    await loadToolReviewsForClient(tool);
    renderToolPageIntoRoot(tool);
  }

  function navigateToTool(idOrSlug) {
    if (!idOrSlug) return;
    const key = String(idOrSlug);
    const all = [...(state.officialTools || []), ...state.tools];
    const tool = all.find(t => t && (t.id === key || t.slug === key));
    const slug = tool ? (tool.slug || tool.id) : key;
    window.location.href = `/tool/${encodeURIComponent(slug)}`;
  }


  async function init() {
    // Drop server-rendered seed cards immediately: the client render replaces
    // them with fully interactive cards. The SSR markup stays in the HTML that
    // crawlers receive, so Google still sees every tool, count, and schema.
    const ssrGrid = $('toolsGrid');
    if (ssrGrid && ssrGrid.querySelector('.ssr-tool-card')) ssrGrid.innerHTML = '';

    setFooterYear();
    initHeader();
    initControls();
    initToolsSyncControls();
    initModals();
    bindQuickUtilities();
    bindGrowthFeatures();
    initDropRouter();
    initRoleModes();
    initPWA();
    loadRecent();

    const toolkitMatch = location.pathname.match(/^\/u\/([^/]+)\/?$/i);
    const toolkitUsername = toolkitMatch ? decodeURIComponent(toolkitMatch[1]) : '';
    if (toolkitUsername) document.body.classList.add('toolkit-view');

    // On a static frontend (API hosted elsewhere) the clean /my-tools route
    // does not exist, so use the query-based fallback that index.html handles.
    const navMyTools = $('navMyTools');
    if (navMyTools && apiBase()) navMyTools.setAttribute('href', '/?view=my-tools');
    const officialViewAll = $('officialViewAll');
    if (officialViewAll && apiBase()) officialViewAll.setAttribute('href', '/?view=my-tools');

    // Clean path routes rendered by the server (SSR) and hydrated here.
    const cleanPath = location.pathname.replace(/\/+$/, '') || '/';
    const queryView = new URLSearchParams(location.search).get('view');
    if (cleanPath === '/my-tools' || queryView === 'my-tools') {
      document.body.classList.add('my-tools-page');
      state.quick = 'my_tools';
    }
    const tagPathMatch = cleanPath.match(/^\/tag\/([^/]+)$/i);
    if (tagPathMatch) state.tag = decodeURIComponent(tagPathMatch[1]);
    const catPathMatch = cleanPath.match(/^\/category\/([^/]+)$/i);
    if (catPathMatch) state.category = decodeURIComponent(catPathMatch[1]);

    // Static-host clean routes: /trending, /best/:topic, /compare/:pair and
    // /tool/:slug all land on index.html, so map them onto the storefront UI.
    if (cleanPath === '/trending') {
      state.sort = 'upvotes';
    }
    const bestMatch = cleanPath.match(/^\/best\/([^/]+)$/i);
    if (bestMatch) {
      const topic = decodeURIComponent(bestMatch[1]).toLowerCase();
      const categoryByTopic = {
        'pdf-tools': 'PDF', 'ai-tools': 'AI', 'developer-tools': 'Development',
        'image-tools': 'Images', 'video-tools': 'Video', 'writing-tools': 'Writing'
      };
      if (categoryByTopic[topic]) state.category = categoryByTopic[topic];
      else if (topic === 'no-signup-tools') state.quick = 'no_login';
      else if (topic === 'free-tools') state.quick = 'free';
      else if (topic === 'my-tools') state.quick = 'my_tools';
    }
    const toolPathMatch = cleanPath.match(/^\/tool\/([^/]+)$/i);
    if (toolPathMatch) state.pendingToolSlug = decodeURIComponent(toolPathMatch[1]);
    if (state.pendingToolSlug) {
      const toolRoot = $('toolPageRoot');
      if (toolRoot) {
        toolRoot.innerHTML = `
          <div class="container tp-loading" aria-busy="true" aria-label="Loading tool">
            <div class="tp-skeleton tp-skeleton-hero"></div>
            <div class="tp-skeleton-row">
              <div class="tp-skeleton tp-skeleton-panel"></div>
              <div class="tp-skeleton tp-skeleton-side"></div>
            </div>
          </div>`;
        toolRoot.hidden = false;
        document.body.classList.add('tool-view', 'tp-body');
      }
    }
    const comparePathMatch = cleanPath.match(/^\/compare\/([^/]+)$/i);
    if (comparePathMatch) state.pendingComparePair = decodeURIComponent(comparePathMatch[1]);

    const savedView = readStore(VIEW_KEY, 'tf_view_mode');
    if (savedView === 'list' || savedView === 'grid') setView(savedView);

    loadUrlState();
    loadGuestPins();

    // Paint saved/bundled tools immediately, then sync live data in parallel.
    hydrateToolsFromCache();
    updateSyncUI();
    const toolsPromise = loadTools({ background: true, notify: false });
    const stacksPromise = loadStacks();
    const officialPromise = loadOfficialTools();
    const promptsPromise = loadPrompts();

    await loadMe();
    loadUpvotes();

    await toolsPromise;
    await stacksPromise;
    await officialPromise;
    await promptsPromise;

    if ($('searchInput')) $('searchInput').value = state.search;
    if ($('sortSelect')) $('sortSelect').value = state.sort;
    applyFilters();
    renderAll();
    if (state.pendingToolSlug) {
      const slug = state.pendingToolSlug;
      state.pendingToolSlug = '';
      await renderToolRoutePage(slug);
    }
    const authParam = new URLSearchParams(location.search).get('auth');
    if (authParam === 'login' || authParam === 'signup') openAuthModal(authParam);
    if (state.pendingComparePair) {
      const pair = state.pendingComparePair;
      state.pendingComparePair = '';
      const idx = pair.toLowerCase().indexOf('-vs-');
      if (idx > 0) {
        const a = state.tools.find(t => t.slug === pair.slice(0, idx));
        const b = state.tools.find(t => t.slug === pair.slice(idx + 4));
        if (a && b) {
          state.compareIds = new Set([a.id, b.id]);
          renderCompareBar();
          openCompareModal();
        }
      }
    }
    if (toolkitUsername) await loadPublicToolkit(toolkitUsername);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
