@echo off
REM Crate Scraper: one-command start for Windows. Double-click this file.
setlocal
cd /d "%~dp0"
set ROOT=%cd%
if "%CRATE_PORT%"=="" set CRATE_PORT=8000

where python >nul 2>nul || (echo Python is needed. Install Python 3.11 or 3.12 from https://www.python.org/downloads/ and tick "Add python.exe to PATH". & pause & exit /b 1)
where node >nul 2>nul || (echo Node.js is needed. Install the LTS version from https://nodejs.org/ & pause & exit /b 1)
where ffmpeg >nul 2>nul || (echo ffmpeg is needed. Open PowerShell and run:  winget install Gyan.FFmpeg   then open a new window and try again. & pause & exit /b 1)

set VENV=%ROOT%\backend\.venv
if not exist "%VENV%\.installed" (
  echo Setting up Python, first run only. This can take 5-10 minutes...
  python -m venv "%VENV%" || (pause & exit /b 1)
  "%VENV%\Scripts\python" -m pip install --upgrade pip
  call scripts\install_torch.bat "%VENV%"
  "%VENV%\Scripts\pip" install -r backend\requirements.txt || (pause & exit /b 1)
  type nul > "%VENV%\.installed"
)

echo Building the web interface...
pushd frontend
if not exist node_modules\.crate-lock goto npminstall
fc /b package-lock.json node_modules\.crate-lock >nul 2>nul || goto npminstall
goto npmbuild
:npminstall
call npm install || (popd & pause & exit /b 1)
copy /y package-lock.json node_modules\.crate-lock >nul
:npmbuild
call npm run build >nul || (popd & echo Building the web interface failed. & pause & exit /b 1)
popd

netstat -an | findstr /r /c:"127.0.0.1:%CRATE_PORT% .*LISTENING" >nul && (
  echo Something is already running on port %CRATE_PORT%, probably an older Crate Scraper.
  echo Close its black window first, then double-click start.bat again.
  pause & exit /b 1
)

"%VENV%\Scripts\python" -c "import torch" >nul 2>"%TEMP%\crate_torch.txt"
if errorlevel 1 (
  findstr /i /c:"Application Control" "%TEMP%\crate_torch.txt" >nul && (
    echo.
    echo  WARNING: Windows Security ^(Smart App Control^) is blocking PyTorch, the AI library
    echo  that splits songs into stems. Crate Scraper will still run, but stems will be rough.
    echo  See "Windows blocked PyTorch" in README.md for how to fix it.
    echo.
  ) || (
    echo.
    echo  WARNING: PyTorch could not load, so stems will be rough. Details:
    type "%TEMP%\crate_torch.txt"
    echo.
  )
)

REM An NVIDIA card that PyTorch can't use (e.g. an older install made for CPU): offer to fix it.
"%VENV%\Scripts\python" backend\gpu_check.py >"%TEMP%\crate_gpu.txt" 2>nul
if errorlevel 1 (
  findstr /b /c:"BLOCKED" "%TEMP%\crate_gpu.txt" >nul || (
    where nvidia-smi >nul 2>nul || if exist "%SystemRoot%\System32\nvidia-smi.exe" (call ) else goto gpudone
    echo.
    echo  Your NVIDIA graphics card isn't being used, so stems will take longer.
    type "%TEMP%\crate_gpu.txt"
    choice /c YN /n /t 20 /d N /m " Switch to the GPU version now? It's a 2-3 GB download. [Y/N] (N in 20s): "
    if not errorlevel 2 (
      call scripts\install_torch.bat "%VENV%"
      "%VENV%\Scripts\pip" install -r backend\requirements.txt >nul
    ) else (
      echo  OK. You can do it later by double-clicking gpu-setup.bat.
    )
  )
)
:gpudone

if "%CRATE_DATA_DIR%"=="" set CRATE_DATA_DIR=%ROOT%\data
if "%TORCH_HOME%"=="" set TORCH_HOME=%CRATE_DATA_DIR%\models

echo.
echo Crate Scraper is starting at http://localhost:%CRATE_PORT%  (close this window to stop)
start "" cmd /c "timeout /t 4 >nul & start http://localhost:%CRATE_PORT%"
cd backend
"%VENV%\Scripts\python" -m uvicorn app.main:app --host 127.0.0.1 --port %CRATE_PORT%
pause
