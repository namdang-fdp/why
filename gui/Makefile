# SPDX-License-Identifier: Apache-2.0
#
# The WHY window: build it, install it, pin it to the dock.
#   make -C gui install      build and install under $(PREFIX) (default ~/.local)
#   make -C gui uninstall    remove exactly what install wrote
#   make -C gui run          run from source against this repo
#
# `why-gui` is the Tauri shell. `why-core` is this repo's `why`, installed
# beside it under another name: the shell starts it as `why-core __review`,
# and a name of its own means it never replaces, or is replaced by, another
# `why` on PATH.

PREFIX ?= $(HOME)/.local
BIN := $(PREFIX)/bin
SHARE := $(PREFIX)/share
SIZES := 16 24 32 48 64 128 256 512
ROOT := $(abspath ..)

.PHONY: install uninstall run build

build:
	pnpm build
	$(MAKE) -C $(ROOT) build
	cd src-tauri && cargo build --release

install: build
	install -d $(BIN) $(SHARE)/applications
	install -m 755 src-tauri/target/release/why-gui $(BIN)/why-gui
	install -m 755 $(ROOT)/bin/why $(BIN)/why-core
	sed 's|@BIN@|$(BIN)|' why-gui.desktop.in > $(SHARE)/applications/why-gui.desktop
	for n in $(SIZES); do \
		d=$(SHARE)/icons/hicolor/$${n}x$${n}/apps; install -d $$d; \
		src=$(ROOT)/packaging/icon/why.svg; [ $$n -le 32 ] && src=$(ROOT)/packaging/icon/why-small.svg; \
		rsvg-convert -w $$n -h $$n $$src -o $$d/why.png; \
	done
	-gtk-update-icon-cache -q -f -t $(SHARE)/icons/hicolor
	-update-desktop-database -q $(SHARE)/applications
	@echo "installed why-gui in $(BIN); find 'WHY' in your launcher and pin it"

uninstall:
	rm -f $(BIN)/why-gui $(BIN)/why-core $(SHARE)/applications/why-gui.desktop
	for n in $(SIZES); do rm -f $(SHARE)/icons/hicolor/$${n}x$${n}/apps/why.png; done

run:
	pnpm build
	$(MAKE) -C $(ROOT) build
	cd src-tauri && cargo run -- $(ROOT)
