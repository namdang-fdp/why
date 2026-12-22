import { toast } from "sonner";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useState } from "react";
import { call } from "@/bridge/client";
import { Button } from "@/components/ui/button";
import { useApp, save, get, closeOverlay } from "@/app/store";
import { drafts, draftKey } from "./files";
import { loadThreads } from "../workspace/actions";
import { posted } from "./posted";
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
          const how = await call("finish_pr", {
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
          toast(posted(how));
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
      <RadioGroup
        className="verd"
        name="v"
        defaultValue="APPROVE"
        aria-label="Review decision"
      >
        {Object.entries({
          COMMENT: "Comment",
          APPROVE: "Approve",
          REQUEST_CHANGES: "Request changes",
        }).map(([v, l]) => (
          <label key={v} htmlFor={v}>
            <RadioGroupItem value={v} id={v} />
            <span>{l}</span>
          </label>
        ))}
      </RadioGroup>
      <Textarea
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
