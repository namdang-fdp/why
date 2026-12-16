# WHY: `make` builds bin/why, `make gui` builds and installs the desktop app.
PREFIX ?= $(HOME)/.local

.PHONY: build test gui install oracle

build:
	go build -trimpath -ldflags="-s -w" -o bin/why ./cmd/why

test:
	go vet ./...
	go test -race ./...

gui: build
	$(MAKE) -C gui install

install: build
	install -Dm755 bin/why $(PREFIX)/bin/why

# Compare against the Zig lgtm this was ported from: LGTM_BIN=/path/to/lgtm make oracle
oracle: build
	bash tests/oracle/run.sh
