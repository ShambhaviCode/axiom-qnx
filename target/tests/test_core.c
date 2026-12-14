/*
 * Unit tests for the target core: record layout, ring semantics (ordering,
 * overflow accounting, sequence continuity, concurrent SPSC correctness) and
 * the block writer / CRC. Runs on any POSIX host.
 */
#include <assert.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "axiom/axt.h"
#include "axiom/ring.h"
#include "axiom/writer.h"

static int failures;
#define CHECK(c) do { if (!(c)) { fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #c); failures++; } } while (0)

static void test_layout(void)
{
    CHECK(sizeof(axt_file_header) == 64);
    CHECK(sizeof(axt_block_header) == 24);
    CHECK(sizeof(axt_event) == 40);
}

static void test_crc(void)
{
    /* Standard check value for CRC-32/ISO-HDLC. */
    CHECK(ax_crc32("123456789", 9) == 0xCBF43926u);
    CHECK(ax_crc32("", 0) == 0u);
}

static void test_ring_basic(void)
{
    ax_ring r;
    CHECK(ax_ring_init(&r, 3, 0) != 0);          /* not a power of two */
    CHECK(ax_ring_init(&r, 8, 7) == 0);
    for (int i = 0; i < 8; i++) CHECK(ax_ring_push(&r, (uint64_t)i, AXT_EV_SYNC, 0, 0, 0, 0) == 1);
    CHECK(ax_ring_push(&r, 99, AXT_EV_SYNC, 0, 0, 0, 0) == 0);   /* full -> dropped */
    CHECK(ax_ring_push(&r, 100, AXT_EV_SYNC, 0, 0, 0, 0) == 0);
    CHECK(ax_ring_take_dropped(&r) == 2);
    CHECK(ax_ring_take_dropped(&r) == 0);
    axt_event out[16];
    uint32_t n = ax_ring_pop(&r, out, 16);
    CHECK(n == 8);
    for (uint32_t i = 0; i < n; i++) {
        CHECK(out[i].ts == i);
        CHECK(out[i].seq == i);
        CHECK(out[i].src == 7);
    }
    /* Sequence keeps counting across the drops: next stored event is seq 10. */
    CHECK(ax_ring_push(&r, 5, AXT_EV_SYNC, 0, 0, 0, 0) == 1);
    CHECK(ax_ring_pop(&r, out, 16) == 1 && out[0].seq == 10);
    ax_ring_free(&r);
}

typedef struct { ax_ring *r; uint32_t n; } prod_arg;
static void *producer(void *p)
{
    prod_arg *a = p;
    for (uint32_t i = 0; i < a->n; i++)
        while (!ax_ring_push(a->r, i, AXT_EV_SYNC, i, i, 0, 0)) {
            /* undo the drop accounting for this stress test: we retry */
            a->r->next_seq--;
            ax_ring_take_dropped(a->r);
        }
    return NULL;
}

static void test_ring_concurrent(void)
{
    ax_ring r;
    CHECK(ax_ring_init(&r, 1024, 1) == 0);
    const uint32_t N = 2000000;
    prod_arg a = { &r, N };
    pthread_t th;
    pthread_create(&th, NULL, producer, &a);
    axt_event buf[256];
    uint32_t expect = 0, bad = 0;
    while (expect < N) {
        uint32_t n = ax_ring_pop(&r, buf, 256);
        for (uint32_t i = 0; i < n; i++, expect++)
            if (buf[i].ts != expect || buf[i].arg0 != expect || buf[i].seq != expect) bad++;
    }
    pthread_join(th, NULL);
    CHECK(bad == 0);
    CHECK(expect == N);
    ax_ring_free(&r);
}

static void test_writer(void)
{
    const char *path = "build/test_writer.axt";
    axt_file_header h;
    memset(&h, 0, sizeof(h));
    memcpy(h.magic, AXT_MAGIC, 8);
    h.version = AXT_VERSION;
    h.header_size = sizeof(h);
    h.event_size = sizeof(axt_event);
    h.cycles_per_sec = 1000000000ull;
    ax_writer w;
    CHECK(ax_writer_open(&w, path, &h) == 0);
    const char *meta = "{\"format\":\"axiom.axt.meta/1\",\"sources\":[]}";
    CHECK(ax_writer_block(&w, AXT_BLOCK_META, meta, (uint32_t)strlen(meta), 0) == 0);
    axt_event ev[3];
    memset(ev, 0, sizeof(ev));
    for (int i = 0; i < 3; i++) { ev[i].ts = 100u + (uint64_t)i; ev[i].seq = (uint32_t)i; ev[i].type = AXT_EV_SYNC; }
    CHECK(ax_writer_events(&w, ev, 3) == 0);
    CHECK(ax_writer_close(&w) == 0);

    FILE *f = fopen(path, "rb");
    CHECK(f != NULL);
    if (!f) return;
    axt_file_header rh;
    CHECK(fread(&rh, sizeof(rh), 1, f) == 1);
    CHECK(memcmp(rh.magic, AXT_MAGIC, 8) == 0);
    axt_block_header bh;
    CHECK(fread(&bh, sizeof(bh), 1, f) == 1);
    CHECK(bh.magic == AXT_BLOCK_MAGIC && bh.type == AXT_BLOCK_META && bh.block_seq == 0);
    char mbuf[256];
    CHECK(fread(mbuf, bh.payload_len, 1, f) == 1);
    CHECK(ax_crc32(mbuf, bh.payload_len) == bh.crc32);
    CHECK(fread(&bh, sizeof(bh), 1, f) == 1);
    CHECK(bh.type == AXT_BLOCK_EVENTS && bh.record_count == 3 && bh.block_seq == 1);
    axt_event rev[3];
    CHECK(fread(rev, sizeof(rev), 1, f) == 1);
    CHECK(ax_crc32(rev, sizeof(rev)) == bh.crc32);
    CHECK(rev[2].ts == 102);
    fclose(f);
}

int main(void)
{
    test_layout();
    test_crc();
    test_ring_basic();
    test_ring_concurrent();
    test_writer();
    if (failures) { fprintf(stderr, "%d check(s) failed\n", failures); return 1; }
    printf("target core tests: all passed\n");
    return 0;
}
