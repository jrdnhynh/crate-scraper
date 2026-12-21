@echo off
REM Switch Crate Scraper to your NVIDIA graphics card (or re-check it). Double-click this file.
setlocal
cd /d "%~dp0"
set VENV=%cd%\backend\.venv
title Crate Scraper GPU setup
echo.
echo  Crate Scraper GPU setup
echo  -----------------------
echo  Close the Crate Scraper window first if it's open.
echo.
if not exist "%VENV%\Scripts\python.exe" (
  echo Crate Scraper isn't set up yet. Double-click start.bat once; it will pick the GPU automatically.
  pause & exit /b 1
)
"%VENV%\Scripts\python" backend\gpu_check.py && (
  echo.
  echo Your GPU is already being used. Nothing to do.
  pause & exit /b 0
)
echo.
pause
call scripts\install_torch.bat "%VENV%"
set RC=%errorlevel%
REM Demucs and friends need to be re-checked against the new PyTorch.
"%VENV%\Scripts\pip" install -r backend\requirements.txt >nul
echo.
if %RC%==0 (echo Done. Double-click start.bat to run Crate Scraper on your GPU.) else (echo Done, but Crate Scraper will run on the CPU. See the messages above.)
pause
