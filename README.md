<p align="center"><img src="brand/axiom-wordmark.svg" alt="AXIOM logo" height="72"></p>

<h1 align="center">AXIOM</h1>

<p align="center"><b>Catch real-time bugs on QNX. Engineer the instant.</b></p>

<p align="center">A systems engineering platform for <b>QNX OS 8.0</b> that records what a real-time workload actually did and explains why a deadline slipped, with evidence.</p>

<p align="center">Every number links back to the trace records behind it, and the AI briefing is rejected if it writes a single number the evidence doesn't contain.</p>

<p align="center">
  <a href="https://github.com/ShambhaviCode/axiom-qnx/actions/workflows/ci.yml"><img src="https://github.com/ShambhaviCode/axiom-qnx/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/QNX-OS%208.0-00D9FF" alt="QNX OS 8.0">
  <img src="https://img.shields.io/badge/qcc%2012.2-x86__64%20%7C%20aarch64le%20%E2%9C%93-2ea44f" alt="Builds with qcc">
  <img src="https://img.shields.io/badge/C-gnu11-555" alt="C">
  <img src="https://img.shields.io/badge/Python-3%20stdlib-3776AB" alt="Python">
  <img src="https://img.shields.io/badge/TypeScript-React%2018-3178C6" alt="TypeScript">
  <img src="https://img.shields.io/badge/AI-Claude-D97757" alt="Claude">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="License MIT"></a>
</p>

<p align="center">
  <a href="https://shambhavicode.github.io/axiom-qnx/"><b>Live demo</b></a> &nbsp;·&nbsp;
  <a href="#-try-it-in-60-seconds"><b>Try it in 60 seconds</b></a> &nbsp;·&nbsp;
  <a href="#%EF%B8%8F-run-it-on-qnx-os-80"><b>Run it on QNX</b></a> &nbsp;·&nbsp;
  <a href="#-how-ai-was-used-honestly"><b>How AI helped</b></a>
</p>

<p align="center"><img src="assets/readme/hero.png" alt="AXIOM: catch real-time bugs on QNX" width="860"></p>

> [!NOTE]
> Built for the **QNX Global Hackathon 2026** (category: Developer Tooling & Host Tools). **AXIOM builds with QNX SDP 8.0's `qcc` 12.2.0 for x86_64 and aarch64le with zero warnings** ([build log](docs/validation/qcc-build-2026-12-16.log), [binary report](docs/validation/qnx-binaries.txt), binaries in [`dist/qnx/`](dist/qnx)). It **has not yet been run on a QNX target**: the QNX 8.0 VM image is built, but this author's PC can't run it at usable speed (Windows' hypervisor blocks VT-x). Every measured number in this README comes from the POSIX build of the same probe on a Linux dev host, and every session is labelled with where it came from. Details: [`docs/VALIDATION.md`](docs/VALIDATION.md).

---

## 😵‍💫 The problem

Real-time bugs rarely crash. A brake controller, an infusion pump or a robot joint loop misses one deadline in twenty, the logs look fine, and the team argues about whether it was the scheduler, a lock, IPC or "noise". The mean latency looks perfect, because real-time systems fail at the **tail**.

The classic case is **unbounded priority inversion**, the bug that reset Mars Pathfinder's computer on Mars in 1997. No single thread misbehaves: a high-priority task waits for a lock, a low-priority task holds it, and a medium-priority task keeps the holder off the CPU.

QNX makes these bugs observable: the instrumented kernel records every thread state change, and the mutex protocols (`PTHREAD_PRIO_INHERIT`) are the fix. What's missing is the step between a raw trace and a defensible answer. **AXIOM is that step.**

---

## ✨ What AXIOM does

### 🛰️ Capture on QNX
`axiom-probe` runs a reproducible `SCHED_FIFO` workload and timestamps every release, lock and message with `ClockCycles()` into per-thread lock-free rings. A pulse-driven collector drains them into a CRC-framed trace, at about 26 ns per instrumentation point.

### 🧵 Kernel truth, on the same clock
`tracelogger` records the instrumented kernel, `TraceEvent()` anchors tie kernel time to probe time, and `axiom-kev` decodes the `.kev` file with `libtraceparser`. Alignment is verified with reported residuals, never assumed.

### 📟 A live view from any QNX shell
The probe registers its own resource manager: `cat /dev/axiom` shows per-thread jobs, misses, last/max response and ring fill while it runs. `echo stop > /dev/axiom` ends a capture cleanly.

### 🔬 Diagnostics that show their work
Every finding is either an **observation** or a **hypothesis**, with a confidence score, its components, the alternative explanations it ruled in or out, and links to the exact trace records.

### 📊 Benchmarks that look at the tail
A/B comparison with a bulk Mann–Whitney test **and** a tail test on the share of jobs above the pooled p95, because a fix can leave the median unchanged while removing every miss.

### 🤖 An AI briefing that can't bluff
A model may write a short summary on top of the findings, but AXIOM checks every number it writes against the evidence. Change one figure and the briefing is rejected.

---

## 🖼️ Product showcase

All screenshots are from the [live workstation](https://shambhavicode.github.io/axiom-qnx/) on the bundled dev-host recordings (labelled `MEASURED · DEV HOST` in the app).

<table>
<tr>
<td width="50%"><img src="assets/readme/intelligence.png" alt="Engineering Intelligence: AI briefing with 16 numbers traced and 0 untraceable, plus the priority-inversion hypothesis"><br><sub><b>Engineering Intelligence.</b> The AI briefing: 16 numbers traced, 0 untraceable. Below it, hypothesis F-003 (priority inversion) at confidence 0.75, with its evidence.</sub></td>
<td width="50%"><img src="assets/readme/benchmark.png" alt="Benchmark Studio comparing inversion and inversion-pi: sensor misses 153 to 0"><br><sub><b>Benchmark Studio.</b> Priority inheritance takes sensor misses from <b>153 → 0</b>. The bulk test says "same" (p = 0.48); the tail test sees 9.9% → 0.1%.</sub></td>
</tr>
<tr>
<td><img src="assets/readme/observatory.png" alt="Execution Observatory timeline with every thread and red deadline-miss ticks"><br><sub><b>Execution Observatory.</b> Every thread on one canvas timeline. Each red tick is a missed deadline. Zoom, pan, measure, and jump from miss to miss.</sub></td>
<td><img src="assets/readme/scheduler-lab.png" alt="Scheduler Lab: priority ladder and inversion investigation"><br><sub><b>Scheduler Lab.</b> Sensor (prio 50) waits on telemetry (prio 20) while the hog (prio 30) runs, across 150 episodes with a median wait of 2.38 ms.</sub></td>
</tr>
<tr>
<td><img src="assets/readme/command-center.png" alt="Command Center overview of the inversion session"><br><sub><b>Command Center.</b> Capture, integrity, deadline monitor, threads and top findings at a glance.</sub></td>
<td><img src="assets/readme/timing-lab.png" alt="Timing Laboratory histograms and percentiles"><br><sub><b>Timing Laboratory.</b> Histograms, CDFs, response time over the run, and type-7 percentiles with CSV export.</sub></td>
</tr>
<tr>
<td><img src="assets/readme/ipc.png" alt="IPC Explorer message flow"><br><sub><b>IPC Explorer.</b> The message-passing graph and the round-trip and service time of each message.</sub></td>
<td><img src="assets/readme/trace.png" alt="Trace Explorer with integrity verification"><br><sub><b>Trace Explorer.</b> Every event with its sequence number, plus integrity verification (19,542 events, intact).</sub></td>
</tr>
</table>

---

## ⚡ Try it in 60 seconds

1. Open **[shambhavicode.github.io/axiom-qnx](https://shambhavicode.github.io/axiom-qnx/)**. No sign-up, no install.
2. Pick **Priority inversion** under *Open a sample session*.
3. Press **`2`** for the Observatory, then **`]`** to jump to a deadline miss.
4. Press **`8`** for Intelligence to read the diagnosis and the checked AI briefing.
5. Use **Open bundle…** to add *inversion-pi*, then **`7`** Benchmark Studio → set A = inversion, B = inversion-pi.

Keyboard: `Ctrl/⌘ K` command palette, `1–8` screens, `?` shortcuts. In the timeline: wheel to zoom, drag to pan, shift-drag to measure, `[` `]` to jump between misses.

---

## 🛰️ Run it on QNX OS 8.0

**Just build it (Windows + QNX SDP 8.0):** double-click [`BUILD-WITH-QCC.bat`](BUILD-WITH-QCC.bat), or use the prebuilt binaries in [`dist/qnx/`](dist/qnx).

**One click (Windows + QNX SDP 8.0 + VirtualBox):** double-click [`RUN-ON-QNX-VM.bat`](RUN-ON-QNX-VM.bat). It finds your SDP, builds `axiom-probe` and `axiom-kev` with `qcc`, creates and boots a QNX 8.0 VM with `mkqnximage`, captures `baseline`, `inversion` and `inversion-pi`, and copies everything back to `qnx-results\` with a full `run.log`. [`RUN-ON-QNX.bat`](RUN-ON-QNX.bat) does the same against a Raspberry Pi or a VM you already have running.

**By hand:**
```bash
# host, after sourcing qnxsdp-env.sh / qnxsdp-env.bat
make -C target qnx qnx-kev ARCH=aarch64le      # Raspberry Pi   (ARCH=x86_64 for QEMU / VMware / VirtualBox)
scp target/build/qnx-aarch64le/axiom-{probe,kev} target/scripts/axiom-capture.sh root@<target>:/tmp/
```
```sh
# target, as root
cd /tmp && ./axiom-capture.sh inversion 10 /tmp/axiom      # tracelogger + probe + axiom-kev
./axiom-capture.sh inversion-pi 10 /tmp/axiom
cat /dev/axiom           # from a second shell while it runs
echo stop > /dev/axiom   # end early, trace stays intact
```
```bash
# host
axiom verify inversion.axt
axiom analyze inversion.axt --kernel inversion.kev.txt -o inversion.session.json --report inversion.md
```
Then drop the `.session.json` onto the workstation.

---

## 📈 Results so far

Same probe and workload, 6 s per run, all threads `SCHED_FIFO` on one CPU. **Linux 2-core dev host, POSIX build** (emulated message passing, no kernel trace):

| Scenario | Sensor deadline misses | Sensor p99 response | Max observed |
|---|---|---|---|
| baseline | 4 / 3001 | 279 µs | 2.20 ms |
| inversion (`PTHREAD_PRIO_NONE` + medium-priority hog) | **153 / 3001** | **2.57 ms** | 3.16 ms |
| inversion-pi (`PTHREAD_PRIO_INHERIT`) | **0 / 3001** | 418 µs | 906 µs |

AXIOM finds the inversion without being told about it:
- **Episodes:** 150, with a median wait of 2.38 ms.
- **Interference:** the hog covers a median 91% of each wait.
- **Periodicity:** the episodes recur every 40 ms, the hog's period.
- **Coverage:** 150 of the 153 misses fall inside an episode.
- **Alternatives:** 3 of 4 alternative explanations are contradicted by the data.

---

## 🧭 Architecture

```
 QNX OS 8.0 target                                         Host
 ─────────────────                                         ────
 SCHED_FIFO tasks · MsgSend server · mutex · hog
   │ per-thread lock-free rings (ClockCycles)
   ▼
 pulse-driven collector ──CRC-32 blocks──▶ run.axt ──────▶ AXT decoder (integrity) ─┐
   │ /dev/axiom resource manager (live status, stop)                                 ├─▶ timing · scheduler · IPC
   │ TraceEvent SYNC anchors                                                         │       │
   ▼                                                                                 │       ▼
 instrumented procnto ─▶ tracelogger ─▶ run.kev ─▶ axiom-kev ─▶ run.kev.txt ─▶ kernel parser ┘   diagnostics
                                                  (libtraceparser)            (unwrap + align)  (observation / hypothesis)
                                                                                                      │
                                                                         session.json · report.md ◀───┘
                                                                                  │
                                                                                  ▼
                                                                         AXIOM Workstation (browser)
```

| Module | Role |
|---|---|
| `target/` | C (gnu11). `axiom-probe`: workload, rings, writer, QNX + POSIX platform layers, `/dev/axiom` resource manager. `axiom-kev`: `libtraceparser` reader. Capture and validation scripts. |
| `host/` | Python 3, stdlib only. `axt`, `ktrace`, `model`, `stats`, `timing`, `scheduler`, `ipc`, `intelligence`, `session`, `compare`, `report`, `narrate`, `simulate`, plus the `axiom` CLI. |
| `frontend/` | React 18 + TypeScript + Vite workstation: hand-written canvas timeline, SVG charts, eight screens, deployed to GitHub Pages. |
| `samples/` | Raw `.axt` / `.kev.txt` fixtures (measured dev host + synthetic) and accepted AI briefings. |

More: [ARCHITECTURE.md](docs/ARCHITECTURE.md) · [TRACE_FORMAT.md](docs/TRACE_FORMAT.md) · [TIMING.md](docs/TIMING.md) · [QNX_RESEARCH.md](docs/QNX_RESEARCH.md)

---

## 🔍 What's real, and what isn't

| Question | Answer |
|---|---|
| Does it build for QNX? | **Yes.** `qcc` 12.2.0 from SDP 8.0 builds `axiom-probe` and `axiom-kev` for x86_64 and aarch64le, exit 0 with zero `-Wall -Wextra` warnings. The binaries are QNX ELF executables (`/usr/lib/ldqnx-64.so.2`) linking `MsgSend`/`MsgReceive`/`MsgReply`, `MsgSendPulse`, `resmgr_attach`, `TraceEvent`, `ThreadCtl` and `libtraceparser.so.1`. See [`docs/validation/`](docs/validation). |
| Has it run on QNX? | **Not yet.** A QNX 8.0 VirtualBox image is built with `mkqnximage`, but on the author's PC Windows' hypervisor forces VirtualBox into a slow fallback mode, so the VM never finishes booting. On a Raspberry Pi or a PC with VT-x free, `RUN-ON-QNX.bat` / `RUN-ON-QNX-VM.bat` do the capture in one step. |
| Where do the numbers come from? | The POSIX build of the same probe on a Linux dev host: real threads, real `SCHED_FIFO`, real timing, but emulated message passing and no kernel trace. |
| How do I tell sessions apart? | Every session carries a kind on every screen: `measured-qnx` (the only QNX evidence), `measured-devhost`, or `synthetic` (from `axiom simulate`, a fixed-priority scheduler model, never a measurement). |
| Can a trace be silently wrong? | No. Blocks are CRC-32 framed, sequence numbers are per source, drops are counted, and every trace is graded *intact*, *degraded* or *corrupt*. |
| Can the AI make up a number? | No. Every number in a briefing must match finding evidence, and every cited finding id must exist. One untraceable number rejects the whole briefing. |
| Is `max observed` a WCET? | No. One run's maximum isn't a worst-case bound, and deadline compliance in one run isn't a schedulability proof. |

---

## 🧩 Evidence of QNX use

| Where | What |
|---|---|
| `target/src/platform_qnx.c` | `ClockCycles()` + `SYSPAGE_ENTRY(qtime)->cycles_per_sec`; `ChannelCreate`, `ConnectAttach(_NTO_SIDE_CHANNEL)`, `MsgSend` / `MsgReceive` / `MsgReply`; `ThreadCtl(_NTO_TCTL_RUNMASK)`; `TraceEvent(_NTO_TRACE_INSERTUSRSTREVENT)` clock anchors |
| `target/src/platform_qnx.c` (collector) | `timer_create` + `SIGEV_PULSE_INIT` tick pulses, `MsgSendPulse` high-water wakes, `MsgReceivePulse` |
| `target/src/resmgr_qnx.c` | **`/dev/axiom` resource manager**: `dispatch_create_channel`, `resmgr_attach`, `iofunc_*`, custom `io_read` / `io_write`, `dispatch_block` / `dispatch_handler` |
| `target/src/axiom_probe.c` | `SCHED_FIFO` threads, `pthread_mutexattr_setprotocol(PTHREAD_PRIO_NONE / PTHREAD_PRIO_INHERIT)` |
| `target/tools/axiom_kev.c` | `libtraceparser`: `traceparser_init`, `traceparser_cs`, `traceparser_cs_range`, `_NTO_TRACE_GETCPU` |
| `target/scripts/axiom-capture.sh` | `tracelogger -w -n 0 -s N -k 64 -b 256` on the instrumented `procnto` |
| `host/axiom/ktrace.py` · `scheduler.py` | 32-bit kernel time unwrap and anchor alignment; thread-state residency, READY→RUNNING latency, preemptions |

Every API choice, with its QNX 8.0 documentation link, is listed in [docs/QNX_RESEARCH.md](docs/QNX_RESEARCH.md).

---

## 🤖 How AI was used, honestly

- **Building it:** Claude (Anthropic) pair-built the platform with me: design, the C probe, the Python engine, the React workstation and the docs.
- **The demo video:** the voice-over is synthetic (Piper TTS).
- **In the product:** the diagnostic engine is deterministic. A model may write a short briefing on top of it, and the guard accepts it only if every number traces to evidence (unit conversion and written precision allowed). Change 2.38 ms to 2.83 ms and it's rejected, which the tests demonstrate.

```bash
axiom analyze run.axt --kernel run.kev.txt -o run.session.json --narrate      # uses the API if ANTHROPIC_API_KEY is set
axiom narrate run.session.json --text-file briefing.txt --author "…" --embed   # verify a briefing from any model or person
```

---

## 🛠️ Run locally

Requirements: a C compiler and `make`, Python ≥ 3.10, Node 20. QNX SDP 8.0 is only needed for the target build.

```bash
cd frontend && npm install && npm run dev            # workstation at http://localhost:5173
cd host && python3 -m pip install -e .[test]          # host engine (stdlib only; pytest for tests)
axiom analyze ../samples/raw/devhost-inversion.axt -o inv.session.json --report inv.md
```

| Command | What it does |
|---|---|
| `make -C target posix test` | POSIX build of the probe (`-Wall -Wextra`, no warnings) and the C core tests |
| `make -C target qnx qnx-kev ARCH=…` | QNX 8.0 build of `axiom-probe` and `axiom-kev` with `qcc` |
| `cd host && python3 -m pytest` | Host engine tests |
| `axiom verify / analyze / compare / report / simulate / narrate` | The host CLI |
| `cd frontend && npm run build` | Strict TypeScript + Vite production build |

---

## 📁 Project structure

```
axiom-qnx/
├── target/                C probe for QNX OS 8.0 (+ POSIX dev build)
│   ├── src/               axiom_probe, ring, writer, platform_qnx, platform_posix, resmgr_qnx
│   ├── tools/             axiom_kev (libtraceparser reader)
│   ├── scripts/           axiom-capture.sh, qnx-validate.sh
│   └── tests/             C core tests
├── host/                  Python engine + `axiom` CLI (tests/)
├── frontend/              React/TS workstation (pages/, visualizations/, components/, services/)
├── samples/               raw traces and accepted AI briefings
├── brand/                 wordmark, icon, thumbnail
├── docs/                  architecture, trace format, QNX research, timing, validation, demo script
├── assets/readme/         images used in this README
├── .github/workflows/     CI and GitHub Pages deploy
├── dist/qnx/              qcc-built QNX 8.0 binaries (x86_64, aarch64le)
├── BUILD-WITH-QCC.bat     one-click qcc build for both QNX targets
├── RUN-ON-QNX-VM.bat      one-click QNX VM build + capture
└── RUN-ON-QNX.bat         build + capture on a Pi or running VM
```

---

## ✅ Quality and testing

| Suite | Tests |
|---|---|
| C core (layouts, CRC-32, ring ordering and overflow, 2,000,000-event concurrent SPSC stress, writer round-trip) | 5 suites |
| AXT decoder and integrity (`test_axt.py`) | 8 |
| Kernel trace parsing and alignment (`test_ktrace.py`) | 6 |
| Statistics, including the tail test (`test_stats.py`) | 6 |
| End to end: simulator oracle, real probe run, compare, AI number guard (`test_pipeline.py`) | 9 |
| QNX SDP 8.0 `qcc` build, x86_64 + aarch64le (`BUILD-WITH-QCC.bat`) | ✓ 0 warnings |
| Frontend strict type check + production build | ✓ |

29 host tests plus the C suites. CI runs all of them on every push, and GitHub Pages redeploys the workstation.

<details>
<summary><b>Known limitations</b></summary>

- The QNX build isn't in CI, because there's no SDP licence there. It was built locally with `BUILD-WITH-QCC.bat` (log in `docs/validation/`).
- No capture has run on a QNX target yet.
- Live status is on the target (`cat /dev/axiom`). The workstation analyses recorded sessions and says so ("Recorded · offline").
- Probe-tier attribution of preemption is an upper bound. Exact preemption needs the kernel trace.
- `axiom-kev` emits thread states and user string events only. Thread names come from `traceprinter` when it's used.
- The dev host is a shared 2-vCPU VM, so run-to-run noise is real (see `docs/VALIDATION.md`).

</details>

---

## 🗺️ Roadmap

- [ ] Publish `measured-qnx` sessions from a Raspberry Pi and a QNX 8.0 VM
- [ ] Live streaming from `/dev/axiom` into the workstation
- [ ] More scenarios: IPC priority inversion, interrupt latency, CPU-affinity mistakes
- [ ] `PTHREAD_PRIO_PROTECT` (priority ceiling) comparison
- [ ] Shareable HTML reports for safety reviews

---

## 🤝 Contributing

Issues and ideas are welcome. For code changes, branch from `main`. Before opening a PR:
- `make -C target posix test`, `python3 -m pytest` and `npm run build` must all pass.
- Keep diagnostics deterministic: no statistic computed by a language model.
- Label every new sample with its provenance (`measured-qnx`, `measured-devhost` or `synthetic`).

---

<p align="center"><img src="brand/axiom-icon.svg" alt="" height="40"><br><b>AXIOM</b> · Engineer the instant.</p>

<p align="center"><sub>MIT licensed. Fonts (Syne, Space Grotesk, IBM Plex Mono, Instrument Serif) are SIL Open Font License, bundled via Fontsource. QNX is a trademark of BlackBerry Limited; this project is not endorsed by BlackBerry.</sub></p>
