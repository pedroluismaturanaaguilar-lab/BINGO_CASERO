@echo off
chcp 65001 >nul
title Bingo Casero 75
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js no esta instalado. Descargalo desde https://nodejs.org ^(version LTS^) y vuelve a ejecutar este archivo.
  pause
  exit /b 1
)
for /f "tokens=1 delims=v." %%a in ('node -v') do set NODEV=%%a
if %NODEV% LSS 22 (
  echo Tu Node.js es la version %NODEV%. Este proyecto necesita la version 22 o superior. Descarga la LTS desde https://nodejs.org
  pause
  exit /b 1
)
if not exist ".env" copy ".env.example" ".env" >nul
if not exist "node_modules" (
  echo Instalando dependencias, esto tarda un momento la primera vez...
  call npm install --omit=dev
  if errorlevel 1 (
    echo Fallo la instalacion. Revisa tu conexion a internet.
    pause
    exit /b 1
  )
)
set ABRIR_NAVEGADOR=1
echo Iniciando Bingo Casero 75...
node server.js
echo.
echo El servidor se detuvo.
pause

