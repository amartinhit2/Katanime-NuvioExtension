@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] No se encontro Node.js en el PATH.
  echo Ejecuta install.bat o instala Node.js 20 o superior.
  pause
  exit /b 1
)

if not exist "node_modules\megajs" (
  echo Faltan dependencias. Ejecutando install.bat...
  call install.bat
)

if not exist "config.json" (
  copy /y "config.example.json" "config.json" >nul
)

echo Iniciando Katanime Mega...
echo Pulsa Ctrl+C para detenerlo.
echo.
node src\index.js
echo.
echo El servidor se ha detenido.
pause
endlocal
