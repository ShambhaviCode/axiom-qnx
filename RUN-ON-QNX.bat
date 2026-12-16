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
for %%P in ("%QNX_SDP_ENV%" "%USERPROFILE%\qnx800\qnxsdp-env.bat" "C:\qnx800\qnxsdp-env.bat" "C:\qnx\qnx800\qnxsdp-env.bat" "%USERPROFILE%\qnx\qnx800\qnxsdp-env.bat" "D:\qnx800\qnxsdp-env.bat") do (
  if not defined SDPENV if exist "%%~P" set "SDPENV=%%~P"
)
if not defined SDPENV (
  echo Could not find qnxsdp-env.bat automatically.
  if defined AXIOM_AUTO goto :fail
  set /p "SDPENV=Full path to qnxsdp-env.bat: "
)
set "SDPENV=%SDPENV:"=%"
if not exist "%SDPENV%" ( echo Not found: %SDPENV% & goto :fail )
echo [1/5] QNX SDP: %SDPENV%
call "%SDPENV%" >nul
where qcc >nul 2>&1 || ( echo qcc is not on PATH after qnxsdp-env.bat. & goto :fail )

set "RES=%~dp0qnx-results"
if not exist "%RES%" mkdir "%RES%"

rem ---- 2. Target -----------------------------------------------------
echo.
echo Target:  1 = Raspberry Pi (aarch64le)
echo          2 = a QNX VM / QEMU that is already running (x86_64)
echo          3 = create and boot a QNX 8.0 VirtualBox VM now with mkqnximage (x86_64)
set "TGT=3"
if not defined AXIOM_AUTO set /p "TGT=Choose 1, 2 or 3 [3]: "
set "SSHOPT=-o StrictHostKeyChecking=accept-new"
if "%TGT%"=="3" goto :makevm
set "ARCH=aarch64le"
set "HOST=qnxpi.local"
if "%TGT%"=="2" ( set "ARCH=x86_64" & set "HOST=" )
set /p "HOST=Target address [%HOST%]: "
set "TUSER=qnxuser"
set /p "TUSER=User on target [qnxuser]: "
set "DEST=%TUSER%@%HOST%"
goto :build

:makevm
rem mkqnximage (QNX SDP 8.0): users root/qnxuser, password = user name, sshd allows root.
rem VirtualBox needs a host-only network with DHCP (VirtualBox > Tools > Network).
set "ARCH=x86_64"
where VBoxManage >nul 2>&1 || set "PATH=%PATH%;C:\Program Files\Oracle\VirtualBox"
where VBoxManage >nul 2>&1 || ( echo VirtualBox is not installed. Install it, then run this again. & goto :fail )
set "KEY=%USERPROFILE%\.ssh\axiom_qnx"
if not exist "%USERPROFILE%\.ssh" mkdir "%USERPROFILE%\.ssh"
if not exist "%KEY%" ssh-keygen -q -t ed25519 -N "" -f "%KEY%"
set "SSHOPT=%SSHOPT% -i "%KEY%""
set "VMDIR=%USERPROFILE%\axiom-qnx-vm"
set "KEYU=%KEY:\=/%"
if not exist "%VMDIR%" mkdir "%VMDIR%"
pushd "%VMDIR%"
if exist "%VMDIR%\output\disk-vbox.vmdk" (
  echo [VM] QNX 8.0 VM image already built in %VMDIR% - reusing it.
) else (
  echo.
  echo [VM] Building the QNX 8.0 VirtualBox image in %VMDIR%
  echo [VM] This takes 5-15 minutes the first time. Progress shows below. DO NOT close this window.
  echo.
  rem mkqnximage.bat hands its arguments to bash: pass the key path with forward slashes and no quotes
  call mkqnximage --type=vbox --ssh-ident=!KEYU!.pub --build
  if errorlevel 1 call mkqnximage --type=vbox --build
)
echo [VM] Booting (fine if it is already running)...
call mkqnximage --run=-h
popd
rem Find the VM: ping the host-only subnet so Windows learns its MAC, then look the MAC up in the ARP table.
set "MAC="
for /f "tokens=2 delims='" %%m in ('findstr /b "OPT_MACADDR=" "%VMDIR%\local\options"') do set "MAC=%%m"
set "MACD=!MAC::=-!"
echo [VM] Waiting for the VM (MAC !MAC!) to come up on 192.168.56.x ...
set "HOST="
for /l %%t in (1,1,30) do if not defined HOST call :findvm
if not defined HOST ( echo Could not find the VM on the host-only network. & set /p "HOST=Type the VM IP shown in VirtualBox: " )
echo [VM] QNX VM is up at %HOST%  (if asked for a password, it is: root)
set "DEST=root@%HOST%"

:build
rem ---- 3. Build --------------------------------------------------------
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
echo [3/5] Copying to %DEST%:/tmp/axiom-run  (type the target password if asked)
ssh %SSHOPT% %DEST% "rm -rf /tmp/axiom-run; mkdir -p /tmp/axiom-run" || goto :fail
scp %SSHOPT% "%STAGE%\axiom-probe" "%STAGE%\axiom-capture.sh" "%STAGE%\qnx-validate.sh" %DEST%:/tmp/axiom-run/ || scp -O %SSHOPT% "%STAGE%\axiom-probe" "%STAGE%\axiom-capture.sh" "%STAGE%\qnx-validate.sh" %DEST%:/tmp/axiom-run/ || goto :fail
if exist "%STAGE%\axiom-kev" ( scp %SSHOPT% "%STAGE%\axiom-kev" %DEST%:/tmp/axiom-run/ || scp -O %SSHOPT% "%STAGE%\axiom-kev" %DEST%:/tmp/axiom-run/ )
echo.
echo [4/5] Running baseline, inversion and inversion-pi on QNX (about 45 s)...
ssh -t %SSHOPT% %DEST% "sh /tmp/axiom-run/qnx-validate.sh"

rem ---- 5. Bring results back ------------------------------------------
echo.
echo [5/5] Copying results back to qnx-results\%ARCH%
if not exist "%RES%\%ARCH%" mkdir "%RES%\%ARCH%"
scp -r %SSHOPT% "%DEST%:/tmp/axiom-run/out/*" "%RES%\%ARCH%\" || scp -O -r %SSHOPT% "%DEST%:/tmp/axiom-run/out/*" "%RES%\%ARCH%\"
echo.
dir /b "%RES%\%ARCH%"
echo.
echo   Done. Tell Claude "captured" - it will analyse qnx-results and update the repo.
echo.
if not defined AXIOM_AUTO pause
exit /b 0

:findvm
for /l %%n in (101,1,115) do ping -n 1 -w 200 192.168.56.%%n >nul
for /f "tokens=1" %%a in ('arp -a ^| findstr /i "!MACD!"') do set "HOST=%%a"
if not defined HOST ping -n 5 127.0.0.1 >nul
goto :eof

:fail
echo.
echo   Stopped. Copy the text above (or qnx-results\build-*.log) to Claude.
echo.
pause
exit /b 1
