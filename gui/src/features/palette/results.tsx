import { type ReactNode } from "react";
import { call } from "@/bridge/client";
import { get } from "@/app/store";
import { openFile } from "../review/files";
import { openPath, openPr, selectWorktree } from "../workspace/actions";
import { fileIcon, folderIcon } from "@/lib/icons";
import { fuzzy, home } from "@/lib/helpers";
export interface Result {
  label: ReactNode;
  pick: () => void;
  preview: () => Promise<ReactNode>;
}
function ranked<T>(items: T[], name: (item: T) => string, q: string) {
  return items
    .flatMap((item) => {
      const match = fuzzy(q, name(item));
      return match ? [{ item, ...match }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 200);
}
function highlight(text: string, pos: number[], offset = 0) {
  return [...text].map((c, i) =>
    pos.includes(i + offset) ? <b key={i}>{c}</b> : c,
  );
}
function facts(
  title: string,
  values: Record<string, string | number | null | undefined> = {},
) {
  return async () => (
    <>
      <div className="ph">
        <span>{title}</span>
      </div>
      {Object.entries(values).map(([key, value]) => (
        <div key={key} className="fact">
          <span>{key}</span>
          <b>{value ?? "-"}</b>
        </div>
      ))}
    </>
  );
}
export async function search(mode: string, q: string): Promise<Result[]> {
  const { saved, light, worktrees, prs, review, stale, allFiles, files } =
    get();
  if (mode === "r") {
    const projects = await call("list_projects").catch(() => []);
    const recent = saved.recent.map((path) => ({
      path,
      name: path.split("/").pop()!,
    }));
    return ranked(
      [...recent, ...projects.filter((p) => !saved.recent.includes(p.path))],
      (p) => p.name + " " + home(p.path),
      q,
    ).map(({ item: p, pos }) => ({
      label: (
        <>
          <img alt="" src={folderIcon(p.name, false, light)} />
          <span className="rn">{highlight(p.name, pos)}</span>
          <span className="gp">
            <i>{home(p.path)}</i>
          </span>
        </>
      ),
      pick: () => openPath(p.path),
      preview: facts(home(p.path)),
    }));
  }
  if (!review) return [];
  if (mode === "w")
    return ranked(
      worktrees.filter((t) => t.available),
      (t) => (t.branch || t.path) + " " + t.path.split("/").pop(),
      q,
    ).map(({ item: t, pos }) => {
      const pr = prs.find((p) => p.headRefName === t.branch);
      return {
        label: (
          <>
            <span className="mk">{t.path === review.key ? "▸" : ""}</span>
            <span className="rn">
              {highlight(t.branch || t.path.split("/").pop()!, pos)}
            </span>
            {pr && <span className="gp">#{pr.number}</span>}
            <span className="gp">
              {stale.get(t.path) ||
                (t.ahead ? "+" + t.ahead : "") +
                  (t.dirty ? " ~" + t.dirty : "")}
            </span>
          </>
        ),
        pick: () => selectWorktree(t.path),
        preview: facts(home(t.path), {
          branch: t.branch || "detached",
          head: t.head,
          ahead: t.ahead,
          dirty: t.dirty,
          state: stale.get(t.path),
        }),
      };
    });
  if (mode === "p")
    return ranked(prs, (p) => "#" + p.number + " " + p.title, q).map(
      ({ item: p, pos }) => ({
        label: (
          <>
            <span className="gp">#{p.number}</span>
            <span className="rn sans">
              {highlight(p.title, pos, String(p.number).length + 2)}
            </span>
          </>
        ),
        pick: () => openPr(p),
        preview: facts("#" + p.number, {
          title: p.title,
          branch: p.headRefName,
          author: p.author?.login,
          review: p.reviewDecision || "none",
        }),
      }),
    );
  const preview =
    (path: string, line = 1) =>
    async () => {
      if (review.pr)
        return <div className="empty">Open the file to read its diff.</div>;
      const text = await call("read_file", { worktree: review.cwd, path });
      const start = Math.max(0, line - 61);
      return (
        <>
          <div className="ph">{path}</div>
          <div className="pl">
            {text
              .split("\n")
              .slice(start, start + 260)
              .map((s, i) => (
                <div key={i} className={start + i + 1 === line ? "fl" : ""}>
                  <span className="ln">{start + i + 1}</span>
                  <span className="tx">{s || " "}</span>
                </div>
              ))}
          </div>
        </>
      );
    };
  if (mode === "t") {
    if (review.pr || !q) return [];
    const hits = await call("grep", { worktree: review.cwd, query: q });
    return hits.slice(0, 200).map((h) => {
      const at = (
        q === q.toLowerCase() ? h.text.toLowerCase() : h.text
      ).indexOf(q);
      return {
        label: (
          <>
            <span className="gp">
              {h.path.split("/").pop()}
              <i>:{h.line}</i>
            </span>
            <span className="gt">
              {at < 0 ? (
                h.text
              ) : (
                <>
                  {h.text.slice(0, at)}
                  <b>{h.text.slice(at, at + q.length)}</b>
                  {h.text.slice(at + q.length)}
                </>
              )}
            </span>
          </>
        ),
        preview: preview(h.path, h.line),
        pick: () => openFile(h.path, h.line, true),
      };
    });
  }
  const changed = new Set(files.map((f) => f.path));
  const paths = [...new Set([...(review.pr ? [] : allFiles), ...changed])];
  if (!q)
    paths.sort(
      (a, b) =>
        Number(changed.has(b)) - Number(changed.has(a)) || a.localeCompare(b),
    );
  return ranked(paths, (p) => p, q).map(({ item: path, pos }) => {
    const i = path.lastIndexOf("/") + 1;
    return {
      label: (
        <>
          <img alt="" src={fileIcon(path.slice(i), light)} />
          <span className="rn">
            <span className="dim">{highlight(path.slice(0, i), pos)}</span>
            {highlight(path.slice(i), pos, i)}
          </span>
          {changed.has(path) && <span className="chg" />}
        </>
      ),
      pick: () => openFile(path, undefined, true),
      preview: preview(path),
    };
  });
}
