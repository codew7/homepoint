@echo off
rem Genera "Troquel 100x150.exe" con el compilador que ya trae Windows.
cd /d "%~dp0"
"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /optimize+ /target:winexe /platform:anycpu /win32icon:troquel.ico /win32manifest:app.manifest /r:PdfSharp.dll /resource:PdfSharp.dll,PdfSharp.dll /out:"..\Troquel 100x150.exe" Troquel.cs
if errorlevel 1 exit /b 1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\..\instaladores\guardar.ps1" -Id troquel
echo Listo.
