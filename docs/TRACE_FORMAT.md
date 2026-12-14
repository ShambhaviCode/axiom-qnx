# AXT — AXIOM binary trace format, version 1

Source of truth: `target/include/axiom/axt.h` (C) and `host/axiom/axt.py` (Python). Tests pin the sizes (`test_core.c::test_layout`, `test_axt.py::test_record_sizes_match_c_header`).

All integers are little-endian. Every target in scope (aarch64le, x86_64) is little-endian.

## Layout
```
file header (64 B) | block | block | ... 
block = block header (24 B) + payload (payload_len bytes)
```
The first block is `META` (JSON), followed by any number of `EVENTS` blocks, and finally `END` (JSON).

### File header (64 bytes)
| off | type | field | notes |
|---|---|---|---|
| 0 | char[8] | magic | `AXIOMTRC` |
| 8 | u16 | version | 1 |
| 10 | u16 | header_size | 64 |
| 12 | u8 | platform | 0 unknown, 1 QNX, 2 Linux, 3 other |
| 13 | u8 | clock | 1 `ClockCycles()`, 2 POSIX `CLOCK_MONOTONIC` |
| 14 | u16 | event_size | 40 |
| 16 | u64 | cycles_per_sec | tick rate of every timestamp in the file |
| 24 | u64 | start_cycles | common first release (t = 0 on the host) |
| 32 | u64 | wall_ns | `CLOCK_REALTIME` at start (informational) |
| 40 | u32 | pid | probe pid (matches kernel trace pids) |
| 44 | u32 | flags | 0 |
| 48 | u8[16] | reserved | 0 |

### Block header (24 bytes)
| off | type | field | notes |
|---|---|---|---|
| 0 | u32 | magic | `0x4B425841` (`AXBK`) — used to resynchronise after corruption |
| 4 | u32 | block_seq | 0, 1, 2… gaps ⇒ lost blocks |
| 8 | u16 | type | 1 META, 2 EVENTS, 3 END |
| 10 | u16 | reserved | |
| 12 | u32 | payload_len | |
| 16 | u32 | record_count | events in an EVENTS block |
| 20 | u32 | crc32 | IEEE CRC-32 of the payload (same as `zlib.crc32`) |

### Event record (40 bytes)
| off | type | field |
|---|---|---|
| 0 | u64 | ts (ticks) |
| 8 | u64 | arg0 |
| 16 | u32 | arg1 |
| 20 | u32 | seq (per source, advances even when an event is dropped) |
| 24 | u32 | pid |
| 28 | u32 | tid |
| 32 | u16 | type |
| 34 | u16 | src (index into META `sources`) |
| 36 | u16 | cpu (`0xFFFF` = not observable) |
| 38 | u16 | flags (`0x1` deadline miss, `0x2` kernel marker emitted) |

### Event types
| type | name | ts | arg0 | arg1 |
|---|---|---|---|---|
| 1 | JOB_START | actual start | intended release (abs ticks) | job index |
| 2 | JOB_END | end | absolute deadline (abs ticks) | job index |
| 3 | LOCK_REQ | before `pthread_mutex_lock` | — | lock id |
| 4 | LOCK_ACQ | after lock returned | wait (ticks) | lock id |
| 5 | LOCK_REL | after unlock | hold (ticks) | lock id |
| 6 | IPC_SEND | before `MsgSend` | channel id | message seq |
| 7 | IPC_DONE | after `MsgSend` returned | round trip (ticks) | message seq |
| 8 | IPC_RECV | after `MsgReceive` | channel id | message seq |
| 9 | IPC_REPLY | before `MsgReply` | service (ticks) | message seq |
| 10 | HOG_START | burst start | — | burst index |
| 11 | HOG_END | burst end | burst (ticks) | burst index |
| 12 | SYNC | anchor time | same value (abs ticks) | anchor id |
| 13 | DROP | collector time | events lost | victim src |

## Integrity model
Each check below is done by `axiom verify` and listed on the Trace Explorer screen.

| Failure | Detection | Effect |
|---|---|---|
| Corrupted payload | CRC-32 mismatch | Block discarded, reported, its events counted as missing |
| Lost / reordered blocks | `block_seq` discontinuity | Reported |
| Destroyed framing | Bad block magic → scan for next `AXBK` | Bytes skipped, remaining blocks recovered |
| Truncated file | Payload past EOF, missing END | Reported |
| Ring overflow on target | `seq` gap per source + `DROP` reports | **Accounted** gaps ⇒ verdict `degraded`; **unexplained** gaps ⇒ `corrupt` |
| Timestamp regression | Non-monotonic ts in seq order per source | Reported |
| Lost tail | END `emitted` vs last received `seq` | Reported |

Verdicts: `intact` (no issues), `degraded` (only warnings, all loss accounted for), `corrupt` (any error).

## Backpressure policy
Producers never block. When a thread's ring is full, the event is **dropped**, the drop counter increments and `seq` still advances. The collector turns counters into `DROP` events, so loss is always visible and attributable. Ring capacity is per thread (`-r`, default 16384 events = 640 KiB), allocated and pre-touched before the first release.

## META / END JSON
META keys include: `scenario`, `description`, `platform`, `clock`, `cycles_per_sec`, `clock_monotonic_res_ns`, `ipc_mechanism`, `ktrace_available`, `ktrace_markers`, `cpu_mask`, `num_cpus`, `duration_s`, `lock_protocol`, `server_service_us`, `calibration{loops_per_us, instr_overhead_ns}`, `sources[{src,name,role,prio,policy,period_us,work_us,deadline_us,offset_us,lock_every,lock_hold_us,ipc,pid,tid,ring_capacity}]`. `synthetic: true` marks simulator output.

END keys: `end_cycles`, `events_written`, `sync_anchors`, `write_error`, `sources[{src, emitted, jobs, misses}]`.

## Session bundle (`axiom.session/1`)
`axiom analyze` writes the JSON consumed by the workstation (`frontend/src/types/session.ts`). All times are integer **nanoseconds relative to `start_cycles`**. Durations in event `arg0` are converted to ns; absolute tick values are converted to relative ns. The bundle carries `provenance` (kind, label, sha256 of every input file), so a screenshot can always be traced back to its evidence.
