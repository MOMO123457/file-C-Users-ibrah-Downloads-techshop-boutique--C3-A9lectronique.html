@echo off
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js est requis. Installe-le depuis https://nodejs.org/
  pause
  exit /b 1
)

echo Preparation de TechShop...
call npm install
if errorlevel 1 (
  echo Impossible d'installer les dependances.
  pause
  exit /b 1
)

start "TechShop Server" cmd /k "npm start"
timeout /t 3 /nobreak >nul
start "" "http://localhost:3000"
