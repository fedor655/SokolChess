@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Sokol Chess
where node >nul 2>nul
if errorlevel 1 (
  echo Нужен Node.js 18 или новее: https://nodejs.org  ^(версия LTS^)
  pause
  exit /b 1
)
if not exist "dist\index.html" (
  echo Собираю приложение...
  node tools\build.mjs
)
rem порт можно передать первым параметром: start.bat 8081
set PORT_ARG=%1
if "%PORT_ARG%"=="" set PORT_ARG=8080
rem браузер откроется через 2 секунды, когда сервер уже запущен
start "" /min cmd /c "timeout /t 2 /nobreak >nul & explorer http://localhost:%PORT_ARG%/"
node server\server.js %PORT_ARG%
pause
