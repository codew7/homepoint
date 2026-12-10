@echo off
chcp 65001 >nul
title Habilitar el manejo de WhatsApp desde pedidosv2
cd /d "%~dp0"

rem Se corre una sola vez: le da permiso al administrador y publica las
rem reglas de la base de WhatsApp. Ver habilitar-control.js.

if not exist node_modules (
  echo Instalando por primera vez...
  call npm install
)

node habilitar-control.js %*
echo.
pause
