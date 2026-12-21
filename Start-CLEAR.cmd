@echo off
rem Open the CLEAR backend and Expo in separate windows.
if not exist "%~dp0scripts\start_clear.ps1" (
    echo Extract CLEAR-1.0.0.zip and open Start-CLEAR.cmd inside the CLEAR folder.
    pause
    exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start_clear.ps1" %*
set "CLEAR_LAUNCHER_EXIT=%ERRORLEVEL%"
echo.
echo Press any key to close this setup window.
pause >nul
exit /b %CLEAR_LAUNCHER_EXIT%
