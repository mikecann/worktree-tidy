import { execFileSync } from 'node:child_process';

export type UnreachableHead = { path: string; head: string };

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', cwd, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

function isDetached(path: string): boolean {
  try {
    git(path, ['symbolic-ref', '-q', 'HEAD']);
    return false;
  } catch {
    return true;
  }
}

/**
 * Detached worktrees whose commit no branch, tag or remote has. Removing the worktree
 * deletes its own reflog, the last thing pointing at that work, so Git can then
 * garbage-collect it.
 */
export function listUnreachableHeads({ cwd, paths }: { cwd: string; paths: string[] }): UnreachableHead[] {
  // Read each worktree's HEAD now, not from the listing: work may have been committed
  // while the earlier prompts were open.
  return paths
    .filter(isDetached)
    .map((path) => ({ path, head: git(path, ['rev-parse', 'HEAD']) }))
    .filter(({ head }) => git(cwd, ['rev-list', '-n', '1', head, '--not', '--branches', '--tags', '--remotes']) !== '');
}
