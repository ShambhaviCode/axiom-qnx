/*
 * axiom-probe — AXIOM CAPTURE reference workload and instrumentation agent.
 *
 * Runs a small, fully specified real-time workload (periodic SCHED_FIFO
 * tasks, a native message-passing server, an optional shared mutex and an
 * optional CPU hog) and records what each thread directly observes into an
 * AXT trace. On QNX it also drops clock anchors into the instrumented
 * kernel's trace stream so the host can merge tracelogger output with the
 * probe's own events on a single verified timeline.
 *
 * Design rules
 *   - Producers never lock, allocate, or make system calls to record an event
 *     (per-thread SPSC rings, preallocated and pre-touched).
 *   - Overflow drops and counts; sequence numbers expose every gap.
 *   - Work is a calibrated instruction loop, not a wall-clock spin, so
 *     preemption genuinely stretches response time.
 *   - Everything that was not achieved (e.g. SCHED_FIFO refused) is written
 *     into the metadata rather than silently assumed.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#include "axiom/axt.h"
#include "axiom/platform.h"
#include "axiom/ring.h"
#include "axiom/writer.h"

#define AXIOM_PROBE_VERSION "1.1.0"
#define MAX_SRC             16
#define BATCH               2048
#define COLLECT_PERIOD_US   5000
#define SYNC_PERIOD_US      250000

/* ------------------------------------------------------------------------ */
typedef enum { ROLE_PERIODIC, ROLE_SERVER, ROLE_HOG, ROLE_COLLECTOR } role_t;

typedef struct {
    const char *name;
    role_t      role;
    int         prio;
    uint32_t    period_us, work_us, deadline_us, offset_us;
    uint32_t    lock_every;      /* 0 = never, n = every n-th job           */
    uint32_t    lock_hold_us;    /* work done while holding the lock        */
    int         ipc;             /* sends one message per job               */
    /* runtime */
    ax_ring     ring;
    pthread_t   th;
    const char *policy;
    uint32_t    pid, tid;
    uint64_t    jobs, misses;
    /* live counters, written by the owning thread, read by /dev/axiom */
    _Atomic uint64_t live_jobs, live_misses, live_last_resp, live_max_resp;
    _Atomic int      hw_pending;     /* a HIGHWATER pulse is in flight       */
} source_t;

typedef struct {
    const char *name, *description, *lock_protocol;
    int         use_lock, use_hog, prio_inherit;
} scenario_t;

static source_t    g_src[MAX_SRC];
static int         g_nsrc;
static ax_chan    *g_chan;
static pthread_mutex_t g_lock;
static pthread_barrier_t g_barrier;
static atomic_int  g_stop;
static uint64_t    g_tps;            /* ticks per second                    */
static uint64_t    g_t0;             /* common first release                */
static double      g_loops_per_us;
static unsigned    g_cpu_mask = 0x1;
static uint32_t    g_server_service_us = 80;
static int         g_ktrace;
static atomic_int  g_stop_req;       /* set by `echo stop > /dev/axiom`      */
static atomic_int  g_state;          /* 0 starting, 1 running, 2 stopping, 3 done */
static uint64_t    g_end_at;
static double      g_dur;
static const scenario_t *g_sc;
static _Atomic uint64_t g_ticks, g_hw_wakes, g_blocks;
static const char *g_coll_mech = "sleep", *g_status_mech = "off";

static inline uint64_t us_to_ticks(uint64_t us) { return us * g_tps / 1000000ull; }

/* ---- calibrated CPU work ----------------------------------------------- */
static volatile uint64_t g_sink;
static void burn_loops(uint64_t n)
{
    uint64_t x = 0x9E3779B97F4A7C15ull;
    for (uint64_t i = 0; i < n; i++) { x ^= x << 13; x ^= x >> 7; x ^= x << 17; }
    g_sink = x;
}
static void burn_us(uint32_t us) { burn_loops((uint64_t)(us * g_loops_per_us)); }

static int cmp_dbl(const void *a, const void *b)
{
    double x = *(const double *)a, y = *(const double *)b;
    return (x > y) - (x < y);
}

static double calibrate(void)
{
    double s[7];
    const uint64_t n = 2000000;
    burn_loops(n);                             /* warm up */
    for (int i = 0; i < 7; i++) {
        uint64_t a = ax_now();
        burn_loops(n);
        uint64_t b = ax_now();
        double us = (double)(b - a) * 1e6 / (double)g_tps;
        s[i] = (double)n / us;
    }
    qsort(s, 7, sizeof(double), cmp_dbl);
    return s[3];                               /* median loops per µs */
}

/* Cost of one instrumentation point (clock read + ring push), measured on
 * this machine so the host can report measurement overhead honestly. */
static double measure_overhead_ns(void)
{
    ax_ring r;
    axt_event tmp[1024];
    if (ax_ring_init(&r, 1024, 0)) return -1.0;
    const int n = 200000;
    uint64_t a = ax_now();
    for (int i = 0; i < n; i++) {
        ax_ring_push(&r, ax_now(), AXT_EV_SYNC, 0, 0, AXT_CPU_UNKNOWN, 0);
        if ((i & 511) == 511) ax_ring_pop(&r, tmp, 1024);
    }
    uint64_t b = ax_now();
    ax_ring_free(&r);
    return (double)(b - a) * 1e9 / (double)g_tps / n;
}

/* ---- event helpers ------------------------------------------------------ */
static inline void emit(source_t *s, uint64_t ts, uint16_t type, uint64_t a0,
                        uint32_t a1, uint16_t flags)
{
    int cpu = ax_current_cpu();
    ax_ring_push(&s->ring, ts, type, a0, a1,
                 cpu < 0 ? AXT_CPU_UNKNOWN : (uint16_t)cpu, flags);
    /* High-water: once the ring is 3/4 full, wake the collector early (one
     * pulse per crossing; the collector re-arms the flag after draining). */
    uint64_t fill = atomic_load_explicit(&s->ring.head, memory_order_relaxed)
                  - atomic_load_explicit(&s->ring.tail, memory_order_relaxed);
    if (fill > (uint64_t)(s->ring.mask + 1) * 3 / 4 &&
        !atomic_exchange_explicit(&s->hw_pending, 1, memory_order_relaxed))
        ax_coll_wake(s->ring.src);
}

static void thread_setup(source_t *s)
{
    pthread_setname_np(pthread_self(), s->name);
    ax_pin_cpu_mask(g_cpu_mask);
    ax_set_fifo(s->prio, &s->policy);
    s->pid = (uint32_t)getpid();
    s->tid = ax_tid();
    s->ring.pid = s->pid;
    s->ring.tid = s->tid;
}

/* ---- message format ----------------------------------------------------- */
typedef struct { uint32_t type, seq; uint64_t payload[4]; } ax_msg;
enum { MSG_WORK = 1, MSG_QUIT = 2 };

/* ---- threads ------------------------------------------------------------ */
static void *periodic_main(void *arg)
{
    source_t *s = arg;
    thread_setup(s);
    int coid = s->ipc ? ax_chan_connect(g_chan) : -1;
    pthread_barrier_wait(&g_barrier);

    uint64_t period = us_to_ticks(s->period_us);
    uint64_t deadline = us_to_ticks(s->deadline_us);
    uint64_t first = g_t0 + us_to_ticks(s->offset_us);
    uint32_t msg_seq = 0;

    for (uint64_t k = 0; !atomic_load_explicit(&g_stop, memory_order_relaxed); k++) {
        uint64_t release = first + k * period;
        ax_sleep_until(release);
        if (atomic_load_explicit(&g_stop, memory_order_relaxed)) break;

        uint64_t start = ax_now();
        emit(s, start, AXT_EV_JOB_START, release, (uint32_t)k, 0);

        uint32_t remaining = s->work_us;
        if (s->lock_every && (k % s->lock_every) == 0) {
            uint64_t req = ax_now();
            emit(s, req, AXT_EV_LOCK_REQ, 0, 1, 0);
            pthread_mutex_lock(&g_lock);
            uint64_t acq = ax_now();
            emit(s, acq, AXT_EV_LOCK_ACQ, acq - req, 1, 0);
            uint32_t hold = s->lock_hold_us < remaining ? s->lock_hold_us : remaining;
            burn_us(hold);
            remaining -= hold;
            pthread_mutex_unlock(&g_lock);
            uint64_t rel = ax_now();
            emit(s, rel, AXT_EV_LOCK_REL, rel - acq, 1, 0);
        }
        burn_us(remaining);

        if (s->ipc && coid != -1) {
            ax_msg m = { MSG_WORK, ++msg_seq, { k, 0, 0, 0 } }, reply;
            uint64_t t_send = ax_now();
            emit(s, t_send, AXT_EV_IPC_SEND, (uint64_t)ax_chan_id(g_chan), msg_seq, 0);
            ax_msg_send(g_chan, coid, &m, sizeof(m), &reply, sizeof(reply));
            uint64_t t_done = ax_now();
            emit(s, t_done, AXT_EV_IPC_DONE, t_done - t_send, msg_seq, 0);
        }

        uint64_t end = ax_now();
        int miss = end > release + deadline;
        emit(s, end, AXT_EV_JOB_END, release + deadline, (uint32_t)k,
             miss ? AXT_F_DEADLINE_MISS : 0);
        s->jobs++;
        s->misses += (uint64_t)miss;
        uint64_t resp = end - release;
        atomic_store_explicit(&s->live_jobs, s->jobs, memory_order_relaxed);
        atomic_store_explicit(&s->live_misses, s->misses, memory_order_relaxed);
        atomic_store_explicit(&s->live_last_resp, resp, memory_order_relaxed);
        if (resp > atomic_load_explicit(&s->live_max_resp, memory_order_relaxed))
            atomic_store_explicit(&s->live_max_resp, resp, memory_order_relaxed);
    }
    return NULL;
}

static void *server_main(void *arg)
{
    source_t *s = arg;
    thread_setup(s);
    pthread_barrier_wait(&g_barrier);
    for (;;) {
        ax_msg m, r;
        int rcvid = ax_msg_receive(g_chan, &m, sizeof(m));
        if (rcvid <= 0) continue;               /* pulse or error */
        if (m.type == MSG_QUIT) { ax_msg_reply(g_chan, rcvid, NULL, 0); break; }
        uint64_t t_recv = ax_now();
        emit(s, t_recv, AXT_EV_IPC_RECV, (uint64_t)ax_chan_id(g_chan), m.seq, 0);
        burn_us(g_server_service_us);
        r = m;
        uint64_t t_reply = ax_now();
        emit(s, t_reply, AXT_EV_IPC_REPLY, t_reply - t_recv, m.seq, 0);
        ax_msg_reply(g_chan, rcvid, &r, sizeof(r));
        s->jobs++;
        atomic_store_explicit(&s->live_jobs, s->jobs, memory_order_relaxed);
    }
    return NULL;
}

static void *hog_main(void *arg)
{
    source_t *s = arg;
    thread_setup(s);
    pthread_barrier_wait(&g_barrier);
    uint64_t period = us_to_ticks(s->period_us);
    uint64_t first = g_t0 + us_to_ticks(s->offset_us);
    for (uint64_t k = 0; !atomic_load_explicit(&g_stop, memory_order_relaxed); k++) {
        ax_sleep_until(first + k * period);
        if (atomic_load_explicit(&g_stop, memory_order_relaxed)) break;
        uint64_t a = ax_now();
        emit(s, a, AXT_EV_HOG_START, 0, (uint32_t)k, 0);
        burn_us(s->work_us);
        uint64_t b = ax_now();
        emit(s, b, AXT_EV_HOG_END, b - a, (uint32_t)k, 0);
        s->jobs++;
        atomic_store_explicit(&s->live_jobs, s->jobs, memory_order_relaxed);
    }
    return NULL;
}

/* ---- scenario definition ------------------------------------------------ */
static int add_src(const char *name, role_t role, int prio, uint32_t period,
                   uint32_t work, uint32_t deadline, uint32_t offset)
{
    source_t *s = &g_src[g_nsrc];
    memset(s, 0, sizeof(*s));
    s->name = name; s->role = role; s->prio = prio;
    s->period_us = period; s->work_us = work; s->deadline_us = deadline;
    s->offset_us = offset;
    return g_nsrc++;
}

static int build_scenario(const char *name, scenario_t *sc)
{
    memset(sc, 0, sizeof(*sc));
    if (strcmp(name, "baseline") == 0) {
        sc->description = "Three periodic SCHED_FIFO tasks and a message-passing server. No shared lock, no interference.";
    } else if (strcmp(name, "inversion") == 0) {
        sc->use_lock = 1; sc->use_hog = 1; sc->prio_inherit = 0;
        sc->description = "sensor (high) and telemetry (low) share a mutex with PTHREAD_PRIO_NONE; a medium-priority hog runs periodic bursts. Classic unbounded priority-inversion setup.";
    } else if (strcmp(name, "inversion-pi") == 0) {
        sc->use_lock = 1; sc->use_hog = 1; sc->prio_inherit = 1;
        sc->description = "Same workload as 'inversion' with the mutex set to PTHREAD_PRIO_INHERIT.";
    } else {
        return -1;
    }
    sc->name = name;
    sc->lock_protocol = !sc->use_lock ? "n/a"
                      : sc->prio_inherit ? "PTHREAD_PRIO_INHERIT" : "PTHREAD_PRIO_NONE";

    /*            name         role           prio period  work  deadline offset */
    int sensor  = add_src("sensor",    ROLE_PERIODIC, 50,  2000,  150, 1000,   0);
    int control = add_src("control",   ROLE_PERIODIC, 40,  5000,  600, 5000, 300);
    int telem   = add_src("telemetry", ROLE_PERIODIC, 20, 20000, 2500,20000,1100);
    add_src("actuator-srv", ROLE_SERVER, 45, 0, 0, 0, 0);
    g_src[control].ipc = 1;
    if (sc->use_lock) {
        g_src[sensor].lock_every = 2;  g_src[sensor].lock_hold_us = 50;
        g_src[telem].lock_every  = 1;  g_src[telem].lock_hold_us  = 400;
    }
    if (sc->use_hog)
        /* Released 200 us into telemetry's 400 us critical section on every
         * other telemetry job, so affected and unaffected jobs can be compared. */
        add_src("hog", ROLE_HOG, 30, 40000, 4000, 0, 1300);
    return 0;
}

/* ---- metadata ------------------------------------------------------------ */
static const char *role_name(role_t r)
{
    switch (r) {
    case ROLE_PERIODIC:  return "periodic";
    case ROLE_SERVER:    return "server";
    case ROLE_HOG:       return "load";
    case ROLE_COLLECTOR: return "collector";
    }
    return "?";
}

static int build_meta(char *buf, size_t cap, const scenario_t *sc, double dur,
                      uint32_t ring_cap, double overhead_ns, int markers)
{
    struct timespec res = {0, 0};
    clock_getres(CLOCK_MONOTONIC, &res);
    int n = snprintf(buf, cap,
        "{\"format\":\"axiom.axt.meta/1\",\"probe_version\":\"%s\","
        "\"scenario\":\"%s\",\"description\":\"%s\",\"platform\":\"%s\","
        "\"clock\":%d,\"cycles_per_sec\":%llu,\"clock_monotonic_res_ns\":%ld,"
        "\"ipc_mechanism\":\"%s\",\"ktrace_available\":%s,\"ktrace_markers\":%s,"
        "\"cpu_mask\":%u,\"num_cpus\":%d,\"duration_s\":%.3f,\"lock_protocol\":\"%s\","
        "\"server_service_us\":%u,\"collector_mechanism\":\"%s\",\"status_service\":\"%s\","
        "\"calibration\":{\"loops_per_us\":%.3f,\"instr_overhead_ns\":%.2f},"
        "\"sources\":[",
        AXIOM_PROBE_VERSION, sc->name, sc->description, ax_platform_name(),
        ax_clock_kind(), (unsigned long long)g_tps, (long)res.tv_nsec,
        ax_ipc_mechanism(), g_ktrace ? "true" : "false", markers ? "true" : "false",
        g_cpu_mask, ax_num_cpus(), dur, sc->lock_protocol, g_server_service_us,
        g_coll_mech, g_status_mech,
        g_loops_per_us, overhead_ns);
    for (int i = 0; i < g_nsrc && n < (int)cap; i++) {
        source_t *s = &g_src[i];
        n += snprintf(buf + n, cap - (size_t)n,
            "%s{\"src\":%d,\"name\":\"%s\",\"role\":\"%s\",\"prio\":%d,\"policy\":\"%s\","
            "\"period_us\":%u,\"work_us\":%u,\"deadline_us\":%u,\"offset_us\":%u,"
            "\"lock_every\":%u,\"lock_hold_us\":%u,\"ipc\":%s,\"pid\":%u,\"tid\":%u,"
            "\"ring_capacity\":%u}",
            i ? "," : "", i, s->name, role_name(s->role), s->prio,
            s->policy ? s->policy : "n/a", s->period_us, s->work_us, s->deadline_us,
            s->offset_us, s->lock_every, s->lock_hold_us, s->ipc ? "true" : "false",
            s->pid, s->tid, ring_cap);
    }
    if (n < (int)cap) n += snprintf(buf + n, cap - (size_t)n, "]}");
    return n < (int)cap ? n : -1;
}

/* ---- live status (/dev/axiom on QNX) ------------------------------------- */
static void fmt_dur(char *b, size_t n, uint64_t ticks)
{
    double ns = (double)ticks * 1e9 / (double)g_tps;
    if (ns >= 1e6) snprintf(b, n, "%.3f ms", ns / 1e6);
    else snprintf(b, n, "%.1f us", ns / 1e3);
}

static int render_status(char *buf, size_t cap)
{
    static const char *states[] = { "starting", "running", "stopping", "done" };
    int st = atomic_load(&g_state);
    uint64_t now = ax_now();
    double el = now > g_t0 ? (double)(now - g_t0) / (double)g_tps : 0.0;
    if (el > g_dur) el = g_dur;
    int n = snprintf(buf, cap,
        "AXIOM probe %s  scenario=%s  state=%s  elapsed=%.2f/%.2f s\n"
        "platform=%s  ticks/s=%llu  ktrace=%s  mutex=%s\n"
        "collector: %s\n"
        "  ticks=%llu  highwater_wakes=%llu  blocks=%llu\n\n"
        "%-3s %-13s %4s %8s %7s %12s %12s %6s %8s\n",
        AXIOM_PROBE_VERSION, g_sc ? g_sc->name : "?", states[st & 3], el, g_dur,
        ax_platform_name(), (unsigned long long)g_tps, g_ktrace ? "anchored" : "off",
        g_sc ? g_sc->lock_protocol : "?", ax_coll_mechanism(),
        (unsigned long long)atomic_load(&g_ticks), (unsigned long long)atomic_load(&g_hw_wakes),
        (unsigned long long)atomic_load(&g_blocks),
        "src", "thread", "prio", "jobs", "misses", "last resp", "max resp", "ring%", "dropped");
    for (int i = 0; i < g_nsrc && n > 0 && (size_t)n < cap; i++) {
        source_t *s = &g_src[i];
        char last[24] = "-", mx[24] = "-";
        if (s->role == ROLE_PERIODIC) {
            fmt_dur(last, sizeof(last), atomic_load_explicit(&s->live_last_resp, memory_order_relaxed));
            fmt_dur(mx, sizeof(mx), atomic_load_explicit(&s->live_max_resp, memory_order_relaxed));
        }
        uint64_t fill = atomic_load_explicit(&s->ring.head, memory_order_relaxed)
                      - atomic_load_explicit(&s->ring.tail, memory_order_relaxed);
        n += snprintf(buf + n, cap - (size_t)n, "%-3d %-13s %4d %8llu %7llu %12s %12s %6.1f %8llu\n",
            i, s->name, s->prio,
            (unsigned long long)atomic_load_explicit(&s->live_jobs, memory_order_relaxed),
            (unsigned long long)atomic_load_explicit(&s->live_misses, memory_order_relaxed),
            last, mx, 100.0 * (double)fill / (double)(s->ring.mask + 1),
            (unsigned long long)atomic_load_explicit(&s->ring.dropped, memory_order_relaxed));
    }
    if (n > 0 && (size_t)n < cap)
        n += snprintf(buf + n, cap - (size_t)n, "\ncommands: echo stop > /dev/axiom\n");
    return n < 0 ? 0 : ((size_t)n < cap ? n : (int)cap - 1);
}

static int handle_command(const char *cmd)
{
    if (strcmp(cmd, "stop") == 0) { atomic_store(&g_stop_req, 1); return 0; }
    return EINVAL;
}

/* ---- collector ---------------------------------------------------------- */
static axt_event g_batch[BATCH];

static void drain_all(ax_writer *w, source_t *coll)
{
    for (int i = 0; i < g_nsrc; i++) {
        source_t *s = &g_src[i];
        uint64_t lost = ax_ring_take_dropped(&s->ring);
        if (lost) emit(coll, ax_now(), AXT_EV_DROP, lost, (uint32_t)i, 0);
    }
    for (int i = 0; i < g_nsrc; i++) {
        uint32_t n;
        while ((n = ax_ring_pop(&g_src[i].ring, g_batch, BATCH)) > 0) {
            ax_writer_events(w, g_batch, n);
            atomic_fetch_add(&g_blocks, 1);
        }
        atomic_store_explicit(&g_src[i].hw_pending, 0, memory_order_relaxed);
    }
}

static void sync_anchor(source_t *coll, uint32_t id)
{
    char str[96];
    uint64_t t = ax_now();
    uint16_t flags = 0;
    if (g_ktrace) {
        snprintf(str, sizeof(str), "AXIOM:SYNC id=%u t=0x%016llx", id, (unsigned long long)t);
        if (ax_ktrace_mark(str) != -1) flags |= AXT_F_KTRACE_MARKED;
    }
    emit(coll, t, AXT_EV_SYNC, t, id, flags);
}

static void usage(const char *p)
{
    fprintf(stderr,
        "usage: %s [-s scenario] [-d seconds] [-o file.axt] [-c cpumask] [-r ring] [-M]\n"
        "  -s  baseline | inversion | inversion-pi   (default baseline)\n"
        "  -d  capture duration in seconds            (default 10)\n"
        "  -o  output trace                           (default axiom.axt)\n"
        "  -c  CPU runmask for workload threads (hex) (default 0x1)\n"
        "  -r  per-thread ring capacity, power of 2   (default 16384)\n"
        "  -M  do not insert clock anchors into the QNX kernel trace\n"
        "  -S  status path: QNX resource manager name (default /dev/axiom);\n"
        "      POSIX status file (default off)\n"
        "  -N  no live status service\n", p);
}

int main(int argc, char **argv)
{
    const char *scen = "baseline", *out = "axiom.axt";
    double dur = 10.0;
    uint32_t ring_cap = 16384;
    int markers = 1, opt, want_status = 1;
#ifdef __QNXNTO__
    const char *status_path = "/dev/axiom";
#else
    const char *status_path = NULL;
#endif

    while ((opt = getopt(argc, argv, "s:d:o:c:r:MS:Nh")) != -1) {
        switch (opt) {
        case 's': scen = optarg; break;
        case 'd': dur = atof(optarg); break;
        case 'o': out = optarg; break;
        case 'c': g_cpu_mask = (unsigned)strtoul(optarg, NULL, 0); break;
        case 'r': ring_cap = (uint32_t)strtoul(optarg, NULL, 0); break;
        case 'M': markers = 0; break;
        case 'S': status_path = optarg; break;
        case 'N': want_status = 0; break;
        default:  usage(argv[0]); return opt == 'h' ? 0 : 2;
        }
    }
    if (dur <= 0 || dur > 3600 || ring_cap < 64 || (ring_cap & (ring_cap - 1))) {
        usage(argv[0]);
        return 2;
    }

    static scenario_t sc;
    if (build_scenario(scen, &sc) != 0) {
        fprintf(stderr, "unknown scenario '%s'\n", scen);
        return 2;
    }
    g_sc = &sc;
    g_dur = dur;
    int coll_idx = add_src("collector", ROLE_COLLECTOR, 10, 0, 0, 0, 0);
    source_t *coll = &g_src[coll_idx];

    g_tps = ax_ticks_per_sec();
    g_ktrace = markers && ax_ktrace_available();

    /* Calibrate at the highest workload priority so the measurement itself
     * is not preempted by the threads we are about to start. */
    const char *pol;
    ax_pin_cpu_mask(g_cpu_mask);
    ax_set_fifo(55, &pol);
    g_loops_per_us = calibrate();
    double overhead_ns = measure_overhead_ns();

    for (int i = 0; i < g_nsrc; i++)
        if (ax_ring_init(&g_src[i].ring, ring_cap, (uint16_t)i) != 0) {
            fprintf(stderr, "ring allocation failed\n");
            return 1;
        }

    pthread_mutexattr_t ma;
    pthread_mutexattr_init(&ma);
    /* Set the protocol explicitly; never rely on a platform default. */
    pthread_mutexattr_setprotocol(&ma, sc.prio_inherit ? PTHREAD_PRIO_INHERIT : PTHREAD_PRIO_NONE);
    pthread_mutex_init(&g_lock, &ma);

    g_chan = ax_chan_create();
    if (!g_chan) { perror("channel"); return 1; }

    int workers = g_nsrc - 1;                         /* all except collector */
    pthread_barrier_init(&g_barrier, NULL, (unsigned)workers + 1);

    for (int i = 0; i < g_nsrc; i++) {
        source_t *s = &g_src[i];
        void *(*fn)(void *) = s->role == ROLE_PERIODIC ? periodic_main
                            : s->role == ROLE_SERVER   ? server_main
                            : s->role == ROLE_HOG      ? hog_main : NULL;
        if (!fn) continue;
        if (pthread_create(&s->th, NULL, fn, s) != 0) { perror("pthread_create"); return 1; }
    }

    /* Collector: lowest priority; runs on CPUs not used by the workload when
     * the machine has any, so draining does not perturb the measurement. */
    unsigned all = ax_num_cpus() >= 32 ? 0xFFFFFFFFu : ((1u << ax_num_cpus()) - 1u);
    unsigned other = all & ~g_cpu_mask;
    ax_pin_cpu_mask(other ? other : g_cpu_mask);
    ax_set_fifo(coll->prio, &coll->policy);
    coll->pid = (uint32_t)getpid();
    coll->tid = ax_tid();
    coll->ring.pid = coll->pid;
    coll->ring.tid = coll->tid;

    axt_file_header hdr;
    memset(&hdr, 0, sizeof(hdr));
    memcpy(hdr.magic, AXT_MAGIC, 8);
    hdr.version = AXT_VERSION;
    hdr.header_size = sizeof(axt_file_header);
    hdr.platform = (uint8_t)ax_platform_kind();
    hdr.clock = (uint8_t)ax_clock_kind();
    hdr.event_size = sizeof(axt_event);
    hdr.cycles_per_sec = g_tps;
    hdr.pid = (uint32_t)getpid();
    struct timespec wall;
    clock_gettime(CLOCK_REALTIME, &wall);
    hdr.wall_ns = (uint64_t)wall.tv_sec * 1000000000ull + (uint64_t)wall.tv_nsec;

    /* Start 100 ms in the future so every thread is parked before release. */
    g_t0 = ax_now() + us_to_ticks(100000);
    hdr.start_cycles = g_t0;

    ax_writer w;
    if (ax_writer_open(&w, out, &hdr) != 0) { perror(out); return 1; }

    pthread_barrier_wait(&g_barrier);                 /* pid/tid now populated */

    /* Pulse-driven collection (QNX) / timed wake (POSIX). */
    int coll_ok = ax_coll_init(COLLECT_PERIOD_US, coll->prio) == 0;
    g_coll_mech = coll_ok ? ax_coll_mechanism() : "monotonic sleep (pulse setup failed)";
    /* Live status service: /dev/axiom resource manager on QNX. Priority 11
     * sits below every workload thread and above only the collector. */
    if (want_status && status_path &&
        ax_status_start(status_path, render_status, handle_command, coll->prio + 1, other ? other : g_cpu_mask) == 0)
        g_status_mech = ax_status_mechanism();
    else if (want_status && status_path)
        fprintf(stderr, "axiom-probe: status service at %s unavailable (%s); continuing without it\n",
                status_path, strerror(errno));

    static char meta[16384];
    int mlen = build_meta(meta, sizeof(meta), &sc, dur, ring_cap, overhead_ns, g_ktrace);
    if (mlen < 0) { fprintf(stderr, "metadata overflow\n"); return 1; }
    ax_writer_block(&w, AXT_BLOCK_META, meta, (uint32_t)mlen, 0);

    fprintf(stderr, "axiom-probe %s: scenario=%s duration=%.1fs platform=%s ktrace=%s out=%s\n",
            AXIOM_PROBE_VERSION, sc.name, dur, ax_platform_name(),
            g_ktrace ? "anchored" : "off", out);

    uint32_t sync_id = 0;
    sync_anchor(coll, sync_id++);
    uint64_t end_at = g_t0 + (uint64_t)(dur * (double)g_tps);
    g_end_at = end_at;
    uint64_t next_sync = g_t0 + us_to_ticks(SYNC_PERIOD_US);
    uint64_t next_pub = ax_now() + us_to_ticks(SYNC_PERIOD_US);
    uint64_t next = ax_now();
    atomic_store(&g_state, 1);
    while (ax_now() < end_at && !atomic_load(&g_stop_req)) {
        int wsrc = -1, why = coll_ok ? ax_coll_wait(&wsrc) : AX_WAKE_ERROR;
        if (why == AX_WAKE_HIGHWATER) atomic_fetch_add(&g_hw_wakes, 1);
        else if (why == AX_WAKE_TICK) atomic_fetch_add(&g_ticks, 1);
        else {                                        /* fallback: plain periodic sleep */
            next += us_to_ticks(COLLECT_PERIOD_US);
            ax_sleep_until(next);
            atomic_fetch_add(&g_ticks, 1);
        }
        if (ax_now() >= next_sync) { sync_anchor(coll, sync_id++); next_sync += us_to_ticks(SYNC_PERIOD_US); }
        drain_all(&w, coll);
        if (ax_now() >= next_pub) { ax_status_publish(); next_pub += us_to_ticks(SYNC_PERIOD_US); }
    }
    int stopped_early = atomic_load(&g_stop_req) && ax_now() < end_at;
    atomic_store(&g_state, 2);

    atomic_store(&g_stop, 1);
    /* Join every client first: each exits after at most one period. Only then
     * stop the server, otherwise a client could MsgSend() to a server that has
     * already left its receive loop and stay SEND/REPLY-blocked forever. */
    for (int i = 0; i < g_nsrc; i++)
        if (g_src[i].th && g_src[i].role != ROLE_SERVER) pthread_join(g_src[i].th, NULL);
    int qc = ax_chan_connect(g_chan);
    ax_msg quit = { MSG_QUIT, 0, {0} };
    ax_msg_send(g_chan, qc, &quit, sizeof(quit), NULL, 0);
    for (int i = 0; i < g_nsrc; i++)
        if (g_src[i].th && g_src[i].role == ROLE_SERVER) pthread_join(g_src[i].th, NULL);
    sync_anchor(coll, sync_id++);
    drain_all(&w, coll);
    drain_all(&w, coll);                              /* drop reports from the last pass */

    char endj[2048];
    int n = snprintf(endj, sizeof(endj),
        "{\"format\":\"axiom.axt.end/1\",\"end_cycles\":%llu,\"events_written\":%llu,"
        "\"sync_anchors\":%u,\"write_error\":%s,\"stopped_early\":%s,"
        "\"collector_ticks\":%llu,\"highwater_wakes\":%llu,\"sources\":[",
        (unsigned long long)ax_now(), (unsigned long long)w.events_written,
        sync_id, w.error ? "true" : "false", stopped_early ? "true" : "false",
        (unsigned long long)atomic_load(&g_ticks), (unsigned long long)atomic_load(&g_hw_wakes));
    for (int i = 0; i < g_nsrc && n < (int)sizeof(endj); i++)
        n += snprintf(endj + n, sizeof(endj) - (size_t)n,
                      "%s{\"src\":%d,\"emitted\":%u,\"jobs\":%llu,\"misses\":%llu}",
                      i ? "," : "", i, g_src[i].ring.next_seq,
                      (unsigned long long)g_src[i].jobs, (unsigned long long)g_src[i].misses);
    if (n < (int)sizeof(endj)) n += snprintf(endj + n, sizeof(endj) - (size_t)n, "]}");
    ax_writer_block(&w, AXT_BLOCK_END, endj, (uint32_t)(n < (int)sizeof(endj) ? n : 0), 0);

    uint64_t written = w.events_written;
    int rc = ax_writer_close(&w);
    ax_coll_fini();
    atomic_store(&g_state, 3);
    ax_status_stop();
    fprintf(stderr, "axiom-probe: wrote %llu events in %u blocks%s%s\n",
            (unsigned long long)written, w.block_seq, rc ? " (WRITE ERROR)" : "",
            stopped_early ? " (stopped early via status service)" : "");
    fprintf(stderr, "  collector: %s, %llu ticks, %llu high-water wakes\n  status: %s\n", g_coll_mech,
            (unsigned long long)atomic_load(&g_ticks), (unsigned long long)atomic_load(&g_hw_wakes), g_status_mech);
    for (int i = 0; i < g_nsrc; i++) {
        if (g_src[i].role != ROLE_PERIODIC) continue;
        fprintf(stderr, "  %-12s prio %2d  jobs %6llu  deadline misses %llu  policy %s\n",
                g_src[i].name, g_src[i].prio, (unsigned long long)g_src[i].jobs,
                (unsigned long long)g_src[i].misses, g_src[i].policy);
    }
    ax_chan_destroy(g_chan);
    for (int i = 0; i < g_nsrc; i++) ax_ring_free(&g_src[i].ring);
    return rc ? 1 : 0;
}
