#include <stdlib.h>
#include <string.h>
#include "axiom/ring.h"

int ax_ring_init(ax_ring *r, uint32_t capacity_pow2, uint16_t src)
{
    if (capacity_pow2 < 2 || (capacity_pow2 & (capacity_pow2 - 1)) != 0)
        return -1;
    memset(r, 0, sizeof(*r));
    /* Allocate and touch every slot up front: the producer must never fault
     * a page in on the timing-critical path. */
    r->slots = calloc(capacity_pow2, sizeof(axt_event));
    if (!r->slots) return -1;
    memset(r->slots, 0, (size_t)capacity_pow2 * sizeof(axt_event));
    r->mask = capacity_pow2 - 1;
    r->src = src;
    atomic_store_explicit(&r->head, 0, memory_order_relaxed);
    atomic_store_explicit(&r->tail, 0, memory_order_relaxed);
    atomic_store_explicit(&r->dropped, 0, memory_order_relaxed);
    return 0;
}

void ax_ring_free(ax_ring *r)
{
    free(r->slots);
    r->slots = NULL;
}

int ax_ring_push(ax_ring *r, uint64_t ts, uint16_t type, uint64_t arg0,
                 uint32_t arg1, uint16_t cpu, uint16_t flags)
{
    uint32_t seq = r->next_seq++;             /* advances even on drop */
    uint64_t head = atomic_load_explicit(&r->head, memory_order_relaxed);
    uint64_t tail = atomic_load_explicit(&r->tail, memory_order_acquire);
    if (head - tail > r->mask) {
        atomic_fetch_add_explicit(&r->dropped, 1, memory_order_relaxed);
        return 0;
    }
    axt_event *e = &r->slots[head & r->mask];
    e->ts = ts;
    e->arg0 = arg0;
    e->arg1 = arg1;
    e->seq = seq;
    e->pid = r->pid;
    e->tid = r->tid;
    e->type = type;
    e->src = r->src;
    e->cpu = cpu;
    e->flags = flags;
    atomic_store_explicit(&r->head, head + 1, memory_order_release);
    return 1;
}

uint32_t ax_ring_pop(ax_ring *r, axt_event *out, uint32_t max)
{
    uint64_t tail = atomic_load_explicit(&r->tail, memory_order_relaxed);
    uint64_t head = atomic_load_explicit(&r->head, memory_order_acquire);
    uint32_t n = 0;
    while (tail != head && n < max) {
        out[n++] = r->slots[tail & r->mask];
        tail++;
    }
    atomic_store_explicit(&r->tail, tail, memory_order_release);
    return n;
}

uint64_t ax_ring_take_dropped(ax_ring *r)
{
    return atomic_exchange_explicit(&r->dropped, 0, memory_order_relaxed);
}
