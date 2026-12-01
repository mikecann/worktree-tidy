import { execFileSync } from 'node:child_process';

import type { ParsedWorktree } from './parse-worktrees';

export type UnreachableHead = { path: string; head: string };

/**
 * Detached worktrees whose commit no branch, tag or remote has. Removing the worktree
 * deletes its own reflog, the last thing pointing at that work, so Git can then
 * garbage-collect it.
 */
export function listUnreachableHeads({
  cwd,
  worktrees,
}: {
  cwd: string;
  worktrees: Pick<ParsedWorktree, 'path' | 'branch' | 'head'>[];
}): UnreachableHead[] {
  return worktrees
    .filter((w) => w.branch === null && w.head)
    .filter(
      (w) =>
        execFileSync('git', ['rev-list', '-n', '1', w.head, '--not', '--branches', '--tags', '--remotes'], {
          encoding: 'utf8',
          cwd,
        }).trim() !== '',
    )
    .map(({ path, head }) => ({ path, head }));
}
