#!/bin/bash
# Write /run/heroic-bot.env with DISCORD_BOT_TOKEN from Secret Manager,
# authenticated via the VM's metadata-server token. No gcloud needed.
# FIREBASE_PROJECT_ID (the project whose Secret Manager holds the token) comes from the service's environment:
# heroic-bot.service reads it from /etc/heroic-bot/site.env on the machine.
set -e
umask 077
: "${FIREBASE_PROJECT_ID:?FIREBASE_PROJECT_ID is not set (put it in /etc/heroic-bot/site.env): the Firebase project whose Secret Manager holds DISCORD_BOT_TOKEN}"
AT=$(curl -s -H 'Metadata-Flavor: Google' \
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token' \
  | grep -o '"access_token":"[^"]*' | cut -d'"' -f4)
RAW=$(curl -s -H "Authorization: Bearer $AT" \
  "https://secretmanager.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/secrets/DISCORD_BOT_TOKEN/versions/latest:access" \
  | grep -o '"data": *"[^"]*' | grep -o '[A-Za-z0-9+/=_-]*$' | base64 -d)
echo "DISCORD_BOT_TOKEN=$RAW" > /run/heroic-bot.env
