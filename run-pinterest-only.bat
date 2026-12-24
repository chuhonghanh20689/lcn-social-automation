@echo off
setlocal
cd /d "%~dp0"
if not exist ".env" (
  echo Missing .env. Run setup.bat first.
  pause
  exit /b 1
)
echo Love Coated Nail - Pinterest ONLY
echo Campaign Calendar + SOCIAL_TRACKING batch selection is enabled.
echo Facebook and Instagram will NOT be called.
echo.
call npm run pinterest:only
set "EXIT_CODE=%ERRORLEVEL%"
echo.
if "%EXIT_CODE%"=="0" (
  echo Pinterest-only run completed.
  exit /b 0
) else (
  echo Pinterest-only run failed with exit code %EXIT_CODE%.
  pause
  exit /b %EXIT_CODE%
)
