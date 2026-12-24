@echo off
setlocal
cd /d "%~dp0"
if not exist ".env" (
  echo Missing .env. Run setup.bat first.
  pause
  exit /b 1
)
echo Love Coated Nail - AUTOMATIC SOCIAL SCHEDULER
echo Uses Campaign Calendar + SOCIAL_TRACKING.
echo Keep this window open while the scheduler is running.
echo Stop with Ctrl+C.
echo.
call npm run schedule
set "EXIT_CODE=%ERRORLEVEL%"
echo Scheduler stopped with exit code %EXIT_CODE%.
pause
exit /b %EXIT_CODE%
