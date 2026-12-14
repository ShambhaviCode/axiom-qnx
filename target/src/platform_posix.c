/*
 * POSIX development platform (Linux / macOS host).
 *
 * Lets the probe, its unit tests and the whole host pipeline run without a
 * QNX target. Anything that is not native is labelled in the trace metadata
 * (platform, clock, ipc mechanism) so recordings are never mistaken for QNX.
 */
#ifndef __QNXNTO__

#define _GNU_SOURCE
#include <errno.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <sched.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#ifdef __linux__
#include <sys/syscall.h>
#endif
#include "axiom/axt.h"
#include "axiom/platform.h"

uint64_t ax_now(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}
uint64_t ax_ticks_per_sec(void) { return 1000000000ull; }
int      ax_clock_kind(void)    { return AXT_CLOCK_POSIX_MONOTONIC; }
int      ax_platform_kind(void)
{
#ifdef __linux__
    return AXT_PLATFORM_LINUX;
#else
    return AXT_PLATFORM_OTHER;
#endif
}
const char *ax_platform_name(void)
{
#ifdef __linux__
    return "Linux (development host)";
#else
    return "POSIX (development host)";
#endif
}

int ax_sleep_until(uint64_t ticks)
{
#ifdef __APPLE__
    uint64_t now = ax_now();
    if (ticks <= now) return 0;
    uint64_t d = ticks - now;
    struct timespec ts = { (time_t)(d / 1000000000ull), (long)(d % 1000000000ull) };
    while (nanosleep(&ts, &ts) == -1 && errno == EINTR) {}
    return 0;
#else
    struct timespec ts = { (time_t)(ticks / 1000000000ull), (long)(ticks % 1000000000ull) };
    int rc;
    while ((rc = clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, NULL)) == EINTR) {}
    return rc;
#endif
}

int ax_set_fifo(int prio, const char **effective)
{
    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = prio;
    int rc = pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    if (effective)
        *effective = (rc == 0) ? "SCHED_FIFO" : "SCHED_OTHER (no RT privilege; priorities not enforced)";
    return rc;
}

int ax_pin_cpu_mask(unsigned mask)
{
#ifdef __linux__
    cpu_set_t set;
    CPU_ZERO(&set);
    for (int i = 0; i < 32; i++) if (mask & (1u << i)) CPU_SET(i, &set);
    return pthread_setaffinity_np(pthread_self(), sizeof(set), &set);
#else
    (void)mask;
    return -1;
#endif
}

int ax_current_cpu(void)
{
#ifdef __linux__
    return sched_getcpu();
#else
    return -1;
#endif
}

uint32_t ax_tid(void)
{
#ifdef __linux__
    return (uint32_t)syscall(SYS_gettid);
#else
    return (uint32_t)(uintptr_t)pthread_self();
#endif
}

int ax_num_cpus(void)
{
    long n = sysconf(_SC_NPROCESSORS_ONLN);
    return n > 0 ? (int)n : 1;
}

int ax_ktrace_available(void)         { return 0; }
int ax_ktrace_mark(const char *str)   { (void)str; return -1; }

/* ---- emulated synchronous message passing ------------------------------- *
 * Rendezvous with one in-flight message, mirroring Send -> Receive -> Reply
 * blocking semantics closely enough to exercise the same probe code. */
struct ax_chan {
    pthread_mutex_t mu;
    pthread_cond_t  cv;
    int             has_msg, has_reply, next_rcvid, cur_rcvid;
    unsigned char   buf[256], rbuf[256];
    size_t          len, rlen;
    pthread_mutex_t send_mu;     /* serialises concurrent senders */
};

ax_chan *ax_chan_create(void)
{
    ax_chan *c = calloc(1, sizeof(*c));
    if (!c) return NULL;
    pthread_mutex_init(&c->mu, NULL);
    pthread_mutex_init(&c->send_mu, NULL);
    pthread_cond_init(&c->cv, NULL);
    c->next_rcvid = 1;
    return c;
}

int ax_chan_id(ax_chan *c)      { (void)c; return 1; }
int ax_chan_connect(ax_chan *c) { (void)c; return 1; }

int ax_msg_send(ax_chan *c, int coid, const void *sm, size_t sb, void *rm, size_t rb)
{
    (void)coid;
    if (sb > sizeof(c->buf)) sb = sizeof(c->buf);
    pthread_mutex_lock(&c->send_mu);
    pthread_mutex_lock(&c->mu);
    memcpy(c->buf, sm, sb);
    c->len = sb;
    c->has_msg = 1;
    c->has_reply = 0;
    pthread_cond_broadcast(&c->cv);
    while (!c->has_reply) pthread_cond_wait(&c->cv, &c->mu);
    if (rm && rb) memcpy(rm, c->rbuf, rb < c->rlen ? rb : c->rlen);
    c->has_reply = 0;
    pthread_mutex_unlock(&c->mu);
    pthread_mutex_unlock(&c->send_mu);
    return 0;
}

int ax_msg_receive(ax_chan *c, void *m, size_t b)
{
    pthread_mutex_lock(&c->mu);
    while (!c->has_msg) pthread_cond_wait(&c->cv, &c->mu);
    memcpy(m, c->buf, b < c->len ? b : c->len);
    c->has_msg = 0;
    int id = c->cur_rcvid = c->next_rcvid++;
    pthread_mutex_unlock(&c->mu);
    return id;
}

int ax_msg_reply(ax_chan *c, int rcvid, const void *m, size_t b)
{
    (void)rcvid;
    pthread_mutex_lock(&c->mu);
    if (b > sizeof(c->rbuf)) b = sizeof(c->rbuf);
    if (m && b) memcpy(c->rbuf, m, b);
    c->rlen = b;
    c->has_reply = 1;
    pthread_cond_broadcast(&c->cv);
    pthread_mutex_unlock(&c->mu);
    return 0;
}

void ax_chan_destroy(ax_chan *c)
{
    if (!c) return;
    pthread_mutex_destroy(&c->mu);
    pthread_mutex_destroy(&c->send_mu);
    pthread_cond_destroy(&c->cv);
    free(c);
}

const char *ax_ipc_mechanism(void) { return "POSIX emulation (mutex/condvar rendezvous)"; }

/* ---- collector wake-up (POSIX stand-in for QNX pulses) ------------------ */
static uint64_t   c_period, c_next;
static atomic_int c_flag, c_src;

int ax_coll_init(unsigned period_us, int pulse_prio)
{
    (void)pulse_prio;
    c_period = (uint64_t)period_us * 1000ull;
    c_next = ax_now() + c_period;
    atomic_store(&c_flag, 0);
    return 0;
}

int ax_coll_wait(int *src)
{
    for (;;) {
        if (atomic_exchange(&c_flag, 0)) {
            if (src) *src = atomic_load(&c_src);
            return AX_WAKE_HIGHWATER;
        }
        uint64_t now = ax_now();
        if (now >= c_next) {
            c_next += c_period;
            if (c_next <= now) c_next = now + c_period;
            return AX_WAKE_TICK;
        }
        uint64_t slice = now + 1000000ull;              /* re-check the flag every 1 ms */
        ax_sleep_until(c_next < slice ? c_next : slice);
    }
}

void ax_coll_wake(uint16_t src)
{
    atomic_store(&c_src, (int)src);
    atomic_store(&c_flag, 1);
}

void ax_coll_fini(void) {}
const char *ax_coll_mechanism(void) { return "POSIX monotonic sleep + atomic wake flag (QNX uses pulses)"; }

/* ---- status file (POSIX stand-in for the /dev/axiom resource manager) --- *
 * The same rendered text the QNX resource manager serves is written
 * atomically (tmp + rename) to `path`. A command is read from `path`.cmd. */
static char                 st_path[512];
static ax_status_render_fn  st_render;
static ax_status_command_fn st_command;
static char                 st_buf[8192];

int ax_status_start(const char *path, ax_status_render_fn render,
                    ax_status_command_fn command, int prio, unsigned cpumask)
{
    (void)prio; (void)cpumask;
    if (!path || !*path) return -1;
    snprintf(st_path, sizeof(st_path), "%s", path);
    st_render = render;
    st_command = command;
    ax_status_publish();
    return 0;
}

void ax_status_publish(void)
{
    if (!st_path[0] || !st_render) return;
    char cmdpath[600];
    snprintf(cmdpath, sizeof(cmdpath), "%s.cmd", st_path);
    FILE *cf = fopen(cmdpath, "r");
    if (cf) {
        char cmd[128] = {0};
        if (fgets(cmd, sizeof(cmd), cf)) {
            size_t n = strlen(cmd);
            while (n && (cmd[n - 1] == '\n' || cmd[n - 1] == ' ' || cmd[n - 1] == '\r')) cmd[--n] = 0;
            if (st_command) st_command(cmd);
        }
        fclose(cf);
        remove(cmdpath);
    }
    int n = st_render(st_buf, sizeof(st_buf));
    if (n <= 0) return;
    char tmp[600];
    snprintf(tmp, sizeof(tmp), "%s.tmp", st_path);
    FILE *f = fopen(tmp, "w");
    if (!f) return;
    fwrite(st_buf, 1, (size_t)n, f);
    fclose(f);
    rename(tmp, st_path);
}

void ax_status_stop(void) { ax_status_publish(); }
const char *ax_status_mechanism(void) { return st_path[0] ? "POSIX status file (QNX serves /dev/axiom)" : "off"; }

#endif /* !__QNXNTO__ */
