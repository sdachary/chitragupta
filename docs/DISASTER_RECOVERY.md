# Disaster Recovery Plan

## Overview

- **Project:** Chitragupta v2.0
- **RTO (Recovery Time Objective):** 4 hours
- **RPO (Recovery Point Objective):** 24 hours
- **Severity Levels:** S1 (critical data loss), S2 (partial outage), S3 (degraded performance)

---

## 1. Database Backup (Supabase PostgreSQL)

### Automated Backups (Supabase Pro)
Supabase Pro plan includes daily automated backups with 7-day retention.

**Verify backup status:**
```sql
-- Check last backup time via Supabase Dashboard
-- Settings > Database > Backups
```

### Manual Backup Script
Run via `pg_dump` (VM cron job at `/etc/cron.d/chitragupta-backup`):

```bash
# Full database dump
pg_dump "postgresql://postgres:[PASSWORD]@140.245.227.176:5432/postgres" \
  --schema=chitragupta \
  -f backup_chitragupta_$(date +%Y%m%d).sql

# Backup to Cloudflare R2 (requires rclone configured on VM)
rclone copy backup_chitragupta_*.sql r2:chitragupta-backups/database/
```

### Scheduled via VM Cron
The VM has a daily cron job at `/etc/cron.d/chitragupta-backup`:

```bash
# Runs daily at 2 AM IST
0 2 * * * ubuntu /opt/scripts/backup-chitragupta.sh
```

Where `backup-chitragupta.sh`:
```bash
#!/bin/bash
BACKUP_DIR=/opt/backups/chitragupta
mkdir -p $BACKUP_DIR
pg_dump "postgresql://postgres:[PASSWORD]@localhost:5432/postgres" \
  --schema=chitragupta \
  -f $BACKUP_DIR/backup_$(date +%Y%m%d).sql
rclone copy $BACKUP_DIR/backup_$(date +%Y%m%d).sql r2:chitragupta-backups/database/
# Keep only last 7 days locally
find $BACKUP_DIR -name "*.sql" -mtime +7 -delete
```

---

## 2. KV Data Backup

KV namespaces store cached reports and rate-limit counters. The retired
`AUTH_KEYS` namespace held Better-Auth EdDSA public keys — sessions are
DB-backed now, so it holds nothing that matters. **The machine credential
for the sync is not in KV either**: it lives in `chitragupta.sync_keys`
(hashed), so it is covered by the database backup below. Revoke a key by
deleting its row.

### AUTH_KEYS (Authentication Keys)
```bash
# List all keys
npx wrangler kv key list --binding AUTH_KEYS --namespace-id 49ffb8f9475b4920b7985c460793a29e

# Export all keys to JSON
npx wrangler kv key list --binding AUTH_KEYS --namespace-id 49ffb8f9475b4920b7985c460793a29e > auth_keys_backup.json
```

### CACHE (Cached Reports & Rate Limiting)
Cache is ephemeral and auto-populated. No backup needed - warm it up after restore.

---

## 3. Recovery Procedures

### Scenario A: Database Corruption / Data Loss (S1)

1. **Stop the application** (disable wrangler deploy or route traffic to maintenance page)
2. **Identify recovery point** from Supabase Dashboard > Backups
3. **Restore from backup:**

```bash
# Option A: Supabase Point-in-Time Recovery
# Use Supabase Dashboard > Database > Backups > Restore

# Option B: Manual restore from SQL dump
psql "postgresql://postgres:[PASSWORD]@140.245.227.176:5432/postgres" \
  -c "DROP SCHEMA IF EXISTS chitragupta CASCADE; CREATE SCHEMA chitragupta;"
psql "postgresql://postgres:[PASSWORD]@140.245.227.176:5432/postgres" \
  -f backup_chitragupta_20250101.sql
```

4. **Verify data integrity:**
```sql
SELECT COUNT(*) as users FROM users;
SELECT COUNT(*) as orgs FROM organizations;
SELECT COUNT(*) as txns FROM transactions;
SELECT COUNT(*) as settlements FROM settlements;
```

5. **Restart application** and verify health endpoint

### Scenario B: Worker Deployment Failure (S2)

1. **Rollback deployment:**

```bash
# Deploy previous version
wrangler pages deploy dist --branch main --commit-hash <previous-stable-hash>
```

2. **Verify health:**

```bash
curl https://chitragupta.vayalabs.in/api/openapi.json
```

### Scenario C: KV Data Loss (S2)

1. **Nothing that matters is in KV.** The retired `AUTH_KEYS` namespace held
   Better-Auth EdDSA public keys; sessions are DB-backed now. The machine
   credential for the sync is in `chitragupta.sync_keys` — restored with the
   database.
2. **Warm cache** by triggering key report endpoints:

```bash
curl https://chitragupta.vayalabs.in/api/v1/organizations/{org_id}/reports/partner-summary
```

### Scenario D: Full Region Outage (S1)

1. **Deploy to alternate region** (update wrangler.toml or use Cloudflare Smart Routing)
2. **Update DNS** if using custom domain (CNAME to new pages.dev URL)
3. **Verify all services** operational

---

## 4. Monitoring & Alerting

### Health Check Endpoint
```bash
# Monitor every 5 minutes (API self-documentation doubles as liveness probe)
curl -f https://chitragupta.vayalabs.in/api/openapi.json
```

### Alert Thresholds
| Metric | Warning | Critical |
|--------|---------|----------|
| API Error Rate | > 5% in 5 min | > 10% in 5 min |
| Response Time P99 | > 1s | > 3s |
| Database Connections | > 80% | > 95% |
| KV Operations | > 900/min | > 1000/min |

### Recovery Contacts
- **Primary:** Backend Engineer (PagerDuty / on-call)
- **Secondary:** DevOps Engineer
- **Emergency:** Cloudflare Support (enterprise)

---

## 5. Testing the DR Plan

### Quarterly DR Drill
1. Schedule drill (off-peak hours)
2. Restore database from last backup to staging
3. Verify data integrity (compare row counts)
4. Run test suite against restored data
5. Document any issues found
6. Update DR plan with learnings

### DR Drill Checklist
- [ ] Backup available and accessible
- [ ] Restore completes within RTO (4 hours)
- [ ] Data integrity validated
- [ ] All API endpoints functional
- [ ] Auth flow working (JWT verification)
- [ ] Reports generating correctly
- [ ] Settlement engine operational
