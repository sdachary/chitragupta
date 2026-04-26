---
project: chitragupta
type: 
status: active
priority: medium
tags: [project/chitragupta]
---

# Chitragupta — Financial Settlement Engine

**Chitragupta** is a high-fidelity financial ledger for business partnerships. Automated command center for tracking investments, revenue, and profit settlements.

---

## MCP Integration

Connected to **MCP Hub** (`localhost:3000`):

```bash
curl -H "X-API-Key: $MCP_API_KEY" localhost:3000/api/health
```

**Task flow:**
- Financial reports → Chitragupta API
- Settlement triggers → Indra webhook
- AI analysis → Claude Code via `/api/ai/execute`

---

## 🚀 Features

### Core Features
| Feature | Description |
|---------|-------------|
| **Multi-Organization** | Support for multiple organizations per user |
| **Partner Management** | Multi-partner ownership split with automated sharing |
| **Transaction Tracking** | Income, Expense, Capital categories |
| **Service Management** | Track services with GST configurations |
| **Atomic Settlement** | One-click balancing of partner investments vs. withdrawals |

### Reporting
| Report | Endpoint |
|--------|----------|
| Partner Summary | `/api/v1/organizations/:org_id/reports/partner-summary` |
| Profit & Loss | `/api/v1/organizations/:org_id/reports/profit-loss` |
| GST Tax | `/api/v1/organizations/:org_id/reports/tax/gst` |
| Tax Summary | `/api/v1/organizations/:org_id/reports/tax/summary` |
| Tax Export | `/api/v1/organizations/:org_id/reports/tax/export` |
| TDS Reports | `/api/v1/organizations/:org_id/tds` |

### Authentication & Security
- **EdDSA JWT** with automatic key rotation (90 days)
- **RBAC**: Owner, Admin, Member, Viewer roles
- **Organization Context**: Multi-tenant isolation
- **Subscription Checks**: Rate limiting per plan
- **JWKS Endpoint**: `/.well-known/jwks.json` for token verification

### API Endpoints

#### Auth
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/auth/signup` | User registration |
| POST | `/api/auth/login` | User login |
| POST | `/api/logout` | User logout |
| POST | `/api/v1/auth/switch-org` | Switch organization context |
| GET | `/api/v1/auth/orgs` | List user organizations |
| POST | `/api/v1/auth/invite` | Invite members to org |

#### Organizations
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET/POST | `/api/v1/organizations` | List/Create organizations |
| GET/PUT/DELETE | `/api/v1/organizations/:org_id` | CRUD operations |
| GET | `/api/v1/organizations/:org_id/members` | List members |
| GET | `/api/v1/organizations/:org_id/transactions` | List transactions |

#### Transactions
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/organizations/:org_id/transactions` | List transactions |
| POST | `/api/v1/organizations/:org_id/transactions` | Create transaction |
| DELETE | `/api/v1/organizations/:org_id/transactions/:txnId` | Delete transaction |

#### Services
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/organizations/:org_id/services` | List services |
| POST | `/api/v1/organizations/:org_id/services` | Create service |
| DELETE | `/api/v1/organizations/:org_id/services/:serviceId` | Delete service |
| POST | `/api/v1/organizations/:org_id/services/:serviceId/gst-config` | Configure GST |

#### Tax
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/v1/organizations/:org_id/tax/categorize` | Auto-categorize transactions |
| GET/POST | `/api/v1/organizations/:org_id/tds` | TDS reports |

---

## Deployment

### Cloudflare Pages
```bash
npm install
npm run build
npm run deploy
```

### Environment Variables
| Variable | Required | Description |
|----------|----------|-------------|
| `SUPABASE_URL` | ✅ | Supabase project URL |
| `SUPABASE_ANON_KEY` | ✅ | Public API key |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ | Admin key |
| `SUPABASE_SCHEMA` | No | Default: `chitragupta` |
| `JWT_SECRET` | ✅ | Token signing secret |
| `ALLOWED_ORIGINS` | ✅ | CORS whitelist |

### KV Bindings
| Binding | Purpose |
|----------|----------|
| `AUTH_KEYS` | EdDSA key storage for auto-rotation |
| `CACHE` | Report caching |

---

## Tech Stack

- Platform: Cloudflare Pages
- Backend: Hono (CF Workers)
- Database: Supabase PostgreSQL
- Auth: EdDSA JWT with automatic rotation
- Security: RBAC, rate limiting, security headers

---

## PWA Support

Chitragupta includes service worker (`/public/sw.js`) for offline-first capability.
