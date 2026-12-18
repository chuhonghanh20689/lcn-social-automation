@echo off
cd /d "%~dp0"
if not exist .env (echo Missing .env. Run setup.bat first.& pause & exit /b 1)
npm run schedule
pause
