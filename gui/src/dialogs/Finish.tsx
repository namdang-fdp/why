import { useState } from "react";
import { call } from "../bridge/client";
import { Button } from "../components/ui/button";
import { useApp, save, get, toast, closeOverlay } from "../store";
import { drafts, draftKey } from "../review/files";
import { loadThreads } from "../workspace/actions";
export function Finish() {
  const [busy, setBusy] = useState(false);
  const { review, repo } = useApp();
  const pr = review?.pr;
  if (!pr) return null;
  const remarks = drafts().map(({ path, line, side, body }) => ({
    path,
    line,
    side,
    body,
  }));
  return (
    <form
      className="pop fin"
      id="fin"
      aria-label="Finish review"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          e.currentTarget.requestSubmit();
        }
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const data = new FormData(e.currentTarget),
          body = String(data.get("body")).trim(),
          event = String(data.get("v"));
        if (event === "REQUEST_CHANGES" && !body)
          return toast("Say what to change");
        setBusy(true);
        const key = draftKey();
        try {
          await call("finish_pr", {
            repo,
            number: pr.number,
            headOid: pr.headRefOid,
            event,
            body,
            remarks,
          });
          const next = { ...get().saved.drafts };
          delete next[key];
          save({ drafts: next });
          if (get().review === review) {
            closeOverlay();
            loadThreads();
          }
          toast("Review posted");
        } catch (e) {
          setBusy(false);
          toast(String(e));
        }
      }}
    >
      <div className="set-h">
        Finish review{" "}
        <span className="mt">
          #{pr.number}
          {remarks.length ? " · " + remarks.length + " inline" : ""}
        </span>
      </div>
      <div className="verd">
        {Object.entries({
          COMMENT: "Comment",
          APPROVE: "Approve",
          REQUEST_CHANGES: "Request changes",
        }).map(([v, l]) => (
          <label key={v}>
            <input
              type="radio"
              name="v"
              value={v}
              defaultChecked={v === "APPROVE"}
            />
            <span>{l}</span>
          </label>
        ))}
      </div>
      <textarea
        autoFocus
        name="body"
        id="fbody"
        rows={4}
        aria-label="Summary"
        placeholder="Summary"
      />
      <div className="fa">
        <Button variant="secondary" onClick={closeOverlay}>
          Cancel
        </Button>
        <Button disabled={busy} type="submit">
          {busy ? "Posting" : "Submit"}
        </Button>
      </div>
    </form>
  );
}
