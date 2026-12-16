@echo off
rem Compile axiom-probe and axiom-kev with QNX SDP 8.0's qcc for x86_64 and aarch64le.
rem No target or VM needed. Output: qnx-results\qcc-build.log and target\build\qnx-<arch>\
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title AXIOM - qcc build for QNX OS 8.0
set "SDPENV="
for %%P in ("%QNX_SDP_ENV%" "%USERPROFILE%\qnx800\qnxsdp-env.bat" "C:\qnx800\qnxsdp-env.bat" "C:\qnx\qnx800\qnxsdp-env.bat") do (
  if not defined SDPENV if exist "%%~P" set "SDPENV=%%~P"
)
if not defined SDPENV ( echo QNX SDP 8.0 not found. & pause & exit /b 1 )
call "%SDPENV%" >nul
if not exist qnx-results mkdir qnx-results
set "LOG=%~dp0qnx-results\qcc-build.log"
> "%LOG%" echo AXIOM qcc build  %DATE% %TIME%
>> "%LOG%" echo SDP: %SDPENV%
>> "%LOG%" echo QNX_TARGET=%QNX_TARGET%
qcc -V >> "%LOG%" 2>&1
pushd target
for %%A in (x86_64 aarch64le) do (
  set "OUT=build\qnx-%%A"
  if not exist "!OUT!" mkdir "!OUT!"
  >> "%LOG%" echo.
  >> "%LOG%" echo ===== %%A : axiom-probe
  qcc -Vgcc_nto%%A -std=gnu11 -O2 -g -Wall -Wextra -Wno-unused-parameter -Iinclude -D_QNX_SOURCE -o "!OUT!\axiom-probe" src\axiom_probe.c src\ring.c src\writer.c src\platform_qnx.c src\resmgr_qnx.c >> "%LOG%" 2>&1
  >> "%LOG%" echo exit=!errorlevel!
  >> "%LOG%" echo ===== %%A : axiom-kev
  qcc -Vgcc_nto%%A -std=gnu11 -O2 -g -Wall -Wextra -Wno-unused-parameter -D_QNX_SOURCE -o "!OUT!\axiom-kev" tools\axiom_kev.c -ltraceparser >> "%LOG%" 2>&1
  >> "%LOG%" echo exit=!errorlevel!
  >> "%LOG%" dir /-c "!OUT!" 2>&1
)
popd
>> "%LOG%" echo ===== done
type "%LOG%"
echo.
echo Build log: qnx-results\qcc-build.log
timeout /t 20 >nul
