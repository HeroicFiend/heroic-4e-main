#!/bin/bash
# Create the heroic4e database and run migrations.
# Requires: psql, a running PostgreSQL instance.
#
# Usage:
#   bash scripts/setup-db.sh
#   DATABASE_URL=postgresql://user:pass@localhost:5432/heroic4e bash scripts/setup-db.sh

set -euo pipefail

DB_URL="${DATABASE_URL:-postgresql://localhost:5432/heroic4e}"
DB_NAME="${DB_NAME:-heroic4e}"

echo "=== Heroic 4e Database Setup ==="
echo "Database: $DB_NAME"
echo ""

# Create database if it doesn't exist
echo "Creating database (if not exists)..."
psql -d postgres -tc "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'" | grep -q 1 || \
  psql -d postgres -c "CREATE DATABASE $DB_NAME"

# Run migrations via Node runner (tracks applied state)
echo "Running migrations..."
node packages/db/migrate.js

echo ""
echo "Done! Database is ready."
echo "Connection string: $DB_URL"
