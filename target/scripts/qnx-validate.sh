#!/bin/sh
# AXIOM on-target validation run (QNX OS 8.0).
# Copied to the target and started by RUN-ON-QNX.bat; can also be run by hand:
#   sh qnx-validate.sh            # tries root (kernel trace + /dev/axiom), else probe-only
#
# For each scenario (baseline, inversion, inversion-pi) it records:
#   <s>.axt            probe trace          <s>.kev / <s>.kev.txt  kernel trace (root only)
#   <s>.log            probe + capture log  <s>.devaxiom.txt       live /dev/axiom read mid-run
# plus system.txt (uname, pidin info, procnto variant) as evidence of the platform.

D=$(cd "$(dirname "$0")" && pwd)
OUT="$D/out"
DUR=${AXIOM_DUR:-10}
mkdir -p "$OUT"
chmod +x "$D/axiom-probe" "$D/axiom-kev" "$D/axiom-capture.sh" 2>/dev/null

if [ "$(id -u)" != "0" ] && [ -z "$AXIOM_NOROOT" ]; then
    echo "AXIOM: the kernel trace and /dev/axiom need root."
    echo "AXIOM: type the target's root password (if it fails, AXIOM continues without root)."
    if su root -c "AXIOM_DUR=$DUR sh $D/qnx-validate.sh"; then exit 0; fi
    echo "AXIOM: continuing as $(id -un): probe-only captures, no kernel trace"
    AXIOM_NOROOT=1; export AXIOM_NOROOT
fi

{
    echo "captured: $(date)"
    echo "user: $(id)"
    uname -a
    echo "--- pidin info"
    pidin info 2>&1 | head -25
    echo "--- procnto"
    ls -l /proc/boot/procnto* 2>&1
    pidin -p 1 -f an 2>&1 | head -3
    echo "--- tracelogger: $(command -v tracelogger || echo missing)"
} > "$OUT/system.txt" 2>&1

for S in baseline inversion inversion-pi; do
    echo "=== AXIOM scenario: $S (${DUR}s)"
    ( sleep 4; cat /dev/axiom > "$OUT/$S.devaxiom.txt" 2>&1 ) &
    if [ "$(id -u)" = "0" ] && command -v tracelogger >/dev/null 2>&1; then
        PROBE="$D/axiom-probe" KEVTOOL="$D/axiom-kev" \
            sh "$D/axiom-capture.sh" "$S" "$DUR" "$OUT" > "$OUT/$S.log" 2>&1
        if [ ! -s "$OUT/$S.axt" ]; then
            echo "kernel capture failed; probe only" | tee -a "$OUT/$S.log"
            "$D/axiom-probe" -s "$S" -d "$DUR" -o "$OUT/$S.axt" >> "$OUT/$S.log" 2>&1
        fi
    else
        "$D/axiom-probe" -s "$S" -d "$DUR" -o "$OUT/$S.axt" > "$OUT/$S.log" 2>&1
    fi
    wait
    grep -E "deadline misses|wrote|collector|status:" "$OUT/$S.log"
done

chmod -R a+rX "$OUT" 2>/dev/null
echo "AXIOM: captures finished in $OUT"
