@echo off
setlocal
cd /d "%~dp0"

echo ============================================
echo  Katanime Mega - Instalacion
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] No se encontro Node.js en el PATH.
  echo.
  echo Instala Node.js 20 o superior desde https://nodejs.org/
  echo Si usas Node portable, agrega su carpeta al PATH o arranca con:
  echo   "C:\ruta\a\node.exe" "%~dp0src\index.js"
  echo.
  pause
  exit /b 1
)

for /f "tokens=*" %%v in ('node -p "process.versions.node"') do set NODE_VERSION=%%v
echo Node.js detectado: %NODE_VERSION%
echo.

echo Instalando dependencias...
call npm install --omit=dev
if errorlevel 1 (
  echo.
  echo [ERROR] Fallo npm install. Revisa tu conexion y vuelve a intentarlo.
  pause
  exit /b 1
)

if not exist "config.json" (
  copy /y "config.example.json" "config.json" >nul
  echo Configuracion creada en config.json
) else (
  echo config.json ya existe, no se modifica.
)

echo.
echo Listo. Ejecuta start.bat para arrancar el addon.
pause
endlocal
