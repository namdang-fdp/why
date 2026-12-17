import { Skeleton } from "@/components/ui/skeleton";
import { useShallow } from "zustand/react/shallow";
import { useEffect, useMemo } from "react";
import { useApp, save, update } from "@/app/store";
import { openFile, isViewed, commentCount } from "../review/files";
import { fileIcon, folderIcon } from "@/lib/icons";
import { Segment } from "@/components/Controls";
import { buildTree, toggleDir } from "./tree";
import { setFocus } from "./panes";
const letters: Record<string, string> = {
  added: "A",
  deleted: "D",
  renamed: "R",
  modified: "M",
  binary: "B",
};
export function FileTree() {
  const {
    files,
    allFiles,
    review,
    open,
    treeMode,
    loading,
    focus,
    tcur,
    curPath,
    light,
    risk,
    fresh,
  } = useApp(
    useShallow(
      ({
        files,
        allFiles,
        review,
        open,
        treeMode,
        loading,
        focus,
        tcur,
        curPath,
        light,
        risk,
        fresh,
        threads,
        saved,
      }) => ({
        files,
        allFiles,
        review,
        open,
        treeMode,
        loading,
        focus,
        tcur,
        curPath,
        light,
        risk,
        fresh,
        threads,
        saved,
      }),
    ),
  );
  const rows = useMemo(
    () => buildTree(),
    [files, allFiles, review, open, treeMode],
  );
  useEffect(() => {
    if (focus === "tree")
      document
        .querySelector("#rows .cur")
        ?.scrollIntoView({ block: "nearest" });
  }, [focus, tcur, rows]);
  const count = (status: string) =>
    files.filter((f) => f.status === status).length;
  const added = count("added"),
    removed = count("deleted"),
    renamed = count("renamed");
  return (
    <aside id="tree" aria-label="File tree">
      <div className="pane-in">
        <div className="tree-h">
          <span className="t">Files</span>
          {!review?.pr && (
            <Segment
              id="treeseg"
              label="Files"
              value={treeMode}
              options={{ changed: "Changed", all: "All" }}
              onChange={(treeMode) => {
                update({ treeMode });
                save();
              }}
            />
          )}
        </div>
        <div className="sum" id="sum">
          {!!files.length && (
            <>
              <span style={{ color: "var(--add)" }}>+{added}</span>
              <span style={{ color: "var(--warn)" }}>{renamed} moved</span>
              <span style={{ color: "var(--del)" }}>−{removed}</span>
              <span>{files.length - added - removed - renamed} edited</span>
              <span>
                {files.filter(isViewed).length}/{files.length} viewed
              </span>
            </>
          )}
        </div>
        <div id="rows" role="tree">
          {loading && !files.length ? (
            <Skeleton className="skel" />
          ) : (
            rows.map((r, i) => {
              const viewed = r.c && isViewed(r.c),
                selected = r.path === curPath,
                cc = commentCount(r.c),
                letter = r.c ? letters[r.c.status] : "";
              const cls = `trow${focus === "tree" && i === tcur ? " cur" : ""}${viewed ? " viewed" : ""}${selected ? " sel" : ""}`;
              return (
                <button
                  key={r.path}
                  role="treeitem"
                  aria-selected={selected}
                  aria-expanded={r.dir ? r.open : undefined}
                  className={cls}
                  data-tk={r.path}
                  style={{ paddingLeft: 6 + r.depth * 12, width: "100%" }}
                  onClick={() => {
                    if (r.dir) return toggleDir(r.path);
                    openFile(r.path);
                    setFocus("diff");
                  }}
                >
                  <span className={r.open ? "ch open" : "ch"}>
                    {r.dir ? "▸" : ""}
                  </span>
                  <img
                    alt=""
                    src={
                      r.dir
                        ? folderIcon(r.label.split("/").pop(), r.open, light)
                        : fileIcon(r.label, light)
                    }
                  />
                  <span
                    className={
                      "nm " + (r.dir ? (r.fresh ? "A" : "") : letter || "plain")
                    }
                  >
                    {r.label}
                  </span>
                  {r.hot && !r.fresh && <span className="dot" />}
                  {risk.has(r.path) && <span className="rk">⚠</span>}
                  {!!fresh.files[r.path] && (
                    <span className="fr">{fresh.files[r.path]}</span>
                  )}
                  {!!cc && <span className="cn">●{cc}</span>}
                  {viewed && <span className="vw">✓</span>}
                  {!r.dir && <span className={"st " + letter}>{letter}</span>}
                </button>
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
}
