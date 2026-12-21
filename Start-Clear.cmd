@echo off
rem Open the Clear backend and Expo in separate windows.
if not exist "%~dp0scripts\start_clear.ps1" (
    echo Extract Clear-1.0.0.zip and open Start-Clear.cmd inside the Clear folder.
    pause
    exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start_clear.ps1" %*
set "Clear_LAUNCHER_EXIT=%ERRORLEVEL%"
echo.
echo Press any key to close this setup window.
pause >nul
exit /b %Clear_LAUNCHER_EXIT%
