#!/usr/bin/env bash
# Run from a new checkout on the target Linux host.
set -euo pipefail
umask 077
if [[ ! -f compose.yaml || ! -f .env.example ]]; then
  echo "Run this command from the project directory." >&2
  exit 1
fi
if [[ -e .env || -L .env ]]; then
  echo ".env already exists. The existing installation and encryption keys were left untouched." >&2
  exit 1
fi
command -v openssl >/dev/null
read -rp "HTTPS origin, e.g. https://radar.example.org > " origin
read -rp "First administrator's work email > " admin
if [[ ! "$origin" =~ ^https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?/?$ || ! "$admin" =~ ^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$ ]]; then
  echo "Enter an HTTPS origin without a path and a valid work email." >&2
  exit 1
fi
db=$(openssl rand -hex 32)
runtime=$(openssl rand -hex 32)
vault=$(openssl rand -hex 32)
backup=$(openssl rand -hex 32)
password=$(openssl rand -hex 20)
set -o noclobber
cat > .env <<END
POSTGRES_PASSWORD=$db
RADAR_DB_PASSWORD=$runtime
RADAR_KEY=$vault
BACKUP_KEY=$backup
RADAR_ORIGIN=${origin%/}
ADMIN_NAME=Aarti Admin
ADMIN_EMAIL=$admin
ADMIN_PASSWORD=$password
INTEGRATION_SECRETS=
END
echo "Created a private .env file. Store its keys in your password manager."
echo "Use ADMIN_PASSWORD from that file for the first sign-in. Change it from your account menu."
