import { Input } from "@/components/ui/input";
import { useEffect, useState, type ReactNode } from "react";
import { closeOverlay } from "@/app/store";
import { direction } from "../workspace/RepoPicker";
import { search, type Result } from "./results";
const modes: Record<string, string> = {
  f: "Files",
  t: "Grep",
  w: "Worktrees",
  p: "Pull requests",
  r: "Projects",
};
export function Palette({ initial }: { initial: string }) {
  const [query, setQuery] = useState(initial),
    [items, setItems] = useState<Result[]>([]),
    [sel, select] = useState(0),
    [preview, setPreview] = useState<ReactNode>(null);
  const prefix = /^([ftwpr])'/.exec(query),
    mode = prefix?.[1] ?? "f";
  const item = items[sel];
  useEffect(() => {
    let active = true;
    const timer = setTimeout(
      () =>
        search(mode, query.slice(prefix ? 2 : 0).trim())
          .catch(() => [])
          .then((list) => {
            if (active) {
              setItems(list);
              select(0);
            }
          }),
      mode === "t" ? 140 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, mode]);
  useEffect(() => {
    let active = true;
    document.querySelector(".tr.sel")?.scrollIntoView({ block: "nearest" });
    setPreview(null);
    const timer = setTimeout(
      () =>
        item
          ?.preview()
          .catch(() => null)
          .then((node) => {
            if (active) setPreview(node);
          }),
      50,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [item]);
  useEffect(
    () =>
      document.querySelector("#tprev .fl")?.scrollIntoView({ block: "center" }),
    [preview],
  );
  function pick(row: Result) {
    closeOverlay();
    row.pick();
  }
  return (
    <div className="tele">
      <div className="tcol">
        <div className="tbox tprompt">
          <span className="tl">{modes[mode]}</span>
          <span className="pi">›</span>
          <Input
            autoFocus
            id="tq"
            autoComplete="off"
            spellCheck={false}
            aria-label="Find"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setItems([]);
            }}
            onKeyDown={(e) => {
              const d = direction(e);
              if (d) {
                select(Math.max(0, Math.min(items.length - 1, sel + d)));
                e.preventDefault();
              } else if (e.key === "Enter" && item) pick(item);
            }}
          />
          <span className="cnt">{item && `${sel + 1}/${items.length}`}</span>
        </div>
        <div className="tbox tresults">
          <span className="tl">Results</span>
          <div className="tlist">
            {items.map((row, i) => (
              <button
                key={i}
                className={i === sel ? "tr sel" : "tr"}
                onClick={() => pick(row)}
              >
                {row.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="tbox tpreview">
        <span className="tl">Preview</span>
        <div className="tprev" id="tprev">
          {preview}
        </div>
      </div>
    </div>
  );
}
