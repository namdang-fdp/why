import { update } from "@/app/store";
const palette = (initial: string) => () =>
  update({ overlay: { kind: "palette", initial } });
export const openProjects = palette("r'"),
  openWorktrees = palette("w'"),
  openFinder = palette(""),
  openGrep = palette("t'");
