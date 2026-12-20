# UseKit — Web Tools Store

A full-stack "Play Store for Web Tools" built with a pure HTML/CSS/Vanilla JS frontend and a Node.js + Express backend. Runs locally with zero external database setup (auto JSON fallback) and deploys cleanly to GitHub + Render.

---

## Features

- **Storefront**: Hero, Bento stats, searchable/filterable/sortable directory, grid/list toggle, pins, recently opened, app inspector modal with reviews & ratings.
- **Real auth**: Register/Login/Logout with hashed passwords and signed HTTP-only cookies.
- **User actions**: Pin tools (synced to account), submit tools for review, post verified reviews, upvote helpful reviews, tracked launches.
- **Admin dashboard**: Analytics, add/edit/delete tools, auto-fetch logos, approve/reject user submissions, moderate users & reviews.
- **SEO**: Dynamic `/sitemap.xml`, `/robots.txt`, and `/tool/:slug` detail pages with OpenGraph + JSON-LD.
- **DB**: Local persistent JSON (`data/database.json`) by default; switches to PostgreSQL automatically when `DATABASE_URL` is set.

---

## Local Run (VS Code / any machine)

### 1. Prerequisites

- Node.js 18+ (https://nodejs.org)

### 2. Install & start

```bash
npm install
npm start
```

The app runs at http://localhost:3000

On first start (local mode) the server will:
- Create `data/database.json` automatically.
- Seed a default admin account and a curated set of starter tools.

### 3. Admin login

The admin credentials are configured via environment variables (see `.env.example`). Do not hardcode credentials in source control.

---

## Project Structure

```
.
├ server.js            # Express server, APIs, auth, sitemap/robots, tool pages
├ db.js                # Database layer (Postgres or local JSON fallback)
├ package.json
├ .env.example
├ data/
│   └── database.json    # Auto-created local DB (gitignored in real projects)
└ public/
    ├── index.html       # Storefront
    ├── admin.html       # Admin dashboard
    ├── css/style.css    # Styles
    └ js/
        ├── reviews.js   # Baseline reviews data
        ├── app.js       # Storefront logic
        └── admin.js     # Admin dashboard logic
```

---

## Deploy to GitHub + Render

### A. Push to GitHub

1. Create a new GitHub repository (empty).
2. In this project folder:

```bash
git init
git add .
git commit -m "Initial commit: UseKit web tools store"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

(If `git init` is not desired inside an existing workspace, just add/commit/push as usual.)

### B. Create a free PostgreSQL database on Render

1. Go to https://render.com and sign in.
2. Click **New +** → **PostgreSQL**.
3. Name it (e.g. `usekit-db`), choose the Free plan, create it.
4. After it provisions, copy the **Internal Database URL**.

### C. Create a Web Service on Render

1. Click **New +** → **Web Service**.
2. Connect your GitHub repo.
3. Settings:
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
4. Add Environment Variables:
   - `DATABASE_URL` = (the Postgres URL from step B)
   - `SESSION_SECRET` = a long random string
   - `NODE_ENV` = `production`

5. Deploy. Render will provide a public URL like `https://your-app.onrender.com`.

On first boot with Postgres, the server auto-creates tables and seeds the admin + starter tools.

---

## Notes

- Passwords are hashed with Node's built-in `crypto.scryptSync` (no native bcrypt dependency).
- Sessions are signed, HTTP-only, SameSite=Lax cookies.
- The logo scraper fetches a site's `<head>` and picks `apple-touch-icon` / `icon` links, resolving relative URLs. The frontend also has a multi-fallback loader (stored logo → Google S2 → DuckDuckGo ip3 → /favicon.ico → monogram).
- To reset local data, delete `data/database.json` and restart the server.

---

## Deployment (InfinityFree frontend + Render backend)

This project supports a split deployment:

- **Frontend (static):** InfinityFree (e.g. https://usekit.site.je and https://www.usekit.site.je)
- **Backend (API + DB):** Render Web Service (Node/Express) + existing Postgres (DATABASE_URL)

### 1) Backend (Render)

1. Push this repo to GitHub and deploy the Render Web Service from that repo (no code rewrite needed).
2. Set Render environment variables (see list below). Keep existing DATABASE_URL/admin values.
3. Confirm backend health: `GET https://<your-render-service>.onrender.com/api/health` returns JSON.

### 2) Frontend (InfinityFree)

1. Edit `public/js/config.js` and set `RENDER_API_BASE_URL` to your **real** Render Web Service URL (do not guess).
2. Upload the contents of `public/` to InfinityFree (File Manager / htdocs). Ensure `js/config.js` is uploaded.
3. Open `https://usekit.site.je` and verify API calls go to your Render URL.

### Always-on tools cache (never blank)

The storefront is designed to show tools even if Render or InfinityFree is temporarily out of sync or offline:

- **Instant paint:** tools are rendered immediately from `localStorage` (`usekit_tools_cache_v2`) when available.
- **Auto update:** fresh `/api/tools` data replaces the old cache in the background; removed tools disappear automatically.
- **Bundled fallback:** `public/js/tools-snapshot.js` contains the latest committed catalog, so even a first-time visitor can see tools if the API is down or `config.js` fails to load.
- **Auto retry:** failed syncs retry in the background, when the browser comes back online, and when the tab becomes visible again.
- **Live status UI:** the directory header shows Live / Syncing / Cached / Built-in status with a manual refresh button and a retry banner.

Refresh the bundled snapshot manually with:

```bash
npm run snapshot
```

The GitHub deploy workflow also refreshes it best-effort before uploading to InfinityFree, and force-uploads the critical JS files to avoid zero-byte FTP uploads.

### Cross-site auth cookie limitation (important)

The frontend and backend are on different sites, so login uses a cross-site cookie (`SameSite=None; Secure; HttpOnly`). Some browsers/privacy modes block third-party cookies, which can prevent session persistence after refresh. This is a browser restriction, not a code bug. If you need universal login persistence, serve frontend and API from the same site/domain.

### Render environment variables (set in Render dashboard)

- `NODE_ENV=production`
- `SESSION_SECRET=<keep your existing strong secret>`
- `FRONTEND_URL=https://usekit.site.je`
- `FRONTEND_URLS=https://usekit.site.je,https://www.usekit.site.je`
- `COOKIE_SECURE=true`
- `COOKIE_SAME_SITE=none`
- `SEED_TOOLS=true` (or `false` if you do not want starter seeding on a fresh empty DB)
- `DATABASE_URL=<keep existing Render Postgres value>`
- `ADMIN_EMAIL=<keep existing>`
- `ADMIN_PASSWORD=<keep existing>`

Do not commit `.env` or secret values to GitHub.