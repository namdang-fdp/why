import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { useEffect, useState, useRef, Fragment } from "react";
import { Search, X } from "lucide-react";
import { Bug } from "@/components/Bug";
import { call } from "@/bridge/client";
import { home, fuzzy } from "@/lib/helpers";
import { folderIcon } from "@/lib/icons";
import { openPath } from "./actions";
import { useApp } from "@/app/store";
interface Item {
  name: string;
  path: string;
  group?: string;
  dir?: boolean;
  repo?: boolean;
  pos?: number[];
}
export function direction(e: React.KeyboardEvent) {
  if (e.key === "ArrowDown" || (e.ctrlKey && /^[jn]$/.test(e.key))) return 1;
  if (e.key === "ArrowUp" || (e.ctrlKey && /^[kp]$/.test(e.key))) return -1;
  return 0;
}
export function RepoPicker() {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [selected, select] = useState(0);
  const recent = useApp((s) => s.saved.recent),
    light = useApp((s) => s.light);
  const input = useRef<HTMLInputElement>(null);
  const q = query.trim();
  useEffect(() => {
    let active = true;
    async function search(): Promise<Item[]> {
      if (/^[~/]/.test(q))
        return (await call("list_dirs", { prefix: q })).map((d) => ({
          ...d,
          name: home(d.path),
          dir: true,
        }));
      const projects = await call("list_projects").catch(() => []);
      const all = [
        ...recent.map((path) => ({
          path,
          name: path.split("/").pop()!,
          group: "Recent",
        })),
        ...projects
          .filter((p) => !recent.includes(p.path))
          .map((p) => ({ ...p, group: "Projects" })),
      ];
      if (!q) return all;
      return all
        .flatMap((p) => {
          const f = fuzzy(q, p.name + " " + home(p.path));
          return f ? [{ ...p, ...f }] : [];
        })
        .sort((a, b) => b.score - a.score);
    }
    search()
      .then((rows) => {
        if (active) {
          setItems(rows.slice(0, 80));
          select(0);
        }
      })
      .catch((e) => {
        if (active) toast(String(e));
      });
    return () => {
      active = false;
    };
  }, [q, recent]);
  useEffect(() => {
    document.querySelector("#pl .cur")?.scrollIntoView({ block: "nearest" });
  }, [items, selected]);
  function edit(value: string) {
    setQuery(value);
    setItems([]);
    select(0);
    input.current?.focus();
  }
  function pick(item?: Item) {
    if (item?.dir && !item.repo) return edit(item.path + "/");
    const path = item?.path || q;
    if (item || /^[~/]/.test(path))
      openPath(path).catch((e) => toast(String(e)));
  }
  return (
    <div id="start">
      <div className="start-in">
        <Bug px={9} />
        <h1>Pick a repo</h1>
        <div id="pick">
          <div className="pbox">
            <button
              aria-label={query ? "Clear search" : "Search projects"}
              onClick={() => edit("")}
            >
              {query ? <X size={16} /> : <Search size={16} />}
            </button>
            <Input
              ref={input}
              autoFocus
              id="pq"
              autoComplete="off"
              spellCheck={false}
              placeholder="Project or path"
              aria-label="Project or path"
              value={query}
              onChange={(e) => edit(e.target.value)}
              onKeyDown={(e) => {
                const delta = direction(e),
                  item = items[selected];
                if (delta)
                  select(
                    (selected + delta + items.length) %
                      Math.max(1, items.length),
                  );
                else if (e.key === "Enter") pick(item);
                else if (e.key === "Tab" && item?.dir) edit(item.path + "/");
                else return;
                e.preventDefault();
              }}
            />
          </div>
          <div id="pl" className="plist">
            {items.map((item, i) => (
              <Fragment key={item.path}>
                {item.group && items[i - 1]?.group !== item.group && (
                  <div className="sec-h">{item.group}</div>
                )}
                <button
                  className={"lrow" + (i === selected ? " cur" : "")}
                  onClick={() => pick(item)}
                >
                  <img
                    alt=""
                    src={folderIcon(item.name.split("/").pop(), false, light)}
                  />
                  <span className="nm">
                    {[...item.name].map((c, j) =>
                      item.pos?.includes(j) ? <b key={j}>{c}</b> : c,
                    )}
                  </span>
                  <span className="mt">
                    {item.dir ? (item.repo ? "git" : "") : home(item.path)}
                  </span>
                </button>
              </Fragment>
            ))}
            {!items.length && <div className="empty">No match</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
