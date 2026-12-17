import { update } from "./store";
export const openFinish = () => update({ overlay: { kind: "finish" } });
export const openHelp = () => update({ overlay: { kind: "keys" } });
export const openCleanup = (only?: string) =>
  update({ overlay: { kind: "cleanup", only } });
