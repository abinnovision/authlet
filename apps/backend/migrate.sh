#!/bin/sh
set -e

echo "Running database migrations..."
cd /app/apps/backend
npx drizzle-kit migrate
echo "Migrations complete."
