@echo off
setlocal
cd /d "%~dp0"
echo Pocket Node 0.16.0 - Desktop
if exist "PocketNode.exe" if exist "windows\desktop-0.16.0.built" if exist "Microsoft.Web.WebView2.Core.dll" if exist "Microsoft.Web.WebView2.WinForms.dll" if exist "WebView2Loader.dll" (
  start "" "%~dp0PocketNode.exe"
  exit /b 0
)
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0windows\build.ps1" -Launch
if errorlevel 1 (
  echo.
  echo Setup did not complete. Read the error above and try again.
  pause
  exit /b 1
)
