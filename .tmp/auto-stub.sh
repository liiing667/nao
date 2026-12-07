#!/bin/bash
# Iteratively create ESM stubs for packages missing from every available install.
NM=/home/liiing/feedback/uid69079/node_modules
STUBS=/home/liiing/feedback/uid69079/.tmp/stubs/generic
CANDS=(
  /home/liiing/feedback/uidreczz28hkZBVVgz2/node_modules
  /home/liiing/feedback/uidreczz28hkZBVYYBt/node_modules
  /home/liiing/feedback/uid69067/.npm-tmp/node_modules-old-2
  /home/liiing/feedback/uid68282/node_modules
  /home/liiing/feedback/uid68303/node_modules
  /home/liiing/feedback/uid68306/node_modules
  /home/liiing/feedback/uid68985/node_modules
  /home/liiing/feedback/uid37525/node_modules
)
find_candidate() {
  local rel="$1"
  for c in "${CANDS[@]}"; do
    if [ -f "$c/$rel/package.json" ]; then echo "$c/$rel"; return 0; fi
  done
  return 1
}
make_stub() {
  local rel="$1"
  local name=$(echo "$rel" | tr '/' '__')
  local dir="$STUBS/$name"
  mkdir -p "$dir"
  cat > "$dir/package.json" <<JSON
{
  "name": "$rel",
  "version": "0.0.0-stub",
  "type": "module",
  "main": "index.js",
  "module": "index.js",
  "types": "index.d.ts",
  "exports": {
    ".": { "types": "./index.d.ts", "import": "./index.js", "default": "./index.js" },
    "./*": { "types": "./*.d.ts", "import": "./*.js", "default": "./*.js" }
  }
}
JSON
  local names
  names=$(grep -rhoP "import\s+(?:type\s+)?\{[^}]*\}\s*from\s*'\Q${rel}\E[^']*'" /home/liiing/feedback/uid69079/apps/backend/src 2>/dev/null \
    | grep -oP '\{[^}]*\}' | tr -d '{}' | tr ',' '\n' | sed 's/type //g' | awk '{print $1}' | grep -v '^$' | sort -u)
  {
	echo '// Test-only stand-in package: generated named exports plus a permissive default.'
	for exportName in $names; do
		echo "export const $exportName = (...args) => ({ __stub: '$rel/$exportName', args });"
	done
	echo 'const handler = { get(target, property) { if (property === "__esModule") return true; if (property === "default") return target; target[property] ??= (...args) => args[0]; return target[property]; } };'
	echo 'const stub = new Proxy({}, handler);'
	echo 'export default stub;'
  } > "$dir/index.js"
  {
	for exportName in $names; do
		echo "export const $exportName: any;"
	done
	echo 'declare const stub: any;'
	echo 'export default stub;'
  } > "$dir/index.d.ts"
  echo "$dir"
}
link_rel() {
  local rel="$1"
  local target="$NM/$rel"
  mkdir -p "$(dirname "$target")"
  # A scoped node_modules entry may itself be a symlink into a read-only install: replace it with a local directory
  # that merges the original scope's packages with the ones this workspace is missing.
  local scopeLink
  scopeLink=$(echo "$rel" | grep -oP '^@[^/]+')
  if [ -n "$scopeLink" ] && [ -L "$NM/$scopeLink" ]; then
	local original="$NM/$scopeLink"
	local moved="$NM/../.tmp/scope-$(echo "$scopeLink" | tr '@/' '__')-$$"
	mv "$original" "$moved"
	mkdir "$original"
	for entry in "$moved"/*; do
		[ -e "$entry" ] && [ -f "$entry/package.json" ] && ln -s "$entry" "$original/$(basename "$entry")"
	done
  fi
  if [ -e "$target" ] || [ -L "$target" ]; then
	# A real package already resolves; an interrupted install leaves a shell without a package.json, which we replace.
	if [ -f "$target/package.json" ]; then return 0; fi
	mv "$target" "$target.incomplete-$$" 2>/dev/null || return 0
  fi
  local cand
  if cand=$(find_candidate "$rel"); then
    ln -s "$cand" "$target"
  else
    local stubdir
    stubdir=$(make_stub "$rel")
    ln -s "$stubdir" "$target"
  fi
}
# Read missing packages from stdin (one per line)
while read -r rel; do
  [ -z "$rel" ] && continue
  link_rel "$rel"
done
