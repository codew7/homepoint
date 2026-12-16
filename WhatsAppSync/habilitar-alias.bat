@echo off
chcp 65001 >nul
title Habilitar el envio del alias desde la caja
cd /d "%~dp0"

rem Publica las reglas de la base de WhatsApp y elige que usuarios de la caja
rem pueden mandar el alias. Ver habilitar-alias.js.

if not exist node_modules (
  echo Instalando por primera vez...
  call npm install
)

node habilitar-alias.js
echo.
pause
