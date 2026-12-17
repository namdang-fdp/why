import { Help } from "./Help";
import { Settings } from "./Settings";
import { Cleanup } from "./Cleanup";
import { Finish } from "./Finish";
import { useApp, closeOverlay } from "../store";
import { Palette } from "./Palette";
export function Dialogs() {
  const dialog = useApp((s) => s.overlay);
  return (
    <div id="overlay">
      {dialog && (
        <div
          className="scrim"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeOverlay();
          }}
        >
          {dialog.kind === "palette" && <Palette initial={dialog.initial} />}
          {dialog.kind === "keys" && <Help />}
          {dialog.kind === "settings" && <Settings />}
          {dialog.kind === "cleanup" && <Cleanup only={dialog.only} />}
          {dialog.kind === "finish" && <Finish />}
        </div>
      )}
    </div>
  );
}
