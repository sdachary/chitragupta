# Chitragupta

> Anonymous grievance & feedback platform with DPDP-compliant consent management.

## Stack

| Layer | Technology |
|-------|-----------|
| Runtime | Node.js (Cloudflare Edge) |
| Framework | Hono + TypeScript |
| Database | Supabase (shared PG, `chitragupta` schema) |
| Deploy | Cloudflare Pages |

## Quick Start

```bash
cp .env.example .env
npm install
npm run dev
```

## Commands

| Command | Action |
|---------|--------|
| `npm test` | Run unit + frontend tests |
| `npm run build` | Build for production |
| `npm run lint` | Check code style |
| `npm run dev` | Start dev server |

## Env Vars

See `.env.example` for all required variables.
