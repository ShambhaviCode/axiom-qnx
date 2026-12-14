# AXIOM — top-level convenience targets
.PHONY: test test-target test-host test-ui ui samples brand qnx

test: test-target test-host test-ui

test-target:
	$(MAKE) -C target posix test

test-host:
	cd host && python3 -m pytest -q

test-ui:
	cd frontend && npm ci --no-audit --no-fund && npm run build

ui:
	cd frontend && npm install && npm run dev

qnx:            # requires the QNX SDP 8.0 environment (qnxsdp-env)
	$(MAKE) -C target qnx ARCH=$${ARCH:-aarch64le}

# Re-capture dev-host traces, regenerate synthetic fixtures and all bundled sessions.
samples:
	$(MAKE) -C target posix
	for s in baseline inversion inversion-pi; do \
	  target/build/posix/axiom-probe -s $$s -d 6 -o samples/raw/devhost-$$s.axt; \
	  (cd host && python3 -m axiom.cli simulate $$s -d 3 -o ../samples/raw); \
	  (cd host && python3 -m axiom.cli analyze ../samples/raw/devhost-$$s.axt -o ../frontend/public/samples/devhost-$$s.json --label "$$s · Linux dev host"); \
	  (cd host && python3 -m axiom.cli analyze ../samples/raw/sim-$$s.axt --kernel ../samples/raw/sim-$$s.kev.txt -o ../frontend/public/samples/sim-$$s.json --label "$$s · simulated QNX kernel lanes"); \
	done

brand:
	python3 tools/brand.py
