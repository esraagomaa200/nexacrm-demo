# NexaCRM — Interactive Static Demo

Live demo: **https://esraagomaa200.github.io/nexacrm-demo/**

A fully interactive, serverless demo of my CRM project — original repo:
[esraagomaa200/CRM](https://github.com/esraagomaa200/CRM) (React + Vite frontend,
Express + SQLite backend). GitHub Pages can only host static files, so this build runs
the whole backend **in your browser**.

## Demo login

The sign-in form is pre-filled — just press **Sign in to demo**.

- Email: `demo@nexacrm.com`
- Password: `demo1234`

## What works in the demo

- **Dashboard**: total revenue, active orders, customers, products, low-stock count,
  revenue trend (7 months), top products and recent orders — all computed live from the data.
- **Products**: list, search, category filter, stock filter, pagination, add / edit / delete.
- **Orders**: list, search, status filter tabs with counts, add order, change status inline, delete.
- **Customers**: list, search, segment filter, add / edit / delete (with a customer detail view).
- **Analytics**: KPIs, month-over-month and period deltas, revenue by month, orders & revenue
  for the last 7 days, sales channels, order status, revenue by category, customer segments,
  top customers, CSV / PDF export.
- **Profile**: edit name, email and birth date; new accounts can also sign up.
- **Assistant**: a small **rule-based demo assistant** (no AI model) that answers questions
  about revenue, orders, low stock, customers, top products, categories and channels from the
  live demo data, in English or Arabic.

## Sample data

- `src/lib/demoSeed.json` was exported from the project's real SQLite database (`crm.db`):
  16 products, 10 customers, 8 orders and the demo admin user (password hashes removed).
- Every change you make is saved in your browser's `localStorage` only.
- The **Reset data** button in the demo banner restores the original sample.

## What is different from the original project

| Original (esraagomaa200/CRM) | This static demo |
| --- | --- |
| Express + SQLite backend (`server.js`) | `src/lib/demoBackend.js` — same routes, payloads, validation, filters and computed figures, running in the browser over `localStorage` |
| bcrypt-hashed passwords + server sessions | demo accounts stored in the browser; the pre-filled demo login |
| Gemini-powered chat (`/api/chat`) | rule-based assistant answering from the same demo data (clearly labelled in the UI) |
| `BrowserRouter` at `/` | `basename` set from Vite `base` (`/nexacrm-demo/`), with `404.html` for deep links |

The original code is untouched — demo support is added through `VITE_DEMO=true`
(`src/lib/demoMode.js`, `src/lib/api.js`) and small conditional labels in the UI.

## Run locally

```bash
npm install
npm run dev        # real frontend dev server (expects the Express backend on :5000)

# static demo build
npm run build      # uses .env.production -> VITE_DEMO=true, VITE_BASE=/nexacrm-demo/
npm run preview    # http://localhost:4173/nexacrm-demo/
```

## Deploy notes

- `main` branch: source code.
- `gh-pages` branch: the built `dist/` output served by GitHub Pages
  (includes `404.html` for SPA deep links and `.nojekyll`).

Original repo: https://github.com/esraagomaa200/CRM
