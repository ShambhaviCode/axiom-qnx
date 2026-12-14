/*
 * AXIOM Trace (AXT) binary format, version 1.
 *
 * Little-endian, fixed-size records, block-framed with CRC-32 so that a
 * truncated or corrupted file can be partially recovered and every damaged
 * region is reported rather than silently skipped.
 *
 *   +----------------------+
 *   | axt_file_header (64) |
 *   +----------------------+
 *   | block: META  (JSON)  |  thread table, scenario, calibration
 *   | block: EVENTS        |  N x axt_event (40 bytes each)
 *   | block: EVENTS        |
 *   | ...                  |
 *   | block: END   (JSON)  |  totals, drop counters, end timestamp
 *   +----------------------+
 *
 * Full specification: docs/TRACE_FORMAT.md. The host decoder lives in
 * host/axiom/axt.py and must be kept in lock-step with this header.
 */
#ifndef AXIOM_AXT_H
#define AXIOM_AXT_H

#include <stdint.h>

#define AXT_MAGIC          "AXIOMTRC"      /* 8 bytes, no NUL */
#define AXT_VERSION        1u
#define AXT_BLOCK_MAGIC    0x4B425841u     /* "AXBK" little-endian */

enum axt_platform {
    AXT_PLATFORM_UNKNOWN = 0,
    AXT_PLATFORM_QNX     = 1,
    AXT_PLATFORM_LINUX   = 2,
    AXT_PLATFORM_OTHER   = 3,
};

/* Timestamp source recorded in the header so the host never guesses. */
enum axt_clock {
    AXT_CLOCK_UNKNOWN          = 0,
    AXT_CLOCK_QNX_CLOCKCYCLES  = 1,   /* ClockCycles(), cycles_per_sec from syspage */
    AXT_CLOCK_POSIX_MONOTONIC  = 2,   /* clock_gettime(CLOCK_MONOTONIC), 1e9 /s     */
};

#pragma pack(push, 1)
typedef struct {
    char     magic[8];          /* "AXIOMTRC"                              */
    uint16_t version;           /* AXT_VERSION                             */
    uint16_t header_size;       /* sizeof(axt_file_header) == 64           */
    uint8_t  platform;          /* enum axt_platform                       */
    uint8_t  clock;             /* enum axt_clock                          */
    uint16_t event_size;        /* sizeof(axt_event) == 40                 */
    uint64_t cycles_per_sec;    /* tick rate of every ts in this file      */
    uint64_t start_cycles;      /* tick value when capture started         */
    uint64_t wall_ns;           /* CLOCK_REALTIME at start (informational) */
    uint32_t pid;               /* pid of the probe process                */
    uint32_t flags;             /* reserved, 0                             */
    uint8_t  reserved[16];
} axt_file_header;

typedef struct {
    uint32_t magic;             /* AXT_BLOCK_MAGIC                         */
    uint32_t block_seq;         /* 0,1,2,... gaps => lost blocks           */
    uint16_t type;              /* enum axt_block_type                     */
    uint16_t reserved;
    uint32_t payload_len;       /* bytes following this header             */
    uint32_t record_count;      /* events in an EVENTS block, else 0       */
    uint32_t crc32;             /* IEEE CRC-32 of the payload              */
} axt_block_header;             /* 24 bytes */

typedef struct {
    uint64_t ts;                /* ticks, same domain as header            */
    uint64_t arg0;              /* event specific                          */
    uint32_t arg1;              /* event specific                          */
    uint32_t seq;               /* per-source sequence, gaps => loss       */
    uint32_t pid;
    uint32_t tid;
    uint16_t type;              /* enum axt_event_type                     */
    uint16_t src;               /* source (thread table index)             */
    uint16_t cpu;               /* 0xFFFF when not observable              */
    uint16_t flags;             /* AXT_F_*                                 */
} axt_event;                    /* 40 bytes */
#pragma pack(pop)

enum axt_block_type {
    AXT_BLOCK_META   = 1,
    AXT_BLOCK_EVENTS = 2,
    AXT_BLOCK_END    = 3,
};

/*
 * Event vocabulary. Only things the probe can observe directly are recorded
 * here. Kernel scheduling state comes from the QNX instrumented kernel via
 * tracelogger and is merged on the host, never synthesised on the target.
 */
enum axt_event_type {
    AXT_EV_JOB_START   = 1,  /* ts=actual start; arg0=intended release; arg1=job index        */
    AXT_EV_JOB_END     = 2,  /* ts=end; arg0=absolute deadline; arg1=job index; F_DEADLINE_MISS */
    AXT_EV_LOCK_REQ    = 3,  /* ts=before pthread_mutex_lock; arg1=lock id                    */
    AXT_EV_LOCK_ACQ    = 4,  /* ts=after lock returned; arg0=wait ticks; arg1=lock id         */
    AXT_EV_LOCK_REL    = 5,  /* ts=after unlock; arg0=hold ticks; arg1=lock id                */
    AXT_EV_IPC_SEND    = 6,  /* client, before MsgSend; arg0=channel id; arg1=message seq     */
    AXT_EV_IPC_DONE    = 7,  /* client, after MsgSend returned; arg0=rtt ticks; arg1=msg seq  */
    AXT_EV_IPC_RECV    = 8,  /* server, after MsgReceive; arg0=channel id; arg1=msg seq       */
    AXT_EV_IPC_REPLY   = 9,  /* server, before MsgReply; arg0=service ticks; arg1=msg seq     */
    AXT_EV_HOG_START   = 10, /* CPU load burst begins; arg1=burst index                       */
    AXT_EV_HOG_END     = 11, /* CPU load burst ends; arg0=burst ticks                         */
    AXT_EV_SYNC        = 12, /* clock anchor also emitted into the kernel trace; arg1=anchor id */
    AXT_EV_DROP        = 13, /* collector: arg0=events lost for src since last report         */
};

#define AXT_F_DEADLINE_MISS  0x0001u
#define AXT_F_KTRACE_MARKED  0x0002u   /* a matching kernel user event was emitted */

#define AXT_CPU_UNKNOWN      0xFFFFu

#endif /* AXIOM_AXT_H */
