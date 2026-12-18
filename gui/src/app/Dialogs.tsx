import { useRef } from "react";
import { Help } from "@/app/Help";
import { Settings } from "@/features/settings/Settings";
import { Cleanup } from "@/features/workspace/Cleanup";
import { Finish } from "@/features/review/Finish";
import { useApp, closeOverlay } from "@/app/store";
import { Palette } from "@/features/palette/Palette";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
const titles = {
  palette: "Find",
  settings: "Settings",
  keys: "Keys",
  cleanup: "Clean up worktrees",
  finish: "Finish review",
};
export default function Dialogs() {
  const previous = useRef<Element | null>(null);
  const dialog = useApp((s) => s.overlay);
  if (!dialog) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeOverlay();
      }}
    >
      <DialogContent
        onOpenAutoFocus={() => {
          previous.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          if (previous.current instanceof HTMLElement) {
            event.preventDefault();
            previous.current.focus();
          }
        }}
        showCloseButton={dialog.kind !== "palette"}
        aria-describedby={undefined}
      >
        <DialogTitle className="sr-only">{titles[dialog.kind]}</DialogTitle>
        {dialog.kind === "palette" && <Palette initial={dialog.initial} />}
        {dialog.kind === "keys" && <Help />}
        {dialog.kind === "settings" && <Settings />}
        {dialog.kind === "cleanup" && <Cleanup only={dialog.only} />}
        {dialog.kind === "finish" && <Finish />}
      </DialogContent>
    </Dialog>
  );
}
