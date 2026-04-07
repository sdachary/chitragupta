# Chitragupta API

A high-performance business transaction and settlement engine built for the Edge.

## 🚀 Overview
Chitragupta is a financial management back-end that handles business registrations, transaction tracking, and complex partner settlements. It is designed to run on **Cloudflare Workers** for global low-latency performance.

## 🛠️ Tech Stack
- **Runtime**: Cloudflare Workers (V8)
- **Database**: Supabase (PostgreSQL)
- **Auth**: JWT (using `@tsndr/cloudflare-worker-jwt`)
- **Security**: PBKDF2 Password Hashing

## Architecture: Transaction & Settlement Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Registration: Partner Onboarding
    Registration --> Transaction: Log Business Event
    Transaction --> Processing: Settlement Calculation
    Processing --> Settlement: Final Approval
    Settlement --> Payout: Withdrawal/Ledger Sync
    Payout --> [*]
    
    state Transaction {
        [*] --> Pending
        Pending --> Verified: HMAC Check
        Verified --> Logged
    }
```

---

## 🚀 Deployment Guide (Enterprise)

To deploy the **Chitragupta** transaction engine to Cloudflare Pages, use the following settings in your Cloudflare Dashboard:

### Dashboard Settings
| Setting | Value |
|---------|-------|
| **Project Name** | `chitragupta` |
| **Framework Preset** | `None` |
| **Build Command** | `npm run build` |
| **Build Output Directory** | `dist` |
| **Root Directory** | `/` |
| **Compatibility Flags** | `nodejs_compat` |

### Required Environment Variables (Secrets)
> [!IMPORTANT]
> These must be configured in the Cloudflare Pages **Settings > Functions > Environment Variables** section.

| Secret | Purpose |
|---|---|
| `SUPABASE_URL` | Your Supabase project URL |
| `SUPABASE_ANON_KEY` | Public API key (for edge access) |
| `DATABASE_URL` | Direct Postgres connection string |
| `JWT_SECRET` | Secret key for signing authorization tokens |

---

## 🛠️ Usage

```bash
# Install dependencies
npm install

# Local Development
npm run dev

# Production Build
npm run build

# Direct Deployment
npm run deploy
```

## 📂 Structure
- `/pages/_worker.js`: The core API logic and routing.
- `/docs`: Detailed API reference and deployment guides.
- `/wrangler.toml`: Cloudflare deployment configuration.

## 🚦 Getting Started
1.  **Install Dependencies**: `npm install`
2.  **Local Dev**: `npx wrangler dev`
3.  **Deploy**: `npx wrangler deploy`

## 📖 Documentation
- [API Endpoints](docs/API_ENDPOINTS.md)
- [Deployment Guide](docs/DEPLOYMENT.md)
