@echo off
setlocal
cd /d "%~dp0"
set "FITLAB_SHELL=pwsh.exe"
if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe" set "FITLAB_SHELL=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
for /d %%N in ("%LOCALAPPDATA%\Microsoft\WinGet\Packages\OpenJS.NodeJS_*\node-v*-win-x64") do if exist "%%N\npm.cmd" set "PATH=%%N;%PATH%"
"%FITLAB_SHELL%" -NoProfile -ExecutionPolicy RemoteSigned -File ".\scripts\start.ps1" -Course -Production -Python ".\.venv\Scripts\python.exe" %*
if errorlevel 1 pause
