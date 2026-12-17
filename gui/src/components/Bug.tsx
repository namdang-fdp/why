// The bug. Pixel art, drawn from a grid so it needs no file: a: antenna, b: body,
// s: spot, e: eye, l: leg. Colours come from the theme, so it works in both.
const GRID = [
  "..a.......a..",
  "...a.....a...",
  "...bbbbbbb...",
  "..bbbbbbbbb..",
  "l.bebbbbbeb.l",
  "l.bbbsbbbbb.l",
  "l.bbsbbbsbb.l",
  ".l.bbbbbbb.l.",
  "...l.....l...",
];

export function Bug({ px }: { px: number }) {
  const colors: Record<string, string> = {
    a: "ma",
    b: "mb",
    s: "ms",
    e: "me",
    l: "ml",
  };
  return (
    <svg
      className="bug"
      width={13 * px}
      height={9 * px}
      viewBox="0 0 13 9"
      shapeRendering="crispEdges"
      role="img"
      aria-label="WHY bug"
    >
      {GRID.map((row, y) =>
        [...row].map((c, x) =>
          c === "." ? null : (
            <rect
              key={x}
              className={colors[c]}
              x={x}
              y={y}
              width={1.02}
              height={1.02}
            />
          ),
        ),
      )}
    </svg>
  );
}
