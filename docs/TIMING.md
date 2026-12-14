# Timing: clocks, alignment and statistics

## Timestamp source
| Platform | Source | Rate | Resolution | Domain |
|---|---|---|---|---|
| QNX OS 8.0 | `ClockCycles()` | `SYSPAGE_ENTRY(qtime)->cycles_per_sec`, stored in the AXT header | one cycle of the free-running counter | system-wide; QNX requires it synchronized across CPUs |
| POSIX dev host | `clock_gettime(CLOCK_MONOTONIC)` | 1e9 | ns API; actual resolution in `clock_monotonic_res_ns` | system-wide monotonic |
| `axiom simulate` | model time | 54 MHz | exact | synthetic |

The host converts ticks to ns with exact integer arithmetic `((ticks − start) · 1e9) // cycles_per_sec`. No floating-point drift accumulates over long captures.

## Two clocks, one timeline
Kernel trace timestamps (as printed by `traceprinter`) are 32-bit. AXIOM puts them on the probe's 64-bit timeline like this:
1. **Unwrap.** While parsing, a drop of more than 2³¹ between consecutive lines is a wrap, so 2³² is added from then on. Small backward steps (per-CPU interleave) are not treated as wraps.
2. **Anchor.** Every 250 ms the collector reads `t = ClockCycles()` and immediately emits `TraceEvent(_NTO_TRACE_INSERTUSRSTREVENT, …, "AXIOM:SYNC id=N t=0x<t>")`. The kernel stamps that event slightly later with the low bits of the same counter.
3. **Epoch.** For each anchor, `E = round((t − kernel_unwrapped) / 2³²) · 2³²`. The majority E is applied to all kernel events.
4. **Verify.** Every anchor must agree on E, and every residual `kernel_full − t` must be ≥ −1 µs and ≤ 2 ms. Otherwise the alignment is reported `suspect`. Residuals are reported (min/max/mean) so the TraceEvent cost is visible.

Assumption, stated: the kernel's trace timestamp is the low part of the same counter `ClockCycles()` returns. The anchor residuals verify this per capture. If it were false, the anchors would disagree and AXIOM would say so. `TRACE_CYCLES_PER_SEC` from the kernel header is also compared with the probe's `cycles_per_sec`.

## Definitions (per periodic job)
| Metric | Definition |
|---|---|
| intended release | `first_release + k · period`, computed in ticks; never drifts |
| wake latency | `start − release`: timer expiry + dispatch + any higher-priority work at release |
| response time | `end − release`: what the deadline is checked against |
| span | `end − start`: own work plus preemption and blocking inside the job |
| period jitter | `(start[k] − start[k−1]) − period` |
| deadline miss | `end > release + deadline` (also flagged on the target, cross-checked on the host) |
| IPC round trip | `IPC_DONE − IPC_SEND` around `MsgSend()` in the client |
| IPC service | `IPC_REPLY − IPC_RECV` in the server |
| rtt − service | kernel message-passing cost plus queueing and preemption |

Work is a calibrated instruction loop (`loops_per_us`, median of 7 runs at start-up at the highest workload priority). It is not a wall-clock spin, so preemption genuinely lengthens the span.

## Statistics
- Percentiles: linear interpolation between closest ranks (Hyndman–Fan type 7; same as NumPy's default and Excel's `PERCENTILE.INC`).
- Standard deviation: sample (n − 1).
- **Maximum observed ≠ WCET.** It is the largest value in one finite run. Every table and the report say so.
- Outliers: robust z-score (median / 1.4826·MAD) > 6 **and** at least max(25% of the median, 50 µs) above it, so bimodal-but-normal behaviour is not flagged.
- Recurring outliers: consecutive outliers are clustered into episodes (gap > 2 periods). The median spacing between episodes is matched against every source's period (×1, ×2, ×3, ±5%), smallest multiple first.
- Run comparison: **bulk**, two-sided Mann–Whitney U (normal approximation, tie-corrected); **tail**, two-proportion z-test on the share of jobs above the pooled p95. Both are needed. In the dev-host inversion vs inversion-pi runs, the bulk test gives p = 0.48 for `sensor` while the tail test gives p = 3.6e-68.

## Measurement overhead
At start-up the probe times 200 000 × (`ClockCycles()` + ring push) and records ns per event. The host multiplies that by the instrumentation points per job (2 per job, +3 when the job takes the lock, +2 for an IPC round trip) and reports it as a percentage of nominal work. On the 2-core dev host: 26.4 ns per event, 0.002–0.09% of nominal work per job (sensor in the inversion scenario is the worst case). The collector drains at the lowest priority, on CPUs outside the workload runmask when any exist.
