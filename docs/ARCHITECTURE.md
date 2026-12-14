# Architecture

## Boundaries
| Layer | Owns | Never does |
|---|---|---|
| **QNX target** (`target/`) | Workload, instrumentation, buffering, CRC framing, kernel anchors | Analysis, file parsing, anything that allocates or locks on the timing path |
| **Host engine** (`host/axiom/`) | Decoding, integrity, normalisation, statistics, scheduler/IPC analysis, diagnostics, export | Runs during capture; invents data |
| **Workstation** (`frontend/`) | Visualization, investigation workflow, client-side comparison and export | Re-derives engine conclusions differently (it displays the engine's numbers; client stats mirror `stats.py`) |

QNX-specific code is isolated in `target/src/platform_qnx.c` behind `include/axiom/platform.h`. `platform_posix.c` implements the same interface for development hosts, so the probe logic and its tests are identical on both.

## Data flow
```mermaid
sequenceDiagram
  participant P as periodic thread (SCHED_FIFO)
  participant R as SPSC ring (per thread)
  participant C as collector (prio 10)
  participant K as procnto (instrumented)
  participant F as run.axt
  P->>P: sleep until release (ticks)
  P->>R: JOB_START {ts, release, job}
  P->>R: LOCK_REQ / LOCK_ACQ / LOCK_REL
  P->>R: IPC_SEND … MsgSend() … IPC_DONE
  P->>R: JOB_END {ts, deadline, miss flag}
  loop every 5 ms
    C->>R: pop (acquire/release atomics)
    C->>F: EVENTS block + CRC-32
  end
  loop every 250 ms
    C->>K: TraceEvent(INSERTUSRSTREVENT "AXIOM:SYNC t=…")
    C->>R: SYNC {ts=t}
  end
  Note over K: tracelogger writes run.kev; traceprinter → run.kev.txt
```

## Target design
- **Rings.** One single-producer/single-consumer ring per thread. `head` and `tail` sit on separate cache lines, with release/acquire ordering. Capacity is a power of two (default 16384 × 40 B). Slots are allocated and touched before release so no page fault lands on the timing path.
- **Overflow.** Overflowing events are dropped and counted; `seq` still advances. The collector reports `DROP{count, victim}`. Nothing blocks.
- **Collector.** Lowest workload priority (FIFO 10), runmask = all CPUs except the workload's (falls back to the workload CPU on single-core). Batches up to 2048 events per block. On QNX it is **pulse-driven**: it blocks in `MsgReceivePulse()` on a private channel, a `timer_create(SIGEV_PULSE)` timer delivers a TICK every 5 ms, and any producer whose ring passes 3/4 full sends one HIGHWATER pulse (`MsgSendPulse`) to drain it early. POSIX builds use a monotonic sleep plus an atomic wake flag.
- **Live status, `/dev/axiom`.** A resource-manager thread (FIFO 11, non-workload CPUs) serves a status snapshot on every `read()`: per-thread jobs, misses, last/max response, ring fill, drops and collector counters, read from relaxed atomics that the workload threads update. `write("stop")` requests a clean early end. POSIX builds write the same text to a file (`-S`).
- **Kernel trace reader, `axiom-kev`.** A separate program linked with `libtraceparser`. It converts `.kev` to traceprinter-compatible lines (thread states + AXIOM anchors), so the host parser needs no second code path.
- **Work.** A calibrated xorshift loop (`loops_per_us`, measured at start-up at the highest priority), so a preempted job really takes longer.
- **Scenarios.** `baseline`, `inversion` (shared mutex `PTHREAD_PRIO_NONE` + prio 30 hog released 200 µs into telemetry's 400 µs critical section on every other telemetry job), and `inversion-pi` (same, with `PTHREAD_PRIO_INHERIT`). Phasing is documented in `axiom_probe.c::build_scenario`.
- **Shutdown.** Stop flag → join all clients → QUIT message to the server → join the server → final drains → END block. This order prevents a client from SEND/REPLY-blocking on a server that has already exited.

| Thread | prio | period | work | deadline | notes |
|---|---|---|---|---|---|
| sensor | 50 | 2 ms | 150 µs | 1 ms | inversion scenarios: takes lock every 2nd job, 50 µs inside |
| actuator-srv | 45 | — | 80 µs / msg | — | `MsgReceive` server |
| control | 40 | 5 ms | 600 µs | 5 ms | one `MsgSend` per job |
| hog | 30 | 40 ms | 4 ms burst | — | inversion scenarios only |
| telemetry | 20 | 20 ms | 2.5 ms | 20 ms | inversion scenarios: 400 µs critical section at job start |
| collector | 10 | 5 ms | — | — | drains rings, writes blocks, SYNC anchors |

## Host engine modules
| Module | Responsibility |
|---|---|
| `axt.py` | Decode, CRC, resync, sequence/drop reconciliation, integrity verdict; writer for fixtures |
| `ktrace.py` | traceprinter parser, 32-bit unwrap, anchor alignment, thread-state segments |
| `model.py` | Jobs and intervals (lock wait/hold, IPC client/server, hog) in ns, with seq references |
| `stats.py` | Type-7 percentiles, robust outliers, Mann–Whitney U, tail exceedance test |
| `timing.py` | Per-task latency/response/span/jitter, IPC, locks, instrumentation cost |
| `scheduler.py` | Kernel view (residency, READY latency, preemptions, per-CPU) and probe-tier attribution |
| `ipc.py` | Channel graph, round trip, service, send→receive, kernel COMM counts, blocked time |
| `intelligence.py` | Rule engine: provenance, policy, integrity, alignment, inversion, deadlines, recurring outliers, wake latency, IPC, overhead |
| `session.py` | Bundle assembly with provenance and file hashes |
| `compare.py`, `report.py`, `narrate.py`, `simulate.py`, `cli.py` | Comparison, Markdown report, optional number-guarded LLM narration, synthetic fixtures, CLI |

### Diagnostic contract
```
Finding = { id, severity, category, kind: observation|hypothesis, basis: probe|kernel|kernel+probe,
            title, statement, confidence?: {score, label, components[]},
            evidence[]: {label, value, unit, ref?: {src, seq, seq_end, t0, t1}},
            alternatives[]: {text, status: contradicted|supported|not excluded, reason},
            suggestions[], episodes[]: {t0, t1, src, seq, label} }
```
Confidence is additive and explained: each component that raised or lowered the score is listed. Missing evidence (no kernel trace) lowers it and leaves alternatives "not excluded"; it is never filled in.

### AI boundary
The engine is deterministic. `axiom narrate` can optionally ask a language model (off unless `ANTHROPIC_API_KEY` is set) to rewrite the findings as a short briefing. It sends only the findings, never traces. Every number in the reply must match a number in the evidence (allowing unit conversion and rounding), and every cited id must exist. Otherwise the narration is **rejected** and the deterministic text is used. It never runs on the target or during capture.

## Workstation
React 18 + TypeScript + Vite. There is no charting dependency: the timeline is a hand-written canvas renderer (binary-searched visible ranges, pixel coalescing, DPR-aware), and the charts are small SVG components. Fonts are bundled via Fontsource (no CDN). State is held in a single workspace context (sessions, active/compare, view window, selection, inspected item, finding highlight). Hash routing allows deep links, and `?sample=` opens a sample directly.

| Folder | Contents |
|---|---|
| `design-system/` | Tokens (colour, type, spacing), primitives |
| `components/` | Icons, wordmark, panels, badges, inspector, command palette, context menu, splitter, tooltip |
| `visualizations/` | `Timeline` + `Overview` (canvas), histogram, CDF, time scatter, stacked bars |
| `pages/` | The eight screens + landing |
| `services/` | Session loading/indexing, formatting, client stats, report export |
| `hooks/` | Workspace store |
| `types/` | Session schema |
