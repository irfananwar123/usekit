/**
 * admin.js - UseKit admin dashboard
 */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const state = {
    user: null,
    tools: [],
    users: [],
    reviews: [],
    stacks: [],
    requests: [],
    reports: [],
    claims: [],
    prompts: [],
    inquiries: [],
    toolFilter: '',
    selectedIds: new Set()
  };

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message, type = '') {
    const wrap = $('toastWrap');
    const el = document.createElement('div');
    el.className = `toast ${type}`.trim();
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => { el.remove(); }, 3000);
  }

  function setFeedback(el, msg, type = '') {
    if (!el) return;
    el.textContent = msg || '';
    el.className = `form-feedback ${msg ? 'show' : ''} ${type}`.trim();
  }

  // Show the REAL server error message in the Admin UI (not a generic text).
  function showAdminError(message) {
    const box = $('adminError');
    if (!box) { showToast(message, 'error'); return; }
    box.textContent = message;
    box.hidden = false;
  }
  function clearAdminError() {
    const box = $('adminError');
    if (box) { box.textContent = ''; box.hidden = true; }
  }
  function fail(label, err) {
    const msg = label + ': ' + (err && err.message ? err.message : 'Unknown error');
    console.error(msg, err);
    showAdminError(msg);
  }

  function apiBase() { return String(window.USEKIT_API_BASE || '').replace(/\/+$/, ''); }
  function apiUrl(path) {
    const p = String(path || '');
    if (/^https?:\/\//i.test(p)) return p;
    const base = apiBase();
    return base ? base + (p.startsWith('/') ? p : '/' + p) : p;
  }

  function api(path, options = {}) {
    const opts = { headers: { 'Content-Type': 'application/json' }, credentials: 'include', ...options };
    const isPlainObject = opts.body && typeof opts.body === 'object' && !(opts.body instanceof FormData) && !(opts.body instanceof Blob) && !(opts.body instanceof URLSearchParams);
    if (isPlainObject && typeof opts.body !== 'string') opts.body = JSON.stringify(opts.body);
    return fetch(apiUrl(path), opts).then(async (res) => {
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

  function domainFromUrl(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
  }

  function fmtDate(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso).slice(0, 10);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  // ----------------------------- Auth guard -----------------------------
  async function checkAuth() {
    try {
      const data = await api('/api/auth/me', { method: 'GET', headers: {} });
      state.user = data.user;
    } catch {
      state.user = null;
    }
    if (!state.user) {
      window.location.href = '/?auth=login&next=/admin';
      return false;
    }
    if (state.user.role !== 'admin') {
      document.body.innerHTML = `
        <div class="access-denied">
          <div class="access-denied-card">
            <p class="eyebrow"><span class="eyebrow-dot" aria-hidden="true"></span>Restricted area</p>
            <h1>Access denied</h1>
            <p>This page is for admins only. You are signed in as ${escapeHtml(state.user.email)}.</p>
            <a class="btn btn-dark" href="/">Go to store</a>
          </div>
        </div>`;
      return false;
    }
    $('adminUserChip').textContent = state.user.email;
    return true;
  }

  async function logout() {
    try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch {}
    window.location.href = '/';
  }

  // ----------------------------- Loaders -----------------------------
  async function loadSummary() {
    const data = await api('/api/admin/summary', { method: 'GET', headers: {} });
    const s = data.stats || {};
    $('statUsers').textContent = String(s.total_users ?? 0);
    $('statApproved').textContent = String(s.approved_tools ?? 0);
    $('statPending').textContent = String(s.pending_tools ?? 0);
    $('statReviews').textContent = String(s.total_reviews ?? 0);
    $('statClicks').textContent = String(s.total_clicks ?? 0);
  }

  async function loadTools() {
    const data = await api('/api/admin/tools', { method: 'GET', headers: {} });
    state.tools = data.tools || [];
    renderPending();
    renderToolsTable();
    renderStackToolPicker();
  }

  async function loadStacks() {
    const data = await api('/api/stacks', { method: 'GET', headers: {} });
    state.stacks = data.stacks || [];
    renderAdminStacks();
  }

  async function loadRequests() {
    const data = await api('/api/admin/requests', { method: 'GET', headers: {} });
    state.requests = data.requests || [];
    renderRequests();
  }

  async function loadUsers() {
    const data = await api('/api/admin/users', { method: 'GET', headers: {} });
    state.users = data.users || [];
    renderUsers();
  }

  async function loadReviews() {
    const data = await api('/api/admin/reviews', { method: 'GET', headers: {} });
    state.reviews = data.reviews || [];
    renderReviews();
  }

  async function loadReports() {
    const data = await api('/api/admin/reports', { method: 'GET', headers: {} });
    state.reports = data.reports || [];
    renderReports();
  }

  async function loadClaims() {
    const data = await api('/api/admin/claims', { method: 'GET', headers: {} });
    state.claims = data.claims || [];
    renderClaims();
  }

  async function loadPromptsAdmin() {
    const data = await api('/api/prompts', { method: 'GET', headers: {} });
    state.prompts = data.prompts || [];
    renderAdminPrompts();
  }

  async function loadInquiries() {
    const data = await api('/api/admin/inquiries', { method: 'GET', headers: {} });
    state.inquiries = data.inquiries || [];
    renderInquiries();
  }

  async function loadRadarSettings() {
    const data = await api('/api/admin/settings', { method: 'GET', headers: {} });
    const s = data.settings || {};
    const auto = $('autoDiscoverToggle');
    const publish = $('autoPublishToggle');
    if (auto) auto.checked = String(s.auto_discover_enabled ?? '1') !== '0';
    if (publish) publish.checked = String(s.auto_discover_publish ?? '1') !== '0';
    const last = Number(s.last_discover_at || 0);
    const label = $('radarLastRun');
    if (label) label.textContent = last ? `Last run ${fmtDate(new Date(last).toISOString())}` : 'Never run';
  }

  async function refreshAll() {
    await Promise.all([loadSummary(), loadTools(), loadUsers(), loadReviews(), loadStacks(), loadRequests(), loadReports(), loadClaims(), loadPromptsAdmin(), loadInquiries()]);
  }

  // ----------------------------- Renderers -----------------------------
  function toolIconCell(tool) {
    const logo = tool.logo || '';
    const letter = escapeHtml((tool.name || '?').charAt(0).toUpperCase());
    if (logo) {
      return `<div class="table-tool-icon"><img src="${escapeHtml(logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextElementSibling.style.display='grid';"><span style="display:none;">${letter}</span></div>`;
    }
    return `<div class="table-tool-icon"><span>${letter}</span></div>`;
  }

  function healthPillHtml(t) {
    const s = String(t.uptime_status || 'unknown');
    const ms = Number(t.uptime_ms || 0);
    if (s === 'online') return `<span class="uptime-pill online" title="Checked live">● Online${ms ? ` · ${ms}ms` : ''}</span>`;
    if (s === 'slow') return `<span class="uptime-pill slow" title="Checked live">● Slow${ms ? ` · ${ms}ms` : ''}</span>`;
    if (s === 'offline') return '<span class="uptime-pill offline" title="Checked live">● Offline</span>';
    return '<span class="uptime-pill unknown">● Not checked</span>';
  }

  function trustSummaryHtml(t) {
    const bits = [];
    bits.push(t.pricing === 'free' ? 'Free' : t.pricing === 'paid' ? 'Paid' : 'Freemium');
    if (t.no_login) bits.push('No login');
    if (t.no_watermark) bits.push('No watermark');
    if (t.open_source) bits.push('Open source');
    return `<div class="table-trust">${bits.map(b => `<span class="trust-tag">${escapeHtml(b)}</span>`).join('')}</div>`;
  }

  function renderPending() {
    const pending = state.tools.filter(t => t.status === 'pending');
    $('pendingCount').textContent = String(pending.length);
    const tbody = $('pendingTableBody');
    if (!pending.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-row">No pending submissions. All caught up.</td></tr>';
      return;
    }
    tbody.innerHTML = pending.map(t => `
      <tr>
        <td>
          <div class="table-tool">
            ${toolIconCell(t)}
            <div style="min-width:0;">
              <div class="table-tool-name">${escapeHtml(t.name)}</div>
              <div class="table-tool-url" title="${escapeHtml(t.url)}">${escapeHtml(domainFromUrl(t.url) || t.url)}</div>
            </div>
          </div>
        </td>
        <td>${escapeHtml(t.category || 'Other')}</td>
        <td>${fmtDate(t.created_at)}</td>
        <td>
          <div class="table-actions">
            <button class="btn-xs btn-xs-primary" data-approve="${escapeHtml(t.id)}">Approve</button>
            <button class="btn-xs btn-xs-ghost" data-edit="${escapeHtml(t.id)}">Edit</button>
            <button class="btn-xs btn-xs-danger" data-delete="${escapeHtml(t.id)}">Reject</button>
          </div>
        </td>
      </tr>
    `).join('');
    bindTableActions(tbody);
  }

  function renderToolsTable() {
    const q = state.toolFilter.trim().toLowerCase();
    let list = state.tools.slice().sort((a,b) => {
      if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
      return (b.clicks||0) - (a.clicks||0);
    });
    if (q) {
      list = list.filter(t => [t.name, t.category, t.status, t.url, ...(t.tags||[])].join(' ').toLowerCase().includes(q));
    }
    // drop selections that no longer exist
    const visibleIds = new Set(list.map(t => t.id));
    for (const id of [...state.selectedIds]) { if (!visibleIds.has(id)) state.selectedIds.delete(id); }
    syncBulkBar(list);

    const tbody = $('toolsTableBody');
    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-row">No tools found.</td></tr>';
      return;
    }
    tbody.innerHTML = list.map(t => `
      <tr data-tool-row="${escapeHtml(t.id)}">
        <td style="width:44px;">
          <input type="checkbox" class="tool-select" data-select-id="${escapeHtml(t.id)}" ${state.selectedIds.has(t.id) ? 'checked' : ''} aria-label="Select ${escapeHtml(t.name)}" />
        </td>
        <td>
          <div class="table-tool">
            ${toolIconCell(t)}
            <div style="min-width:0;">
              <div class="table-tool-name">${escapeHtml(t.name)}</div>
              <div class="table-tool-url" title="${escapeHtml(t.url)}">${escapeHtml(domainFromUrl(t.url) || t.url)}</div>
            </div>
          </div>
        </td>
        <td>${escapeHtml(t.category || 'Other')}</td>
        <td>
          <div class="table-status-stack">
            <span class="status-pill ${t.status === 'approved' ? 'status-approved' : 'status-pending'}">${escapeHtml(t.status || 'unknown')}</span>
            ${healthPillHtml(t)}
          </div>
        </td>
        <td><span class="table-clicks">${Number(t.clicks || 0).toLocaleString()}</span>${Number(t.upvotes || 0) ? `<span class="table-upvotes">▲ ${Number(t.upvotes).toLocaleString()}</span>` : ''}</td>
        <td>
          ${t.is_my_tool ? '<span class="mini-badge official">OFFICIAL</span> ' : ''}${t.featured ? '<span class="mini-badge featured">FEATURED</span> ' : ''}${t.is_new ? '<span class="mini-badge new">NEW</span> ' : ''}
          ${trustSummaryHtml(t)}
        </td>
        <td>
          <div class="table-actions">
            <button class="btn-xs btn-xs-ghost" data-edit="${escapeHtml(t.id)}">Edit</button>
            <button class="btn-xs btn-xs-ghost" data-toggle-featured="${escapeHtml(t.id)}">${t.featured ? 'Unfeature' : 'Feature'}</button>
            <button class="btn-xs btn-xs-ghost" data-health="${escapeHtml(t.id)}">Check health</button>
            <button class="btn-xs btn-xs-danger" data-delete="${escapeHtml(t.id)}">Delete</button>
          </div>
        </td>
      </tr>
      <tr class="edit-row" id="edit-row-${escapeHtml(t.id)}" style="display:none;">
        <td colspan="7">
          <div class="inline-edit-grid" id="edit-form-${escapeHtml(t.id)}">
            ${editFormHtml(t)}
          </div>
        </td>
      </tr>
    `).join('');
    bindTableActions(tbody);
  }

  function syncBulkBar(list) {
    const countEl = $('selectedCount');
    const all = $('selectAllTools');
    const n = state.selectedIds.size;
    if (countEl) countEl.textContent = n + ' selected';
    if (all) {
      const visible = list || [];
      all.checked = visible.length > 0 && visible.every(t => state.selectedIds.has(t.id));
      all.indeterminate = n > 0 && !all.checked;
    }
  }

  function editFormHtml(t) {
    return `
      <label class="field"><span class="field-label">Name</span><input class="input" data-f="name" value="${escapeHtml(t.name || '')}"></label>
      <label class="field"><span class="field-label">URL</span><input class="input" data-f="url" value="${escapeHtml(t.url || '')}"></label>
      <label class="field"><span class="field-label">Category</span><input class="input" data-f="category" value="${escapeHtml(t.category || '')}"></label>
      <label class="field"><span class="field-label">Badge</span><input class="input" data-f="badge" value="${escapeHtml(t.badge || '')}"></label>
      <label class="field" style="grid-column: span 2;"><span class="field-label">Description</span><input class="input" data-f="description" value="${escapeHtml(t.description || '')}"></label>
      <label class="field"><span class="field-label">Tags (comma)</span><input class="input" data-f="tags" value="${escapeHtml((t.tags||[]).join(', '))}"></label>
      <label class="field"><span class="field-label">Logo URL</span><input class="input" data-f="logo" value="${escapeHtml(t.logo || '')}"></label>
      <label class="field"><span class="field-label">Trending score</span><input class="input" data-f="trending_score" type="number" min="0" max="100" value="${Number(t.trending_score||0)}"></label>
      <label class="field"><span class="field-label">Free limit</span><input class="input" data-f="free_limit" value="${escapeHtml(t.free_limit || '')}" placeholder="100% Free"></label>
      <label class="field" style="grid-column: span 2;"><span class="field-label">Maker changelog</span><input class="input" data-f="maker_changelog" value="${escapeHtml(t.maker_changelog || '')}" placeholder="What changed?"></label>
      <label class="field"><span class="field-label">Status</span>
        <select class="input" data-f="status">
          <option value="approved" ${t.status==='approved'?'selected':''}>approved</option>
          <option value="pending" ${t.status==='pending'?'selected':''}>pending</option>
        </select>
      </label>
      <label class="field"><span class="field-label">Pricing</span>
        <select class="input" data-f="pricing">
          <option value="free" ${(t.pricing || 'free')==='free'?'selected':''}>Free</option>
          <option value="freemium" ${t.pricing==='freemium'?'selected':''}>Freemium</option>
          <option value="paid" ${t.pricing==='paid'?'selected':''}>Paid</option>
        </select>
      </label>
      <div class="field"><span class="field-label">Flags &amp; trust</span>
        <div class="check-row">
          <label class="check"><input type="checkbox" data-f="featured" ${t.featured?'checked':''}> Featured</label>
          <label class="check"><input type="checkbox" data-f="is_new" ${t.is_new?'checked':''}> New</label>
          <label class="check"><input type="checkbox" data-f="is_my_tool" ${t.is_my_tool?'checked':''}> My Tool (Official)</label>
          <label class="check"><input type="checkbox" data-f="is_promoted" ${t.is_promoted?'checked':''}> Promoted</label>
          <label class="check"><input type="checkbox" data-f="is_verified_maker" ${t.is_verified_maker?'checked':''}> Verified maker</label>
          <label class="check"><input type="checkbox" data-f="no_login" ${t.no_login !== false && t.no_login !== 0 ? 'checked' : ''}> No login</label>
          <label class="check"><input type="checkbox" data-f="no_watermark" ${t.no_watermark !== false && t.no_watermark !== 0 ? 'checked' : ''}> No watermark</label>
          <label class="check"><input type="checkbox" data-f="open_source" ${t.open_source?'checked':''}> Open source</label>
        </div>
      </div>
      <div class="field" style="display:flex; align-items:flex-end;">
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn-xs btn-xs-primary" data-save-edit="${escapeHtml(t.id)}">Save</button>
          <button class="btn-xs btn-xs-ghost" data-seo-edit="${escapeHtml(t.id)}">Auto SEO tags</button>
          <button class="btn-xs btn-xs-ghost" data-autofetch="${escapeHtml(t.id)}">Auto-fetch logo</button>
          <button class="btn-xs btn-xs-ghost" data-cancel-edit="${escapeHtml(t.id)}">Cancel</button>
        </div>
      </div>
    `;
  }

  function bindTableActions(root) {
    qsa('[data-approve]', root).forEach(btn => btn.addEventListener('click', () => approveTool(btn.dataset.approve)));
    qsa('[data-delete]', root).forEach(btn => btn.addEventListener('click', () => deleteTool(btn.dataset.delete)));
    qsa('[data-toggle-featured]', root).forEach(btn => btn.addEventListener('click', () => toggleFeatured(btn.dataset.toggleFeatured)));
    qsa('[data-edit]', root).forEach(btn => btn.addEventListener('click', () => toggleEdit(btn.dataset.edit)));
    qsa('[data-cancel-edit]', root).forEach(btn => btn.addEventListener('click', () => toggleEdit(btn.dataset.cancelEdit, false)));
    qsa('[data-save-edit]', root).forEach(btn => btn.addEventListener('click', () => saveEdit(btn.dataset.saveEdit)));
    qsa('[data-autofetch]', root).forEach(btn => btn.addEventListener('click', () => autoFetchForEdit(btn.dataset.autofetch)));
    qsa('[data-seo-edit]', root).forEach(btn => btn.addEventListener('click', () => autoSeoTagsForEdit(btn.dataset.seoEdit)));
    qsa('[data-health]', root).forEach(btn => btn.addEventListener('click', () => checkToolHealth(btn.dataset.health, btn)));
    qsa('[data-select-id]', root).forEach(cb => cb.addEventListener('change', () => {
      const id = cb.getAttribute('data-select-id');
      if (cb.checked) state.selectedIds.add(id); else state.selectedIds.delete(id);
      syncBulkBar(getFilteredTools());
    }));
  }

  function getFilteredTools() {
    const q = state.toolFilter.trim().toLowerCase();
    let list = state.tools.slice().sort((a,b) => {
      if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
      return (b.clicks||0) - (a.clicks||0);
    });
    if (q) {
      list = list.filter(t => [t.name, t.category, t.status, t.url, ...(t.tags||[])].join(' ').toLowerCase().includes(q));
    }
    return list;
  }
  function renderUsers() {
    const tbody = $('usersTableBody');
    if (!state.users.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-row">No users yet.</td></tr>';
      return;
    }
    tbody.innerHTML = state.users.map(u => `
      <tr>
        <td>
          <div class="table-user">
            <span class="user-avatar">${escapeHtml((u.name||u.email||'U').charAt(0).toUpperCase())}</span>
            <span class="table-user-name">${escapeHtml(u.name || '')}</span>
          </div>
        </td>
        <td>${escapeHtml(u.email || '')}</td>
        <td><span class="status-pill ${u.role === 'admin' ? 'status-approved' : 'status-neutral'}">${escapeHtml(u.role || 'user')}</span></td>
        <td>${fmtDate(u.created_at)}</td>
      </tr>
    `).join('');
  }

  function renderReviews() {
    const tbody = $('reviewsTableBody');
    if (!state.reviews.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-row">No reviews yet.</td></tr>';
      return;
    }
    tbody.innerHTML = state.reviews.slice(0, 50).map(r => `
      <tr>
        <td class="table-strong">${escapeHtml(r.tool_name || '')}</td>
        <td>${escapeHtml(r.user_name || '')}</td>
        <td class="table-nowrap"><span class="admin-review-stars">${'★'.repeat(Number(r.rating||0))}</span> <span class="muted small">${Number(r.rating||0)}/5</span></td>
        <td>
          <div class="table-clamp" title="${escapeHtml(r.comment||'')}">${escapeHtml(r.comment || '')}</div>
          ${r.admin_reply ? `<div class="admin-reply-bubble"><strong>Official reply</strong><span>${escapeHtml(r.admin_reply)}</span></div>` : ''}
          <form class="admin-reply-form" data-reply-form="${escapeHtml(r.id)}">
            <input class="input" name="reply" maxlength="1000" placeholder="Official reply..." value="${escapeHtml(r.admin_reply || '')}" aria-label="Official reply" />
            <button class="btn-xs btn-xs-primary" type="submit">${r.admin_reply ? 'Update' : 'Reply'}</button>
          </form>
        </td>
        <td><button class="btn-xs btn-xs-danger" data-delete-review="${escapeHtml(r.id)}">Delete</button></td>
      </tr>
    `).join('');
    qsa('[data-delete-review]', tbody).forEach(btn => btn.addEventListener('click', () => deleteReview(btn.dataset.deleteReview)));
    qsa('[data-reply-form]', tbody).forEach(form => form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = form.dataset.replyForm;
      const input = form.elements.namedItem('reply');
      try {
        await api(`/api/admin/reviews/${encodeURIComponent(id)}/reply`, { method: 'PUT', body: { reply: input ? input.value : '' } });
        showToast('Official reply saved.', 'success');
        await loadReviews();
      } catch (err) {
        fail('Reply failed', err);
        showToast('Reply failed: ' + (err.message || 'Unknown error'), 'error');
      }
    }));
  }

  function renderReports() {
    const tbody = $('reportsTableBody');
    const count = $('adminReportCount');
    if (count) count.textContent = String(state.reports.length);
    if (!tbody) return;
    if (!state.reports.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-row">No broken link reports. All links look healthy.</td></tr>';
      return;
    }
    tbody.innerHTML = state.reports.slice(0, 100).map(r => `
      <tr>
        <td>
          <div class="table-tool">
            <div style="min-width:0;">
              <div class="table-tool-name">${escapeHtml(r.tool_name || 'Deleted tool')}</div>
              <div class="table-tool-url" title="${escapeHtml(r.tool_url || '')}">${escapeHtml(domainFromUrl(r.tool_url) || r.tool_url || '')}</div>
            </div>
          </div>
        </td>
        <td><div class="table-clamp" title="${escapeHtml(r.reason || '')}">${escapeHtml(r.reason || 'Broken link')}</div></td>
        <td class="table-nowrap">${fmtDate(r.created_at)}</td>
        <td>
          <div class="table-actions">
            <button class="btn-xs btn-xs-ghost" data-report-health="${escapeHtml(r.tool_id)}">Check Health</button>
            <button class="btn-xs btn-xs-ghost" data-report-edit="${escapeHtml(r.tool_id)}">Edit</button>
            <button class="btn-xs btn-xs-danger" data-report-delete="${escapeHtml(r.id)}">Delete</button>
          </div>
        </td>
      </tr>
    `).join('');
    qsa('[data-report-health]', tbody).forEach(btn => btn.addEventListener('click', () => checkToolHealth(btn.dataset.reportHealth, btn)));
    qsa('[data-report-edit]', tbody).forEach(btn => btn.addEventListener('click', () => {
      renderToolsTable();
      const row = document.getElementById(`edit-row-${btn.dataset.reportEdit}`);
      if (row) {
        row.style.display = 'table-row';
        row.scrollIntoView({ block: 'center' });
      } else {
        showToast('This tool no longer exists in the catalog.', 'error');
      }
    }));
    qsa('[data-report-delete]', tbody).forEach(btn => btn.addEventListener('click', () => deleteReport(btn.dataset.reportDelete)));
  }

  async function deleteReport(id) {
    if (!confirm('Clear this report? The tool itself stays in the catalog.')) return;
    try {
      await api(`/api/admin/reports/${encodeURIComponent(id)}`, { method: 'DELETE' });
      showToast('Report cleared.', 'success');
      await loadReports();
    } catch (err) {
      fail('Delete report failed', err);
      showToast('Delete report failed: ' + (err.message || 'Unknown error'), 'error');
    }
  }

  function renderClaims() {
    const tbody = $('claimsTableBody');
    const count = $('adminClaimCount');
    if (count) count.textContent = String(state.claims.length);
    if (!tbody) return;
    if (!state.claims.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-row">No creator claims yet.</td></tr>';
      return;
    }
    tbody.innerHTML = state.claims.slice(0, 100).map(c => `
      <tr>
        <td>
          <div class="table-tool">
            <div style="min-width:0;">
              <div class="table-tool-name">${escapeHtml(c.tool_name || 'Deleted tool')}</div>
              <div class="table-tool-url" title="${escapeHtml(c.tool_url || '')}">${escapeHtml(domainFromUrl(c.tool_url) || '')}</div>
            </div>
          </div>
        </td>
        <td>
          <div class="table-strong">${escapeHtml(c.maker_name || '')}</div>
          <div class="table-tool-url">${escapeHtml(c.maker_email || '')}</div>
        </td>
        <td>${c.backlink_url ? `<a class="inline-link" href="${escapeHtml(c.backlink_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(domainFromUrl(c.backlink_url) || 'link')}</a>` : '<span class="muted">-</span>'}</td>
        <td><span class="status-pill ${c.status === 'approved' ? 'status-approved' : c.status === 'rejected' ? 'status-rejected' : 'status-pending'}">${escapeHtml(c.status || 'pending')}</span></td>
        <td>
          <div class="table-actions">
            ${c.status !== 'approved' ? `<button class="btn-xs btn-xs-primary" data-claim-approve="${escapeHtml(c.id)}">Approve</button>` : ''}
            ${c.status !== 'rejected' ? `<button class="btn-xs btn-xs-ghost" data-claim-reject="${escapeHtml(c.id)}">Reject</button>` : ''}
          </div>
        </td>
      </tr>
    `).join('');
    qsa('[data-claim-approve]', tbody).forEach(btn => btn.addEventListener('click', () => claimAction(btn.dataset.claimApprove, 'approve')));
    qsa('[data-claim-reject]', tbody).forEach(btn => btn.addEventListener('click', () => claimAction(btn.dataset.claimReject, 'reject')));
  }

  async function claimAction(id, action) {
    try {
      const data = await api(`/api/admin/claims/${encodeURIComponent(id)}/${action}`, { method: 'POST', body: {} });
      showToast(data.message || `Claim ${action}d.`, 'success');
      await Promise.all([loadClaims(), loadTools()]);
    } catch (err) {
      fail(`Claim ${action} failed`, err);
      showToast(`Claim ${action} failed: ` + (err.message || 'Unknown error'), 'error');
    }
  }

  function renderAdminPrompts() {
    const wrap = $('adminPromptList');
    const count = $('adminPromptCount');
    if (count) count.textContent = String(state.prompts.length);
    if (!wrap) return;
    if (!state.prompts.length) {
      wrap.innerHTML = '<p class="muted small admin-empty-note">No prompts yet. Add one above.</p>';
      return;
    }
    wrap.innerHTML = state.prompts.map(p => `
      <article class="admin-stack-item">
        <div class="admin-stack-main">
          <strong>${escapeHtml(p.title)}</strong>
          <div class="admin-stack-chain">${escapeHtml(p.category || 'General')} · ${escapeHtml(p.role_tag || 'all')} · ${Number(p.copies || 0)} copies</div>
        </div>
        <button class="btn-xs btn-xs-danger" data-delete-prompt="${escapeHtml(p.id)}">Delete</button>
      </article>
    `).join('');
    qsa('[data-delete-prompt]', wrap).forEach(btn => btn.addEventListener('click', () => deletePromptAdmin(btn.dataset.deletePrompt)));
  }

  async function addPrompt(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const feedback = $('addPromptFeedback');
    const payload = {
      title: form.title.value.trim(),
      category: form.category.value.trim() || 'General',
      role_tag: form.role_tag.value,
      prompt_text: form.prompt_text.value.trim()
    };
    if (!payload.title || !payload.prompt_text) { setFeedback(feedback, 'Title and prompt text are required.', 'error'); return; }
    const btn = $('addPromptBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Adding...'; }
    try {
      await api('/api/admin/prompts', { method: 'POST', body: payload });
      form.reset();
      setFeedback(feedback, 'Prompt added.', 'success');
      showToast('Prompt added.', 'success');
      await loadPromptsAdmin();
    } catch (err) {
      setFeedback(feedback, err.message || 'Could not add prompt.', 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Add prompt'; }
    }
  }

  async function deletePromptAdmin(id) {
    if (!confirm('Delete this prompt?')) return;
    try {
      await api(`/api/admin/prompts/${encodeURIComponent(id)}`, { method: 'DELETE' });
      showToast('Prompt deleted.', 'success');
      await loadPromptsAdmin();
    } catch (err) {
      fail('Delete prompt failed', err);
    }
  }

  function renderInquiries() {
    const tbody = $('inquiriesTableBody');
    const count = $('adminInquiryCount');
    if (count) count.textContent = String(state.inquiries.length);
    if (!tbody) return;
    if (!state.inquiries.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-row">No sponsor inquiries yet.</td></tr>';
      return;
    }
    tbody.innerHTML = state.inquiries.slice(0, 100).map(x => `
      <tr>
        <td class="table-strong">${escapeHtml(x.tool_name || '')}</td>
        <td>${x.website_url ? `<a class="inline-link" href="${escapeHtml(x.website_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(domainFromUrl(x.website_url) || 'link')}</a>` : '<span class="muted">-</span>'}</td>
        <td>${escapeHtml(x.contact_email || '')}</td>
        <td><div class="table-clamp" title="${escapeHtml(x.message || '')}">${escapeHtml(x.message || '')}</div></td>
        <td class="table-nowrap">${fmtDate(x.created_at)}</td>
        <td><button class="btn-xs btn-xs-danger" data-delete-inquiry="${escapeHtml(x.id)}">Delete</button></td>
      </tr>
    `).join('');
    qsa('[data-delete-inquiry]', tbody).forEach(btn => btn.addEventListener('click', () => deleteInquiry(btn.dataset.deleteInquiry)));
  }

  async function deleteInquiry(id) {
    if (!confirm('Delete this inquiry?')) return;
    try {
      await api(`/api/admin/inquiries/${encodeURIComponent(id)}`, { method: 'DELETE' });
      showToast('Inquiry deleted.', 'success');
      await loadInquiries();
    } catch (err) {
      fail('Delete inquiry failed', err);
    }
  }

  async function runDiscoveryNow() {
    const btn = $('runDiscoverBtn');
    const log = $('radarLog');
    if (btn) { btn.disabled = true; btn.textContent = 'Scanning...'; }
    if (log) log.textContent = 'Contacting Hacker News and GitHub, scraping candidates...';
    try {
      const data = await api('/api/admin/discover-now', { method: 'POST', body: {} });
      const lines = [
        `Checked ${data.checkedCount || 0} candidate(s), added ${data.addedCount || 0} tool(s).`,
        data.published ? 'Saved as approved (auto-publish ON).' : 'Saved as pending (auto-publish OFF).'
      ];
      (data.toolsAdded || []).forEach(t => lines.push(`+ ${t.name} -> ${t.url} [${t.category}] #${(t.tags || []).join(' #')}`));
      if (!data.addedCount) lines.push('No new unique tools this run - the catalog already covers these domains.');
      if (log) log.textContent = lines.join('\n');
      showToast(`Radar added ${data.addedCount || 0} tool(s).`, 'success');
      await Promise.all([loadTools(), loadSummary(), loadRadarSettings()]);
    } catch (err) {
      if (log) log.textContent = 'Radar failed: ' + (err.message || 'Unknown error');
      fail('Trending discovery failed', err);
      showToast('Trending radar failed: ' + (err.message || 'Unknown error'), 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Run Trending Radar Now'; }
    }
  }

  async function saveRadarSettings() {
    try {
      const data = await api('/api/admin/settings', {
        method: 'POST',
        body: {
          auto_discover_enabled: !!($('autoDiscoverToggle') && $('autoDiscoverToggle').checked),
          auto_discover_publish: !!($('autoPublishToggle') && $('autoPublishToggle').checked)
        }
      });
      const s = data.settings || {};
      const log = $('radarLog');
      if (log) log.textContent = `Settings saved. Auto-discover ${String(s.auto_discover_enabled) === '0' ? 'OFF' : 'ON'}, auto-publish ${String(s.auto_discover_publish) === '0' ? 'OFF' : 'ON'}.`;
      showToast('Radar settings saved.', 'success');
    } catch (err) {
      fail('Save radar settings failed', err);
      showToast('Could not save radar settings: ' + (err.message || 'Unknown error'), 'error');
    }
  }

  // ----------------------------- Actions -----------------------------
  async function addTool(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const feedback = $('addToolFeedback');
    const payload = {
      name: form.name.value.trim(),
      url: form.url.value.trim(),
      category: form.category.value,
      badge: form.badge.value.trim(),
      tags: form.tags.value.trim(),
      description: form.description.value.trim(),
      logo: form.logo.value.trim(),
      trending_score: Number(form.trending_score.value || 0),
      featured: form.featured.checked,
      is_new: form.is_new.checked,
      pricing: form.pricing ? form.pricing.value : 'free',
      no_login: form.no_login ? form.no_login.checked : true,
      no_watermark: form.no_watermark ? form.no_watermark.checked : true,
      open_source: form.open_source ? form.open_source.checked : false,
      is_my_tool: !!(form.is_my_tool && form.is_my_tool.checked),
      free_limit: form.free_limit ? form.free_limit.value.trim() : '',
      maker_changelog: form.maker_changelog ? form.maker_changelog.value.trim() : '',
      is_promoted: !!(form.is_promoted && form.is_promoted.checked),
      is_verified_maker: !!(form.is_verified_maker && form.is_verified_maker.checked)
    };
    if (!payload.name || !payload.url) { setFeedback(feedback, 'Name and URL are required.', 'error'); return; }
    const btn = $('addToolBtn');
    btn.disabled = true; btn.textContent = 'Adding...';
    setFeedback(feedback, '');
    try {
      await api('/api/admin/tools', { method: 'POST', body: payload });
      form.reset();
      form.trending_score.value = 70;
      setFeedback(feedback, 'Tool added successfully.', 'success');
      showToast('Tool added.', 'success');
      await refreshAll();
    } catch (err) {
      setFeedback(feedback, err.message || 'Failed to add tool.', 'error');
      fail('Add tool failed', err);
    } finally {
      btn.disabled = false; btn.textContent = 'Add tool';
    }
  }

  async function autoSeoTagsForAdd() {
    const form = $('addToolForm');
    const btn = $('autoSeoTagsBtn');
    const feedback = $('addToolFeedback');
    if (!form) return;
    const val = (n) => { const el = form.elements.namedItem(n); return el ? el.value.trim() : ''; };
    const name = val('name');
    const description = val('description');
    const url = val('url');
    if (!name && !description) { setFeedback(feedback, 'Add a tool name or description first.', 'error'); return; }
    if (btn) { btn.disabled = true; btn.textContent = 'Generating...'; }
    try {
      const data = await api('/api/admin/seo-tags', { method: 'POST', body: { name, description, url } });
      const tags = form.elements.namedItem('tags');
      if (tags) tags.value = (data.tags || []).join(', ');
      const cat = form.elements.namedItem('category');
      if (cat && (!cat.value || cat.value === 'Other') && data.category) cat.value = data.category;
      setFeedback(feedback, `SEO tags generated: ${(data.tags || []).join(', ')}`, 'success');
    } catch (err) {
      setFeedback(feedback, err.message || 'Could not generate tags.', 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Auto-Generate SEO Tags'; }
    }
  }

  async function autoSeoTagsForEdit(id) {
    const wrap = document.getElementById(`edit-form-${id}`);
    if (!wrap) return;
    const val = (n) => { const el = wrap.querySelector(`[data-f="${n}"]`); return el ? el.value.trim() : ''; };
    const name = val('name');
    const description = val('description');
    const url = val('url');
    if (!name && !description) { showToast('Add a name or description first.', 'error'); return; }
    try {
      const data = await api('/api/admin/seo-tags', { method: 'POST', body: { name, description, url } });
      const tags = wrap.querySelector('[data-f="tags"]');
      if (tags) tags.value = (data.tags || []).join(', ');
      const cat = wrap.querySelector('[data-f="category"]');
      if (cat && (!cat.value || cat.value === 'Other') && data.category) cat.value = data.category;
      showToast('SEO tags generated.', 'success');
    } catch (err) {
      showToast(err.message || 'Could not generate tags.', 'error');
    }
  }

  async function autoFetchLogoForAdd() {
    const form = $('addToolForm');
    const url = form.url.value.trim();
    const feedback = $('addToolFeedback');
    if (!url) { setFeedback(feedback, 'Enter a website URL first.', 'error'); return; }
    const btn = $('autoFetchLogoBtn');
    btn.disabled = true; btn.textContent = 'Fetching...';
    setFeedback(feedback, '');
    try {
      const data = await api('/api/admin/scrape-logo', { method: 'POST', body: { url } });
      if (data.logo) {
        form.logo.value = data.logo;
        setFeedback(feedback, `Logo found: ${data.logo}`, 'success');
      } else {
        setFeedback(feedback, 'No logo found. You can paste a logo URL manually.', 'error');
      }
    } catch (err) {
      setFeedback(feedback, err.message || 'Could not fetch logo.', 'error');
    } finally {
      btn.disabled = false; btn.textContent = 'Auto-fetch logo';
    }
  }

  async function fetchMissingLogos() {
    const btn = $('fetchMissingLogosBtn');
    if (!btn) return;
    const original = btn.textContent;
    btn.disabled = true;
    let updated = 0;
    let remaining = 1;
    let rounds = 0;
    try {
      while (remaining > 0 && rounds < 12) {
        btn.textContent = `Fetching logos… ${updated} updated`;
        const data = await api('/api/admin/tools/fetch-logos', {
          method: 'POST',
          body: { missingOnly: true, limit: 12 }
        });
        updated += Number(data.updated || 0);
        remaining = Number(data.remaining || 0);
        rounds += 1;
        if (!Number(data.processed || 0)) break;
      }
      showToast(`Logo fetch finished: ${updated} updated${remaining ? `, ${remaining} still missing` : ''}.`, 'success');
      await refreshAll();
    } catch (err) {
      fail('Logo fetch failed', err);
      showToast('Logo fetch failed: ' + (err.message || 'Unknown error'), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  }

  async function approveTool(id) {
    try {
      await api(`/api/admin/tools/${encodeURIComponent(id)}/approve`, { method: 'POST', body: {} });
      showToast('Tool approved.', 'success');
      await refreshAll();
    } catch (err) {
      fail('Approve failed', err);
      showToast('Approve failed: ' + (err.message || 'Unknown error'), 'error');
    }
  }

  async function deleteTool(id) {
    const tool = state.tools.find(t => t.id === id);
    const name = tool ? tool.name : 'this tool';
    if (!confirm(`Delete "${name}"? This cannot be undone.`)) return;
    clearAdminError();
    try {
      await api(`/api/admin/tools/${encodeURIComponent(id)}`, { method: 'DELETE' });
      state.selectedIds.delete(id);
      showToast('Tool deleted.', 'success');
      await refreshAll();
    } catch (err) {
      fail('Delete failed', err);
      showToast('Delete failed: ' + (err.message || 'Unknown error'), 'error');
    }
  }

  async function deleteSelectedTools() {
    const ids = [...state.selectedIds];
    if (!ids.length) { showToast('Select at least one tool to delete.', 'error'); return; }
    if (!confirm(`Delete ${ids.length} selected tool(s)? This cannot be undone.`)) return;
    clearAdminError();
    const btn = $('deleteSelectedBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Deleting...'; }
    try {
      const data = await api('/api/admin/tools/bulk-delete', { method: 'POST', body: { ids } });
      state.selectedIds.clear();
      showToast(`Deleted ${data.deleted ?? ids.length} tool(s).`, 'success');
      await refreshAll();
    } catch (err) {
      fail('Bulk delete failed', err);
      showToast('Bulk delete failed: ' + (err.message || 'Unknown error'), 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Delete Selected'; }
    }
  }

  async function clearAllTools() {
    if (!state.tools.length) { showToast('There are no tools to delete.', 'error'); return; }
    if (!confirm(`Delete ALL ${state.tools.length} tools (including all starter tools)? This cannot be undone.`)) return;
    if (!confirm('Final confirmation: this clears the entire catalog. Continue?')) return;
    clearAdminError();
    const btn = $('clearAllToolsBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Clearing...'; }
    try {
      const data = await api('/api/admin/tools/bulk-delete', { method: 'POST', body: { mode: 'all' } });
      state.selectedIds.clear();
      showToast(`Cleared ${data.deleted ?? state.tools.length} tool(s). Starter tools will not be re-seeded.`, 'success');
      await refreshAll();
    } catch (err) {
      fail('Clear all failed', err);
      showToast('Clear all failed: ' + (err.message || 'Unknown error'), 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Clear Starter Tools'; }
    }
  }

  async function toggleFeatured(id) {
    const tool = state.tools.find(t => t.id === id);
    if (!tool) return;
    try {
      await api(`/api/admin/tools/${encodeURIComponent(id)}`, { method: 'PUT', body: { featured: !tool.featured } });
      showToast(!tool.featured ? 'Tool featured.' : 'Tool unfeatured.', 'success');
      await refreshAll();
    } catch (err) {
      fail('Update failed', err);
      showToast('Update failed: ' + (err.message || 'Unknown error'), 'error');
    }
  }

  function toggleEdit(id, force) {
    const row = document.getElementById(`edit-row-${id}`);
    if (!row) return;
    const show = typeof force === 'boolean' ? force : row.style.display === 'none';
    // close others
    qsa('.edit-row').forEach(r => { if (r.id !== `edit-row-${id}`) r.style.display = 'none'; });
    row.style.display = show ? 'table-row' : 'none';
  }

  function readEditForm(id) {
    const wrap = document.getElementById(`edit-form-${id}`);
    if (!wrap) return null;
    const get = (name) => wrap.querySelector(`[data-f="${name}"]`);
    return {
      name: get('name').value.trim(),
      url: get('url').value.trim(),
      category: get('category').value.trim(),
      badge: get('badge').value.trim(),
      description: get('description').value.trim(),
      tags: get('tags').value.trim(),
      logo: get('logo').value.trim(),
      trending_score: Number(get('trending_score').value || 0),
      status: get('status').value,
      featured: get('featured').checked,
      is_new: get('is_new').checked,
      pricing: get('pricing') ? get('pricing').value : 'free',
      no_login: get('no_login') ? get('no_login').checked : true,
      no_watermark: get('no_watermark') ? get('no_watermark').checked : true,
      open_source: get('open_source') ? get('open_source').checked : false,
      is_my_tool: get('is_my_tool') ? get('is_my_tool').checked : false,
      free_limit: get('free_limit') ? get('free_limit').value.trim() : '',
      maker_changelog: get('maker_changelog') ? get('maker_changelog').value.trim() : '',
      is_promoted: get('is_promoted') ? get('is_promoted').checked : false,
      is_verified_maker: get('is_verified_maker') ? get('is_verified_maker').checked : false
    };
  }

  async function saveEdit(id) {
    const payload = readEditForm(id);
    if (!payload) return;
    if (!payload.name || !payload.url) { showToast('Name and URL are required.', 'error'); return; }
    try {
      await api(`/api/admin/tools/${encodeURIComponent(id)}`, { method: 'PUT', body: payload });
      showToast('Tool updated.', 'success');
      await refreshAll();
    } catch (err) {
      fail('Update failed', err);
      showToast('Update failed: ' + (err.message || 'Unknown error'), 'error');
    }
  }

  async function autoFetchForEdit(id) {
    const wrap = document.getElementById(`edit-form-${id}`);
    if (!wrap) return;
    const url = wrap.querySelector('[data-f="url"]').value.trim();
    const logoInput = wrap.querySelector('[data-f="logo"]');
    if (!url) { showToast('Enter a URL first.', 'error'); return; }
    try {
      const data = await api('/api/admin/scrape-logo', { method: 'POST', body: { url } });
      if (data.logo) {
        logoInput.value = data.logo;
        showToast('Logo fetched.', 'success');
      } else {
        showToast('No logo found.', 'error');
      }
    } catch (err) {
      showToast(err.message || 'Could not fetch logo.', 'error');
      fail('Logo fetch failed', err);
    }
  }

  async function checkToolHealth(id, btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'Checking...'; }
    try {
      const data = await api(`/api/admin/tools/${encodeURIComponent(id)}/check-health`, { method: 'POST', body: {} });
      const h = data.health || {};
      showToast(`Health: ${h.uptime_status || 'unknown'}${h.uptime_ms ? ` (${h.uptime_ms}ms)` : ''}`, h.uptime_status === 'offline' ? 'error' : 'success');
      await refreshAll();
    } catch (err) {
      fail('Health check failed', err);
      showToast('Health check failed: ' + (err.message || 'Unknown error'), 'error');
    } finally {
      if (btn && document.body.contains(btn)) { btn.disabled = false; btn.textContent = 'Check health'; }
    }
  }

  function renderStackToolPicker() {
    const wrap = $('stackToolPick');
    if (!wrap) return;
    const approved = state.tools.filter(t => t.status === 'approved').slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    if (!approved.length) {
      wrap.innerHTML = '<p class="muted small">Add an approved tool first, then build a stack.</p>';
      return;
    }
    const checkedIds = new Set(qsa('input[type="checkbox"]:checked', wrap).map(cb => cb.value));
    wrap.innerHTML = approved.map(t => `
      <label class="stack-pick-item">
        <input type="checkbox" value="${escapeHtml(t.id)}" ${checkedIds.has(t.id) ? 'checked' : ''} />
        <span class="stack-pick-name">${escapeHtml(t.name)}</span>
        <span class="stack-pick-cat">${escapeHtml(t.category || 'Other')}</span>
      </label>
    `).join('');
  }

  function renderAdminStacks() {
    const wrap = $('adminStacksList');
    const count = $('adminStackCount');
    if (count) count.textContent = String(state.stacks.length);
    if (!wrap) return;
    if (!state.stacks.length) {
      wrap.innerHTML = '<p class="muted small admin-empty-note">No workflow stacks yet. Create one above to surface it on the storefront.</p>';
      return;
    }
    wrap.innerHTML = state.stacks.map(s => {
      const names = (s.tools || []).map(t => escapeHtml(t.name)).join(' <span class="muted">→</span> ');
      return `
        <article class="admin-stack-item">
          <div class="admin-stack-main">
            <strong>${escapeHtml(s.title)}</strong>
            <div class="admin-stack-chain">${names || '<span class="muted">No live tools</span>'}</div>
            <div class="admin-stack-meta">${(s.tool_ids || []).length} steps · ${Number(s.clicks || 0).toLocaleString()} launches</div>
          </div>
          <button class="btn-xs btn-xs-danger" data-delete-stack="${escapeHtml(s.id)}">Delete</button>
        </article>
      `;
    }).join('');
    qsa('[data-delete-stack]', wrap).forEach(btn => btn.addEventListener('click', () => deleteStack(btn.dataset.deleteStack)));
  }

  async function addStack(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const feedback = $('addStackFeedback');
    const titleInput = form.elements.namedItem('title');
    const descInput = form.elements.namedItem('description');
    const title = titleInput ? titleInput.value.trim() : '';
    const description = descInput ? descInput.value.trim() : '';
    const toolIds = qsa('#stackToolPick input[type="checkbox"]:checked').map(cb => cb.value);
    if (title.length < 3) { setFeedback(feedback, 'Enter a stack title (at least 3 characters).', 'error'); return; }
    if (toolIds.length < 2) { setFeedback(feedback, 'Pick at least two tools for the workflow chain.', 'error'); return; }
    const btn = $('addStackBtn');
    btn.disabled = true; btn.textContent = 'Creating...';
    setFeedback(feedback, '');
    try {
      await api('/api/admin/stacks', { method: 'POST', body: { title, description, tool_ids: toolIds } });
      form.reset();
      qsa('#stackToolPick input[type="checkbox"]').forEach(cb => { cb.checked = false; });
      setFeedback(feedback, 'Workflow stack created.', 'success');
      showToast('Workflow stack created.', 'success');
      await loadStacks();
    } catch (err) {
      setFeedback(feedback, err.message || 'Could not create stack.', 'error');
      fail('Create stack failed', err);
    } finally {
      btn.disabled = false; btn.textContent = 'Create stack';
    }
  }

  async function deleteStack(id) {
    if (!confirm('Delete this workflow stack? The tools themselves stay in the catalog.')) return;
    clearAdminError();
    try {
      await api(`/api/admin/stacks/${encodeURIComponent(id)}`, { method: 'DELETE' });
      showToast('Workflow stack deleted.', 'success');
      await loadStacks();
    } catch (err) {
      fail('Delete stack failed', err);
      showToast('Delete stack failed: ' + (err.message || 'Unknown error'), 'error');
    }
  }

  function renderRequests() {
    const tbody = $('requestsTableBody');
    const count = $('adminRequestCount');
    if (count) count.textContent = String(state.requests.filter(r => (r.status || 'open') === 'open').length);
    if (!tbody) return;
    if (!state.requests.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-row">No tool requests yet.</td></tr>';
      return;
    }
    tbody.innerHTML = state.requests.slice(0, 100).map(r => `
      <tr>
        <td class="table-strong">${escapeHtml(r.query || '')}</td>
        <td><div class="table-clamp" title="${escapeHtml(r.notes || '')}">${escapeHtml(r.notes || '—')}</div></td>
        <td>${Number(r.votes || 0)}</td>
        <td class="table-nowrap">${fmtDate(r.created_at)}</td>
        <td><button class="btn-xs btn-xs-danger" data-delete-request="${escapeHtml(r.id)}">Delete</button></td>
      </tr>
    `).join('');
    qsa('[data-delete-request]', tbody).forEach(btn => btn.addEventListener('click', () => deleteRequest(btn.dataset.deleteRequest)));
  }

  async function deleteRequest(id) {
    if (!confirm('Delete this tool request?')) return;
    clearAdminError();
    try {
      await api(`/api/admin/requests/${encodeURIComponent(id)}`, { method: 'DELETE' });
      showToast('Tool request removed.', 'success');
      await loadRequests();
    } catch (err) {
      fail('Delete request failed', err);
      showToast('Delete request failed: ' + (err.message || 'Unknown error'), 'error');
    }
  }

  async function deleteReview(id) {
    if (!confirm('Delete this review?')) return;
    try {
      await api(`/api/admin/reviews/${encodeURIComponent(id)}`, { method: 'DELETE' });
      showToast('Review deleted.', 'success');
      await Promise.all([loadSummary(), loadReviews()]);
    } catch (err) {
      fail('Review delete failed', err);
      showToast('Review delete failed: ' + (err.message || 'Unknown error'), 'error');
    }
  }

  // ----------------------------- Init -----------------------------
  async function init() {
    const ok = await checkAuth();
    if (!ok) return;

    $('adminLogoutBtn').addEventListener('click', logout);
    $('refreshAdminBtn').addEventListener('click', async () => {
      $('refreshAdminBtn').disabled = true;
      try { await refreshAll(); showToast('Refreshed.', 'success'); }
      catch (e) { fail('Refresh failed', e); showToast('Refresh failed: ' + (e.message || 'Unknown error'), 'error'); }
      finally { $('refreshAdminBtn').disabled = false; }
    });
    $('addToolForm').addEventListener('submit', addTool);
    const addPromptForm = $('addPromptForm');
    if (addPromptForm) addPromptForm.addEventListener('submit', addPrompt);
    const addStackForm = $('addStackForm');
    if (addStackForm) addStackForm.addEventListener('submit', addStack);
    $('autoFetchLogoBtn').addEventListener('click', autoFetchLogoForAdd);
    if ($('autoSeoTagsBtn')) $('autoSeoTagsBtn').addEventListener('click', autoSeoTagsForAdd);
    $('adminToolSearch').addEventListener('input', (e) => {
      state.toolFilter = e.target.value;
      renderToolsTable();
    });

    const selectAll = $('selectAllTools');
    if (selectAll) selectAll.addEventListener('change', () => {
      const visible = getFilteredTools();
      visible.forEach(t => {
        if (selectAll.checked) state.selectedIds.add(t.id);
        else state.selectedIds.delete(t.id);
      });
      renderToolsTable();
    });
    const deleteSelected = $('deleteSelectedBtn');
    if (deleteSelected) deleteSelected.addEventListener('click', deleteSelectedTools);
    const fetchLogos = $('fetchMissingLogosBtn');
    if (fetchLogos) fetchLogos.addEventListener('click', fetchMissingLogos);
    const clearAll = $('clearAllToolsBtn');
    if (clearAll) clearAll.addEventListener('click', clearAllTools);

    const runBtn = $('runDiscoverBtn');
    if (runBtn) runBtn.addEventListener('click', runDiscoveryNow);
    const autoToggle = $('autoDiscoverToggle');
    if (autoToggle) autoToggle.addEventListener('change', saveRadarSettings);
    const publishToggle = $('autoPublishToggle');
    if (publishToggle) publishToggle.addEventListener('change', saveRadarSettings);

    try {
      await refreshAll();
      await loadRadarSettings();
    } catch (err) {
      console.error(err);
      fail('Failed to load admin data', err);
      showToast('Failed to load admin data: ' + (err.message || 'Unknown error'), 'error');
      if (err.status === 401 || err.status === 403) {
        window.location.href = '/';
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
