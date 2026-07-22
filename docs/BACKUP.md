# Backup Strategy — Chitragupta

## Data Storage
All persistent data is stored in a self-hosted PostgreSQL 16 on OCI VM Mumbai (`140.245.227.176:5432`), served via PostgREST on port 3000 and Better-Auth on port 4000.

## Automated Backups
- Daily `pg_dump` cron job on the VM: full schema + data to `/opt/backups/chitragupta/`
- Backups synced to Cloudflare R2 via `rclone` daily at 2 AM UTC
- 7-day retention on VM, 30-day retention in R2

## Manual Export
```bash
# Schema only
pg_dump "postgresql://postgres:[PASSWORD]@140.245.227.176:5432/postgres" \
  --schema=chitragupta --schema-only \
  -f chitragupta_schema_$(date +%Y%m%d).sql

# Data only
pg_dump "postgresql://postgres:[PASSWORD]@140.245.227.176:5432/postgres" \
  --schema=chitragupta --data-only \
  -f chitragupta_data_$(date +%Y%m%d).sql
```

## Restore Procedure
1. SSH into OCI VM: `ssh ubuntu@140.245.227.176`
2. Restore schema + data from latest R2 backup
3. Verify: `psql "postgresql://postgres:[PASSWORD]@140.245.227.176:5432/postgres" -c "SELECT count(*) FROM chitragupta.profiles;"`
4. Restart services: `sudo systemctl restart supabase-containers`

## RTO / RPO
- **RTO**: < 1 hour (from R2 backup) | < 4 hours (manual pg_dump)
- **RPO**: < 24 hours (daily backup)
