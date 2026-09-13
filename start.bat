@echo off
setlocal EnableExtensions
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo ERROR: Node.js is not installed.
  pause
  exit /b 1
)

if not exist package.json (
  echo ERROR: package.json not found.
  pause
  exit /b 1
)

if not exist node_modules\express\package.json (
  echo Installing required packages...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo ERROR: npm install failed.
    pause
    exit /b 1
  )
)

if "%GIGACHAT_AUTH_KEY%"=="" set /p "GIGACHAT_AUTH_KEY=GigaChat API key (optional for text chat): "
if "%OPENAI_API_KEY%"=="" set /p "OPENAI_API_KEY=OpenAI API key (required for GPT Image): "

start "Yang Kenov Server" /D "%~dp0" cmd /k "set GIGACHAT_AUTH_KEY=%GIGACHAT_AUTH_KEY%&& set OPENAI_API_KEY=%OPENAI_API_KEY%&& set GIGACHAT_MODEL=GigaChat-3-Ultra&& set OPENAI_IMAGE_MODEL=gpt-image-1&& node server.js"

timeout /t 3 /nobreak >nul
start "" "http://localhost:3000"
endlocal
