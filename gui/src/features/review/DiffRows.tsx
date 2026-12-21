import { Textarea } from "@/components/ui/textarea";
import { pairRows } from "./pairRows";
import { Fragment, memo, type ReactNode } from "react";
import type { Line, Note, FileView } from "@/bridge/client";
import { get, update, useApp } from "@/app/store";
import { commentHere, sendComment } from "./actions";
import { viewNotes } from "./files";
const enc = new TextEncoder(),
  dec = new TextDecoder();
function Highlight({ line }: { line: Line }) {
  if (!line.runs?.length) return line.text;
  const bytes = enc.encode(line.text);
  const out: ReactNode[] = [];
  let pos = 0;
  for (const [start, length, kind] of line.runs) {
    if (start > pos) out.push(dec.decode(bytes.subarray(pos, start)));
    pos = start + length;
    out.push(
      <span key={start} className={"k" + kind}>
        {dec.decode(bytes.subarray(start, pos))}
      </span>,
    );
  }
  return (
    <>
      {out}
      {dec.decode(bytes.subarray(pos))}
    </>
  );
}
function Comment({ note: n }: { note: Note }) {
  return (
    <div className="nwrap">
      <div className={n.github ? "note gh" : "note"}>
        {n.thread ? (
          n.thread.map((c, i) => (
            <Fragment key={c.id}>
              <div className="who">
                <b>{c.user}</b>
                <span>
                  {c.created_at?.slice(0, 10)}
                  {n.outdated && !i ? " · outdated" : ""}
                </span>
              </div>
              <p>{c.body}</p>
            </Fragment>
          ))
        ) : (
          <>
            <div className="who">
              <i>●</i>
              <b>you</b>
              <span>
                {n.state} · {n.line}
                {n.removed ? " removed" : ""}
              </span>
            </div>
            <p>{n.body}</p>
          </>
        )}
      </div>
    </div>
  );
}
function Composer() {
  const saving = useApp((s) => s.savingComment);
  return (
    <div className="nwrap">
      <div className="note">
        <Textarea
          id="compose"
          rows={3}
          autoFocus
          readOnly={saving}
          defaultValue={get().draft}
          onChange={(e) => update({ draft: e.target.value })}
          placeholder={get().composerReply ? "Reply" : "Comment"}
          aria-label="Comment"
          onKeyDown={(e) => {
            if (e.key === "Escape") commentHere(false);
            else if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              const text = e.currentTarget.value.trim();
              if (text) sendComment(text);
              else commentHere(false);
            } else return;
            e.preventDefault();
          }}
        />
      </div>
    </div>
  );
}
function hunkHead(v: FileView, k: number) {
  const at = v.hunks[k].at,
    end = v.hunks[k + 1]?.at ?? v.lines.length,
    ls = v.lines.slice(at, end);
  const o = ls.filter((l) => l.kind !== "add"),
    n = ls.filter((l) => l.kind !== "del");
  return `@@ -${o[0]?.old ?? 0},${o.length} +${n[0]?.new ?? 0},${n.length} @@ ${v.hunks[k].section || ""}`;
}
export const DiffRows = memo(function DiffRows({
  view,
  split,
}: {
  view: FileView;
  split: boolean;
}) {
  const composer = useApp((s) => s.composer),
    query = useApp((s) => s.q),
    fresh = useApp((s) => s.fresh);
  useApp((s) => s.saved.drafts);
  useApp((s) => s.threads);
  const heads = new Map(view.hunks.map((h, i) => [h.at, hunkHead(view, i)]));
  const notes = new Map<string, Note[]>();
  for (const note of viewNotes()) {
    const key = note.line ? (note.removed ? "d" : "n") + note.line : "top";
    const group = notes.get(key) ?? [];
    group.push(note);
    notes.set(key, group);
  }
  function cell(index: number, side: number) {
    const line = view.lines[index];
    if (!line) return <div key={side} className="half void" />;
    const hit = query && line.text.toLowerCase().includes(query);
    const isFresh = fresh.path === view.path && fresh.rows.has(index);
    const cls =
      (split ? "half " : "row ") +
      line.kind +
      (hit ? " hit" : "") +
      (isFresh ? " fresh" : "");
    return (
      <div key={side} className={cls} data-i={index}>
        {(!split || side === 0) && <span className="ln">{line.old || ""}</span>}
        {(!split || side === 1) && <span className="ln">{line.new || ""}</span>}
        <span className="sg">
          {line.kind === "add" ? "+" : line.kind === "del" ? "−" : ""}
        </span>
        <span className="tx">
          <Highlight line={line} />
        </span>
      </div>
    );
  }
  return (
    <>
      {notes.get("top")?.map((n) => (
        <Comment key={n.id} note={n} />
      ))}
      {pairRows(view, split).map((pair) => {
        const first = pair.find((i) => i >= 0)!;
        return (
          <Fragment key={first}>
            {heads.has(first) && <div className="hunk">{heads.get(first)}</div>}
            {split ? (
              <div className="row">{pair.map(cell)}</div>
            ) : (
              cell(first, 0)
            )}
            {[...new Set(pair)]
              .filter((i) => i >= 0)
              .map((i) => {
                const l = view.lines[i],
                  key = l.kind === "del" ? "d" + l.old : "n" + l.new;
                return (
                  <Fragment key={i}>
                    {notes.get(key)?.map((n) => (
                      <Comment key={n.id} note={n} />
                    ))}
                    {composer === i && <Composer />}
                  </Fragment>
                );
              })}
          </Fragment>
        );
      })}
    </>
  );
});
