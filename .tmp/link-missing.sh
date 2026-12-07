#!/bin/bash
# Fill missing modules from candidate workspaces, preferring complete installs (package.json present).
CANDIDATES=(
  /home/liiing/feedback/uidreczz28hkZBVVgz2/node_modules
  /home/liiing/feedback/uidreczz28hkZBVYYBt/node_modules
  /home/liiing/feedback/uid69067/.npm-tmp/node_modules-old-2
  /home/liiing/feedback/uid68282/node_modules
  /home/liiing/feedback/uid68303/node_modules
  /home/liiing/feedback/uid68306/node_modules
  /home/liiing/feedback/uid68985/node_modules
)
added=0
for candidate in "${CANDIDATES[@]}"; do
  [ -d "$candidate" ] || continue
  for entry in "$candidate"/*; do
    name=$(basename "$entry")
    [ "$name" = ".bin" ] && continue
    if [ ! -e "$name" ] && [ ! -L "$name" ]; then
      if [ -d "$entry" ] && [ -f "$entry/package.json" ]; then
        ln -s "$entry" "$name" 2>/dev/null && added=$((added+1))
      fi
    fi
  done
  # scoped packages
  for scope in "$candidate"/@*; do
    [ -d "$scope" ] || continue
    scopeName=$(basename "$scope")
    mkdir -p "$scopeName"
    for entry in "$scope"/*; do
      name=$(basename "$entry")
      if [ ! -e "$scopeName/$name" ] && [ ! -L "$scopeName/$name" ] && [ -f "$entry/package.json" ]; then
        ln -s "$entry" "$scopeName/$name" 2>/dev/null && added=$((added+1))
      fi
    done
  done
done
echo "added=$added"
