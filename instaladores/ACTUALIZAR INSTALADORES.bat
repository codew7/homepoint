@echo off
chcp 65001 >nul
title Instaladores - Actualizar la carpeta y el panel
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0actualizar.ps1"
