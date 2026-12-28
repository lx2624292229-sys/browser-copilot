@echo off
setlocal
set "NODE_OPTIONS="
set "NODE_PATH="
set "COP_HOME="
set "COP_PORT="
set "RUNTIME="
for %%G in (node.exe) do set "RUNTIME=%%~$PATH:G"
if not defined RUNTIME (
  echo ERROR: Node.js 20+ required on PATH
  exit /b 2
)
"%RUNTIME%" "%~dp0setup.js" --install
exit /b %errorlevel%
