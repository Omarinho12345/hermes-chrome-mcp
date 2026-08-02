@echo off
setlocal

echo Killing Chrome processes...
taskkill /F /IM chrome.exe >nul 2>nul
taskkill /F /IM chromedriver.exe >nul 2>nul

echo Chrome processes stopped.
echo You can now start the agent browser through Hermes.
pause
