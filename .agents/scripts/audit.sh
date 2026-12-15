#!/usr/bin/env bash
# Heuristic audit for fakes, hardcoding, and leftovers. Exit 1 on blocking findings.
# Usage: scripts/audit.sh [path]   (default: current directory)
set -u
ROOT="${1:-.}"
EXCLUDE_DIRS=(node_modules .git dist build .next out coverage vendor .venv venv backend/venv __pycache__ target tests test __tests__ e2e fixtures docs scripts .agent .agents .dart_tool)
EX=(); for d in "${EXCLUDE_DIRS[@]}"; do EX+=(--exclude-dir="$d"); done
INC=(--include='*.ts' --include='*.tsx' --include='*.js' --include='*.jsx' --include='*.py' --include='*.go' --include='*.rb' --include='*.java' --include='*.php' --include='*.rs' --include='*.vue' --include='*.svelte' --include='*.sql' --include='*.html' --include='*.css')
blocking=0; warn=0

scan() { # severity label pattern
  local sev="$1" label="$2" pat="$3" out
  out=$(grep -rnIE "${EX[@]}" "${INC[@]}" -e "$pat" "$ROOT" 2>/dev/null | head -50)
  if [ -n "$out" ]; then
    echo "[$sev] $label"; echo "$out" | sed 's/^/    /'; echo
    if [ "$sev" = "BLOCK" ]; then blocking=$((blocking+1)); else warn=$((warn+1)); fi
  fi
}

scan BLOCK "Placeholder / fake content" 'lorem ipsum|John Doe|Jane Doe|foo@bar|test@test\.com|dummy data|fake data|sample data|placeholder text'
scan BLOCK "Unfinished markers" '\b(TODO|FIXME|HACK|XXX)\b'
scan BLOCK "Possible hardcoded secrets" '([Aa]pi[_-]?[Kk]ey|[Ss]ecret|SECRET|API_KEY|[Pp]asswd|[Pp]assword|PASSWORD|[Tt]oken|TOKEN)[A-Za-z_]*["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"'][A-Za-z0-9_\-\/+=]{12,}["'"'"']'
scan BLOCK "Private key material" 'BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY'
scan BLOCK "Simulated latency or fake async" 'setTimeout\([^)]*(resolve|set[A-Z])[^)]*,[[:space:]]*[0-9]{3,}'
scan BLOCK "Random used to invent data" 'Math\.random\(\)|random\.(randint|choice|random)\('
scan WARN  "Mock/stub/fake identifiers in app code" '\b(mock|stub|fake|dummy)[A-Z_a-z]*'
scan WARN  "Hardcoded localhost/IPs/URLs" 'https?://(localhost|127\.0\.0\.1|[0-9]{1,3}(\.[0-9]{1,3}){3})'
scan WARN  "Console/debug output left in code" 'console\.(log|debug)\(|\bprint\(|debugger;'
scan WARN  "Empty catch / swallowed errors" 'catch[[:space:]]*(\([^)]*\))?[[:space:]]*\{[[:space:]]*\}|except[[:space:]]*:[[:space:]]*pass'
scan WARN  "Dangerous sinks" 'dangerouslySetInnerHTML|innerHTML[[:space:]]*=|\beval\(|new Function\('
scan WARN  "String-built SQL" '(SELECT|INSERT|UPDATE|DELETE)[^;]*(\+|\$\{|%s|f")[^;]*(WHERE|VALUES|SET)'
scan WARN  "Wildcard CORS" "origin:[[:space:]]*[\"']\*[\"']|Access-Control-Allow-Origin[\"']?[:,][[:space:]]*[\"']\*"

if [ -f "$ROOT/.env" ] && command -v git >/dev/null 2>&1 && git -C "$ROOT" ls-files --error-unmatch .env >/dev/null 2>&1; then
  echo "[BLOCK] .env is tracked by git"; blocking=$((blocking+1))
fi
[ -f "$ROOT/.env.example" ] || { echo "[WARN] .env.example missing"; warn=$((warn+1)); }

echo "Summary: $blocking blocking category(ies), $warn warning category(ies)."
[ "$blocking" -eq 0 ] || exit 1
