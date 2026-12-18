/**
 * public/js/config.js - UseKit frontend runtime config
 *
 * REQUIRED FOR INFINITYFREE (frontend) -> RENDER (backend) DEPLOYMENT:
 * Set RENDER_API_BASE_URL to your actual Render Web Service URL.
 * Example: "https://usekit-api.onrender.com"
 *
 * Do NOT invent this URL. Use the real URL shown in your Render dashboard.
 * If the frontend is served by the same origin as the backend (local dev or
 * Render-hosted static), the code below uses same-origin automatically.
 */
(function () {
  'use strict';

  // TODO: Replace with your real Render Web Service URL before uploading to InfinityFree.
  var RENDER_API_BASE_URL = 'https://YOUR-RENDER-SERVICE.onrender.com';

  var host = String((window.location && window.location.hostname) || '').toLowerCase();
  var isLocal = host === 'localhost' || host === '127.0.0.1' || host === '' || host === '::1';

  // Same-origin for local/dev; Render URL for deployed frontend.
  window.USEKIT_API_BASE = (isLocal ? '' : String(RENDER_API_BASE_URL || '')).replace(/\/+$/, '');

  if (!isLocal && /YOUR-RENDER-SERVICE/i.test(window.USEKIT_API_BASE)) {
    console.error('[UseKit] API base URL is not configured. Set RENDER_API_BASE_URL in public/js/config.js to your real Render Web Service URL.');
  }
})();
