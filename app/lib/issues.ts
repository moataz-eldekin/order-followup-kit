import type { Issue } from "./types";

/** Issues a rewrite can fix. A sentence citing nothing is removed, not rewritten. */
export function rewritableIssues(issues: Issue[]): Issue[] {
  return issues.filter((i) => !i.noRewrite);
}
