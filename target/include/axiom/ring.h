/*
 * Bounded single-producer / single-consumer event ring.
 *
 * One ring per instrumented thread, so the timing-critical producer never
 * takes a lock or makes a system call to record an event. When the ring is
 * full the event is dropped and counted (never blocks, never allocates); the
 * per-source sequence number still advances so the host sees the gap.
 */
#ifndef AXIOM_RING_H
#define AXIOM_RING_H

#include <stdatomic.h>
#include <stdint.h>
#include "axiom/axt.h"

typedef struct {
    axt_event      *slots;
    uint32_t        mask;        /* capacity - 1, capacity is a power of two */
    _Alignas(64) _Atomic uint64_t head;   /* written by producer only        */
    _Alignas(64) _Atomic uint64_t tail;   /* written by consumer only        */
    _Alignas(64) _Atomic uint64_t dropped;/* producer increments on overflow */
    uint32_t        next_seq;    /* producer-local                           */
    uint16_t        src;
    uint32_t        pid, tid;
} ax_ring;

int  ax_ring_init(ax_ring *r, uint32_t capacity_pow2, uint16_t src);
void ax_ring_free(ax_ring *r);

/* Producer side. Returns 1 if stored, 0 if dropped. */
int  ax_ring_push(ax_ring *r, uint64_t ts, uint16_t type, uint64_t arg0,
                  uint32_t arg1, uint16_t cpu, uint16_t flags);

/* Consumer side. Copies up to max events into out, returns count. */
uint32_t ax_ring_pop(ax_ring *r, axt_event *out, uint32_t max);
uint64_t ax_ring_take_dropped(ax_ring *r);

#endif
