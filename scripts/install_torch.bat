@echo off
REM Installs the right PyTorch for this computer into backend\.venv.
REM NVIDIA card: tries the newest CUDA builds first and keeps the first one that really runs on
REM the card (RTX 50-series need CUDA 12.8 or newer). Otherwise: the CPU build.
REM Usage: install_torch.bat <venv folder>     Exit code 0 = GPU works, 1 = CPU build, 2 = failed.
setlocal EnableDelayedExpansion
set VENV=%~1
set PY="%VENV%\Scripts\python"
set CHECK="%~dp0..\backend\gpu_check.py"

set SMI=
where nvidia-smi >nul 2>nul && set SMI=nvidia-smi
if "%SMI%"=="" if exist "%SystemRoot%\System32\nvidia-smi.exe" set SMI="%SystemRoot%\System32\nvidia-smi.exe"
if "%SMI%"=="" if exist "%ProgramFiles%\NVIDIA Corporation\NVSMI\nvidia-smi.exe" set SMI="%ProgramFiles%\NVIDIA Corporation\NVSMI\nvidia-smi.exe"

if "%SMI%"=="" goto cpu
echo NVIDIA graphics card found:
%SMI% --query-gpu=name,driver_version --format=csv,noheader
echo Installing the GPU version of PyTorch. It's a big download (2-3 GB), so this can take a while.

for %%C in (cu132 cu130 cu128 cu126) do (
  echo.
  echo --- Trying PyTorch for CUDA %%C ---
  %PY% -m pip uninstall -y torch torchaudio >nul 2>nul
  %PY% -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/%%C
  if !errorlevel! equ 0 (
    %PY% %CHECK%
    set RC=!errorlevel!
    if !RC! equ 0 (
      echo %%C> "%VENV%\.torch-build"
      echo.
      echo  GPU is working. Stem separation will be much faster now.
      exit /b 0
    )
    if !RC! equ 3 (
      echo.
      echo  Windows Smart App Control is blocking PyTorch. See "Windows blocked PyTorch" in README.md.
      exit /b 2
    )
  ) else (
    echo This CUDA version isn't available, trying the next one.
  )
)
echo.
echo  None of the GPU versions could run on your card. Updating the NVIDIA driver usually fixes this:
echo  https://www.nvidia.com/Download/index.aspx  (or the NVIDIA App). Then double-click gpu-setup.bat again.
echo  Installing the CPU version for now so Crate Scraper still works.

:cpu
%PY% -m pip uninstall -y torch torchaudio >nul 2>nul
%PY% -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu || %PY% -m pip install torch torchaudio || exit /b 2
echo cpu> "%VENV%\.torch-build"
exit /b 1
