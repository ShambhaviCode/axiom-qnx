/*
 * Platform abstraction. Everything QNX-specific lives in src/platform_qnx.c;
 * src/platform_posix.c lets the same probe and its tests build on a Linux or
 * macOS development host. Analysis code never depends on which one ran.
 */
#ifndef AXIOM_PLATFORM_H
#define AXIOM_PLATFORM_H

#include <stdint.h>
#include <stddef.h>
#include <pthread.h>

/* ---- clock --------------------------------------------------------------- */
uint64_t ax_now(void);              /* monotonic ticks                         */
uint64_t ax_ticks_per_sec(void);    /* ticks in one second                     */
int      ax_clock_kind(void);       /* enum axt_clock                          */
int      ax_platform_kind(void);    /* enum axt_platform                       */
const char *ax_platform_name(void);
/* Sleep until an absolute ax_now() tick value (monotonic, absolute). */
int      ax_sleep_until(uint64_t ticks);

/* ---- scheduling ----------------------------------------------------------- */
/* Apply SCHED_FIFO at prio to the calling thread. Returns 0 on success and
 * fills *effective_policy with what was actually applied ("SCHED_FIFO" or a
 * fallback) so the metadata always says what really happened.               */
int      ax_set_fifo(int prio, const char **effective_policy);
/* Restrict the calling thread to the CPUs in mask (bit n = CPU n). */
int      ax_pin_cpu_mask(unsigned mask);
int      ax_current_cpu(void);      /* -1 when not observable                  */
uint32_t ax_tid(void);
int      ax_num_cpus(void);

/* ---- kernel trace markers ------------------------------------------------- */
/* Insert a user string event into the QNX kernel trace (TraceEvent with
 * _NTO_TRACE_INSERTUSRSTREVENT). No-op returning -1 elsewhere.              */
int      ax_ktrace_mark(const char *str);
int      ax_ktrace_available(void);

/* ---- message passing ------------------------------------------------------ */
/* Synchronous send/receive/reply. On QNX this is ChannelCreate/ConnectAttach/
 * MsgSend/MsgReceive/MsgReply. On POSIX it is emulated with a mutex+condvar
 * rendezvous so the probe logic stays identical (marked in metadata).        */
typedef struct ax_chan ax_chan;
ax_chan *ax_chan_create(void);
int      ax_chan_id(ax_chan *c);
int      ax_chan_connect(ax_chan *c);                       /* returns coid     */
int      ax_msg_send(ax_chan *c, int coid, const void *sm, size_t sb, void *rm, size_t rb);
int      ax_msg_receive(ax_chan *c, void *m, size_t b);     /* returns rcvid    */
int      ax_msg_reply(ax_chan *c, int rcvid, const void *m, size_t b);
void     ax_chan_destroy(ax_chan *c);
const char *ax_ipc_mechanism(void);

/* ---- collector wake-up ---------------------------------------------------- *
 * QNX: the collector blocks in MsgReceivePulse() on a private channel. A
 * periodic timer (timer_create + SIGEV_PULSE) delivers TICK pulses, and a
 * producer whose ring crosses its high-water mark sends a HIGHWATER pulse
 * with MsgSendPulse() so the ring is drained before it overflows.
 * POSIX: a monotonic sleep that also polls an atomic wake flag.            */
enum { AX_WAKE_ERROR = -1, AX_WAKE_TICK = 1, AX_WAKE_HIGHWATER = 2 };
int         ax_coll_init(unsigned period_us, int pulse_prio);   /* collector thread */
int         ax_coll_wait(int *src);        /* blocks; returns AX_WAKE_*; *src = waking source */
void        ax_coll_wake(uint16_t src);    /* producer side: non-blocking, never allocates */
void        ax_coll_fini(void);
const char *ax_coll_mechanism(void);

/* ---- live status service ------------------------------------------------- *
 * QNX: a resource manager registers /dev/axiom in the pathname space.
 *   cat /dev/axiom          -> live status text, rendered on each read
 *   echo stop > /dev/axiom  -> request an early, clean end of the capture
 * POSIX: the same text is written atomically to a file (-S path).          */
typedef int (*ax_status_render_fn)(char *buf, size_t cap);   /* returns length */
typedef int (*ax_status_command_fn)(const char *cmd);         /* 0 or errno     */
int         ax_status_start(const char *path, ax_status_render_fn render,
                            ax_status_command_fn command, int prio, unsigned cpumask);
void        ax_status_publish(void);       /* POSIX: write snapshot; QNX: no-op */
void        ax_status_stop(void);
const char *ax_status_mechanism(void);     /* what is actually serving status   */

#endif
