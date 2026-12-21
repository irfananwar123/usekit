/**
 * tool-page.js - Full-page tool detail renderer (SSR + SEO)
 *
 * Shared visual language with the static storefront (public/css/style.css).
 * The static frontend renders the same `.tp-*` markup client-side in app.js
 * when /tool/:slug is served by a static host.
 */
'use strict';

const seo = require('./seo');
const TFReviews = require('./public/js/reviews.js');

function esc(value) {
  return String(value == null ? '' : value)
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

function domainOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./i, ''); } catch { return ''; }
}

function humanTag(tag) {
  return String(tag || '').replace(/[-_]+/g, ' ').trim();
}

function pricingLabel(tool) {
  const p = String((tool && tool.pricing) || 'free').toLowerCase();
  if (p === 'paid') return 'Paid';
  if (p === 'freemium') return 'Freemium';
  return 'Free';
}

function pricingClass(tool) {
  const p = String((tool && tool.pricing) || 'free').toLowerCase();
  return ['free', 'freemium', 'paid'].includes(p) ? p : 'free';
}

function logoFallbackForUrl(url) {
  const d = domainOf(url);
  return d ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(d)}&sz=256` : '';
}

function logoCandidates(tool) {
  const d = domainOf(tool.url);
  const list = [];
  if (tool.logo) list.push(tool.logo);
  if (d) {
    list.push(`https://logo.clearbit.com/${encodeURIComponent(d)}`);
    list.push(`https://unavatar.io/${encodeURIComponent(d)}?fallback=false`);
    list.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(d)}&sz=256`);
    list.push(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(d)}.ico`);
    list.push(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(d)}.png`);
    list.push(`https://${d}/apple-touch-icon.png`);
    list.push(`https://${d}/favicon.svg`);
    list.push(`https://${d}/favicon.ico`);
    list.push(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(d)}.ico`);
  }
  const seen = new Set();
  return list.filter(u => {
    if (!u || seen.has(u) || !/^https?:\/\//i.test(u)) return false;
    seen.add(u);
    return true;
  });
}

function ratingForTool(tool, realReviews) {
  const base = TFReviews.getBaselineForTool(tool);
  const real = (Array.isArray(realReviews) ? realReviews : []).map(r => ({
    id: r.id,
    user_name: r.user_name || 'UseKit member',
    rating: Math.max(1, Math.min(5, Number(r.rating || 5))),
    comment: r.comment || '',
    created_at: r.created_at,
    helpful_count: Number(r.helpful_count || 0),
    verified: true,
    baseline: false
  }));
  if (!real.length) {
    return {
      avg: base.ratingAvg,
      count: base.ratingCount,
      reviews: base.reviews.map(r => ({ ...r, verified: false, baseline: true }))
    };
  }
  const realSum = real.reduce((s, r) => s + Number(r.rating || 0), 0);
  const totalCount = base.ratingCount + real.length;
  const avg = Math.round((((base.ratingAvg * base.ratingCount) + realSum) / totalCount) * 10) / 10;
  return {
    avg,
    count: totalCount,
    reviews: real.concat(base.reviews.map(r => ({ ...r, verified: false, baseline: true })))
  };
}

function highlightItems(tool) {
  const domain = domainOf(tool.url);
  const pricing = pricingClass(tool);
  const items = [];
  if (tool.no_login) {
    items.push({ title: 'No signup wall', body: 'Open the site and start working right away — no account needed for basic use.' });
  } else {
    items.push({ title: 'Save your work', body: 'Create a free account to keep projects, history, and preferences in sync.' });
  }
  if (pricing === 'free') {
    items.push({ title: 'Free to use', body: `${tool.free_limit || 'Free plan'} — no credit card required.` });
  } else if (pricing === 'freemium') {
    items.push({ title: 'Free tier available', body: `Start free: ${tool.free_limit || 'core features are free to try'}.` });
  } else {
    items.push({ title: 'Paid plan', body: 'A paid subscription is required for full access.' });
  }
  if (tool.no_watermark) {
    items.push({ title: 'Clean results', body: 'No forced watermark or branded overlay on your exports.' });
  } else {
    items.push({ title: 'Export options', body: 'Some free exports may include a watermark or usage limit.' });
  }
  if (tool.open_source) {
    items.push({ title: 'Open source', body: 'The source code is publicly available to inspect or self-host.' });
  } else {
    items.push({ title: 'Runs in your browser', body: `Open ${domain || 'the site'} on desktop, tablet, or phone — nothing to install.` });
  }
  return items.slice(0, 4);
}

function useCaseItems(tool) {
  const tags = (tool.tags || []).map(humanTag).filter(Boolean);
  const category = String(tool.category || 'everyday').toLowerCase();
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
  if (tool.is_my_tool) {
    out.push({ title: 'Official UseKit tool', body: 'Built and maintained by the UseKit team and offered to every visitor without an account.' });
  }
  return out.slice(0, 3);
}

const TAG_CAPABILITIES = {
  pdf: 'Merge, split, compress, or convert PDF files',
  image: 'Edit, resize, compress, or convert images',
  video: 'Trim, compress, or convert video clips',
  audio: 'Clean up, convert, or generate audio',
  ai: 'Generate drafts, answers, or media with AI assistance',
  writing: 'Draft, rewrite, and polish text',
  code: 'Write, format, or test code',
  developer: 'Debug, inspect, or ship developer workflows',
  design: 'Create layouts, mockups, and visual assets',
  screenshot: 'Capture and annotate screenshots',
  background: 'Remove or replace image backgrounds',
  transcription: 'Turn audio or video into text',
  translation: 'Translate text between languages',
  notes: 'Capture notes and organize ideas',
  presentation: 'Build slide decks and presentations',
  spreadsheet: 'Work with tables, formulas, and data',
  research: 'Collect sources and research a topic',
  chat: 'Chat with an assistant or your documents',
  security: 'Check links, files, and account security',
  privacy: 'Reduce tracking and protect your data',
  convert: 'Convert files between formats',
  compress: 'Shrink files without losing quality',
  qr: 'Create scannable QR codes',
  calculator: 'Run quick calculations and estimates',
  database: 'Organize records and structured data',
  whiteboard: 'Sketch ideas and collaborate on a canvas',
  calendar: 'Plan meetings and manage your schedule',
  collaboration: 'Work together with your team',
  music: 'Create or edit music and sound',
  voice: 'Generate or edit voice audio',
  color: 'Pick, preview, and build color palettes',
  icons: 'Find and export interface icons',
  seo: 'Improve search visibility and metadata',
  website: 'Build or inspect websites',
  resume: 'Polish resumes and career documents',
  'open-source': 'Inspect or self-host the source code'
};

function capabilityItems(tool) {
  const tags = (tool.tags || []).map(t => String(t).toLowerCase());
  const out = [];
  const seen = new Set();
  for (const tag of tags) {
    for (const [key, text] of Object.entries(TAG_CAPABILITIES)) {
      if ((tag === key || tag.includes(key) || key.includes(tag)) && !seen.has(key)) {
        seen.add(key);
        out.push(text);
      }
    }
  }
  if (!out.length) {
    out.push(`Use ${tool.name || 'it'} directly in a browser tab`);
    out.push('No desktop install or setup required');
  }
  out.push(tool.no_login ? 'Start without creating an account' : 'Save your work with a free account');
  out.push(tool.no_watermark ? 'Export results without a forced watermark' : 'Export results in common formats');
  return out.slice(0, 6);
}

function verdictText(tool) {
  const name = tool.name || 'This tool';
  const pricing = pricingClass(tool);
  const categoryRaw = String(tool.category || 'web');
  const category = categoryRaw.length <= 3 ? categoryRaw.toUpperCase() : categoryRaw.toLowerCase();
  const tags = (tool.tags || []).map(humanTag).filter(Boolean).slice(0, 3);
  const parts = [];
  parts.push(`${name} is ${pricing === 'free' ? 'a free' : pricing === 'freemium' ? 'a freemium' : 'a paid'} ${category} tool${tags.length ? ` focused on ${tags.join(', ')}` : ''}.`);
  parts.push(tool.no_login ? 'You can try it without an account' : 'You will need an account for saved work');
  parts.push(tool.no_watermark ? 'and standard exports are watermark-free.' : 'and some free exports may carry a watermark.');
  return parts.join(' ');
}

function alternativesTableHtml(related, current) {
  const rows = [current, ...(Array.isArray(related) ? related : []).filter(t => t && t.id !== current.id)].slice(0, 4);
  const body = rows.map(t => {
    const isCurrent = t.id === current.id;
    const logo = logoCandidates(t)[0] || '';
    const letter = esc((t.name || '?').charAt(0).toUpperCase());
    const r = ratingForTool(t);
    return `
      <tr${isCurrent ? ' class="is-current"' : ''}>
        <td>
          <a class="tp-compare-tool" href="/tool/${encodeURIComponent(t.slug || t.id)}">
            <span class="tp-compare-logo">${logo ? `<img src="${esc(logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextElementSibling.style.display='grid';">` : ''}<span class="tp-related-letter" style="${logo ? 'display:none' : ''}">${letter}</span></span>
            <span><strong>${esc(t.name)}</strong><small>${esc(domainOf(t.url) || '')}${isCurrent ? ' · This tool' : ''}</small></span>
          </a>
        </td>
        <td><span class="tp-compare-pill pricing-${pricingClass(t)}">${esc(pricingLabel(t))}</span></td>
        <td>${t.no_login ? 'Not required' : 'Required'}</td>
        <td>${t.no_watermark ? 'None' : 'Possible'}</td>
        <td><span class="tp-compare-rating">★ ${r.avg.toFixed(1)}</span></td>
      </tr>
    `;
  }).join('');
  return `
    <div class="tp-compare-wrap">
      <table class="tp-compare">
        <thead><tr><th scope="col">Tool</th><th scope="col">Pricing</th><th scope="col">Signup</th><th scope="col">Watermark</th><th scope="col">Rating</th></tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>
  `;
}

function ratingBreakdownHtml(reviews) {
  const hist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  (Array.isArray(reviews) ? reviews : []).forEach(rev => {
    const k = Math.max(1, Math.min(5, Math.round(Number(rev.rating || 5))));
    hist[k] += 1;
  });
  const total = Object.values(hist).reduce((a, b) => a + b, 0) || 1;
  return [5, 4, 3, 2, 1].map(n => `
    <div class="tp-rating-row">
      <span class="tp-rating-label">${n}★</span>
      <span class="tp-rating-track"><span style="width:${Math.round((hist[n] / total) * 100)}%"></span></span>
      <span class="tp-rating-num">${hist[n]}</span>
    </div>
  `).join('');
}

function trustCardHtml(tool, trustScore) {
  const reasons = [];
  try { if (new URL(String(tool.url || '')).protocol === 'https:') reasons.push('Served over HTTPS'); } catch { /* no url */ }
  const uptime = String(tool.uptime_status || 'unknown');
  reasons.push(uptime === 'online' ? 'Site responded online' : uptime === 'slow' ? 'Site responded slowly' : uptime === 'offline' ? 'Site reported offline' : 'Uptime not yet measured');
  reasons.push(tool.no_login ? 'No signup required' : 'Account required');
  reasons.push(tool.no_watermark ? 'No forced watermark' : 'Watermark on some exports');
  reasons.push(tool.open_source ? 'Open-source code' : 'Closed-source product');
  return `
    <div class="tp-trust-score"><strong>${trustScore}</strong><span>/100</span></div>
    <div class="tp-trust-meter" role="img" aria-label="Trust score ${trustScore} out of 100"><span style="width:${trustScore}%"></span></div>
    <ul class="tp-trust-list">${reasons.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
  `;
}

function subnavHtml() {
  const items = [
    ['tpOverview', 'Overview'],
    ['tpCapabilities', 'Capabilities'],
    ['tpPreview', 'Preview'],
    ['tpAlternatives', 'Alternatives'],
    ['tpReviews', 'Reviews'],
    ['tpFaq', 'FAQ']
  ];
  return `
    <nav class="tp-subnav" aria-label="On this page">
      <div class="container tp-subnav-inner">
        ${items.map(([id, label], i) => `<a class="tp-subnav-link${i === 0 ? ' is-active' : ''}" href="#${id}" data-tp-jump="${id}">${label}</a>`).join('')}
      </div>
    </nav>
  `;
}


function faqItems(tool) {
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
  const tags = (tool.tags || []).map(humanTag).filter(Boolean);
  return [
    { q: `Is ${name} free to use?`, a: pricingAnswer },
    { q: `Do I need an account to use ${name}?`, a: loginAnswer },
    {
      q: `What is ${name} best for?`,
      a: `${clip(tool.description || `${name} is a browser-based web tool.`, 220)}${tags.length ? ` Commonly used for ${tags.slice(0, 4).join(', ')}.` : ''}`
    },
    {
      q: `Does ${name} add a watermark?`,
      a: tool.no_watermark ? 'No — the listing notes no forced watermark on standard results.' : 'Free exports may include a watermark depending on the plan.'
    },
    {
      q: `Can I use ${name} on mobile?`,
      a: `Yes. ${name} runs in the browser at ${domainOf(tool.url) || 'its website'}, so it works on phones, tablets, and desktop without an install.`
    }
  ];
}

function formatReviewDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function starsText(avg) {
  const full = Math.round(Number(avg || 0));
  return '★'.repeat(Math.max(0, Math.min(5, full))) + '☆'.repeat(Math.max(0, 5 - full));
}

function reviewCardHtml(rev) {
  const initial = esc(String(rev.user_name || 'U').trim().charAt(0).toUpperCase() || 'U');
  const dateLabel = formatReviewDate(rev.created_at) || TFReviews.timeAgo(rev.created_at);
  const verified = rev.baseline ? '' : '<span class="tp-verified">Verified</span>';
  const helpful = Number(rev.helpful_count || 0);
  const helpfulBtn = rev.baseline
    ? `<span class="tp-helpful-static">Helpful (${helpful})</span>`
    : `<button class="tp-helpful-btn" type="button" data-tp-helpful="${esc(rev.id)}">Helpful (<span>${helpful}</span>)</button>`;
  return `
    <article class="tp-review-card">
      <div class="tp-review-head">
        <span class="tp-review-avatar" aria-hidden="true">${initial}</span>
        <div class="tp-review-author">
          <strong>${esc(rev.user_name || 'UseKit member')} ${verified}</strong>
          <span>${esc(dateLabel)}</span>
        </div>
        <span class="tp-review-stars" aria-label="${Number(rev.rating || 5)} out of 5 stars">${starsText(rev.rating)}</span>
      </div>
      <p class="tp-review-text">${esc(rev.comment || '')}</p>
      <div class="tp-review-foot">${helpfulBtn}</div>
    </article>
  `;
}

function renderRelated(related, current) {
  const items = (Array.isArray(related) ? related : []).filter(t => t && t.id !== current.id).slice(0, 4);
  if (!items.length) {
    return '<p class="tp-muted">More tools are added every week. Browse the full directory to explore alternatives.</p>';
  }
  return items.map(t => {
    const logo = logoCandidates(t)[0] || '';
    const letter = esc((t.name || '?').charAt(0).toUpperCase());
    const domain = domainOf(t.url);
    return `
      <a class="tp-related-item" href="/tool/${encodeURIComponent(t.slug || t.id)}">
        <span class="tp-related-logo">
          ${logo ? `<img src="${esc(logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextElementSibling.style.display='grid';">` : ''}
          <span class="tp-related-letter" style="${logo ? 'display:none' : ''}">${letter}</span>
        </span>
        <span class="tp-related-copy">
          <strong>${esc(t.name)}</strong>
          <span>${esc(t.category || 'Other')}${domain ? ` · ${esc(domain)}` : ''}</span>
        </span>
        <span class="tp-related-arrow" aria-hidden="true">→</span>
      </a>
    `;
  }).join('');
}

function renderToolPage(tool, opts = {}) {
  const baseUrl = String(opts.baseUrl || '').replace(/\/+$/, '');
  const related = Array.isArray(opts.related) ? opts.related : [];
  const reviews = Array.isArray(opts.reviews) ? opts.reviews : [];
  const user = opts.user || null;

  const name = tool.name || 'Web tool';
  const slug = tool.slug || tool.id;
  const pageUrl = `${baseUrl}/tool/${encodeURIComponent(slug)}`;
  const domain = domainOf(tool.url);
  const desc = clip(
    tool.description || `Discover ${name} on UseKit — a curated browser tool you can open in one click.`,
    170
  );
  const tagList = (Array.isArray(tool.tags) ? tool.tags : []).filter(Boolean);
  const pricing = pricingClass(tool);
  const pricingText = pricingLabel(tool);
  const r = ratingForTool(tool, reviews);
  const trustScore = seo.computeTrustScore(tool);
  const logoList = logoCandidates(tool);
  const logo = logoList[0] || `${baseUrl}/icon-512.png`;
  const letter = esc(String(name).trim().charAt(0).toUpperCase() || '?');
  const badgeUrl = `${baseUrl}/badge/${encodeURIComponent(slug)}.svg`;
  const pageShort = `${baseUrl}/tool/${encodeURIComponent(slug)}`;
  const embedSnippet = `<a href="${pageShort}" target="_blank" rel="noopener" title="Featured on UseKit">\n  <img src="${badgeUrl}" alt="Featured on UseKit — ${String(name).replace(/"/g, '&quot;')}" height="40" />\n</a>`;
  const screenshotUrl = `https://api.microlink.io/?url=${encodeURIComponent(tool.url)}&screenshot=true&meta=false&embed=screenshot.url`;
  const faqs = faqItems(tool);
  const highlights = highlightItems(tool);
  const useCases = useCaseItems(tool);
  const capabilities = capabilityItems(tool);
  const verdict = verdictText(tool);
  const ratingBreakdown = ratingBreakdownHtml(r.reviews);

  const title = `${name} — Features, Pricing & Alternatives | UseKit`;
  const keywords = [...new Set([name, tool.category || '', ...tagList, `${name} free`, `${name} online`, `${name} alternatives`])]
    .filter(Boolean).join(', ');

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
      publisher: { '@type': 'Organization', name: 'UseKit', url: `${baseUrl}/` }
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
        { '@type': 'ListItem', position: 2, name: tool.category || 'Directory', item: `${baseUrl}/category/${encodeURIComponent(tool.category || 'Other')}` },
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
  const jsonLd = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');

  const tagChips = tagList.map(t => `<a class="tp-tag" href="/tag/${encodeURIComponent(t)}">#${esc(t)}</a>`).join('');

  const highlightsHtml = highlights.map(h => `
    <div class="tp-highlight">
      <span class="tp-highlight-check" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="m5 12.5 4.2 4.2L19 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </span>
      <div><strong>${esc(h.title)}</strong><p>${esc(h.body)}</p></div>
    </div>
  `).join('');

  const useCasesHtml = useCases.map(u => `
    <div class="tp-usecase">
      <h3>${esc(u.title)}</h3>
      <p>${esc(u.body)}</p>
    </div>
  `).join('');

  const faqHtml = faqs.map((f, i) => `
    <details class="tp-faq" ${i === 0 ? 'open' : ''}>
      <summary>${esc(f.q)}<span class="tp-faq-plus" aria-hidden="true"></span></summary>
      <p>${esc(f.a)}</p>
    </details>
  `).join('');

  const reviewsHtml = r.reviews.slice(0, 10).map(reviewCardHtml).join('');
  const reviewFormHtml = user
    ? `
      <form class="tp-review-form" id="tpReviewForm" novalidate>
        <h3>Share your experience with ${esc(name)}</h3>
        <div class="tp-star-picker" id="tpStarPicker" role="radiogroup" aria-label="Choose rating">
          ${[1, 2, 3, 4, 5].map(n => `<button type="button" class="tp-star-pick${n <= 5 ? ' active' : ''}" data-star="${n}" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`).join('')}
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
        <p>Have you used ${esc(name)}? Sign in and share what worked for you.</p>
        <a class="btn btn-dark btn-small" href="/?auth=login" data-tp-signin>Sign in to write a review</a>
      </div>
    `;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}" />
  <meta name="keywords" content="${esc(keywords)}" />
  <meta name="robots" content="index,follow,max-image-preview:large" />
  <meta name="theme-color" content="#F7F9FC" />
  <link rel="canonical" href="${esc(pageUrl)}" />
  <link rel="manifest" href="/manifest.json" />
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />
  <link rel="apple-touch-icon" href="/icon-192.png" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="UseKit" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:url" content="${esc(pageUrl)}" />
  <meta property="og:image" content="${esc(logo.startsWith('http') ? logo : `${baseUrl}/icon-512.png`)}" />
  <meta property="og:image:alt" content="${esc(name)} logo" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(desc)}" />
  <meta name="twitter:image" content="${esc(logo.startsWith('http') ? logo : `${baseUrl}/icon-512.png`)}" />
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/css/style.css" />
  <script type="application/ld+json">${jsonLd}</script>
</head>
<body class="tool-page-body tp-body" data-tool-id="${esc(tool.id || '')}" data-tool-slug="${esc(slug)}">
  <div class="page-bg" aria-hidden="true">
    <div class="page-glow page-glow-a"></div>
    <div class="page-glow page-glow-b"></div>
  </div>

  <header class="site-header scrolled tp-header" id="siteHeader">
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
      <button class="mobile-nav-toggle" id="mobileNavToggle" aria-label="Open menu" aria-expanded="false" aria-controls="mainNav">
        <span></span><span></span>
      </button>
      <nav class="nav-links" id="mainNav">
        <a href="/">Home</a>
        <a href="/#directory">Directory</a>
        <a href="/trending">Trending</a>
        <a href="/my-tools">Official Tools</a>
        <a href="/advertise">Advertise</a>
      </nav>
      <div class="nav-actions">
        <a class="btn btn-dark btn-small" href="${esc(tool.url)}" target="_blank" rel="noopener noreferrer" data-tp-launch>Open ${esc(name)} <span aria-hidden="true">↗</span></a>
      </div>
    </div>
  </header>

  <main class="tp-main">
    <div class="container">
      <nav class="tp-crumbs" aria-label="Breadcrumb">
        <a href="/">Home</a>
        <span aria-hidden="true">/</span>
        <a href="/category/${encodeURIComponent(tool.category || 'Other')}">${esc(tool.category || 'Other')}</a>
        <span aria-hidden="true">/</span>
        <span aria-current="page">${esc(name)}</span>
      </nav>

      <section class="tp-hero">
        <div class="tp-hero-main">
          <div class="tp-identity">
            <div class="tp-logo" data-logo-wrap>
              <img src="${esc(logo)}" alt="${esc(name)} logo" width="80" height="80" loading="eager" decoding="async" referrerpolicy="no-referrer"
                data-tp-logo-candidates="${esc(encodeURIComponent(JSON.stringify(logoList.slice(1))))}" />
              <span class="tool-icon-fallback" style="display:none">${letter}</span>
            </div>
            <div class="tp-identity-copy">
              <div class="tp-kicker">
                <a href="/category/${encodeURIComponent(tool.category || 'Other')}">${esc(tool.category || 'Other')}</a>
                <span class="tp-dot" aria-hidden="true"></span>
                <span>Curated web tool</span>
                ${tool.is_verified_maker ? '<span class="tp-pill tp-pill-verified">Verified maker</span>' : ''}
                ${tool.is_my_tool ? '<span class="tp-pill tp-pill-official">Official</span>' : ''}
                ${tool.is_new ? '<span class="tp-pill tp-pill-new">New</span>' : ''}
              </div>
              <h1>${esc(name)}</h1>
              <p class="tp-tagline">${esc(tool.description || `A browser-based tool listed on UseKit.`)}</p>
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
              <span class="tp-proof-value">${esc(pricingText)}</span>
            </div>
          </div>

          <div class="tp-tags">${tagChips}</div>
        </div>

        <aside class="tp-launch-card" aria-label="Open ${esc(name)}">
          <div class="tp-launch-status"><span class="tp-live-dot" aria-hidden="true"></span> Listed at <strong>${esc(domain || 'external site')}</strong></div>
          <a class="btn btn-dark tp-launch-btn" href="${esc(tool.url)}" target="_blank" rel="noopener noreferrer" data-tp-launch>
            Open ${esc(name)} <span aria-hidden="true">↗</span>
          </a>
          <p class="tp-launch-note">${pricing === 'free' ? 'Free to use' : pricing === 'freemium' ? 'Free tier available' : 'Paid tool'}${tool.no_login ? ' · No signup needed' : ''} · Opens in a new tab</p>
          <div class="tp-launch-actions">
            <button class="tp-icon-btn" type="button" data-tp-copy="${esc(pageUrl)}" title="Copy link" aria-label="Copy link">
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
            <div><dt>Category</dt><dd><a href="/category/${encodeURIComponent(tool.category || 'Other')}">${esc(tool.category || 'Other')}</a></dd></div>
            <div><dt>Free limit</dt><dd>${esc(tool.free_limit || '100% Free')}</dd></div>
            <div><dt>Login required</dt><dd>${tool.no_login ? 'No' : 'Yes'}</dd></div>
            <div><dt>Watermark</dt><dd>${tool.no_watermark ? 'None' : 'Possible'}</dd></div>
            <div><dt>Open source</dt><dd>${tool.open_source ? 'Yes' : 'No'}</dd></div>
          </dl>
        </aside>
      </section>

      ${subnavHtml()}

      <div class="tp-layout">
        <div class="tp-content">
          <section class="tp-panel" id="tpOverview">
            <div class="tp-panel-head">
              <div>
                <span class="tp-section-kicker">Overview</span>
                <h2>What is ${esc(name)}?</h2>
              </div>
            </div>
            <p class="tp-lead">${esc(tool.description || `${name} is a browser-based tool designed to help you get work done faster without installing software.`)}</p>
            <div class="tp-verdict">
              <span class="tp-verdict-label">Quick verdict</span>
              <p>${esc(verdict)}</p>
            </div>
            <div class="tp-highlights">${highlightsHtml}</div>
          </section>

          <section class="tp-panel" id="tpCapabilities">
            <div class="tp-panel-head">
              <div>
                <span class="tp-section-kicker">At a glance</span>
                <h2>What you can do with ${esc(name)}</h2>
              </div>
            </div>
            <ul class="tp-cap-list">${capabilities.map(c => `<li><span class="tp-cap-check" aria-hidden="true">✓</span>${esc(c)}</li>`).join('')}</ul>
            <div class="tp-usecases">${useCasesHtml}</div>
          </section>

          <section class="tp-panel tp-preview-panel" id="tpPreview">
            <div class="tp-panel-head">
              <div>
                <span class="tp-section-kicker">Live preview</span>
                <h2>A look inside ${esc(name)}</h2>
              </div>
              <a class="tp-text-link" href="${esc(tool.url)}" target="_blank" rel="noopener noreferrer" data-tp-launch>Open live site ↗</a>
            </div>
            <div class="tp-browser">
              <div class="tp-browser-bar">
                <span class="tp-browser-dots" aria-hidden="true"><i></i><i></i><i></i></span>
                <span class="tp-browser-url">${esc(domain || tool.url)}</span>
              </div>
              <div class="tp-browser-body">
                <div class="tp-browser-fallback">
                  <strong>${esc(name)}</strong>
                  <span>${esc(domain || 'Visit the official site to explore the app.')}</span>
                  <a class="btn btn-dark btn-small" href="${esc(tool.url)}" target="_blank" rel="noopener noreferrer" data-tp-launch>Open ${esc(name)} ↗</a>
                </div>
                <img src="${esc(screenshotUrl)}" alt="Preview of ${esc(name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" id="tpPreviewImg" />
              </div>
            </div>
          </section>

          <section class="tp-panel" id="tpAlternatives">
            <div class="tp-panel-head">
              <div>
                <span class="tp-section-kicker">Compare</span>
                <h2>${esc(name)} alternatives</h2>
              </div>
              <a class="tp-text-link" href="/category/${encodeURIComponent(tool.category || 'Other')}">More ${esc(tool.category || 'tools')} ↗</a>
            </div>
            ${alternativesTableHtml(related, tool)}
          </section>

          <section class="tp-panel" id="tpFaq">
            <div class="tp-panel-head">
              <div>
                <span class="tp-section-kicker">FAQ</span>
                <h2>Questions about ${esc(name)}</h2>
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
                <div class="tp-rating-score">
                  <strong>${r.avg.toFixed(1)}</strong>
                  <span class="tp-stars" aria-hidden="true">★★★★★</span>
                  <span class="tp-muted">${Number(r.count).toLocaleString('en-US')} ratings</span>
                </div>
                <div class="tp-rating-breakdown">${ratingBreakdown}</div>
              </div>
            </div>
            <div class="tp-reviews-list" id="tpReviewsList">${reviewsHtml || '<p class="tp-muted">No reviews yet. Be the first to share your experience.</p>'}</div>
            ${reviewFormHtml}
          </section>
        </div>

        <aside class="tp-sidebar">
          <section class="tp-side-card tp-trust-card">
            <h3>Trust score</h3>
            ${trustCardHtml(tool, trustScore)}
          </section>

          <section class="tp-side-card">
            <h3>Similar tools</h3>
            <div class="tp-related-list">${renderRelated(related, tool)}</div>
            <a class="tp-side-link" href="/category/${encodeURIComponent(tool.category || 'Other')}">Browse all ${esc(tool.category || 'tools')} tools →</a>
          </section>

          <section class="tp-side-card">
            <h3>Creator badge</h3>
            <p class="tp-muted">Add this badge to your website to show ${esc(name)} is featured on UseKit.</p>
            <div class="tp-badge-preview"><img src="${esc(badgeUrl)}" alt="Featured on UseKit — ${esc(name)}" height="40" loading="lazy" /></div>
            <pre class="tp-embed-snippet" id="tpEmbedSnippet">${esc(embedSnippet)}</pre>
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

  <script>
    (function () {
      'use strict';
      var toolId = ${JSON.stringify(String(tool.id || ''))};
      var pageUrl = ${JSON.stringify(pageUrl)};

      // Robust logo fallback chain (records/websites favicon services).
      function bindLogoFallback(img) {
        var candidates = [];
        try { candidates = JSON.parse(decodeURIComponent(img.getAttribute('data-tp-logo-candidates') || '%5B%5D')); } catch (e) {}
        var idx = 0;
        function next() {
          if (idx < candidates.length) { img.src = candidates[idx++]; return; }
          img.style.display = 'none';
          var fb = img.parentElement && img.parentElement.querySelector('.tool-icon-fallback');
          if (fb) fb.style.display = 'flex';
        }
        img.addEventListener('error', next);
        img.addEventListener('load', function () {
          if (img.naturalWidth && img.naturalWidth <= 16) next();
        });
        if (img.complete && (!img.naturalWidth || img.naturalWidth <= 16)) next();
      }
      Array.prototype.forEach.call(document.querySelectorAll('img[data-tp-logo-candidates]'), bindLogoFallback);

      // Track launches client-side (same API the storefront uses).
      Array.prototype.forEach.call(document.querySelectorAll('[data-tp-launch]'), function (el) {
        el.addEventListener('click', function () {
          if (!toolId) return;
          var clickUrl = '/api/tools/' + encodeURIComponent(toolId) + '/click';
          try { if (navigator.sendBeacon && navigator.sendBeacon(clickUrl, new Blob(['{}'], { type: 'application/json' }))) return; } catch (e) {}
          fetch(clickUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', credentials: 'include', keepalive: true }).catch(function () {});
        });
      });

      function copyText(text, done) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(function () { window.prompt('Copy:', text); });
        } else {
          window.prompt('Copy:', text);
        }
      }
      Array.prototype.forEach.call(document.querySelectorAll('[data-tp-copy]'), function (btn) {
        btn.addEventListener('click', function () {
          copyText(btn.getAttribute('data-tp-copy') || pageUrl, function () {
            var label = btn.querySelector('.tp-btn-label');
            if (!label) return;
            var old = label.textContent;
            label.textContent = 'Copied';
            setTimeout(function () { label.textContent = old; }, 1600);
          });
        });
      });
      var shareBtn = document.querySelector('[data-tp-share]');
      if (shareBtn) shareBtn.addEventListener('click', function () {
        var data = { title: document.title, text: document.querySelector('meta[name="description"]') ? document.querySelector('meta[name="description"]').content : '', url: pageUrl };
        if (navigator.share) { navigator.share(data).catch(function () {}); return; }
        copyText(pageUrl, function () {
          var label = shareBtn.querySelector('.tp-btn-label');
          if (!label) return;
          var old = label.textContent;
          label.textContent = 'Copied';
          setTimeout(function () { label.textContent = old; }, 1600);
        });
      });
      var reportBtn = document.querySelector('[data-tp-report]');
      if (reportBtn) reportBtn.addEventListener('click', function () {
        if (!toolId) return;
        fetch('/api/tools/' + encodeURIComponent(toolId) + '/report', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ reason: 'Broken or dead link' })
        }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); })
          .then(function (res) { alert(res.ok ? (res.d.message || 'Report sent. Thank you!') : (res.d.error || 'Could not send report.')); })
          .catch(function () { alert('Could not send report right now.'); });
      });

      var embedBtn = document.getElementById('tpCopyEmbed');
      var embedPre = document.getElementById('tpEmbedSnippet');
      if (embedBtn && embedPre) embedBtn.addEventListener('click', function () {
        copyText(embedPre.textContent, function () {
          embedBtn.textContent = 'Copied ✓';
          setTimeout(function () { embedBtn.textContent = 'Copy HTML badge'; }, 1800);
        });
      });

      var previewImg = document.getElementById('tpPreviewImg');
      if (previewImg) {
        previewImg.addEventListener('error', function () { previewImg.style.display = 'none'; });
        previewImg.addEventListener('load', function () { if (!previewImg.naturalWidth) previewImg.style.display = 'none'; });
      }

      // Mobile nav
      var navToggle = document.getElementById('mobileNavToggle');
      var nav = document.getElementById('mainNav');
      if (navToggle && nav) navToggle.addEventListener('click', function () {
        var open = nav.classList.toggle('open');
        navToggle.setAttribute('aria-expanded', String(open));
      });

      // In-page section nav / scrollspy
      var jumpLinks = Array.prototype.slice.call(document.querySelectorAll('[data-tp-jump]'));
      var jumpSections = jumpLinks.map(function (a) { return document.getElementById(a.getAttribute('data-tp-jump')); }).filter(Boolean);
      if (jumpLinks.length && jumpSections.length) {
        var spyTick = false;
        var updateSpy = function () {
          spyTick = false;
          var current = jumpSections[0];
          jumpSections.forEach(function (s) {
            if (s.getBoundingClientRect().top - 150 <= 0) current = s;
          });
          jumpLinks.forEach(function (a) {
            a.classList.toggle('is-active', a.getAttribute('data-tp-jump') === current.id);
          });
        };
        var queueSpy = function () {
          if (spyTick) return;
          spyTick = true;
          window.requestAnimationFrame(updateSpy);
        };
        window.addEventListener('scroll', queueSpy, { passive: true });
        window.addEventListener('resize', queueSpy, { passive: true });
        updateSpy();
      }

      // Reviews: helpful votes
      Array.prototype.forEach.call(document.querySelectorAll('[data-tp-helpful]'), function (btn) {
        btn.addEventListener('click', function () {
          var id = btn.getAttribute('data-tp-helpful');
          if (!id) return;
          fetch('/api/reviews/' + encodeURIComponent(id) + '/helpful', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: '{}'
          }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, d: d }; }); })
            .then(function (res) {
              if (!res.ok) { alert(res.d.error || 'Please sign in to vote on reviews.'); return; }
              var span = btn.querySelector('span');
              if (span) span.textContent = String(res.d.helpful_count || 0);
              btn.classList.add('is-voted');
            }).catch(function () { alert('Could not record your vote.'); });
        });
      });

      // Reviews: star picker + submit
      var picker = document.getElementById('tpStarPicker');
      var ratingInput = document.getElementById('tpReviewRating');
      if (picker && ratingInput) {
        var stars = Array.prototype.slice.call(picker.querySelectorAll('.tp-star-pick'));
        function paint(val) { stars.forEach(function (s) { s.classList.toggle('active', Number(s.getAttribute('data-star')) <= val); }); }
        stars.forEach(function (s) {
          s.addEventListener('click', function () { ratingInput.value = s.getAttribute('data-star'); paint(Number(ratingInput.value)); });
          s.addEventListener('mouseenter', function () { paint(Number(s.getAttribute('data-star'))); });
        });
        picker.addEventListener('mouseleave', function () { paint(Number(ratingInput.value || 5)); });
        paint(Number(ratingInput.value || 5));
      }
      var form = document.getElementById('tpReviewForm');
      if (form) form.addEventListener('submit', function (e) {
        e.preventDefault();
        var commentEl = document.getElementById('tpReviewComment');
        var feedback = document.getElementById('tpReviewFeedback');
        var submitBtn = document.getElementById('tpReviewSubmit');
        var rating = Number(ratingInput ? ratingInput.value : 0);
        var comment = commentEl ? commentEl.value.trim() : '';
        if (!rating || rating < 1 || rating > 5) { if (feedback) feedback.textContent = 'Please choose a rating.'; return; }
        if (comment.length < 5) { if (feedback) feedback.textContent = 'Please write a short comment (at least 5 characters).'; return; }
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Posting…'; }
        fetch('/api/tools/' + encodeURIComponent(toolId) + '/reviews', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ rating: rating, comment: comment })
        }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); })
          .then(function (res) {
            if (!res.ok) { if (feedback) feedback.textContent = res.d.error || 'Could not post review.'; return; }
            if (feedback) feedback.textContent = 'Thanks! Your review was posted.';
            window.location.reload();
          }).catch(function () {
            if (feedback) feedback.textContent = 'Could not post review right now.';
          }).finally(function () {
            if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Post review'; }
          });
      });

      if ('serviceWorker' in navigator && location.protocol === 'https:') {
        window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });
      }
    })();
  </script>
</body>
</html>`;
}

module.exports = {
  renderToolPage,
  logoCandidates,
  ratingForTool,
  logoFallbackForUrl,
  domainOf,
  pricingLabel,
  pricingClass
};
