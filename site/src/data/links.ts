import { release } from "./release";

// Every outbound link on the page, derived from the repo URL in release.ts.
// `pnpm check:links` requests each of them.
const blob = `${release.repo}/blob/main`;

export const links = {
  repo: release.repo,
  changelog: `${blob}/CHANGELOG.md`,
  security: `${blob}/SECURITY.md`,
  license: `${blob}/LICENSE`,
  notice: `${blob}/NOTICE`,
  readme: `${blob}/README.md`,
  wire: `${release.repo}/tree/main/internal/wire`,
  issues: `${release.repo}/issues`,
  upstream: release.upstream,
} as const;
