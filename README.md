# ECO AI — Waste Scanner

> **Tagline:** "A Cleaner Planet Starts With One Scan."

ECO AI is a simple, mobile-friendly Progressive Web App (PWA) for identifying waste from a photo with no sign-in required. Upload or snap a photo to see:

1. **Type of waste & explanation** — What the item is, what material it is made from, and whether it can be recycled or composted.
2. **Where to dispose of it** — Plain disposal steps and safety alerts for hazardous items such as batteries, electronics, chemicals, and medical waste.
3. **Environmental impact & protection** — How the waste affects nature and practical steps to protect the environment.
4. **Interesting fact** — One memorable fact about the material.

Your previous scans are saved in the **Dashboard** scan history.

---

## Architecture

- **Frontend:** React 19 + TypeScript + Tailwind CSS v4 + `vite-plugin-pwa`
- **Backend:** Express (`server.ts`) with Node 22 built-in SQLite (`node:sqlite` in `data/ecoai.db`) and private disk storage (`storage/uploads/`)
- **Vision AI:** Server-side `@google/genai` (`gemini-4-hydrogen` by default) with strict JSON schema validation and code-enforced hazardous safety overrides (`server/safety.ts`)

---

## Environment Variables

Configure these in **Settings > Secrets** (or `.env` for local runs):

| Variable | Required | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | **Yes (for AI scans)** | Server-side Google Gemini API key for waste photo analysis. |
| `AI_MODEL` | Optional | Defaults to `gemini-4-hydrogen`. |
| `SESSION_SECRET` | Optional | Secret for signing session tokens and private image URLs. |
| `APP_URL` | Optional | Public origin URL (e.g., `https://ecoai.ai.studio`). |
| `VITE_API_BASE_URL` | Optional | Backend base URL when hosting the static frontend separately on GitHub Pages. |

---

## Running Locally

```bash
npm install
npm test
npm run dev
```

For production builds:

```bash
npm run build
npm start
```

---

## Deploying to Vercel

This repository includes `vercel.json` and `/api/[...path].ts` so both the Vite frontend and Gemini AI API routes run natively on Vercel:

1. Import your GitHub repository in **Vercel** (Node.js version `22.x`).
2. Add `GEMINI_API_KEY` in **Project Settings > Environment Variables**.
3. Deploy — Vercel automatically builds `dist/` (`npm run build`), serves SPA routes cleanly without blank white pages, and runs `/api/*` serverless functions.

---

## Connecting to GitHub & GitHub Pages

1. Export or push this repository to your GitHub repository (`main` or `master` branch).
2. In your GitHub repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
3. The included workflow (`.github/workflows/deploy-pages.yml`) automatically installs dependencies, runs `npm test` and `npm run lint`, builds `dist/` with relative asset paths (`./`), and deploys to GitHub Pages.
4. Because GitHub Pages only hosts static files and cannot run the Node/Gemini server, set `VITE_API_BASE_URL` in **Settings > Secrets and variables > Actions > Variables** pointing to your live Vercel or Node backend URL if you want live AI scanning on the GitHub Pages URL.
