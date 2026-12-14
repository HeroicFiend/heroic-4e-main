#!/bin/bash
# Verify all API endpoints against a running server.
# Requires: server running on localhost:3000, data imported.
#
# Usage: bash scripts/verify-api.sh

set -euo pipefail

BASE="http://localhost:3000"
PASS=0
FAIL=0

check() {
  local name="$1"
  local url="$2"
  local expect_field="$3"

  local response
  response=$(curl -sf "$url" 2>/dev/null) || {
    echo "  FAIL: $name — request failed"
    FAIL=$((FAIL + 1))
    return
  }

  if echo "$response" | node -e "
    let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{
      const j=JSON.parse(d);
      const path='$expect_field'.split('.');
      let v=j; for(const p of path) v=v?.[p];
      process.exit(v !== undefined && v !== null ? 0 : 1);
    })
  " 2>/dev/null; then
    echo "  OK:   $name"
    PASS=$((PASS + 1))
  else
    echo "  FAIL: $name — missing field: $expect_field"
    echo "        Response: $(echo "$response" | head -c 200)"
    FAIL=$((FAIL + 1))
  fi
}

echo "=== Heroic 4e API Verification ==="
echo ""

echo "Health:"
check "GET /health" "$BASE/health" "status"

echo ""
echo "Reference data:"
check "GET /api/categories" "$BASE/api/categories" "categories"
check "GET /api/sources" "$BASE/api/sources" "sources"
check "GET /api/filters/power" "$BASE/api/filters/power" "classNames"
check "GET /api/filters/item" "$BASE/api/filters/item" "magicItemTypes"
check "GET /api/filters/feat" "$BASE/api/filters/feat" "tiers"

echo ""
echo "List entries:"
check "GET /api/entries (all)" "$BASE/api/entries?limit=5" "items"
check "GET /api/entries?category=power" "$BASE/api/entries?category=power&limit=5" "total"
check "GET /api/entries?category=feat&tier=heroic" "$BASE/api/entries?category=feat&tier=heroic&limit=5" "items"
check "GET /api/entries?category=item&rarity=Common" "$BASE/api/entries?category=item&rarity=Common&limit=5" "items"
check "GET /api/entries?category=power&level_max=3" "$BASE/api/entries?category=power&level_max=3&limit=5" "items"
check "GET /api/entries sorted by level" "$BASE/api/entries?category=power&sort=level&limit=5" "cursor"

echo ""
echo "Search:"
check "Typeahead: dragon" "$BASE/api/search?q=dragon&mode=typeahead&limit=5" "items"
check "Full-text: fire" "$BASE/api/search?q=fire&mode=full&category=power&limit=5" "items"

echo ""
echo "Detail:"
# Get the first entry's ID from a list query, then fetch its detail
FIRST_ID=$(curl -sf "$BASE/api/entries?category=race&limit=1" 2>/dev/null | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{const j=JSON.parse(d);console.log(j.items?.[0]?.id||'')})" 2>/dev/null)
if [ -n "$FIRST_ID" ]; then
  check "GET /api/entries/:id" "$BASE/api/entries/$FIRST_ID" "entry.name"
  check "Detail has relationships" "$BASE/api/entries/$FIRST_ID" "relationships"
  check "Detail has enrichments" "$BASE/api/entries/$FIRST_ID" "enrichments"
else
  echo "  SKIP: Could not get entry ID for detail test"
  FAIL=$((FAIL + 1))
fi

echo ""
echo "=== Results: $PASS passed, $FAIL failed ==="
exit $FAIL
