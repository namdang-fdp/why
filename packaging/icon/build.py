#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Builds every WHY logo file from one set of measurements.

    python3 packaging/icon/build.py      (needs rsvg-convert and ImageMagick)

The symbol is a question mark made of indented code lines; the dot is the cursor.
Edit the geometry or colours here, never the generated files.
"""
import os
import subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
KIT = os.path.join(HERE, "kit")

# Colours. Code lines are neutral; the cursor, where the reader asks, is the accent.
INK = "#0a0a0a"      # tile / dark background, and lines on light
PAPER = "#ededed"    # lines on dark
BLUE = "#52a8ff"     # cursor on dark
BLUE_LIGHT = "#2b7fd6"  # cursor on light (3:1+ against white)
LIGHT_BG = "#f4f4f5"

# Symbol, 256 grid: (x, y, w, h, r). Last item is the cursor.
SYMBOL = [(56, 20, 120, 32, 16), (144, 68, 56, 32, 16), (96, 116, 88, 32, 16), (96, 180, 40, 40, 6)]
# 32 px and below: thicker bars, wider gaps.
SYMBOL_SMALL = [(44, 12, 132, 40, 20), (140, 76, 72, 40, 20), (88, 140, 100, 40, 20), (88, 196, 48, 48, 8)]

# Wordmark "why": monoline, stroke 28, drawn on its own grid (baseline 200).
WORD_PATHS = [
    "M14 80V164a36 36 0 0 0 72 0V104M86 164a36 36 0 0 0 72 0V80",
    "M204 24V200M204 116a36 36 0 0 1 72 0V200",
    "M320 80V164a36 36 0 0 0 72 0M392 80V212a36 36 0 0 1-36 36H336",
]
WORD_W = 406  # outer width of the wordmark, strokes included


def symbol(parts, lines, cursor, tx=0, ty=0, s=1.0):
    rects = "".join(
        f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{cursor if i == len(parts) - 1 else lines}"/>'
        for i, (x, y, w, h, r) in enumerate(parts)
    )
    return f'<g transform="translate({tx} {ty}) scale({s})">{rects}</g>'


def wordmark(color, tx, ty, s=1.0):
    paths = "".join(f'<path d="{d}"/>' for d in WORD_PATHS)
    # +14: the stroke's half-width, so x=0 is the left edge of the ink.
    return (f'<g transform="translate({tx + 14 * s} {ty}) scale({s})" fill="none" stroke="{color}" '
            f'stroke-width="28" stroke-linecap="round" stroke-linejoin="round">{paths}</g>')


def svg(w, h, body, bg=None, rx=0):
    back = f'<rect width="{w}" height="{h}" rx="{rx}" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">{back}{body}</svg>\n'


def tile(parts, s=1.25):
    # The mark at 62 % of the tile, optically centred (the symbol already sits 8 high).
    # At 32 px and below padding costs pixels the bars need, so the small tile fills ~85 %.
    o = 256 - 128 * s
    return svg(512, 512, symbol(parts, PAPER, BLUE, o, o, s), INK, 112)


def write(name, text):
    path = os.path.join(KIT, name)
    with open(path, "w") as f:
        f.write(text)
    return path


def main():
    os.makedirs(KIT, exist_ok=True)
    # Masters in currentColor, for CSS and inline use.
    write("symbol.svg", svg(256, 256, symbol(SYMBOL, "currentColor", "currentColor")))
    write("symbol-small.svg", svg(256, 256, symbol(SYMBOL_SMALL, "currentColor", "currentColor")))
    write("wordmark.svg", svg(WORD_W + 8, 272, wordmark("currentColor", 4, 0)))
    # Symbol: colour on dark, colour on light, one-colour black and white.
    write("symbol-dark.svg", svg(256, 256, symbol(SYMBOL, PAPER, BLUE)))
    write("symbol-light.svg", svg(256, 256, symbol(SYMBOL, INK, BLUE_LIGHT)))
    write("symbol-black.svg", svg(256, 256, symbol(SYMBOL, "#000", "#000")))
    write("symbol-white.svg", svg(256, 256, symbol(SYMBOL, "#fff", "#fff")))
    write("symbol-small-dark.svg", svg(256, 256, symbol(SYMBOL_SMALL, PAPER, BLUE)))

    # Horizontal lockup: wordmark at 0.8, its x-height band centred on the symbol, 36 apart.
    ws = 0.8
    hw, hh = 236 + WORD_W * ws + 24, 240
    for name, lines, cursor, word, bg in (
        ("dark", PAPER, BLUE, PAPER, None), ("light", INK, BLUE_LIGHT, INK, None),
        ("black", "#000", "#000", "#000", None), ("white", "#fff", "#fff", "#fff", None),
    ):
        write(f"lockup-horizontal-{name}.svg", svg(hw, hh, symbol(SYMBOL, lines, cursor) + wordmark(word, 236, 8, ws)))
    # Stacked: symbol centred over the wordmark.
    sw, sh = 470, 560
    for name, lines, cursor, word in (("dark", PAPER, BLUE, PAPER), ("light", INK, BLUE_LIGHT, INK)):
        write(f"lockup-stacked-{name}.svg",
              svg(sw, sh, symbol(SYMBOL, lines, cursor, (sw - 256) / 2 - 0, 0) + wordmark(word, (sw - WORD_W) / 2, 280)))
    write("wordmark-dark.svg", svg(WORD_W + 8, 272, wordmark(PAPER, 4, 0)))
    write("wordmark-light.svg", svg(WORD_W + 8, 272, wordmark(INK, 4, 0)))

    # App icon tiles: the regular mark, and the small cut for 32 px and below.
    big = os.path.join(HERE, "why.svg")
    small = os.path.join(HERE, "why-small.svg")
    with open(big, "w") as f:
        f.write(tile(SYMBOL))
    with open(small, "w") as f:
        f.write(tile(SYMBOL_SMALL, 1.7))

    # PNG set, favicon, Tauri icon.
    png = os.path.join(KIT, "png")
    os.makedirs(png, exist_ok=True)
    for n in (16, 24, 32, 48, 64, 128, 256, 512, 1024):
        subprocess.run(["rsvg-convert", "-w", str(n), "-h", str(n), small if n <= 32 else big,
                        "-o", os.path.join(png, f"why-{n}.png")], check=True)
    subprocess.run(["magick"] + [os.path.join(png, f"why-{n}.png") for n in (16, 32, 48)]
                   + [os.path.join(KIT, "favicon.ico")], check=True)
    tauri = os.path.join(HERE, "..", "..", "gui", "src-tauri", "icons", "icon.png")
    subprocess.run(["cp", os.path.join(png, "why-512.png"), tauri], check=True)
    print("built", KIT)


if __name__ == "__main__":
    main()
