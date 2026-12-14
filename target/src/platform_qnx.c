/*
 * QNX OS 8.0 platform layer.
 *
 * Every call here is documented in the QNX SDP 8.0 C Library Reference:
 *   ClockCycles()            lib_ref/topic/c/clockcycles.html
 *   SYSPAGE_ENTRY(qtime)     cycles_per_sec, referenced from ClockCycles()
 *   TraceEvent()             lib_ref/topic/t/traceevent.html
 *   ThreadCtl(_NTO_TCTL_RUNMASK)  lib_ref/topic/t/threadctl.html
 *   ChannelCreate/ConnectAttach/MsgSend/MsgReceive/MsgReply
 * See docs/QNX_RESEARCH.md for the reasoning behind each choice.
 */
#ifdef __QNXNTO__

#include <errno.h>
#include <pthread.h>
#include <signal.h>
#include <stdatomic.h>
#include <sched.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <sys/neutrino.h>
#include <sys/syspage.h>
#include <sys/trace.h>
#include "axiom/axt.h"
#include "axiom/platform.h"

/* Event code for AXIOM string markers inside the _NTO_TRACE_USER class. */
#define AX_KTRACE_EVENT (_NTO_TRACE_USERFIRST + 7)

uint64_t ax_now(void)              { return ClockCycles(); }
uint64_t ax_ticks_per_sec(void)    { return SYSPAGE_ENTRY(qtime)->cycles_per_sec; }
int      ax_clock_kind(void)       { return AXT_CLOCK_QNX_CLOCKCYCLES; }
int      ax_platform_kind(void)    { return AXT_PLATFORM_QNX; }
const char *ax_platform_name(void) { return "QNX OS 8.0"; }

int ax_sleep_until(uint64_t ticks)
{
    /* ClockCycles() and CLOCK_MONOTONIC are different clock domains, so we
     * convert the remaining interval and sleep relative. The target is
     * recomputed from an absolute tick value every period, so conversion
     * error does not accumulate. The resulting wake-up delay is measured in
     * the ClockCycles domain and is exactly what the task experiences. */
    uint64_t cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    uint64_t now;
    int rc = 0;
    /* Never return before the release instant: if the monotonic clock and
     * ClockCycles() disagree slightly, sleep again; the final <= 20 us are
     * spun so a release is never reported early (negative wake latency). */
    while ((now = ClockCycles()) < ticks) {
        uint64_t delta = ticks - now;
        uint64_t ns = (delta / cps) * 1000000000ull + ((delta % cps) * 1000000000ull) / cps;
        if (ns <= 20000) continue;
        struct timespec ts = { (time_t)(ns / 1000000000ull), (long)(ns % 1000000000ull) };
        while ((rc = clock_nanosleep(CLOCK_MONOTONIC, 0, &ts, &ts)) == EINTR) {}
        if (rc) return rc;
    }
    return rc;
}

int ax_set_fifo(int prio, const char **effective)
{
    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = prio;
    int rc = pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    if (effective) *effective = (rc == 0) ? "SCHED_FIFO" : "inherited (setschedparam failed)";
    return rc;
}

int ax_pin_cpu_mask(unsigned mask)
{
    return ThreadCtl(_NTO_TCTL_RUNMASK, (void *)(uintptr_t)mask) == -1 ? -1 : 0;
}

int      ax_current_cpu(void) { return -1; }           /* taken from the kernel trace instead */
uint32_t ax_tid(void)         { return (uint32_t)pthread_self(); }
int      ax_num_cpus(void)    { return _syspage_ptr->num_cpu; }

int ax_ktrace_available(void)
{
    return TraceEvent(_NTO_TRACE_QUERYSUPPORT) == _NTO_TRACE_SUPPINSTR;
}

int ax_ktrace_mark(const char *str)
{
    /* User events do not require PROCMGR_AID_TRACE (TraceEvent() reference). */
    return TraceEvent(_NTO_TRACE_INSERTUSRSTREVENT, AX_KTRACE_EVENT, str);
}

/* ---- native message passing -------------------------------------------- */
struct ax_chan { int chid; };

ax_chan *ax_chan_create(void)
{
    ax_chan *c = calloc(1, sizeof(*c));
    if (!c) return NULL;
    c->chid = ChannelCreate(0);
    if (c->chid == -1) { free(c); return NULL; }
    return c;
}

int ax_chan_id(ax_chan *c) { return c->chid; }

int ax_chan_connect(ax_chan *c)
{
    return ConnectAttach(0, 0, c->chid, _NTO_SIDE_CHANNEL, 0);
}

int ax_msg_send(ax_chan *c, int coid, const void *sm, size_t sb, void *rm, size_t rb)
{
    (void)c;
    return MsgSend(coid, sm, sb, rm, rb) == -1 ? -1 : 0;
}

int ax_msg_receive(ax_chan *c, void *m, size_t b)
{
    return MsgReceive(c->chid, m, b, NULL);   /* 0 => pulse, >0 => rcvid */
}

int ax_msg_reply(ax_chan *c, int rcvid, const void *m, size_t b)
{
    (void)c;
    return MsgReply(rcvid, 0, m, b);
}

void ax_chan_destroy(ax_chan *c)
{
    if (!c) return;
    ChannelDestroy(c->chid);
    free(c);
}

const char *ax_ipc_mechanism(void) { return "QNX MsgSend/MsgReceive/MsgReply"; }

/* ---- pulse-driven collector -------------------------------------------- *
 * timer_create(CLOCK_MONOTONIC) with SIGEV_PULSE_INIT delivers a TICK pulse
 * every period; producers whose ring crosses its high-water mark send a
 * HIGHWATER pulse with MsgSendPulse(). The collector blocks in
 * MsgReceivePulse(), so it consumes no CPU between pulses.
 * (Getting Started with the QNX OS: "Using timers with pulses";
 *  C Library Reference: timer_create(), MsgSendPulse(), MsgReceivePulse()) */
#define AX_PULSE_TICK      (_PULSE_CODE_MINAVAIL)
#define AX_PULSE_HIGHWATER (_PULSE_CODE_MINAVAIL + 1)

static int     c_chid = -1, c_coid = -1, c_prio = 10;
static timer_t c_timer;
static int     c_timer_ok;

int ax_coll_init(unsigned period_us, int pulse_prio)
{
    struct sigevent ev;
    struct itimerspec its;
    c_prio = pulse_prio;
    c_chid = ChannelCreate(0);
    if (c_chid == -1) return -1;
    c_coid = ConnectAttach(0, 0, c_chid, _NTO_SIDE_CHANNEL, 0);
    if (c_coid == -1) return -1;
    SIGEV_PULSE_INIT(&ev, c_coid, pulse_prio, AX_PULSE_TICK, 0);
    if (timer_create(CLOCK_MONOTONIC, &ev, &c_timer) == -1) return -1;
    c_timer_ok = 1;
    memset(&its, 0, sizeof(its));
    its.it_value.tv_sec = (time_t)(period_us / 1000000u);
    its.it_value.tv_nsec = (long)(period_us % 1000000u) * 1000L;
    its.it_interval = its.it_value;
    return timer_settime(c_timer, 0, &its, NULL) == -1 ? -1 : 0;
}

int ax_coll_wait(int *src)
{
    struct _pulse p;
    if (MsgReceivePulse(c_chid, &p, sizeof(p), NULL) == -1) return AX_WAKE_ERROR;
    if (p.code == AX_PULSE_HIGHWATER) {
        if (src) *src = p.value.sival_int;
        return AX_WAKE_HIGHWATER;
    }
    return AX_WAKE_TICK;
}

void ax_coll_wake(uint16_t src)
{
    if (c_coid != -1) MsgSendPulse(c_coid, c_prio, AX_PULSE_HIGHWATER, (int)src);
}

void ax_coll_fini(void)
{
    if (c_timer_ok) timer_delete(c_timer);
    if (c_coid != -1) ConnectDetach(c_coid);
    if (c_chid != -1) ChannelDestroy(c_chid);
    c_timer_ok = 0;
    c_coid = c_chid = -1;
}

const char *ax_coll_mechanism(void)
{
    return "QNX pulses: timer_create(SIGEV_PULSE) tick + MsgSendPulse high-water, MsgReceivePulse";
}

#endif /* __QNXNTO__ */
