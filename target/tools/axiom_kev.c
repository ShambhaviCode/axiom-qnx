/*
 * axiom-kev — read a tracelogger .kev file with QNX's libtraceparser and emit
 * the subset AXIOM needs, in traceprinter's line format, so the host engine
 * (host/axiom/ktrace.py) reads it unchanged.
 *
 *   axiom-kev trace.kev [-o trace.kev.txt] [-C]
 *
 * Emitted:
 *   THREAD class state events (pid, tid)     -> thread-state lanes
 *   USER class string events (AXIOM:SYNC ..) -> clock-alignment anchors
 *   TRACE_CYCLES_PER_SEC header from this machine's syspage (omit with -C when
 *   converting on a different machine than the one that captured the trace;
 *   the host then takes the rate from the probe's AXT header)
 *
 * libtraceparser, as documented for QNX SDP 8.0 (C Library Reference):
 *   traceparser_init(NULL), traceparser_cs(state, userdata, func, class, event),
 *   traceparser_cs_range(state, userdata, func, class, first, last),
 *   traceparser(state, userdata, filename); callback
 *   int f(struct traceparser_state*, void *userdata, unsigned header,
 *         unsigned timestamp (low 32 bits), unsigned *darray, unsigned count)
 *   header fields via _NTO_TRACE_GETCPU() / _NTO_TRACE_GETEVENT().
 * Link with -l traceparser.
 *
 * Verify once against traceprinter on your target (docs/VALIDATION.md):
 *   traceprinter -f t.kev | grep THREAD | head ; axiom-kev t.kev | grep THREAD | head
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>
#include <unistd.h>
#include <sys/neutrino.h>
#include <sys/syspage.h>
#include <sys/trace.h>
#include <sys/traceparser.h>

static FILE *out;
static unsigned long long n_thread, n_user;

typedef struct { unsigned ev; const char *label; } thev;
/* Thread class events (SAT User's Guide, "Thread class: _NTO_TRACE_THREAD"). */
static const thev THREAD_EVENTS[] = {
    { _NTO_TRACE_THRUNNING, "THRUNNING" },   { _NTO_TRACE_THREADY, "THREADY" },
    { _NTO_TRACE_THSTOPPED, "THSTOPPED" },   { _NTO_TRACE_THSEND, "THSEND" },
    { _NTO_TRACE_THRECEIVE, "THRECEIVE" },   { _NTO_TRACE_THREPLY, "THREPLY" },
    { _NTO_TRACE_THWAITPAGE, "THWAITPAGE" }, { _NTO_TRACE_THSIGSUSPEND, "THSIGSUSPEND" },
    { _NTO_TRACE_THSIGWAITINFO, "THSIGWAITINFO" }, { _NTO_TRACE_THNANOSLEEP, "THNANOSLEEP" },
    { _NTO_TRACE_THMUTEX, "THMUTEX" },       { _NTO_TRACE_THCONDVAR, "THCONDVAR" },
    { _NTO_TRACE_THJOIN, "THJOIN" },         { _NTO_TRACE_THINTR, "THINTR" },
    { _NTO_TRACE_THSEM, "THSEM" },           { _NTO_TRACE_THDEAD, "THDEAD" },
    { _NTO_TRACE_THCREATE, "THCREATE" },     { _NTO_TRACE_THDESTROY, "THDESTROY" },
};

static int on_thread(struct traceparser_state *st, void *userdata, unsigned header,
                     unsigned timestamp, unsigned *darray, unsigned count)
{
    (void)st;
    if (count < 2) return 0;
    fprintf(out, "t:0x%08x CPU:%02u THREAD  :%-14s pid:%u tid:%u\n", timestamp,
            (unsigned)_NTO_TRACE_GETCPU(header), (const char *)userdata, darray[0], darray[1]);
    n_thread++;
    return 0;
}

static int on_user(struct traceparser_state *st, void *userdata, unsigned header,
                   unsigned timestamp, unsigned *darray, unsigned count)
{
    (void)st; (void)userdata;
    char s[256];
    size_t len = (size_t)count * sizeof(unsigned);
    if (len > sizeof(s) - 1) len = sizeof(s) - 1;
    memcpy(s, darray, len);
    s[len] = '\0';
    for (size_t i = 0; i < len && s[i]; i++)
        if (!isprint((unsigned char)s[i])) s[i] = '.';
    fprintf(out, "t:0x%08x CPU:%02u USREVENT:EVENT:%u %s\n", timestamp,
            (unsigned)_NTO_TRACE_GETCPU(header), (unsigned)_NTO_TRACE_GETEVENT(header), s);
    n_user++;
    return 0;
}

int main(int argc, char **argv)
{
    const char *outpath = NULL;
    int with_cps = 1, opt;
    while ((opt = getopt(argc, argv, "o:Ch")) != -1) {
        if (opt == 'o') outpath = optarg;
        else if (opt == 'C') with_cps = 0;
        else { fprintf(stderr, "usage: %s trace.kev [-o out.txt] [-C]\n", argv[0]); return opt == 'h' ? 0 : 2; }
    }
    if (optind >= argc) { fprintf(stderr, "usage: %s trace.kev [-o out.txt] [-C]\n", argv[0]); return 2; }
    const char *kev = argv[optind];
    out = outpath ? fopen(outpath, "w") : stdout;
    if (!out) { perror(outpath); return 1; }

    struct traceparser_state *tp = traceparser_init(NULL);
    if (!tp) { perror("traceparser_init"); return 1; }
    for (size_t i = 0; i < sizeof(THREAD_EVENTS) / sizeof(THREAD_EVENTS[0]); i++)
        if (traceparser_cs(tp, (void *)THREAD_EVENTS[i].label, on_thread, _NTO_TRACE_THREAD, THREAD_EVENTS[i].ev) == -1)
            fprintf(stderr, "axiom-kev: cannot register %s\n", THREAD_EVENTS[i].label);
    if (traceparser_cs_range(tp, NULL, on_user, _NTO_TRACE_USER, _NTO_TRACE_USERFIRST, _NTO_TRACE_USERLAST) == -1)
        fprintf(stderr, "axiom-kev: cannot register user events\n");

    fprintf(out, "TRACEPRINTER-COMPATIBLE OUTPUT FROM axiom-kev (libtraceparser)\n");
    fprintf(out, "           TRACE_FILE_NAME:: %s\n", kev);
    if (with_cps)
        fprintf(out, "      TRACE_CYCLES_PER_SEC:: %llu\n", (unsigned long long)SYSPAGE_ENTRY(qtime)->cycles_per_sec);
    fprintf(out, " -- KERNEL EVENTS -- \n");

    if (traceparser(tp, NULL, kev) == -1) { perror("traceparser"); return 1; }
    fflush(out);
    fprintf(stderr, "axiom-kev: %llu thread-state events, %llu user events -> %s\n",
            n_thread, n_user, outpath ? outpath : "stdout");
    if (outpath) fclose(out);
    return 0;
}
