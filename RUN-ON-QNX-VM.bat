@echo off
rem One click: build AXIOM with QNX SDP 8.0, create + boot a QNX 8.0 VirtualBox VM, capture, collect.
rem Everything is logged to qnx-results\run-NNNN.log (a new file each run).
set "AXIOM_AUTO=1"
if not exist "%~dp0qnx-results" mkdir "%~dp0qnx-results"
call "%~dp0RUN-ON-QNX.bat" 2>&1 | powershell -NoProfile -Command "$input | Tee-Object -FilePath '%~dp0qnx-results\run-%RANDOM%.log'"
echo.
echo Finished. Results and run-*.log are in qnx-results.
pause
