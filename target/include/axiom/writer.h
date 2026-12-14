#ifndef AXIOM_WRITER_H
#define AXIOM_WRITER_H

#include <stdio.h>
#include <stdint.h>
#include "axiom/axt.h"

typedef struct {
    FILE    *fp;
    uint32_t block_seq;
    uint64_t events_written;
    uint64_t bytes_written;
    int      error;
} ax_writer;

uint32_t ax_crc32(const void *data, size_t len);

int ax_writer_open(ax_writer *w, const char *path, const axt_file_header *hdr);
int ax_writer_block(ax_writer *w, uint16_t type, const void *payload,
                    uint32_t len, uint32_t record_count);
int ax_writer_events(ax_writer *w, const axt_event *ev, uint32_t n);
int ax_writer_close(ax_writer *w);

#endif
