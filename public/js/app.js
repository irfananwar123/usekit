/**
 * app.js - UseKit storefront
 * Handles: data loading, auth, rendering, search/filter/sort, pins, reviews,
 * modal, auto-scroll tour, FPS badge, spotlight/tilt, and submit flow.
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
    quick: '', // 'top' | 'new' | 'pinned' | ''
    visibleCount: (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ? 8 : 12,
    activeToolId: null,
    activeToolReviews: [],
    // auto scroll
    tour: { running: false, paused: false, speedIndex: 0, raf: 0, lastTs: 0, lastUserWheel: 0 },
    // fps
    fps: { raf: 0, frames: 0, last: 0, value: 0 },
  };

  const TOUR_SPEEDS = [0.55, 1.0, 1.7]; // px per ms (scaled by delta)
  // Render fewer cards initially for smoother first paint on low-end devices
  const INITIAL_VISIBLE = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ? 8 : 12;
  const TOUR_LABELS = ['1X', '2X', '3X'];
  const RECENT_KEY = 'tf_recent_tools';
  const PINS_KEY = 'tf_guest_pins';
  const VIEW_KEY = 'tf_view_mode';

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

  function domainFromUrl(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
  }

  function logoCandidates(tool) {
    const d = domainFromUrl(tool.url);
    const list = [];
    if (tool.logo) list.push(tool.logo);
    if (d) {
      list.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(d)}&sz=128`);
      list.push(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(d)}.ico`);
      list.push(`https://${d}/favicon.ico`);
    }
    return [...new Set(list.filter(Boolean))];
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

      const tryNext = () => {
        let candidates = [];
        try { candidates = JSON.parse(decodeURIComponent(img.dataset.logoCandidates || '%5B%5D')); } catch { candidates = []; }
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
        // Reject tiny generic globe icons from some providers
        if (img.naturalWidth > 0 && img.naturalWidth <= 16) {
          tryNext();
        }
      });
    });
  }

  function formatNumber(n) {
    const num = Number(n || 0);
    return num.toLocaleString('en-US');
  }

  function ratingForTool(tool) {
    const baseline = window.TFReviews.getBaselineForTool(tool);
    const real = tool._realReviews || [];
    if (!real.length) {
      return { avg: baseline.ratingAvg, count: baseline.ratingCount, histogram: baseline.histogram, reviews: baseline.reviews, source: 'baseline' };
    }
    const realSum = real.reduce((s, r) => s + Number(r.rating || 0), 0);
    // Blend: baseline weight + real reviews
    const totalCount = baseline.ratingCount + real.length;
    const blendedAvg = ((baseline.ratingAvg * baseline.ratingCount) + realSum) / totalCount;
    // histogram: start from baseline and add real
    const hist = { ...baseline.histogram };
    real.forEach(r => { const k = clamp(Number(r.rating || 5), 1, 5); hist[k] = (hist[k] || 0) + 1; });
    const mergedReviews = real.map(r => ({ ...r, verified: true })).concat(baseline.reviews);
    return { avg: Math.round(blendedAvg * 10) / 10, count: totalCount, histogram: hist, reviews: mergedReviews, source: 'mixed' };
  }

  function showToast(message, type = '') {
    const wrap = $('toastWrap');
    const el = document.createElement('div');
    el.className = `toast ${type}`.trim();
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => { el.remove(); }, 3000);
  }

  function api(path, options = {}) {
    const opts = { headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', ...options };
    if (opts.body && typeof opts.body !== 'string') opts.body = JSON.stringify(opts.body);
    return fetch(path, opts).then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data.error || 'Request failed');
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    });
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
        <button class="btn btn-ghost btn-small" id="btnSignIn">Sign In</button>
        <button class="btn btn-primary btn-small" id="btnJoin">Join</button>
      `;
      $('btnSignIn').addEventListener('click', () => openAuthModal('login'));
      $('btnJoin').addEventListener('click', () => openAuthModal('register'));
      if (footerAdmin) footerAdmin.style.display = 'none';
      return;
    }

    const initial = (state.user.name || state.user.email || 'U').trim().charAt(0).toUpperCase();
    const adminLink = state.user.role === 'admin'
      ? `<a class="admin-link-pill" href="/admin">Admin Panel</a>`
      : '';
    slot.innerHTML = `
      ${adminLink}
      <div class="user-badge" title="${escapeHtml(state.user.email)}">
        <span class="user-avatar">${escapeHtml(initial)}</span>
        <span class="user-name">${escapeHtml(state.user.name || 'User')}</span>
      </div>
      <button class="btn btn-ghost btn-small" id="btnLogout">Log out</button>
    `;
    $('btnLogout').addEventListener('click', handleLogout);
    if (footerAdmin) footerAdmin.style.display = state.user.role === 'admin' ? 'block' : 'none';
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
    if (!$('appModal').classList.contains('open')) document.body.classList.remove('modal-open');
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
      ? 'Sign in to sync your pins, post reviews, and submit tools.'
      : 'Join UseKit to save favorites, review tools, and submit new gems.';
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
      btn.textContent = 'Sign in';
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
      // migrate guest pins to server
      await migrateGuestPins();
      renderAuthSlot();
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
    try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch {}
    state.user = null;
    // fall back to guest pins
    loadGuestPins();
    renderAuthSlot();
    renderTools();
    renderTopApps();
    showToast('Signed out.');
  }

  function loadGuestPins() {
    try {
      const raw = localStorage.getItem(PINS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      state.pins = new Set(Array.isArray(arr) ? arr : []);
    } catch { state.pins = new Set(); }
  }
  function saveGuestPins() {
    try { localStorage.setItem(PINS_KEY, JSON.stringify([...state.pins])); } catch {}
  }
  async function migrateGuestPins() {
    const guest = [...state.pins];
    if (!guest.length || !state.user) return;
    for (const toolId of guest) {
      try { await api(`/api/pins/${encodeURIComponent(toolId)}`, { method: 'POST', body: {} }); } catch {}
    }
  }
  async function syncPinsFromServer(force = false) {
    if (!state.user) { loadGuestPins(); return; }
    try {
      const data = await api('/api/pins', { method: 'GET', headers: {} });
      state.pins = new Set(data.pins || []);
    } catch {
      if (!force) loadGuestPins();
    }
  }

  async function togglePin(toolId) {
    if (state.user) {
      try {
        const data = await api(`/api/pins/${encodeURIComponent(toolId)}`, { method: 'POST', body: {} });
        state.pins = new Set(data.pins || []);
        renderTools();
        renderTopApps();
        if (state.activeToolId === toolId) renderAppModal(toolId);
        showToast(data.pinned ? 'Pinned to your favorites.' : 'Removed from pins.');
      } catch (err) {
        showToast(err.message || 'Could not update pin.', 'error');
      }
    } else {
      if (state.pins.has(toolId)) state.pins.delete(toolId); else state.pins.add(toolId);
      saveGuestPins();
      renderTools();
      renderTopApps();
      if (state.activeToolId === toolId) renderAppModal(toolId);
    }
  }
  // ----------------------------- Data loading -----------------------------
  async function loadTools() {
    const data = await api('/api/tools', { method: 'GET', headers: {} });
    state.tools = (data.tools || []).map(normalizeTool);
    // Derive categories/tags/stats
    buildDerived();
    applyFilters();
    renderAll();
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
      created_at: t.created_at || null,
      _realReviews: null
    };
  }

  function buildDerived() {
    // nothing to store globally besides reading from tools; categories computed on render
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
    if (featured.length) return featured.sort((a,b) => (b.trending_score - a.trending_score) || (b.clicks - a.clicks))[0];
    return state.tools.slice().sort((a,b) => (b.trending_score - a.trending_score) || (b.clicks - a.clicks))[0] || null;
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
    }
    if (q) {
      list = list.filter(t => {
        const hay = [t.name, t.description, t.category, ...(t.tags || []), domainFromUrl(t.url)].join(' ').toLowerCase();
        return hay.includes(q);
      });
    }

    list.sort((a, b) => sortComparator(a, b, state.sort));
    state.filtered = list;
  }

  function sortComparator(a, b, sort) {
    const ra = ratingForTool(a).avg;
    const rb = ratingForTool(b).avg;
    switch (sort) {
      case 'top':
        return (b.clicks - a.clicks) || (b.trending_score - a.trending_score) || (rb - ra);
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

  function setCategory(cat) {
    state.category = cat;
    state.visibleCount = (typeof INITIAL_VISIBLE !== 'undefined' ? INITIAL_VISIBLE : 12);
    applyFilters();
    renderCategoryPills();
    renderActiveFilters();
    renderTools();
    syncUrlState();
  }

  function setTag(tag) {
    state.tag = (state.tag === tag) ? '' : tag;
    state.visibleCount = (typeof INITIAL_VISIBLE !== 'undefined' ? INITIAL_VISIBLE : 12);
    applyFilters();
    renderTagBar();
    renderActiveFilters();
    renderTools();
    syncUrlState();
  }

  function setQuick(quick) {
    state.quick = state.quick === quick ? '' : quick;
    // quick affects sort hint
    if (state.quick === 'top') state.sort = 'top';
    if (state.quick === 'new') state.sort = 'new';
    if (state.quick === '') {
      // leave sort as is
    }
    const sortSel = $('sortSelect');
    if (sortSel) sortSel.value = state.sort;
    state.visibleCount = (typeof INITIAL_VISIBLE !== 'undefined' ? INITIAL_VISIBLE : 12);
    applyFilters();
    renderQuickFilters();
    renderActiveFilters();
    renderTools();
    syncUrlState();
  }

  function setSort(sort) {
    state.sort = sort;
    // keep quick in sync
    if (sort === 'top') state.quick = state.quick === 'pinned' ? 'pinned' : (state.quick === 'new' ? '' : state.quick);
    if (sort === 'new') state.quick = state.quick === 'pinned' ? 'pinned' : (state.quick === 'top' ? '' : state.quick);
    applyFilters();
    renderQuickFilters();
    renderTools();
    syncUrlState();
  }

  function setSearch(value) {
    state.search = value;
    state.visibleCount = (typeof INITIAL_VISIBLE !== 'undefined' ? INITIAL_VISIBLE : 12);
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
    state.sort = 'featured';
    state.visibleCount = (typeof INITIAL_VISIBLE !== 'undefined' ? INITIAL_VISIBLE : 12);
    $('searchInput').value = '';
    $('sortSelect').value = 'featured';
    applyFilters();
    renderCategoryPills();
    renderTagBar();
    renderQuickFilters();
    renderActiveFilters();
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
    renderFeatured();
    renderTopApps();
    renderTools();
    renderRecent();
    // apply initial control values
    $('searchInput').value = state.search;
    $('sortSelect').value = state.sort;
  }

  function renderStats() {
    const toolsCount = state.tools.length;
    const cats = new Set(state.tools.map(t => t.category)).size;
    const users = 10420; // live-feel baseline; could be enhanced with real count
    animateCounter($('metricUsers'), users, 1400);
    animateCounter($('metricTools'), toolsCount, 1000);
    animateCounter($('metricCategories'), cats, 900);
    $('heroActiveUsers').textContent = formatNumber(users) + '+';
    // ring: 25% growth => 75% filled
    const ring = $('growthRing');
    if (ring) {
      const circumference = 2 * Math.PI * 52;
      const target = circumference * (1 - 0.75);
      requestAnimationFrame(() => { ring.style.strokeDashoffset = String(target); });
    }
  }

  function animateCounter(el, target, duration) {
    if (!el) return;
    const start = 0;
    const t0 = performance.now();
    function tick(now) {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const val = Math.round(start + (target - start) * eased);
      el.textContent = formatNumber(val);
      if (p < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  function renderFeatured() {
    const tool = featuredTool();
    const wrap = $('featuredInner');
    if (!tool) {
      wrap.innerHTML = '<p class="muted">No featured tool yet.</p>';
      return;
    }
    const r = ratingForTool(tool);
    const logo = logoCandidates(tool)[0] || '';
    const letter = escapeHtml((tool.name || '?').charAt(0).toUpperCase());
    const domain = domainFromUrl(tool.url);
    wrap.innerHTML = `
      <div class="featured-tool">
        <div class="featured-tool-visual">
          ${logo
            ? `<img src="${escapeHtml(logo)}" alt="${escapeHtml(tool.name)} logo" class="featured-tool-logo" data-logo-candidates="${encodeURIComponent(JSON.stringify(logoCandidates(tool).slice(1)))}" data-logo-index="0" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
            : ''}
          <div class="featured-tool-logo-fallback" style="${logo ? 'display:none' : 'display:flex'}">${letter}</div>
        </div>
        <div class="featured-tool-info">
          <div class="featured-tool-category"><span class="dot"></span><span>${escapeHtml(tool.category)}</span></div>
          <h3 class="featured-tool-name">${escapeHtml(tool.name)}</h3>
          <p class="featured-tool-desc">${escapeHtml(tool.description)}</p>
          <div class="featured-tool-actions">
            <button class="btn btn-primary btn-small" data-open-tool="${escapeHtml(tool.id)}">Open Tool</button>
            <div class="featured-rating" title="${r.avg} out of 5">
              <span class="stars" aria-hidden="true">${renderStars(r.avg)}</span>
              <span>${r.avg.toFixed(1)}</span>
              <span class="rating-count">(${formatNumber(r.count)})</span>
            </div>
          </div>
        </div>
      </div>
    `;
    attachLogoFallbacks(wrap);
    // also handle fallback for the featured image element which uses different class
    const featImg = wrap.querySelector('img.featured-tool-logo');
    if (featImg && featImg.dataset.fallbackBound !== '1') {
      featImg.dataset.fallbackBound = '1';
      const fb = wrap.querySelector('.featured-tool-logo-fallback');
      const tryNext = () => {
        let candidates = [];
        try { candidates = JSON.parse(decodeURIComponent(featImg.dataset.logoCandidates || '%5B%5D')); } catch { candidates = []; }
        const idx = Number(featImg.dataset.logoIndex || '0');
        if (idx < candidates.length) { featImg.dataset.logoIndex = String(idx + 1); featImg.src = candidates[idx]; }
        else { featImg.style.display = 'none'; if (fb) fb.style.display = 'flex'; }
      };
      featImg.addEventListener('error', tryNext);
      featImg.addEventListener('load', () => { if (featImg.naturalWidth > 0 && featImg.naturalWidth <= 16) tryNext(); });
    }
    wrap.querySelectorAll('[data-open-tool]').forEach(btn => {
      btn.addEventListener('click', () => openAppModal(tool.id));
    });
  }

  function renderStars(avg) {
    const full = Math.floor(avg);
    const half = (avg - full) >= 0.4 && full < 5;
    let out = '';
    for (let i = 0; i < 5; i++) {
      if (i < full) out += 'â˜…';
      else if (i === full && half) out += 'â˜…'; // simple: round visually
      else out += 'â˜†';
    }
    return out;
  }

  function renderCategoryPills() {
    const wrap = $('categoryPills');
    const cats = getCategories();
    const allActive = state.category === 'All';
    const pills = [`<button class="category-pill ${allActive ? 'active' : ''}" data-cat="All">All <span class="count">${state.tools.length}</span></button>`];
    for (const [name, count] of cats) {
      const active = state.category === name;
      pills.push(`<button class="category-pill ${active ? 'active' : ''}" data-cat="${escapeHtml(name)}">${escapeHtml(name)} <span class="count">${count}</span></button>`);
    }
    wrap.innerHTML = pills.join('');
    qsa('[data-cat]', wrap).forEach(btn => btn.addEventListener('click', () => setCategory(btn.dataset.cat)));
  }

  function renderTagBar() {
    const wrap = $('tagBar');
    const tags = getTopTags(12);
    wrap.innerHTML = tags.map(tag => `
      <button class="tag-chip ${state.tag.toLowerCase() === tag.toLowerCase() ? 'active' : ''}" data-tag="${escapeHtml(tag)}">#${escapeHtml(tag)}</button>
    `).join('');
    qsa('[data-tag]', wrap).forEach(btn => btn.addEventListener('click', () => setTag(btn.dataset.tag)));
  }

  function renderQuickFilters() {
    $('filterTop').classList.toggle('active', state.quick === 'top' || state.sort === 'top');
    $('filterNew').classList.toggle('active', state.quick === 'new' || state.sort === 'new');
    $('filterPinned').classList.toggle('active', state.quick === 'pinned');
  }

  function renderActiveFilters() {
    const wrap = $('activeFilters');
    const chips = [];
    if (state.category && state.category !== 'All') {
      chips.push(`<span class="active-filter-chip">Category: ${escapeHtml(state.category)} <button data-clear="category" aria-label="Clear category">Ã—</button></span>`);
    }
    if (state.tag) {
      chips.push(`<span class="active-filter-chip">Tag: #${escapeHtml(state.tag)} <button data-clear="tag" aria-label="Clear tag">Ã—</button></span>`);
    }
    if (state.search) {
      chips.push(`<span class="active-filter-chip">Search: ${escapeHtml(state.search)} <button data-clear="search" aria-label="Clear search">Ã—</button></span>`);
    }
    if (state.quick) {
      const label = state.quick === 'pinned' ? 'Pinned' : state.quick === 'new' ? 'New Apps' : 'Top Apps';
      chips.push(`<span class="active-filter-chip">${label} <button data-clear="quick" aria-label="Clear filter">Ã—</button></span>`);
    }
    wrap.innerHTML = chips.join('');
    qsa('[data-clear]', wrap).forEach(btn => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.clear;
        if (k === 'category') state.category = 'All';
        if (k === 'tag') state.tag = '';
        if (k === 'search') { state.search = ''; $('searchInput').value = ''; }
        if (k === 'quick') { state.quick = ''; }
        state.visibleCount = (typeof INITIAL_VISIBLE !== 'undefined' ? INITIAL_VISIBLE : 12);
        applyFilters();
        renderAll();
        syncUrlState();
      });
    });
  }

  function renderTopApps() {
    const rail = $('topAppsRail');
    // Top by clicks + trending, include new ones too
    const top = state.tools.slice()
      .sort((a,b) => (b.clicks - a.clicks) || (b.trending_score - a.trending_score))
      .slice(0, 8);
    rail.innerHTML = top.map((tool, idx) => {
      const r = ratingForTool(tool);
      const rank = idx + 1;
      const rankClass = rank === 1 ? 'rank-1' : rank === 2 ? 'rank-2' : rank === 3 ? 'rank-3' : '';
      const badge = tool.is_new ? '<span class="mini-badge new">NEW</span>' : (tool.badge ? `<span class="mini-badge ${escapeHtml(tool.badge.toLowerCase())}">${escapeHtml(tool.badge)}</span>` : '');
      return `
        <article class="top-app-card glass-card spotlight-card" data-tool-id="${escapeHtml(tool.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(tool.name)} details">
          <div class="top-app-rank">
            <span class="rank-badge ${rankClass}">#${rank}</span>
            <span class="mini-trend">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 14l5-5 4 4 7-8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M14 5h6v6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
              ${formatNumber(tool.clicks)} launches
            </span>
          </div>
          <div class="top-app-main">
            ${iconMarkup(tool, 'app-icon')}
            <div class="top-app-info">
              <div class="top-app-name">${escapeHtml(tool.name)}</div>
              <div class="top-app-cat">${escapeHtml(tool.category)}</div>
            </div>
          </div>
          <p class="top-app-desc">${escapeHtml(tool.description)}</p>
          <div class="top-app-footer">
            <div class="mini-meta">
              <span><span class="star-inline">â˜…</span>${r.avg.toFixed(1)}</span>
              ${badge}
            </div>
            <span class="arrow-link" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M7 17L17 7M7 7h10v10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></span>
          </div>
        </article>
      `;
    }).join('');
    attachLogoFallbacks(rail);
    bindToolCards(rail);
    initSpotlightCards(rail);
  }
  function renderTools() {
    const grid = $('toolsGrid');
    const empty = $('emptyState');
    const loadMoreWrap = $('loadMoreWrap');
    const countEl = $('resultsCount');

    const list = state.filtered;
    countEl.textContent = String(list.length);

    if (!list.length) {
      grid.innerHTML = '';
      empty.style.display = 'block';
      loadMoreWrap.style.display = 'none';
      return;
    }

    empty.style.display = 'none';
    const visible = list.slice(0, state.visibleCount);
    grid.innerHTML = visible.map(tool => toolCardHtml(tool)).join('');
    attachLogoFallbacks(grid);
    bindToolCards(grid);
    bindPinButtons(grid);
    initSpotlightCards(grid);

    loadMoreWrap.style.display = list.length > state.visibleCount ? 'flex' : 'none';
  }

  function toolCardHtml(tool) {
    const r = ratingForTool(tool);
    const pinned = state.pins.has(tool.id);
    const badge = toolBadgeHtml(tool);
    const tags = (tool.tags || []).slice(0, 3).map(t => `<span class="tool-tag">#${escapeHtml(t)}</span>`).join('');
    return `
      <article class="tool-card glass-card spotlight-card is-showing" data-tool-id="${escapeHtml(tool.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(tool.name)} details">
        <div class="tool-card-top">
          <div class="tool-card-icon-wrap">
            ${iconMarkup(tool, 'tool-icon')}
            <div class="tool-card-heading">
              <div class="tool-name" title="${escapeHtml(tool.name)}">${escapeHtml(tool.name)}</div>
              <div class="tool-category">${escapeHtml(tool.category)}</div>
            </div>
          </div>
          <div class="card-badges">
            ${badge}
            <button class="pin-btn ${pinned ? 'pinned' : ''}" data-pin-id="${escapeHtml(tool.id)}" aria-label="${pinned ? 'Unpin' : 'Pin'} ${escapeHtml(tool.name)}" aria-pressed="${pinned ? 'true' : 'false'}" title="${pinned ? 'Unpin' : 'Pin'}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="${pinned ? 'currentColor' : 'none'}" aria-hidden="true"><path d="m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1L6.2 21l1.1-6.6L2.6 9.8l6.5-.9L12 3z" stroke="currentColor" stroke-width="1.5"/></svg>
            </button>
          </div>
        </div>
        <p class="tool-desc">${escapeHtml(tool.description)}</p>
        <div class="tool-tags">${tags}</div>
        <div class="tool-card-bottom">
          <div class="tool-meta">
            <span title="Rating"><span class="meta-star">â˜…</span>${r.avg.toFixed(1)}</span>
            <span title="Launches">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="vertical-align:-1px"><path d="M15 3h6v6M10 14 21 3M18 13v5a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
              ${formatNumber(tool.clicks)}
            </span>
          </div>
          <div class="tool-card-actions">
            <button class="btn-open" data-open-tool="${escapeHtml(tool.id)}">Open</button>
            <span class="arrow-link" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M7 17L17 7M7 7h10v10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></span>
          </div>
        </div>
      </article>
    `;
  }

  function toolBadgeHtml(tool) {
    if (tool.featured) return '<span class="mini-badge featured">FEATURED</span>';
    if (tool.is_new) return '<span class="mini-badge new">NEW</span>';
    if (tool.badge && tool.badge !== 'PENDING') {
      const cls = tool.badge.toLowerCase().replace(/[^a-z0-9]+/g,'-');
      return `<span class="mini-badge ${escapeHtml(cls)}">${escapeHtml(tool.badge)}</span>`;
    }
    if (tool.trending_score >= 90) return '<span class="mini-badge top">TOP</span>';
    return '';
  }

  function bindToolCards(root) {
    qsa('[data-tool-id]', root).forEach(card => {
      const id = card.dataset.toolId;
      if (!id) return;
      const open = () => openAppModal(id);
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-pin-id]') || e.target.closest('[data-open-tool]') || e.target.closest('a') || e.target.closest('button:not([data-open-tool])')) {
          // let specific handlers deal with it; but open button should open modal
          if (e.target.closest('[data-open-tool]')) { e.preventDefault(); e.stopPropagation(); open(); }
          return;
        }
        open();
      });
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      });
    });
    qsa('[data-open-tool]', root).forEach(btn => {
      if (btn.closest('.featured-tool')) return; // handled separately
      btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openAppModal(btn.dataset.openTool); });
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
  // ----------------------------- App modal / details -----------------------------
  async function openAppModal(toolId) {
    const tool = state.tools.find(t => t.id === toolId);
    if (!tool) return;
    state.activeToolId = toolId;
    $('appModal').classList.add('open');
    $('appModal').setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    renderAppModal(toolId);
    // fetch real reviews in background
    loadToolReviews(toolId);
  }

  function closeAppModal() {
    $('appModal').classList.remove('open');
    $('appModal').setAttribute('aria-hidden', 'true');
    if (!$('authModal').classList.contains('open')) document.body.classList.remove('modal-open');
    state.activeToolId = null;
  }

  async function loadToolReviews(toolId) {
    try {
      const data = await api(`/api/tools/${encodeURIComponent(toolId)}/reviews`, { method: 'GET', headers: {} });
      const tool = state.tools.find(t => t.id === toolId);
      if (tool) tool._realReviews = data.reviews || [];
      if (state.activeToolId === toolId) renderAppModal(toolId);
    } catch (e) {
      // keep baseline
    }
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
    const bars = [5,4,3,2,1].map(star => {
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

    $('appModalBody').innerHTML = `
      <div class="app-detail-hero">
        <div class="app-detail-icon">
          ${logo ? `<img src="${escapeHtml(logo)}" alt="${escapeHtml(tool.name)} logo" data-logo-candidates="${encodeURIComponent(JSON.stringify(logoCandidates(tool).slice(1)))}" data-logo-index="0" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}
          <span class="tool-icon-fallback" style="${logo ? 'display:none' : 'display:flex'}">${letter}</span>
        </div>
        <div class="app-detail-main">
          <div class="app-detail-topline">
            <span class="pill pill-blue">${escapeHtml(tool.category)}</span>
            ${tool.featured ? '<span class="pill pill-gold">FEATURED</span>' : ''}
            ${tool.is_new ? '<span class="pill pill-cyan">NEW</span>' : ''}
          </div>
          <h2 class="app-detail-name" id="appModalTitle">${escapeHtml(tool.name)}</h2>
          <p class="app-detail-desc">${escapeHtml(tool.description)}</p>
          <div class="app-detail-meta">
            <span><span class="meta-star">â˜…</span> ${r.avg.toFixed(1)} (${formatNumber(r.count)} ratings)</span>
            <span><svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="vertical-align:-1px"><path d="M15 3h6v6M10 14 21 3M18 13v5a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg> ${formatNumber(tool.clicks)} launches</span>
            <span class="mono">${escapeHtml(domain)}</span>
          </div>
        </div>
        <div class="app-detail-actions">
          <a class="btn btn-primary" href="${escapeHtml(tool.url)}" target="_blank" rel="noopener noreferrer" id="modalLaunchBtn" data-launch-id="${escapeHtml(tool.id)}">
            <span>Launch Tool</span>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 17L17 7M7 7h10v10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
          </a>
          <button class="btn btn-glass" id="modalPinBtn" data-pin-id="${escapeHtml(tool.id)}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="${pinned ? 'currentColor' : 'none'}" aria-hidden="true"><path d="m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1L6.2 21l1.1-6.6L2.6 9.8l6.5-.9L12 3z" stroke="currentColor" stroke-width="1.5"/></svg>
            <span>${pinned ? 'Pinned' : 'Pin to favorites'}</span>
          </button>
          <button class="btn btn-ghost" id="modalCopyBtn" data-copy-url="${escapeHtml(tool.url)}">Copy link</button>
        </div>
      </div>

      <div class="app-detail-content">
        <div class="rating-panel">
          <div class="panel-title">Ratings &amp; Reviews</div>
          <div class="rating-summary">
            <div class="rating-big">
              <div class="rating-big-num">${r.avg.toFixed(1)}</div>
              <div class="rating-big-stars" aria-label="${r.avg.toFixed(1)} out of 5">${renderStars(r.avg)}</div>
              <div class="rating-big-count">${formatNumber(r.count)} ratings</div>
            </div>
            <div class="rating-bars">${bars}</div>
          </div>
          <div class="panel-title" style="margin-bottom:10px;">About</div>
          <p style="font-size:0.88rem; line-height:1.85; color:#A9BCD8; margin-bottom:14px;">${escapeHtml(tool.description)}</p>
          <div class="tool-tags" style="margin-bottom:8px;">${(tool.tags||[]).map(t => `<span class="tool-tag">#${escapeHtml(t)}</span>`).join('')}</div>
        </div>

        <div class="reviews-panel">
          <div class="panel-title">Community reviews</div>
          <div class="reviews-list" id="reviewsList">${reviewsHtml}</div>
          ${renderReviewForm(tool)}
        </div>
      </div>
    `;

    attachLogoFallbacks($('appModalBody'));
    // Wire actions
    const pinBtn = $('modalPinBtn');
    if (pinBtn) pinBtn.addEventListener('click', () => togglePin(tool.id));

    const copyBtn = $('modalCopyBtn');
    if (copyBtn) copyBtn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(tool.url); showToast('Link copied.', 'success'); }
      catch { showToast('Could not copy link.', 'error'); }
    });

    const launchBtn = $('modalLaunchBtn');
    if (launchBtn) launchBtn.addEventListener('click', () => {
      trackLaunch(tool.id);
      addRecent(tool.id);
    });

    // review form
    const reviewForm = $('reviewForm');
    if (reviewForm) reviewForm.addEventListener('submit', (e) => handleReviewSubmit(e, tool.id));

    bindStarPicker();
    bindHelpfulButtons(tool.id);
  }

  function reviewCardHtml(rev) {
    const initial = (rev.user_name || 'U').trim().charAt(0).toUpperCase();
    const dateLabel = window.TFReviews.timeAgo(rev.created_at);
    const verified = rev.verified ? `<span class="verified-badge">VERIFIED</span>` : '';
    const helpful = Number(rev.helpful_count || 0);
    const idAttr = rev.id ? `data-helpful-id="${escapeHtml(rev.id)}"` : '';
    const disabled = rev.baseline ? 'disabled style="opacity:.55;pointer-events:none"' : '';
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
          <div class="review-stars" aria-label="${rev.rating} out of 5 stars">${'â˜…'.repeat(rev.rating)}${'â˜†'.repeat(5 - rev.rating)}</div>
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
          <p class="review-login-hint"> <button type="button" id="reviewSignInBtn">Sign in</button> to post a verified review for <strong>${escapeHtml(tool.name)}</strong>.</p>
        </div>
      `;
    }
    return `
      <form class="review-form" id="reviewForm" novalidate>
        <div class="review-form-title">Write a review</div>
        <div class="star-picker" id="starPicker" aria-label="Choose rating">
          ${[1,2,3,4,5].map(n => `<button type="button" class="star-pick" data-star="${n}" aria-label="${n} star${n>1?'s':''}">â˜…</button>`).join('')}
        </div>
        <input type="hidden" name="rating" id="reviewRating" value="5" />
        <div class="review-form-row">
          <input type="text" name="comment" class="input" id="reviewComment" placeholder="Share your experience..." maxlength="1000" required />
          <button type="submit" class="btn btn-primary" id="reviewSubmitBtn">Post</button>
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
          btn.querySelector('span').textContent = `Helpful (${data.helpful_count})`;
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
    if (tool) tool.clicks = Number(tool.clicks || 0) + 1; // optimistic
    try {
      const data = await api(`/api/tools/${encodeURIComponent(toolId)}/click`, { method: 'POST', body: {} });
      if (tool && data && typeof data.clicks === 'number') tool.clicks = data.clicks;
    } catch {
      // ignore tracking errors
    }
  }

  function loadRecent() {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      state.recent = Array.isArray(arr) ? arr.filter(Boolean) : [];
    } catch { state.recent = []; }
  }
  function saveRecent() {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(state.recent.slice(0, 10))); } catch {}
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
    const items = state.recent.map(id => state.tools.find(t => t.id === id)).filter(Boolean);
    if (!items.length) {
      section.style.display = 'none';
      rail.innerHTML = '';
      return;
    }
    section.style.display = 'block';
    rail.innerHTML = items.map(tool => `
      <article class="recent-card glass-card spotlight-card" data-tool-id="${escapeHtml(tool.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(tool.name)}">
        ${iconMarkup(tool, 'recent-icon')}
        <div class="recent-info">
          <div class="recent-name">${escapeHtml(tool.name)}</div>
          <div class="recent-meta">${escapeHtml(tool.category)}</div>
        </div>
        <span class="arrow-link" aria-hidden="true" style="margin-left:auto;"><svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M7 17L17 7M7 7h10v10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></span>
      </article>
    `).join('');
    attachLogoFallbacks(rail);
    bindToolCards(rail);
    initSpotlightCards(rail);
  }

  // ----------------------------- Spotlight / tilt -----------------------------
  // One composited glow follows the pointer; cards no longer repaint a gradient
  // on every pointermove (that was a major scroll+hover jank source).
  let cursorGlow = null;
  function getCursorGlow() {
    if (cursorGlow) return cursorGlow;
    cursorGlow = document.querySelector('.cursor-glow');
    if (!cursorGlow) {
      cursorGlow = document.createElement('div');
      cursorGlow.className = 'cursor-glow';
      cursorGlow.setAttribute('aria-hidden', 'true');
      document.body.appendChild(cursorGlow);
    }
    return cursorGlow;
  }

  function initSpotlightCards(root = document) {
    // Skip expensive pointer tracking on coarse pointers / reduced-motion / perf-lite mode
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (reduce || coarse || document.documentElement.classList.contains('perf-lite')) return;

    const glow = getCursorGlow();
    const cards = qsa('.spotlight-card', root);
    cards.forEach(card => {
      if (card.dataset.spotlightBound === '1') return;
      card.dataset.spotlightBound = '1';

      let raf = 0;
      let rect = null;
      let px = 0, py = 0;
      let active = false;

      const update = () => {
        raf = 0;
        if (!active) return;
        // transform-only movement: no layout reads and no gradient repaint.
        glow.style.transform = 'translate3d(' + px + 'px,' + py + 'px,0)';
        if (rect) {
          const rx = (((py - rect.top) / rect.height) - 0.5) * -3;
          const ry = (((px - rect.left) / rect.width) - 0.5) * 3;
          card.style.transform = 'perspective(900px) rotateX(' + rx.toFixed(2) + 'deg) rotateY(' + ry.toFixed(2) + 'deg) translate3d(0,-2px,0)';
        }
      };

      const onEnter = (e) => {
        active = true;
        px = e.clientX; py = e.clientY;
        rect = card.getBoundingClientRect(); // one read per enter, never per move
        glow.classList.add('show');
        if (!raf) raf = requestAnimationFrame(update);
      };
      const onMove = (e) => {
        if (!active) return;
        px = e.clientX; py = e.clientY;
        if (!raf) raf = requestAnimationFrame(update);
      };
      const onLeave = () => {
        active = false;
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
        rect = null;
        glow.classList.remove('show');
        card.style.transform = '';
      };

      card.addEventListener('pointerenter', onEnter);
      card.addEventListener('pointermove', onMove);
      card.addEventListener('pointerleave', onLeave);
    });
  }

  // ----------------------------- Auto-scroll tour -----------------------------
  function startTour() {
    state.tour.running = true;
    state.tour.paused = false;
    state.tour.lastTs = 0;
    $('scrollHud').classList.add('show');
    $('scrollHud').setAttribute('aria-hidden', 'false');
    $('hudPause').textContent = 'Pause';
    updateTourSpeedLabel();
    cancelAnimationFrame(state.tour.raf);
    state.tour.raf = requestAnimationFrame(tourStep);
  }
  function stopTour() {
    state.tour.running = false;
    state.tour.paused = false;
    cancelAnimationFrame(state.tour.raf);
    state.tour.raf = 0;
    $('scrollHud').classList.remove('show');
    $('scrollHud').setAttribute('aria-hidden', 'true');
  }
  function toggleTourPause() {
    if (!state.tour.running) return;
    state.tour.paused = !state.tour.paused;
    $('hudPause').textContent = state.tour.paused ? 'Resume' : 'Pause';
    state.tour.lastTs = 0;
  }
  function cycleTourSpeed() {
    state.tour.speedIndex = (state.tour.speedIndex + 1) % TOUR_SPEEDS.length;
    updateTourSpeedLabel();
  }
  function updateTourSpeedLabel() {
    $('scrollHudSpeed').textContent = TOUR_LABELS[state.tour.speedIndex];
  }
  function tourStep(ts) {
    if (!state.tour.running) return;
    if (state.tour.paused) {
      state.tour.lastTs = 0;
      state.tour.raf = requestAnimationFrame(tourStep);
      return;
    }
    if (!state.tour.lastTs) { state.tour.lastTs = ts; state.tour.raf = requestAnimationFrame(tourStep); return; }
    const delta = Math.min(48, ts - state.tour.lastTs); // clamp to avoid jumps
    state.tour.lastTs = ts;

    // Pause auto-scroll if user recently interacted with wheel/touch
    const sinceUser = performance.now() - state.tour.lastUserWheel;
    if (sinceUser > 900) {
      const speed = TOUR_SPEEDS[state.tour.speedIndex];
      window.scrollBy(0, speed * delta);
    }

    const atBottom = (window.innerHeight + window.scrollY) >= (document.body.offsetHeight - 8);
    if (atBottom) {
      stopTour();
      showToast('Tour finished. You can jump back to the top anytime.', 'success');
      return;
    }
    state.tour.raf = requestAnimationFrame(tourStep);
  }

  function markUserScrollIntent() {
    state.tour.lastUserWheel = performance.now();
  }

  // ----------------------------- Performance mode -----------------------------
  const PERF_KEY = 'tf_perf_mode'; // 'auto' | 'smooth' | 'quality'
  function getPerfMode() { try { return localStorage.getItem(PERF_KEY) || 'auto'; } catch { return 'auto'; } }
  function setPerfMode(mode) { try { localStorage.setItem(PERF_KEY, mode); } catch {} applyPerfMode(mode, true); }
  function applyPerfMode(mode, announce) {
    const root = document.documentElement;
    const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    const small = window.innerWidth <= 860;
    const lowMemory = navigator.deviceMemory && navigator.deviceMemory <= 4;
    let lite = false;
    if (mode === 'smooth') lite = true;
    else if (mode === 'quality') lite = false;
    else lite = !!(prefersReduced || (coarse && small) || lowMemory); // auto
    root.classList.toggle('perf-lite', lite);
    root.dataset.perfMode = mode;
    if (lite) {
      const glow = document.querySelector('.cursor-glow');
      if (glow) glow.classList.remove('show');
    }
    const badge = $('fpsBadge');
    if (badge) {
      badge.title = lite ? 'Performance mode: Smooth (click to switch)' : 'Performance mode: Quality (click to switch)';
      badge.style.cursor = 'pointer';
      const label = badge.querySelector('.fps-label');
      if (label) label.textContent = lite ? 'FPS·SMOOTH' : 'FPS';
    }
    if (announce) showToast(lite ? 'Smooth mode enabled (lighter effects for higher FPS).' : 'Quality visuals enabled.', 'success');
  }
  function cyclePerfMode() {
    const cur = getPerfMode();
    const next = cur === 'auto' ? 'smooth' : cur === 'smooth' ? 'quality' : 'auto';
    setPerfMode(next);
  }
  function initPerfMode() {
    applyPerfMode(getPerfMode(), false);
    const badge = $('fpsBadge');
    if (badge) {
      badge.addEventListener('click', cyclePerfMode);
      badge.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cyclePerfMode(); } });
      badge.setAttribute('role', 'button');
      badge.setAttribute('tabindex', '0');
      badge.setAttribute('aria-label', 'Toggle performance mode');
    }
  }

  // ----------------------------- FPS badge -----------------------------
  // Short, bounded sampling bursts only — NO continuous idle requestAnimationFrame loop.
  function sampleFps(sampleMs) {
    return new Promise((resolve) => {
      const start = performance.now();
      let frames = 0;
      function tick(now) {
        frames++;
        const elapsed = now - start;
        if (elapsed >= sampleMs) { resolve(Math.round((frames * 1000) / elapsed)); return; }
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });
  }
  function paintFps(fps) {
    const badge = $('fpsBadge');
    const value = $('fpsValue');
    if (!badge || !value) return;
    value.textContent = String(fps);
    const dot = badge.querySelector('.fps-dot');
    if (dot) {
      dot.style.background = fps >= 50 ? '#4ADE80' : fps >= 30 ? '#FBBF24' : '#F87171';
      dot.style.boxShadow = fps >= 50 ? '0 0 8px rgba(74,222,128,0.9)' : fps >= 30 ? '0 0 8px rgba(251,191,36,0.9)' : '0 0 8px rgba(248,113,113,0.9)';
    }
    // Auto-switch to smooth mode when a sample shows consistently low FPS.
    const mode = getPerfMode();
    if (mode === 'auto' && fps < 35 && !document.documentElement.classList.contains('perf-lite')) {
      document.documentElement.classList.add('perf-lite');
      const label = badge.querySelector('.fps-label');
      if (label) label.textContent = 'FPS·SMOOTH';
      showToast('Low FPS detected — switched to Smooth mode for higher FPS.', 'success');
    }
  }
  function startFps() {
    if (!$('fpsBadge') || !$('fpsValue')) return;
    let sampling = false;
    let lastSample = 0;
    sampleFps(600).then(paintFps); // one short sample on load, then idle
    const onActivity = () => {
      const now = performance.now();
      if (sampling || now - lastSample < 4000) return;
      sampling = true;
      lastSample = now;
      sampleFps(500).then((fps) => { sampling = false; paintFps(fps); });
    };
    // Never sample during active scrolling — only after the scroll settles.
    ['pointermove', 'keydown'].forEach((evt) => {
      window.addEventListener(evt, onActivity, { passive: true });
    });
    let scrollIdle = 0;
    window.addEventListener('scroll', () => {
      clearTimeout(scrollIdle);
      scrollIdle = setTimeout(() => { lastSample = 0; onActivity(); }, 700);
    }, { passive: true });
  }
  // ----------------------------- Submit tool -----------------------------
  async function handleSubmitTool(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const feedback = $('submitToolFeedback');
    if (!state.user) {
      setFeedback(feedback, 'Please sign in to submit a tool.', 'error');
      openAuthModal('login');
      return;
    }
    const payload = {
      name: form.name.value.trim(),
      url: form.url.value.trim(),
      category: form.category.value,
      tags: form.tags.value.trim(),
      description: form.description.value.trim()
    };
    const btn = $('submitToolBtn');
    btn.disabled = true;
    btn.textContent = 'Submitting...';
    setFeedback(feedback, '');
    try {
      const data = await api('/api/tools/submit', { method: 'POST', body: payload });
      form.reset();
      setFeedback(feedback, data.message || 'Tool submitted for review. Thank you!', 'success');
      showToast('Tool submitted for admin review.', 'success');
    } catch (err) {
      setFeedback(feedback, err.message || 'Could not submit tool.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit for review';
    }
  }

  // ----------------------------- Navigation / UI wiring -----------------------------
  function initHeader() {
    const header = $('siteHeader');
    const backToTop = $('backToTop');
    let scrollRaf = 0;
    let idleTimer = 0;
    let wasScrolled = null;
    let wasBackTop = null;

    const applyScrollState = () => {
      scrollRaf = 0;
      const y = window.scrollY;
      const scrolled = y > 10;
      const showTop = y > 600;
      // Only touch the DOM when the state actually changed.
      if (scrolled !== wasScrolled) { header.classList.toggle('scrolled', scrolled); wasScrolled = scrolled; }
      if (showTop !== wasBackTop) { backToTop.classList.toggle('show', showTop); wasBackTop = showTop; }
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => document.body.classList.remove('is-scrolling'), 140);
    };
    const onScroll = () => {
      document.body.classList.add('is-scrolling');
      if (!scrollRaf) scrollRaf = requestAnimationFrame(applyScrollState);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    applyScrollState();

    // mobile nav
    const toggle = $('mobileNavToggle');
    const nav = $('mainNav');
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    });
    qsa('[data-scroll]').forEach(link => {
      link.addEventListener('click', (e) => {
        const id = link.dataset.scroll;
        const el = document.getElementById(id);
        if (el) {
          e.preventDefault();
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          nav.classList.remove('open');
          toggle.setAttribute('aria-expanded', 'false');
        }
      });
    });

    // active nav on scroll
    const sections = ['home', 'top-apps', 'directory', 'submit', 'faq'];
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          qsa('.nav-link[data-scroll]').forEach(a => a.classList.toggle('active', a.dataset.scroll === entry.target.id));
        }
      });
    }, { rootMargin: '-30% 0px -55% 0px', threshold: 0 });
    sections.forEach(id => { const el = document.getElementById(id); if (el) observer.observe(el); });
  }

  function initControls() {
    // search
    const search = $('searchInput');
    search.addEventListener('input', debounce((e) => setSearch(e.target.value), 180));

    // keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.key === '/' && !isFormField(document.activeElement)) {
        e.preventDefault();
        search.focus();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        search.focus();
        search.select();
      }
      if (e.key === 'Escape') {
        if ($('appModal').classList.contains('open')) closeAppModal();
        if ($('authModal').classList.contains('open')) closeAuthModal();
        if (document.activeElement === search) { search.blur(); }
      }
    });

    // sort
    $('sortSelect').addEventListener('change', (e) => setSort(e.target.value));

    // view toggle
    $('gridViewBtn').addEventListener('click', () => setView('grid'));
    $('listViewBtn').addEventListener('click', () => setView('list'));

    // quick filters
    $('filterTop').addEventListener('click', () => setQuick('top'));
    $('filterNew').addEventListener('click', () => setQuick('new'));
    $('filterPinned').addEventListener('click', () => {
      if (state.quick === 'pinned') { setQuick(''); return; }
      state.quick = 'pinned';
      state.visibleCount = (typeof INITIAL_VISIBLE !== 'undefined' ? INITIAL_VISIBLE : 12);
      applyFilters();
      renderQuickFilters();
      renderActiveFilters();
      renderTools();
      syncUrlState();
    });

    // load more
    $('btnLoadMore').addEventListener('click', () => {
      state.visibleCount += 16;
      renderTools();
    });

    // clear filters
    $('btnClearFilters').addEventListener('click', clearAllFilters);

    // top rail nav
    $('topPrev').addEventListener('click', () => $('topAppsRail').scrollBy({ left: -340, behavior: 'smooth' }));
    $('topNext').addEventListener('click', () => $('topAppsRail').scrollBy({ left: 340, behavior: 'smooth' }));

    // back to top
    $('backToTop').addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

    // recent clear
    $('btnClearRecent').addEventListener('click', clearRecent);

    // auto tour
    $('btnAutoTour').addEventListener('click', () => { if (state.tour.running) { stopTour(); } else { startTour(); } });
    $('hudStop').addEventListener('click', stopTour);
    $('hudPause').addEventListener('click', toggleTourPause);
    $('hudSpeed').addEventListener('click', cycleTourSpeed);
    window.addEventListener('wheel', markUserScrollIntent, { passive: true });
    window.addEventListener('touchstart', markUserScrollIntent, { passive: true });
    window.addEventListener('keydown', (e) => { if (['ArrowDown','ArrowUp','PageDown','PageUp','Home','End',' '].includes(e.key)) markUserScrollIntent(); });

    // footer auth links
    $('footerSignIn').addEventListener('click', () => openAuthModal('login'));
    $('footerJoin').addEventListener('click', () => openAuthModal('register'));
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
    localStorage.setItem(VIEW_KEY, view);
    $('gridViewBtn').classList.toggle('active', view === 'grid');
    $('listViewBtn').classList.toggle('active', view === 'list');
    $('gridViewBtn').setAttribute('aria-pressed', String(view === 'grid'));
    $('listViewBtn').setAttribute('aria-pressed', String(view === 'list'));
    $('toolsGrid').classList.toggle('list-view', view === 'list');
  }

  function initModals() {
    // app modal
    $('appModalClose').addEventListener('click', closeAppModal);
    $('appModal').addEventListener('click', (e) => { if (e.target === $('appModal')) closeAppModal(); });

    // auth modal
    $('authModalClose').addEventListener('click', closeAuthModal);
    $('authModal').addEventListener('click', (e) => { if (e.target === $('authModal')) closeAuthModal(); });
    $('authTabLogin').addEventListener('click', () => switchAuthTab('login'));
    $('authTabRegister').addEventListener('click', () => switchAuthTab('register'));
    $('loginForm').addEventListener('submit', handleLogin);
    $('registerForm').addEventListener('submit', handleRegister);
  }

  function initSubmitForm() {
    $('submitToolForm').addEventListener('submit', handleSubmitTool);
  }

  function initStars() {
    // static stars decoration container if any
  }

  function initHeroStars() {
    // Starfield is now a static CSS radial-gradient (zero DOM nodes, zero animation cost).
  }

  // Pause hero float animations once the hero leaves the viewport.
  function initHeroVisibility() {
    const hero = $('heroSection');
    if (!hero || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver((entries) => {
      document.body.classList.toggle('hero-offscreen', !entries[0].isIntersecting);
    }, { rootMargin: '0px 0px -15% 0px', threshold: 0 });
    io.observe(hero);
  }

  function setFooterYear() {
    const el = $('footerYear');
    if (el) el.textContent = String(new Date().getFullYear());
  }

  // ----------------------------- Init -----------------------------
  async function init() {
    setFooterYear();
    initHeroStars();
    initHeroVisibility();
    initHeader();
    initControls();
    initModals();
    initSubmitForm();
    initPerfMode();
    initSpotlightCards(document);
    startFps();
    loadRecent();

    // restore view
    const savedView = localStorage.getItem(VIEW_KEY);
    if (savedView === 'list' || savedView === 'grid') setView(savedView);

    loadUrlState();

    // auth first (so pins can be loaded)
    loadGuestPins();
    await loadMe();

    try {
      await loadTools();
    } catch (err) {
      console.error('Failed to load tools:', err);
      $('toolsGrid').innerHTML = `
        <div class="glass-card" style="padding:28px; grid-column:1/-1;">
          <h3 style="margin-bottom:8px; font-family:var(--font-display);">Could not load tools</h3>
          <p class="muted">Please make sure the server is running and try refreshing the page.</p>
        </div>
      `;
    }

    // If URL had a search/category, reflect them
    $('searchInput').value = state.search;
    $('sortSelect').value = state.sort;
    applyFilters();
    renderAll();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
