@echo off
setlocal
cd /d "%~dp0"
if not exist ".env" (
  echo Missing .env. Run setup.bat first.
  pause
  exit /b 1
)
echo Love Coated Nail - Pinterest-only PREVIEW
echo No Pin will be published. Campaign Calendar selection will be displayed.
echo.
call npm run pinterest:only:preview
set "EXIT_CODE=%ERRORLEVEL%"
echo.
if not "%EXIT_CODE%"=="0" echo Preview failed with exit code %EXIT_CODE%.
pause
exit /b %EXIT_CODE%
