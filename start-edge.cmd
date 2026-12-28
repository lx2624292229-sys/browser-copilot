@echo off
setlocal
set "ROOT=%LOCALAPPDATA%\Browser-Co-Pilot\2.2.0"
if not exist "%ROOT%\extension\connection.json" exit /b 2
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" exit /b 3
echo EDGE_EXTENSION=%ROOT%\extension
start "" "%EDGE%" "edge://extensions/"
exit /b 0
