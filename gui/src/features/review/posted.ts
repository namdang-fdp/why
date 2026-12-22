// SPDX-License-Identifier: Apache-2.0
//
// What to say once finish_pr returns: "N inline", or "in the body" when GitHub
// refused a remark's line and every remark went in the review body.
export const posted = (how: string) =>
  how === "in the body"
    ? "Review posted, but GitHub refused the inline comments: they are in the review body"
    : "Review posted";
