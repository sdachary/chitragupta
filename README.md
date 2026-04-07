# Chitragupta — Financial Settlement Engine

**Chitragupta** is the high-fidelity financial ledger for business partnerships. It provides an automated, emerald-accented command center for tracking shared investments, daily sales revenue, and profit settlements.

---

## What's New (April 2026)

| Feature | Description |
|---------|-------------|
| **Ledger Console** | Clean, professional UI driven by Inter and JetBrains Mono |
| **Atomic Settlement** | One-click balancing of partner investments vs. withdrawals |
| **Revenue Stream** | Real-time transaction categories (Income, Expense, Capital) |
| **Partner Mesh** | Multi-partner ownership split with automated sharing logic |
| **PWA Native** | Installable offline-first ledger with service workers |

---

## Architecture: Transaction Lifecycle & State

```mermaid
stateDiagram-v2
    [*] --> Pending: Txn Created
    Pending --> Validated: Auth Check
    Validated --> Committed: Write to Supabase
    Committed --> Computed: Aggregate Balances
    
    state "Settlement Logic" as SL {
        Computed --> Reconciled: Check Partner Shares
        Reconciled --> Adjusted: Post-Settlement Txn
    }
    
    Adjusted --> [*]
```

---

## 🚀 Deployment Guide (Enterprise)

Deploy the **Chitragupta** ledger to Cloudflare Pages:

### Configuration Settings
| Setting | Value |
|---------|-------|
| **Project Name** | `chitragupta` |
| **Framework Preset** | `None` |
| **Build Command** | `None` |
| **Build Output Directory** | `.` |
| **Root Directory** | `/` |
| **Compatibility Date** | `2024-11-05` |

### Required Environment Variables (Secrets)
> [!IMPORTANT]
> Configure these in Cloudflare **Settings > Functions > Environment Variables** to enable secure database access and token orchestration.

| Secret | Purpose |
|---|---|
| `SUPABASE_URL` | Your dedicated Supabase Project URL |
| `SUPABASE_ANON_KEY` | Public API key (Vault-guarded) |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key for administrative bypass |
| `SUPABASE_SCHEMA` | Database schema (default: `chitragupta`) |
| `JWT_SECRET` | Secret for signing access tokens |
| `JWT_REFRESH_SECRET` | Secret for signing long-lived refresh tokens |
| `ALLOWED_ORIGINS` | Comma-separated list for CORS (e.g., `https://kanak.pages.dev`) |

---

## 🛠️ Operational Tasks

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
