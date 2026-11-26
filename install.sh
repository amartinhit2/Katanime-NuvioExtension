#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"

echo "============================================"
echo " Katanime Mega - Instalacion"
echo "============================================"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js no esta instalado o no esta en el PATH."
  echo "Instala Node.js 20 o superior desde https://nodejs.org/"
  exit 1
fi

echo "Node.js detectado: $(node -v)"

if ! command -v npm >/dev/null 2>&1; then
  echo "ERROR: npm no esta disponible. Reinstala Node.js con npm incluido."
  exit 1
fi

echo "Instalando dependencias..."
npm install --omit=dev

if [ ! -f config.json ]; then
  cp config.example.json config.json
  echo "Configuracion creada en config.json"
else
  echo "config.json ya existe, no se modifica."
fi

echo
echo "Listo. Ejecuta ./start.sh para arrancar el addon."
