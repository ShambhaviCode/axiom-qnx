# Validation record

AXIOM is held to the standard it applies to traces: say what was verified, how, and what was not.

## Status at submission
| | Status |
|---|---|
| Probe core, ring, writer, AXT format | Built and tested (C tests, 2 M-event stress) |
| Host engine, diagnostics, AI guard | Built and tested (29 tests) |
| Priority-inversion experiment | Reproduced and diagnosed on a Linux dev host (POSIX build): 153 → 0 misses with priority inheritance |
| Workstation | Built, deployed, loads all samples |
| QNX build | **Built with QNX SDP 8.0 `qcc` 12.2.0 for x86_64 and aarch64le, exit 0, zero `-Wall -Wextra` warnings** (2026-12-16). Log: [`validation/qcc-build-2026-12-16.log`](validation/qcc-build-2026-12-16.log). Binary report with linked QNX symbols and SHA-256: [`validation/qnx-binaries.txt`](validation/qnx-binaries.txt) |
| Run on a QNX target | **Not yet.** A QNX 8.0 VirtualBox image (instrumented `procnto-smp-instr`) was built with `mkqnximage`, but on the author's PC Windows' hypervisor forces VirtualBox into its NEM fallback. The guest entered the QNX kernel, but its clock fell 401 s behind and the network never came up. Needs a Pi, or a PC with VT-x available |
| One-step QNX run | `BUILD-WITH-QCC.bat`, `RUN-ON-QNX.bat`, `RUN-ON-QNX-VM.bat`, `target/scripts/qnx-validate.sh` |

## Automated tests
| Suite | Command | What it proves | Status (2026-12-13, Linux x86_64 dev host) |
|---|---|---|---|
| Target core (C) | `make -C target test` | Record layouts 64/24/40 B; CRC-32 check value `0xCBF43926`; ring ordering, overflow accounting and seq continuity; 2 000 000-event concurrent SPSC stress with zero corruption; writer round-trip | **pass** |
| POSIX build | `make -C target posix` | Probe compiles with `-Wall -Wextra` and no warnings | **pass** |
| QNX layer type check (v1.1) | Same method for `resmgr_qnx.c` (resource manager), the pulse collector in `platform_qnx.c`, `axiom_probe.c`, `tools/axiom_kev.c` (libtraceparser), and the `RESMGR=0` build. This check caught a real bug: a nested comment in `axiom_kev.c`, now fixed | **pass** |
| Live status + stop (POSIX stand-in) | Probe with `-S /tmp/axiom.status`: the status file is readable mid-run with per-thread jobs, misses, last/max response, ring fill and drops. Writing `stop` ends a 20 s capture after about 1.5 s; END records `stopped_early: true`; trace intact | **pass** |
| AI briefing guard | Three briefings accepted with 16, 5 and 13 numbers traced. Negative control: changing one figure (2.38 ms → 2.83 ms) is rejected | **pass** |
| QNX layer type check | `gcc -fsyntax-only -D__QNXNTO__` against stub headers that declare the documented SDP 8.0 signatures (`ClockCycles`, `TraceEvent`, `ThreadCtl`, `ChannelCreate`, `ConnectAttach`, `MsgSend/Receive/Reply`, `SYSPAGE_ENTRY`) | No typos or type mismatches in `platform_qnx.c` / `axiom_probe.c`. **Not a substitute for building with the real SDP** | **pass** |
| AXT integrity | `pytest host/tests/test_axt.py` | Round trip; bad magic rejected; CRC failure discards exactly the bad block and is counted as unexplained loss; truncation; framing destroyed → resync recovers later blocks; accounted drops ⇒ `degraded`; timestamp regression flagged | **pass** |
| Kernel trace | `pytest host/tests/test_ktrace.py` | Parses the documented traceprinter sample; 32-bit wrap; anchor alignment with exact residual; disagreeing anchors ⇒ `suspect`; missing anchors reported; cycles-per-second mismatch flagged | **pass** |
| Statistics | `pytest host/tests/test_stats.py` | Type-7 percentiles; sample std; MAD outliers; Mann–Whitney on known shifts; tail test catches a tail-only regression that the bulk test misses | **pass** |
| End to end | `pytest host/tests/test_pipeline.py` | Simulator oracle → inversion detected with kernel evidence (confidence ≥ 0.9, all alternatives contradicted), PI removes it, baseline clean, compare detects the fix, the narration number guard rejects invented numbers, **and the real POSIX probe builds, runs 1 s, and decodes intact** | **pass** |
| Frontend | `npm run build` (tsc strict + Vite) | Types and bundle | **pass** |

Total: 29 host tests + C core tests.

## Experiment: does the probe reproduce and the engine diagnose priority inversion?
Dev host, Linux, 2 CPUs, root, `SCHED_FIFO`, workload pinned to CPU 0, 6 s per run, POSIX build (emulated message passing, no kernel trace).

| | baseline | inversion | inversion-pi |
|---|---|---|---|
| sensor jobs | 3001 | 3001 | 3001 |
| sensor deadline misses | 4 | **153** | **0** |
| sensor response p99 | 279 µs | 2.57 ms | 418 µs |
| sensor response max observed | 2.20 ms | 3.16 ms | 906 µs |
| integrity | intact | intact | intact |
| engine: inversion hypothesis | none | **F-003, confidence 0.75 (probe tier)** | none |

Predicted vs observed: the hog fires every 40 ms over 6 s, so there are about 150 windows. The engine found 150 episodes, and 150 of the 153 misses fall inside one. The other 3 misses are dev-host noise, consistent with the 4 baseline misses. `axiom compare` (inversion-pi vs inversion): sensor bulk Mann–Whitney p = 0.48 (not significant), tail exceedance 0.1% → 9.9%, p = 3.6e-68.

### Run-to-run noise on the dev host
The dev host is a shared 2-vCPU cloud VM. After it was restarted on 2026-12-14, identical baseline runs gave 5, 16 and 20 sensor misses (4 on 2026-12-13), and inversion-pi gave 41 (0 before). Enabling the status service did not change the spread (inversion: 193 and 171 without it, 215 and 195 with it). The bundled samples are the 2026-12-13 recordings, made with probe 1.0.0 under quieter conditions. This noise is exactly why the QNX capture matters.

## Cross-check against the scheduler model
`axiom simulate` implements the same workload as a strict fixed-priority model with no measurement involved. It agrees with the measured dev-host run on the shape of the inversion:

| | measured (dev host) | simulated |
|---|---|---|
| median sensor lock wait in an episode | 2.38 ms | 2.33 ms |
| hog share of each wait (median) | 91% | 91% |
| control share | 29% | 29% |
| actuator-srv share | 3% | 3% |

Agreement means the probe behaves as designed. It does not make the simulation evidence about QNX.

## Not yet validated — do this on QNX OS 8.0 before submitting
| # | Check | Expected | Result |
|---|---|---|---|
| 1 | `make -C target qnx ARCH=aarch64le` (and/or `x86_64`) | compiles cleanly | ☐ |
| 2 | `./axiom-probe -s baseline -d 3` as root | 3 tasks report `policy SCHED_FIFO`, few/no misses | ☐ |
| 3 | `./axiom-capture.sh inversion 10` | `.axt`, `.kev`, `.kev.txt` produced | ☐ |
| 4 | `axiom verify inversion.axt` | `INTACT`, platform `qnx`, clock `QNX ClockCycles()` | ☐ |
| 5 | `axiom analyze … --kernel …` | kernel alignment `aligned`, residual ≪ 1 ms, threads matched by pid/tid | ☐ |
| 6 | inversion vs inversion-pi | misses > 0 vs 0; inversion hypothesis basis `kernel+probe` | ☐ |
| 7 | Open the `.kev` in Momentics System Profiler | same thread states at the episode timestamps (independent cross-check) | ☐ |
| 8 | `make -C target qnx-kev`, then `axiom-kev x.kev \| grep THREAD \| head` vs `traceprinter -f x.kev \| grep THREAD \| head` | same timestamps, CPUs, states, pid and tid | ☐ |
| 9 | During a capture: `cat /dev/axiom` | live table; jobs increase between reads | ☐ |
| 10 | `echo stop > /dev/axiom` during a 60 s capture | probe ends early, prints "stopped early", `axiom verify` reports INTACT | ☐ |
| 11 | `axiom verify` END block | `collector_ticks` ≈ duration / 5 ms (pulse timer); `highwater_wakes` 0 at default ring size; with `-r 64` it becomes non-zero | ☐ |
| 12 | `make -C target qnx RESMGR=0` | builds (fallback, if the resource manager fails to build) | ☐ |

Record the outputs (or a screenshot) beside each row. If any check fails, the integrity and alignment reports say which assumption broke.
