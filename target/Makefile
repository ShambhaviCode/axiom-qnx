# AXIOM target build
#
#   make                       # POSIX development build (Linux/macOS) + tests
#   make qnx                   # QNX OS 8.0, aarch64le (Raspberry Pi)   -- needs qnxsdp-env
#   make qnx ARCH=x86_64       # QNX OS 8.0, x86_64 (QEMU / VMware)
#   make test                  # unit tests (POSIX)
#   make qnx RESMGR=0          # leave the /dev/axiom resource manager out
#   make qnx-kev               # axiom-kev: .kev reader built on libtraceparser
#
# The QNX build uses the SDP 8.0 qcc driver. Source the SDP environment
# first (qnxsdp-env.sh on Linux/macOS, qnxsdp-env.bat on Windows).

ARCH     ?= aarch64le
BUILD    ?= build
CFLAGS   ?= -O2 -g
WARN      = -Wall -Wextra -Wno-unused-parameter
INC       = -Iinclude
SRC       = src/axiom_probe.c src/ring.c src/writer.c

POSIX_CC  ?= cc
QNX_CC     = qcc -Vgcc_nto$(ARCH)

.PHONY: all posix qnx qnx-kev test clean

all: posix test

posix: $(BUILD)/posix/axiom-probe

$(BUILD)/posix/axiom-probe: $(SRC) src/platform_posix.c include/axiom/*.h
	@mkdir -p $(dir $@)
	$(POSIX_CC) -std=gnu11 $(CFLAGS) $(WARN) $(INC) -o $@ $(SRC) src/platform_posix.c -pthread

qnx: $(BUILD)/qnx-$(ARCH)/axiom-probe

RESMGR ?= 1
QNX_DEFS = -D_QNX_SOURCE $(if $(filter 0,$(RESMGR)),-DAX_NO_RESMGR,)

$(BUILD)/qnx-$(ARCH)/axiom-probe: $(SRC) src/platform_qnx.c src/resmgr_qnx.c include/axiom/*.h
	@mkdir -p $(dir $@)
	$(QNX_CC) -std=gnu11 $(CFLAGS) $(WARN) $(INC) $(QNX_DEFS) -o $@ $(SRC) src/platform_qnx.c src/resmgr_qnx.c

qnx-kev: $(BUILD)/qnx-$(ARCH)/axiom-kev

$(BUILD)/qnx-$(ARCH)/axiom-kev: tools/axiom_kev.c
	@mkdir -p $(dir $@)
	$(QNX_CC) -std=gnu11 $(CFLAGS) $(WARN) -D_QNX_SOURCE -o $@ tools/axiom_kev.c -ltraceparser

$(BUILD)/test_core: tests/test_core.c src/ring.c src/writer.c include/axiom/*.h
	@mkdir -p $(dir $@)
	$(POSIX_CC) -std=gnu11 $(CFLAGS) $(WARN) $(INC) -o $@ tests/test_core.c src/ring.c src/writer.c -pthread

test: $(BUILD)/test_core
	./$(BUILD)/test_core

clean:
	rm -rf $(BUILD)
