import { get, update, save } from "@/app/store";
export function setLayout(layout: string) {
  update({ set: { ...get().set, layout } });
  save();
}
export const openSettings = () => update({ overlay: { kind: "settings" } });
