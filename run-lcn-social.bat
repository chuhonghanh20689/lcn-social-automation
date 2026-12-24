@echo off
setlocal
cd /d "%~dp0"
if not exist ".env" (
  echo Missing .env. Run setup.bat first.
  pause
  exit /b 1
)
echo Love Coated Nail - FULL SOCIAL
echo Uses Campaign Calendar + SOCIAL_TRACKING.
echo Pinterest, Facebook and Instagram will be attempted according to platform status.
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-lcn-social.ps1"
set "EXIT_CODE=%ERRORLEVEL%"
echo.
if not "%EXIT_CODE%"=="0" echo Full Social run ended with exit code %EXIT_CODE%. Check logs.
pause
exit /b %EXIT_CODE%
