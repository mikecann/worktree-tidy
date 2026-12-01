import { execFileSync, type StdioOptions } from 'node:child_process';

export type RemovalTarget = { path: string; force: boolean };

export type RemovalResult = {
  removed: string[];
  failed: { path: string; error: string }[];
};

/**
 * Removes each worktree on its own, so one git refusal (locked, changed since it was
 * checked) doesn't stop the rest, and only the worktrees the user confirmed as dirty
 * get --force. Run it from the primary checkout: a linked worktree in the batch may be
 * the folder the command was started in.
 */
export function removeWorktrees({
  cwd,
  targets,
  stdio = 'inherit',
}: {
  cwd: string;
  targets: RemovalTarget[];
  stdio?: StdioOptions;
}): RemovalResult {
  const result: RemovalResult = { removed: [], failed: [] };
  for (const { path, force } of targets) {
    const args = ['worktree', 'remove', path];
    if (force) args.push('--force');
    try {
      execFileSync('git', args, { stdio, cwd });
      result.removed.push(path);
    } catch (err) {
      // Killed by a signal (Ctrl-C): stop the batch rather than carry on removing.
      if ((err as { signal?: string | null }).signal) throw err;
      result.failed.push({ path, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return result;
}
