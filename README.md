# Tools Free — Web Tools Store

A production-ready full-stack "Play Store for Web Tools" built with a pure HTML/CSS/Vanilla JS frontend and a Node.js + Express backend. Runs locally with zero external database setup (auto JSON fallback) and deploys cleanly to GitHub + Render.

## Features
- **Storefront**: Hero, Bento stats, Top Ranked strip, searchable/filterable/sortable directory, grid/list toggle, pins, recently opened, app inspector modal with reviews & ratings.
- **Real auth**: Register/Login/Logout with scrypt-hashed passwords and signed HTTP-only cookies.
- **User actions**: Pin tools (synced to account), submit tools for review, post verified reviews, upvote helpful reviews, tracked launches.
- **Admin dashboard**: Analytics, add/edit/delete tools, auto-fetch logos, approve/reject user submissions, moderate users & reviews.
- **SEO**: Dynamic `/sitemap.xml`, `/robots.txt`, and `/tool/:slug` detail pages with OpenGraph + JSON-LD.
- **DB**: Local persistent JSON (`data/database.json`) by default; switches to PostgreSQL automatically when `DATABASE_URL` is set.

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

### 3. Admin login (local default)
- Email: `admin@toolsfree.local`
- Password: `ChangeMeNow123!`

You can override these by creating a `.env` file (see `.env.example`):
```bash
cp .env.example .env
# then edit .env
```

> **Security note:** In production you MUST set `SESSION_SECRET`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` to strong values.

## Project Structure
```
.
├── server.js            # Express server, APIs, auth, sitemap/robots, tool pages
├── db.js                # Database layer (Postgres or local JSON fallback)
├── package.json
├── .env.example
├── data/
│   └── database.json    # Auto-created local DB (gitignored in real projects)
└── public/
    ├── index.html       # Storefront
    ├── admin.html       # Admin dashboard
    ├── css/style.css    # Styles
    └── js/
        ├── reviews.js   # Baseline reviews data
        ├── app.js       # Storefront logic
        └── admin.js     # Admin dashboard logic
```

## Deploy to GitHub + Render

### A. Push to GitHub
1. Create a new GitHub repository (empty).
2. In this project folder:
   ```bash
   git init
   git add .
   git commit -m "Initial commit: Tools Free web tools store"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
   (If `git init` is not desired inside an existing workspace, just add/commit/push as usual.)

### B. Create a free PostgreSQL database on Render
1. Go to https://render.com and sign in.
2. Click **New +** → **PostgreSQL**.
3. Name it (e.g. `tools-free-db`), choose the Free plan, create it.
4. After it provisions, copy the **Internal Database URL** (or External if needed).

### C. Create the Web Service on Render
1. Click **New +** → **Web Service**.
2. Connect your GitHub repo.
3. Settings:
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
4. Add Environment Variables:
   - `DATABASE_URL` = (the Postgres URL from step B)
   - `SESSION_SECRET` = a long random string
   - `ADMIN_EMAIL` = your admin email
   - `ADMIN_PASSWORD` = a strong password
   - `NODE_ENV` = `production`
5. Deploy. Render will provide a public URL like `https://your-app.onrender.com`.

On first boot with Postgres, the server auto-creates tables and seeds the admin + starter tools.

## Notes
- Passwords are hashed with Node's built-in `crypto.scryptSync` (no native bcrypt dependency).
- Sessions are signed, HTTP-only, SameSite=Lax cookies.
- The logo scraper fetches a site's `<head>` and picks `apple-touch-icon` / `icon` links, resolving relative URLs. The frontend also has a multi-fallback loader (stored logo → Google S2 → DuckDuckGo ip3 → /favicon.ico → monogram).
- To reset local data, delete `data/database.json` and restart the server.
