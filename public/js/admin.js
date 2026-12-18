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
        <div style="min-height:100vh;display:grid;place-items:center;padding:24px;color:#EEF4FF;font-family:Inter,sans-serif;background:#030611;">
          <div style="max-width:520px;text-align:center;">
            <h1 style="font-family:'Plus Jakarta Sans',sans-serif;font-size:2rem;margin-bottom:10px;">Access denied</h1>
            <p style="color:#A8B9D6;line-height:1.8;margin-bottom:18px;">This page is for admins only. You are signed in as ${escapeHtml(state.user.email)}.</p>
            <a href="/" style="display:inline-flex;align-items:center;gap:8px;padding:12px 18px;border-radius:12px;background:#1D6BFF;color:white;text-decoration:none;font-weight:700;">Go to store</a>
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

  async function refreshAll() {
    await Promise.all([loadSummary(), loadTools(), loadUsers(), loadReviews()]);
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
        <td><span class="status-pill ${t.status === 'approved' ? 'status-approved' : 'status-pending'}">${escapeHtml(t.status || 'unknown')}</span></td>
        <td>${Number(t.clicks || 0).toLocaleString()}</td>
        <td>${t.featured ? '<span class="mini-badge featured">FEATURED</span> ' : ''}${t.is_new ? '<span class="mini-badge new">NEW</span>' : ''}</td>
        <td>
          <div class="table-actions">
            <button class="btn-xs btn-xs-ghost" data-edit="${escapeHtml(t.id)}">Edit</button>
            <button class="btn-xs btn-xs-ghost" data-toggle-featured="${escapeHtml(t.id)}">${t.featured ? 'Unfeature' : 'Feature'}</button>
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
      <label class="field"><span class="field-label">Status</span>
        <select class="input" data-f="status">
          <option value="approved" ${t.status==='approved'?'selected':''}>approved</option>
          <option value="pending" ${t.status==='pending'?'selected':''}>pending</option>
        </select>
      </label>
      <div class="field"><span class="field-label">Flags</span>
        <div class="check-row">
          <label class="check"><input type="checkbox" data-f="featured" ${t.featured?'checked':''}> Featured</label>
          <label class="check"><input type="checkbox" data-f="is_new" ${t.is_new?'checked':''}> New</label>
        </div>
      </div>
      <div class="field" style="display:flex; align-items:flex-end;">
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn-xs btn-xs-primary" data-save-edit="${escapeHtml(t.id)}">Save</button>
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
          <div style="display:flex; align-items:center; gap:10px;">
            <span class="user-avatar" style="width:28px;height:28px;font-size:0.62rem;">${escapeHtml((u.name||u.email||'U').charAt(0).toUpperCase())}</span>
            <span style="color:#EEF5FF; font-weight:600;">${escapeHtml(u.name || '')}</span>
          </div>
        </td>
        <td>${escapeHtml(u.email || '')}</td>
        <td><span class="status-pill ${u.role === 'admin' ? 'status-approved' : 'status-pending'}">${escapeHtml(u.role || 'user')}</span></td>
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
        <td style="color:#EEF5FF; font-weight:600;">${escapeHtml(r.tool_name || '')}</td>
        <td>${escapeHtml(r.user_name || '')}</td>
        <td><span style="color:#F6C76E; font-family:var(--font-mono);">${'â˜…'.repeat(Number(r.rating||0))}</span> <span class="muted" style="font-size:0.74rem;">${Number(r.rating||0)}/5</span></td>
        <td style="max-width:320px;"><div style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:320px;" title="${escapeHtml(r.comment||'')}">${escapeHtml(r.comment || '')}</div></td>
        <td><button class="btn-xs btn-xs-danger" data-delete-review="${escapeHtml(r.id)}">Delete</button></td>
      </tr>
    `).join('');
    qsa('[data-delete-review]', tbody).forEach(btn => btn.addEventListener('click', () => deleteReview(btn.dataset.deleteReview)));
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
      is_new: form.is_new.checked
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
      if (btn) { btn.disabled = false; btn.textContent = 'Delete selected'; }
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
      if (btn) { btn.disabled = false; btn.textContent = 'Clear all starter tools'; }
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
      is_new: get('is_new').checked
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
    $('autoFetchLogoBtn').addEventListener('click', autoFetchLogoForAdd);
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
    const clearAll = $('clearAllToolsBtn');
    if (clearAll) clearAll.addEventListener('click', clearAllTools);

    try {
      await refreshAll();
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
