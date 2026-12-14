#include <string.h>
#include "axiom/writer.h"

/* IEEE 802.3 CRC-32 (reflected, poly 0xEDB88320), identical to zlib.crc32
 * so the Python host can verify blocks with the standard library. */
static uint32_t crc_table[256];
static int crc_ready;

static void crc_init(void)
{
    for (uint32_t i = 0; i < 256; i++) {
        uint32_t c = i;
        for (int k = 0; k < 8; k++)
            c = (c & 1) ? 0xEDB88320u ^ (c >> 1) : c >> 1;
        crc_table[i] = c;
    }
    crc_ready = 1;
}

uint32_t ax_crc32(const void *data, size_t len)
{
    if (!crc_ready) crc_init();
    const uint8_t *p = data;
    uint32_t c = 0xFFFFFFFFu;
    while (len--) c = crc_table[(c ^ *p++) & 0xFF] ^ (c >> 8);
    return c ^ 0xFFFFFFFFu;
}

int ax_writer_open(ax_writer *w, const char *path, const axt_file_header *hdr)
{
    memset(w, 0, sizeof(*w));
    if (!crc_ready) crc_init();
    w->fp = fopen(path, "wb");
    if (!w->fp) return -1;
    if (fwrite(hdr, sizeof(*hdr), 1, w->fp) != 1) { w->error = 1; return -1; }
    w->bytes_written = sizeof(*hdr);
    return 0;
}

int ax_writer_block(ax_writer *w, uint16_t type, const void *payload,
                    uint32_t len, uint32_t record_count)
{
    if (!w->fp || w->error) return -1;
    axt_block_header bh;
    memset(&bh, 0, sizeof(bh));
    bh.magic = AXT_BLOCK_MAGIC;
    bh.block_seq = w->block_seq++;
    bh.type = type;
    bh.payload_len = len;
    bh.record_count = record_count;
    bh.crc32 = ax_crc32(payload, len);
    if (fwrite(&bh, sizeof(bh), 1, w->fp) != 1 ||
        (len && fwrite(payload, len, 1, w->fp) != 1)) {
        w->error = 1;
        return -1;
    }
    w->bytes_written += sizeof(bh) + len;
    return 0;
}

int ax_writer_events(ax_writer *w, const axt_event *ev, uint32_t n)
{
    if (n == 0) return 0;
    int rc = ax_writer_block(w, AXT_BLOCK_EVENTS, ev,
                             (uint32_t)(n * sizeof(axt_event)), n);
    if (rc == 0) w->events_written += n;
    return rc;
}

int ax_writer_close(ax_writer *w)
{
    if (!w->fp) return -1;
    int rc = fclose(w->fp);
    w->fp = NULL;
    return (rc == 0 && !w->error) ? 0 : -1;
}
