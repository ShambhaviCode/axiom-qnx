@echo off
rem AXIOM: build with QNX SDP 8.0 on Windows, run on a QNX target, bring the traces back.
rem Double-click this file. You will be asked for: target type, target address,
rem user name, and the target's passwords (typed into ssh, never stored).
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title AXIOM - build and run on QNX OS 8.0
echo.
echo   AXIOM  -  build with QNX SDP 8.0, run on QNX, collect the evidence
echo   ------------------------------------------------------------------
echo.

rem ---- 1. QNX SDP environment ---------------------------------------
set "SDPENV="
for %%P in ("%QNX_SDP_ENV%" "%USERPROFILE%\qnx800\qnxsdp-env.bat" "C:\qnx800\qnxsdp-env.bat" "%USERPROFILE%\qnx\qnx800\qnxsdp-env.bat" "D:\qnx800\qnxsdp-env.bat") do (
  if not defined SDPENV if exist "%%~P" set "SDPENV=%%~P"
)
if not defined SDPENV (
  echo Could not find qnxsdp-env.bat automatically.
  set /p "SDPENV=Full path to qnxsdp-env.bat: "
)
set "SDPENV=%SDPENV:"=%"
if not exist "%SDPENV%" ( echo Not found: %SDPENV% & goto :fail )
echo [1/5] QNX SDP: %SDPENV%
call "%SDPENV%" >nul
where qcc >nul 2>&1 || ( echo qcc is not on PATH after qnxsdp-env.bat. & goto :fail )

rem ---- 2. Target -----------------------------------------------------
echo.
echo Target:  1 = Raspberry Pi (aarch64le)    2 = QEMU / VMware (x86_64)
set "TGT=1"
set /p "TGT=Choose 1 or 2 [1]: "
set "ARCH=aarch64le"
set "HOST=qnxpi.local"
if "%TGT%"=="2" ( set "ARCH=x86_64" & set "HOST=" )
set /p "HOST=Target address [%HOST%]: "
set "TUSER=qnxuser"
set /p "TUSER=User on target [qnxuser]: "
set "DEST=%TUSER%@%HOST%"

rem ---- 3. Build --------------------------------------------------------
set "RES=%~dp0qnx-results"
set "STAGE=%~dp0target\build\qnx-%ARCH%"
if not exist "%RES%" mkdir "%RES%"
if not exist "%STAGE%" mkdir "%STAGE%"
echo.
echo [2/5] Building axiom-probe and axiom-kev with qcc -Vgcc_nto%ARCH% ...
pushd "%~dp0target"
(
  echo qcc version:
  qcc -V 2>&1
  echo.
  echo === axiom-probe
  qcc -Vgcc_nto%ARCH% -std=gnu11 -O2 -g -Wall -Wextra -Wno-unused-parameter -Iinclude -D_QNX_SOURCE -o "%STAGE%\axiom-probe" src\axiom_probe.c src\ring.c src\writer.c src\platform_qnx.c src\resmgr_qnx.c
  echo exit=!errorlevel!
  echo === axiom-kev
  qcc -Vgcc_nto%ARCH% -std=gnu11 -O2 -g -Wall -Wextra -Wno-unused-parameter -D_QNX_SOURCE -o "%STAGE%\axiom-kev" tools\axiom_kev.c -ltraceparser
  echo exit=!errorlevel!
) > "%RES%\build-%ARCH%.log" 2>&1
popd
type "%RES%\build-%ARCH%.log"
if not exist "%STAGE%\axiom-probe" ( echo. & echo Build failed - see qnx-results\build-%ARCH%.log & goto :fail )
copy /y "%~dp0target\scripts\axiom-capture.sh" "%STAGE%\" >nul
copy /y "%~dp0target\scripts\qnx-validate.sh" "%STAGE%\" >nul

rem ---- 4. Run on the target -------------------------------------------
echo.
echo [3/5] Copying to %DEST%:/tmp/axiom-run  (type the password for %TUSER% when asked)
ssh %DEST% "rm -rf /tmp/axiom-run; mkdir -p /tmp/axiom-run" || goto :fail
scp "%STAGE%\axiom-probe" "%STAGE%\axiom-capture.sh" "%STAGE%\qnx-validate.sh" %DEST%:/tmp/axiom-run/ || scp -O "%STAGE%\axiom-probe" "%STAGE%\axiom-capture.sh" "%STAGE%\qnx-validate.sh" %DEST%:/tmp/axiom-run/ || goto :fail
if exist "%STAGE%\axiom-kev" ( scp "%STAGE%\axiom-kev" %DEST%:/tmp/axiom-run/ || scp -O "%STAGE%\axiom-kev" %DEST%:/tmp/axiom-run/ )
echo.
echo [4/5] Running baseline, inversion and inversion-pi on QNX (about 45 s)...
ssh -t %DEST% "sh /tmp/axiom-run/qnx-validate.sh"

rem ---- 5. Bring results back ------------------------------------------
echo.
echo [5/5] Copying results back to qnx-results\%ARCH%
if not exist "%RES%\%ARCH%" mkdir "%RES%\%ARCH%"
scp -r "%DEST%:/tmp/axiom-run/out/*" "%RES%\%ARCH%\" || scp -O -r "%DEST%:/tmp/axiom-run/out/*" "%RES%\%ARCH%\"
echo.
dir /b "%RES%\%ARCH%"
echo.
echo   Done. Tell Claude "captured" - it will analyse qnx-results and update the repo.
echo.
pause
exit /b 0

:fail
echo.
echo   Stopped. Copy the text above (or qnx-results\build-*.log) to Claude.
echo.
pause
exit /b 1
