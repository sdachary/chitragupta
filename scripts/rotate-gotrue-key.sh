#!/bin/bash
set -euo pipefail

NEW_KEY=$(python3 -c "import secrets; print(secrets.token_hex(32))")

echo "[$(date '+%Y-%m-%d %H:%M:%S')] Rotating GOTRUE_API_KEY..."

# 1. Update start.sh on VM via SSH
ssh oravm "sudo sed -i 's/^GOTRUE_API_KEY=\${GOTRUE_API_KEY:-.*}/GOTRUE_API_KEY=\${GOTRUE_API_KEY:-${NEW_KEY}}/' /opt/supabase/start.sh"

# 2. Restart GoTrue container on VM with new key
ssh oravm "sudo GOTRUE_API_KEY=${NEW_KEY} /opt/supabase/start.sh"

# 3. Update Cloudflare Pages secret
echo "${NEW_KEY}" | npx wrangler pages secret put GOTRUE_API_KEY --project-name chitragupta

# 4. Redeploy worker
CHITRAGUPTA_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "${CHITRAGUPTA_DIR}"
npm run build && npm run deploy

echo "[$(date '+%Y-%m-%d %H:%M:%S')] GOTRUE_API_KEY rotated to: ${NEW_KEY}"
echo "[$(date '+%Y-%m-%d %H:%M:%S')] Done."
