#!/usr/bin/env sh
set -eu

cd "$(dirname "$0")/.."

if [ ! -f .env ]; then
  echo '.env not found' >&2
  exit 1
fi

set -a
. ./.env
set +a

timestamp="$(date +%Y%m%d-%H%M%S)"
destination="backups/$timestamp"
mkdir -p "$destination"

docker compose exec -T db pg_dump \
  --clean --if-exists \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  | gzip > "$destination/database.sql.gz"

docker compose exec -T wiki tar -czf - -C /wiki data > "$destination/wiki-data.tar.gz"

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$destination"/* > "$destination/SHA256SUMS"
fi

echo "Backup completed: $destination"
