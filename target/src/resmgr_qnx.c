/*
 * /dev/axiom — live status and control of a running capture, as a QNX
 * resource manager (QNX SDP 8.0 "Writing a Resource Manager").
 *
 *   cat /dev/axiom            live per-task jobs, misses, response times,
 *                             ring fill and drops, rendered on every read
 *   echo stop > /dev/axiom    ask the probe to finish the capture cleanly
 *
 * Calls used, as documented for QNX SDP 8.0:
 *   dispatch_create_channel(-1, DISPATCH_FLAG_NOLOCK), resmgr_attach(),
 *   iofunc_func_init(), iofunc_attr_init(S_IFNAM | 0666), dispatch_context_alloc(),
 *   dispatch_block(), dispatch_handler(), iofunc_read_verify(),
 *   iofunc_write_verify(), _IO_SET_READ_NBYTES, _IO_SET_WRITE_NBYTES,
 *   _IO_WRITE_GET_NBYTES, resmgr_msgget(), SETIOV, _RESMGR_NPARTS.
 *
 * The service runs in its own thread at a priority below every workload
 * thread, on CPUs outside the workload runmask when the target has any, so
 * reading status never perturbs the measurement. Attaching a path needs the
 * PROCMGR_AID_PATHSPACE ability (root has it); without it the probe still
 * runs and records status:"unavailable".
 *
 * Build with -DAX_NO_RESMGR to leave the service out entirely.
 */
#ifdef __QNXNTO__
#define _GNU_SOURCE

#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "axiom/platform.h"

#ifndef AX_NO_RESMGR
#include <sys/iofunc.h>
#include <sys/dispatch.h>
#include <sys/neutrino.h>

#define AX_STATUS_MAX 8192

static resmgr_connect_funcs_t s_connect_funcs;
static resmgr_io_funcs_t      s_io_funcs;
static iofunc_attr_t          s_attr;
static dispatch_t            *s_dpp;
static int                    s_id = -1;
static pthread_t              s_thread;
static char                   s_buf[AX_STATUS_MAX];
static ax_status_render_fn    s_render;
static ax_status_command_fn   s_command;
static int                    s_prio;
static unsigned               s_mask;
static const char            *s_mech = "unavailable";

static int ax_io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb)
{
    int status = iofunc_read_verify(ctp, msg, ocb, NULL);
    if (status != EOK) return status;
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) return ENOSYS;

    /* A fresh read (offset 0) renders a new snapshot; continuing reads of a
     * large cat see the same snapshot, so the text is always self-consistent. */
    if (ocb->offset == 0) {
        int n = s_render ? s_render(s_buf, sizeof(s_buf)) : 0;
        if (n < 0) n = 0;
        if (n > (int)sizeof(s_buf)) n = (int)sizeof(s_buf);
        ocb->attr->nbytes = n;
    }
#ifdef _IO_READ_GET_NBYTES
    size_t want = (size_t)_IO_READ_GET_NBYTES(msg);
#else
    size_t want = (size_t)msg->i.nbytes;
#endif
    off_t left = ocb->attr->nbytes - ocb->offset;
    size_t n = left > 0 ? ((size_t)left < want ? (size_t)left : want) : 0;
    int nparts = 0;
    if (n > 0) {
        SETIOV(ctp->iov, s_buf + ocb->offset, n);
        _IO_SET_READ_NBYTES(ctp, n);
        ocb->offset += n;
        nparts = 1;
    } else {
        _IO_SET_READ_NBYTES(ctp, 0);
    }
    if (want > 0) ocb->attr->flags |= IOFUNC_ATTR_ATIME;
    return _RESMGR_NPARTS(nparts);
}

static int ax_io_write(resmgr_context_t *ctp, io_write_t *msg, RESMGR_OCB_T *ocb)
{
    int status = iofunc_write_verify(ctp, msg, ocb, NULL);
    if (status != EOK) return status;
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) return ENOSYS;

    size_t nbytes = (size_t)_IO_WRITE_GET_NBYTES(msg);
    char cmd[128];
    size_t want = nbytes < sizeof(cmd) - 1 ? nbytes : sizeof(cmd) - 1;
    ssize_t got = resmgr_msgget(ctp, cmd, want, sizeof(msg->i));
    if (got < 0) return errno;
    cmd[got] = '\0';
    /* trim trailing whitespace / newline from `echo` */
    while (got > 0 && (cmd[got - 1] == '\n' || cmd[got - 1] == '\r' || cmd[got - 1] == ' ')) cmd[--got] = '\0';

    int rc = s_command ? s_command(cmd) : ENOSYS;
    if (rc != EOK) return rc;
    _IO_SET_WRITE_NBYTES(ctp, nbytes);
    if (nbytes > 0) ocb->attr->flags |= IOFUNC_ATTR_MTIME | IOFUNC_ATTR_CTIME;
    return _RESMGR_NPARTS(0);
}

static void *ax_status_thread(void *arg)
{
    (void)arg;
    pthread_setname_np(pthread_self(), "axiom-resmgr");
    if (s_mask) ax_pin_cpu_mask(s_mask);
    ax_set_fifo(s_prio, NULL);
    dispatch_context_t *ctp = dispatch_context_alloc(s_dpp);
    if (!ctp) return NULL;
    for (;;) {
        if ((ctp = dispatch_block(ctp)) == NULL) break;
        dispatch_handler(ctp);
    }
    return NULL;
}

int ax_status_start(const char *path, ax_status_render_fn render,
                    ax_status_command_fn command, int prio, unsigned cpumask)
{
    resmgr_attr_t rattr;
    s_render = render;
    s_command = command;
    s_prio = prio;
    s_mask = cpumask;
    s_dpp = dispatch_create_channel(-1, DISPATCH_FLAG_NOLOCK);
    if (!s_dpp) return -1;
    memset(&rattr, 0, sizeof(rattr));
    rattr.nparts_max = 1;
    rattr.msg_max_size = 2048;
    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &s_connect_funcs, _RESMGR_IO_NFUNCS, &s_io_funcs);
    s_io_funcs.read = ax_io_read;
    s_io_funcs.write = ax_io_write;
    iofunc_attr_init(&s_attr, S_IFNAM | 0666, 0, 0);
    s_id = resmgr_attach(s_dpp, &rattr, path ? path : "/dev/axiom", _FTYPE_ANY, 0,
                         &s_connect_funcs, &s_io_funcs, &s_attr);
    if (s_id == -1) return -1;
    if (pthread_create(&s_thread, NULL, ax_status_thread, NULL) != 0) {
        resmgr_detach(s_dpp, s_id, 0);
        s_id = -1;
        return -1;
    }
    s_mech = "QNX resource manager /dev/axiom";
    return 0;
}

void ax_status_publish(void) {}

void ax_status_stop(void)
{
    /* Remove the name; the service thread ends with the process. */
    if (s_id != -1) resmgr_detach(s_dpp, s_id, 0);
    s_id = -1;
}

const char *ax_status_mechanism(void) { return s_mech; }

#else  /* AX_NO_RESMGR */

int  ax_status_start(const char *p, ax_status_render_fn r, ax_status_command_fn c, int prio, unsigned m)
{ (void)p; (void)r; (void)c; (void)prio; (void)m; return -1; }
void ax_status_publish(void) {}
void ax_status_stop(void) {}
const char *ax_status_mechanism(void) { return "disabled at build time (AX_NO_RESMGR)"; }

#endif /* AX_NO_RESMGR */
#endif /* __QNXNTO__ */
