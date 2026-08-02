@echo off
setlocal

echo ==========================================
echo  hermes-chrome-mcp Windows setup
echo ==========================================
echo.

echo [1/3] Checking Node.js...
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo Node.js was not found.
  echo Install Node.js LTS from https://nodejs.org/
  echo After installing, close this terminal and run setup.bat again.
  pause
  exit /b 1
)

echo Node.js found:
node -v
echo.

echo [2/3] Installing dependencies...
call npm install
if %errorlevel% neq 0 (
  echo.
  echo npm install failed.
  pause
  exit /b 1
)

echo.
echo [3/3] Building TypeScript...
call npm run build
if %errorlevel% neq 0 (
  echo.
  echo Build failed.
  pause
  exit /b 1
)

echo.
echo ==========================================
echo  Setup complete.
echo ==========================================
echo.
echo Next steps:
echo 1. Edit hermes-mcp-config.json
echo 2. Replace YOUR_USER with your Windows username
echo 3. Add the JSON to your Hermes MCP config
echo 4. Close Chrome completely
echo 5. Ask Hermes to call browser.start
echo.
pause
