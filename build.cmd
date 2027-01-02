@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0build.ps1" %*
set "BUILD_EXIT=%ERRORLEVEL%"
if not "%BUILD_EXIT%"=="0" (
    echo.
    echo [Folia-Lite] Build failed. Exit code: %BUILD_EXIT%
)
echo.
pause
exit /b %BUILD_EXIT%
