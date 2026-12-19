@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-lcn-social.ps1"
exit /b %ERRORLEVEL%
