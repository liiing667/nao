#!/bin/bash
# Repair links that point at empty/missing installs using the most complete candidate workspaces.
NM=/home/liiing/feedback/uid69079/node_modules
CANDS=(
  /home/liiing/feedback/uidreczz28hkZBVVgz2/node_modules
  /home/liiing/feedback/uidreczz28hkZBVYYBt/node_modules
  /home/liiing/feedback/uid69067/.npm-tmp/node_modules-old-2
  /home/liiing/feedback/uid69067/.npm-tmp/node_modules-partial2
  /home/liiing/feedback/uid68282/node_modules
  /home/liiing/feedback/uid68303/node_modules
  /home/liiing/feedback/uid68306/node_modules
  /home/liiing/feedback/uid68985/node_modules
  /home/liiing/feedback/uid37525/node_modules
)
find_candidate() {
  local name="$1"
  for c in "${CANDS[@]}"; do
    if [ -f "$c/$name/package.json" ]; then echo "$c/$name"; return 0; fi
  done
  return 1
}
fixed=0
# top-level
while IFS= read -r link; do
  name=$(basename "$link")
  [ "$name" = ".bin" ] && continue
  if [ ! -e "$link" ] || [ -z "$(ls -A "$link" 2>/dev/null)" ]; then
    cand=$(find_candidate "$name") && { rm -f "$link"; ln -s "$cand" "$link"; fixed=$((fixed+1)); }
  fi
done < <(find "$NM" -maxdepth 1 -type l)
# scoped
while IFS= read -r link; do
  rel=${link#$NM/}
  if [ ! -e "$link" ] || [ -z "$(ls -A "$link" 2>/dev/null)" ]; then
    cand=$(find_candidate "$rel") && { rm -f "$link"; ln -s "$cand" "$link"; fixed=$((fixed+1)); }
  fi
done < <(find "$NM" -maxdepth 2 -type l -path "*/@*/*")
echo "fixed=$fixed"
