#!/bin/sh
# AXIOM CAPTURE — run on the QNX OS 8.0 target (as root).
#
#   ./axiom-capture.sh [scenario] [seconds] [outdir]
#   ./axiom-capture.sh inversion 10 /tmp/axiom
#
# Live status while it runs (QNX resource manager registered by the probe):
#   cat /dev/axiom            echo stop > /dev/axiom
#
# Produces, in outdir:
#   <scenario>.axt       probe events (AXIOM binary trace, CRC-framed)
#   <scenario>.kev       raw kernel trace from the instrumented procnto
#   <scenario>.kev.txt   the same kernel trace decoded by traceprinter
#
# Copy the .axt and .kev.txt files to the host and run:
#   axiom analyze <scenario>.axt --kernel <scenario>.kev.txt -o <scenario>.session.json
#
# tracelogger options used (QNX 8.0 Utilities Reference):
#   -w      wide events (full argument set)
#   -n 0    no buffer-count limit, so -s decides when to stop
#   -s N    stop after N seconds
#   -k 64   kernel buffers per CPU (~16 KB each)
#   -b 256  dynamic buffers for writing to storage
#   -f      output file
set -e

SCEN=${1:-inversion}
DUR=${2:-10}
OUT=${3:-/tmp/axiom}
HERE=$(cd "$(dirname "$0")" && pwd)
PROBE=${PROBE:-$HERE/axiom-probe}

if [ "$(id -u)" != "0" ]; then
    echo "axiom-capture: tracelogger must run as root" >&2
    exit 1
fi
if [ ! -x "$PROBE" ]; then
    echo "axiom-capture: probe not found at $PROBE (set PROBE=...)" >&2
    exit 1
fi

mkdir -p "$OUT"
KEV="$OUT/$SCEN.kev"
AXT="$OUT/$SCEN.axt"
TXT="$OUT/$SCEN.kev.txt"
rm -f "$KEV" "$AXT" "$TXT"

LOGDUR=$((DUR + 2))
echo "axiom-capture: kernel trace for ${LOGDUR}s -> $KEV"
tracelogger -w -n 0 -s "$LOGDUR" -k 64 -b 256 -f "$KEV" &
TL=$!
sleep 1

echo "axiom-capture: probe scenario=$SCEN duration=${DUR}s -> $AXT"
"$PROBE" -s "$SCEN" -d "$DUR" -o "$AXT"

wait $TL || true
KEVTOOL=${KEVTOOL:-$HERE/axiom-kev}
if [ -x "$KEVTOOL" ]; then
    echo "axiom-capture: decoding kernel trace with axiom-kev (libtraceparser) -> $TXT"
    "$KEVTOOL" "$KEV" -o "$TXT"
elif command -v traceprinter >/dev/null 2>&1; then
    echo "axiom-capture: decoding kernel trace with traceprinter -> $TXT"
    traceprinter -f "$KEV" -o "$TXT"
else
    ls -l "$AXT" "$KEV"
    echo "axiom-capture: neither axiom-kev nor traceprinter found. Build axiom-kev (make -C target qnx-kev)"
    echo "               or copy traceprinter from your SDP, then: traceprinter -f $SCEN.kev -o $SCEN.kev.txt"
    exit 0
fi
ls -l "$AXT" "$KEV" "$TXT"
echo "axiom-capture: done. Copy $AXT and $TXT to the host."
echo "               While a capture runs:  cat /dev/axiom   |   echo stop > /dev/axiom"
