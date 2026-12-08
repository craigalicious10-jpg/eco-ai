# ECO AI — Smart Waste Management & Recycling Guide

> **Tagline:** "A Cleaner Planet Starts With One Scan."

ECO AI is an installable Progressive Web App (PWA) for identifying waste, learning safe preparation and disposal rules (tailored to Kenya's Sustainable Waste Management Act, 2022 and expandable to other African countries), locating real recycling centres via OpenStreetMap Overpass, reporting pollution hotspots, and tracking verified environmental impact.

---

## Architecture Notes

Because this project runs in a Vite + Express (`server.ts`) full-stack runtime with Node 22:
- **Frontend:** React 19 + TypeScript + Tailwind CSS v4 + Recharts + Leaflet + `vite-plugin-pwa`
- **Backend:** Express (`server.ts`) with Node 22 built-in SQLite (`node:sqlite` in `data/ecoai.db`), private disk storage (`storage/uploads/`), `scrypt` password hashing, HttpOnly + CSRF-protected sessions, and signed short-lived private file URLs.
- **Vision & Assistant AI:** Server-side `@google/genai` (`gemini-4-hydrogen` or `AI_MODEL` override) with strict JSON schema + Zod validation + automatic repair retry + code-enforced hazardous safety overrides.

---

## Required Environment Variables

Configure these in **Settings > Secrets** (or `.env` for local runs):

| Variable | Required | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | **Yes (for AI features)** | Server-side Google Gemini API key for Vision waste scanning, reuse ideas, chat assistant, and report photo moderation. |
| `AI_MODEL` | Optional | Defaults to `gemini-4-hydrogen`. |
| `SESSION_SECRET` | Optional | Secret for signing private file URLs (ephemeral random fallback generated per boot if unset). |
| `ADMIN_PASSCODE` | Optional | Server-side passcode to unlock `/admin`. If unset, the first user visiting `/admin` can claim super-admin access via a one-time setup form. |
| `GOOGLE_PLACES_KEY` | Optional | Optional Google Places API key to supplement live OpenStreetMap Overpass facility search. |

---

## Setup & Running Locally

1. Install dependencies:
   ```bash
   npm install
   ```
2. Run unit tests (safety overrides, magic-byte validation, confidence tiers, point caps, image quality):
   ```bash
   npm test
   ```
3. Start the full-stack server (port 3000):
   ```bash
   npm run dev
   ```
4. Production build & start:
   ```bash
   npm run build
   npm start
   ```

The SQLite database (`data/ecoai.db`) and private upload folder (`storage/uploads/`) initialize automatically on server startup, seeding Environmental Academy bilingual lessons, achievements, challenges, and a sample community member account (`demo@ecoai.ke` / `EcoDemo2026!`).

---

## Verification Checklist & Known Limitations

- **Working End-to-End:** Account sign-up/login/reset/sessions, client-side image resize & EXIF stripping, magic-byte upload validation, duplicate-image caching, code-enforced safety overrides for batteries/e-waste/medical/hazardous items, saved disposal guides, reuse idea generation, streaming AI assistant, Leaflet + Overpass live OSM recycling centre search, pollution reporting, bilingual EN/SW UI, light/dark mode, Eco Score daily caps & leaderboard opt-out, PWA manifest/service worker, and `/admin` console.
- **External Dependencies:** Live AI scanning, AI reuse ideas, and AI assistant streaming require `GEMINI_API_KEY` to be configured at runtime; when unset, API routes return an explicit `503` message naming `GEMINI_API_KEY` rather than returning simulated outputs. Live OpenStreetMap Overpass queries depend on outbound access to `overpass-api.de`.
