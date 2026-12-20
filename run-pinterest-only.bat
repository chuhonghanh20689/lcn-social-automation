@echo off
setlocal
cd /d "%~dp0"
echo Love Coated Nail - Pinterest-only publishing
echo Facebook and Instagram will NOT be called.
echo.
call npm run pinterest:only
set "EXIT_CODE=%ERRORLEVEL%"
echo.
if not "%EXIT_CODE%"=="0" echo Pinterest-only run failed with exit code %EXIT_CODE%.
exit /b %EXIT_CODE%
