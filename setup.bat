@echo off
setlocal
where node >nul 2>nul || (echo Node.js 20+ is required. Install Node.js LTS first.& pause & exit /b 1)
where npm >nul 2>nul || (echo npm was not found.& pause & exit /b 1)
echo Installing dependencies...
npm install
if errorlevel 1 (echo Dependency installation failed.& pause & exit /b 1)
if not exist .env copy .env.example .env
echo.
echo Setup complete. Edit .env, then run preview.bat.
pause
