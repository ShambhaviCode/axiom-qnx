# QNX Global Hackathon — submission checklist

Source: the official rules at https://qnx.devpost.com/rules (read 2026-12-13). The rules are authoritative; re-read them before submitting.

## Key dates
- Submission deadline: **Tuesday, December 15, 2026, 2:00 pm ET**
- Judging: Jan 15 – Jan 29, 2027 · Winners announced around Feb 4, 2027

## Eligibility — confirm yourself
- [ ] You are at least 18 at the time of entry.
- [ ] You do not live in an excluded jurisdiction (Brazil, Russia, Crimea, Cuba, Iran, North Korea, other OFAC-comprehensively sanctioned countries, or anywhere local law bars participation).
- [ ] You are not an employee, agent or household member of BlackBerry/QNX or Devpost, or a judge or their employer.
- [ ] The project was created during the submission period (Nov 2 – Dec 15, 2026).
- [ ] **Original work.** The rules require submissions to be "the entrant's original work, solely owned" by the entrant, and they say nothing specific about AI-assisted development. AXIOM was written with an AI assistant. Decide how you want to handle this, and if in doubt, disclose it in the description or ask the organisers through Devpost before the deadline.

## Category
**Developer Tooling & Host Tools.** AXIOM is a host-based tool that supports QNX 8.0 software, plus a target-side capture agent. Low-level Software is a weaker fit, because the brief ties that category to BSPs and drivers via the DDK.

## Bonus prize
"Best use of QNX-specific Technologies" ($3,500) rewards exactly what AXIOM v1.1 adds. In the description, name: the `/dev/axiom` resource manager, the pulse-driven collector (timer pulses + `MsgSendPulse`), `libtraceparser` in `axiom-kev`, plus `ClockCycles`, `TraceEvent` anchors, `ThreadCtl` runmask and native `MsgSend/MsgReceive/MsgReply`.

## Required materials
- [ ] **Public repo** (GitHub/GitLab/Bitbucket) with all source, assets and instructions. `LICENSE` (MIT) must sit at the root so GitHub detects it in the About section.
- [ ] **Proof it builds/runs on QNX 8.0.** The rules require the repo to show this, not just name it. Add to `docs/VALIDATION.md` ("Not yet validated" table): the qcc build output, the target console log of `axiom-capture.sh`, the `axiom verify` output, and one real `session.json` from the target (put it in `samples/qnx/`, and optionally add it to `frontend/public/samples/index.json` with `"kind": "measured-qnx"`).
- [ ] **Build and run instructions** naming the QNX version (SDP 8.0), the target (Raspberry Pi aarch64le and/or QEMU x86_64) and the toolchain (`qcc -Vgcc_ntoaarch64le` / `-Vgcc_ntox86_64`). These are in the README Quick start; adjust them to what you actually ran.
- [ ] **Evidence of QNX use.** README section "Evidence of QNX use" lists the files and functions.
- [ ] **Text description.** A draft is below.
- [ ] **Demo video** under 3:00, public on YouTube, showing the project running on the device. Script: `docs/DEMO_SCRIPT.md`. Use your own QNX capture, and no third-party trademarks or music.
- [ ] **Testing access** stays free and unrestricted through Jan 29, 2027. The workstation runs offline from the repo, and the sample sessions are included.

## Draft description (edit to match what you ran)
> **AXIOM — Deterministic Systems Engineering Platform for QNX 8.0.** AXIOM records what a real-time workload actually did on QNX and explains why deadlines slipped, citing evidence.
>
> *On the target:* `axiom-probe` runs a reproducible SCHED_FIFO workload with native `MsgSend/MsgReceive/MsgReply` IPC and a shared mutex. It instruments every release, lock and message with `ClockCycles()` timestamps through per-thread lock-free rings. A pulse-driven collector (`timer_create` with `SIGEV_PULSE`, plus `MsgSendPulse` high-water wakes) writes them into a CRC-framed binary trace. The probe registers its own resource manager, so `cat /dev/axiom` shows deadline misses live and `echo stop > /dev/axiom` ends a capture cleanly. In parallel, `tracelogger` records the instrumented kernel; the probe inserts `TraceEvent()` clock anchors, and `axiom-kev` decodes the trace with `libtraceparser`, so both land on one verified timeline.
>
> *On the host:* a dependency-free Python engine verifies integrity and aligns the kernel trace (32-bit unwrap plus anchor epoch recovery, with residuals reported). It computes latency, jitter and deadline statistics, kernel thread-state residency and IPC round trips. A diagnostic engine separates observations from hypotheses, scores confidence with stated components, and marks alternative explanations as contradicted, supported or not excluded. Every number links to source records. An AI briefing sits on top of the findings, and AXIOM rejects it automatically if it contains a single number that can't be traced to the evidence.
>
> *In the workstation:* eight screens, including a canvas Execution Observatory with synchronized probe and kernel lanes, a Scheduler Lab with priority-inversion analysis, IPC, timing, trace and benchmark views, and a Benchmark Studio whose tail-aware statistics catch regressions a standard test misses.
>
> *Result:* On a Linux dev host (the POSIX build of the same probe), AXIOM reproduces unbounded priority inversion (153 deadline misses in 3001 jobs, 150 episodes matching the 40 ms interferer) and confirms that `PTHREAD_PRIO_INHERIT` eliminates it (0 misses). A standard bulk test misses the regression (p = 0.48); AXIOM's tail test catches it (p = 3.6e-68).
>
> *Status:* the QNX layer is written against the documented SDP 8.0 APIs and type-checked, but has not yet been compiled with `qcc` or run on a QNX target. `RUN-ON-QNX.bat` does the full build-capture-return run in one step on a Pi or QEMU target.

## Final pre-flight (do these in order)
1. Build for your target and run the validation table in `docs/VALIDATION.md`.
2. Capture `inversion` and `inversion-pi` on the target; analyse; commit the sessions under `samples/qnx/`.
3. Replace the README's "Results so far" with your QNX results, keeping the dev-host table as a secondary reference.
4. Record the video; upload it publicly to YouTube.
5. Push the repo public; check the license shows in About.
6. Submit on Devpost before **Dec 15, 2:00 pm ET**. Leave a buffer, because Devpost forms take time.
