@echo off
chcp 65001 >nul
title Pedidos HomePoint - Armar y subir la app Android
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\subir-apk.ps1"
