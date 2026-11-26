#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js no esta instalado o no esta en el PATH."
  echo "Ejecuta ./install.sh o instala Node.js 20 o superior."
  exit 1
fi

if [ ! -d node_modules/megajs ]; then
  echo "Faltan dependencias. Ejecutando install.sh..."
  sh ./install.sh
fi

if [ ! -f config.json ]; then
  cp config.example.json config.json
fi

exec node src/index.js
