@echo off
setlocal
cd /d "%~dp0"
set "FITLAB_SHELL=pwsh.exe"
if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe" set "FITLAB_SHELL=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
"%FITLAB_SHELL%" -NoProfile -ExecutionPolicy RemoteSigned -File ".\scripts\student-entry.ps1" -Wheat %*
if errorlevel 1 pause
