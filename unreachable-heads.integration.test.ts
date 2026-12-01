import { afterEach, describe, expect, it } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { createTempDir, removeTempDirs, runGit } from './test-helpers';
import { listUnreachableHeads } from './unreachable-heads';

function createRepo(): { mainPath: string; root: string } {
  const root = createTempDir('worktree-tidy-heads-');
  const mainPath = join(root, 'main');
  runGit({ cwd: root, args: ['init', '--initial-branch=main', mainPath] });
  writeFileSync(join(mainPath, 'tracked.txt'), 'baseline\n');
  runGit({ cwd: mainPath, args: ['add', '.'] });
  runGit({ cwd: mainPath, args: ['commit', '-m', 'initial'] });
  return { mainPath, root };
}

function head(path: string): string {
  return runGit({ cwd: path, args: ['rev-parse', 'HEAD'] }).trim();
}

afterEach(removeTempDirs);

describe('listUnreachableHeads integration', () => {
  it('reports a detached worktree whose commit is on no branch, tag or remote', () => {
    const { mainPath, root } = createRepo();
    const detached = join(root, 'wt-detached');
    runGit({ cwd: mainPath, args: ['worktree', 'add', '--detach', detached] });
    writeFileSync(join(detached, 'tracked.txt'), 'work done here\n');
    runGit({ cwd: detached, args: ['commit', '-am', 'work on a detached HEAD'] });

    const found = listUnreachableHeads({ cwd: mainPath, worktrees: [{ path: detached, branch: null, head: head(detached) }] });
    expect(found).toEqual([{ path: detached, head: head(detached) }]);
  });

  it('ignores detached worktrees at a commit a branch already has, and branch worktrees', () => {
    const { mainPath, root } = createRepo();
    const detached = join(root, 'wt-detached');
    const onBranch = join(root, 'wt-branch');
    runGit({ cwd: mainPath, args: ['worktree', 'add', '--detach', detached] });
    runGit({ cwd: mainPath, args: ['worktree', 'add', '-b', 'feature', onBranch] });
    writeFileSync(join(onBranch, 'tracked.txt'), 'branch work\n');
    runGit({ cwd: onBranch, args: ['commit', '-am', 'work on a branch'] });

    const found = listUnreachableHeads({
      cwd: mainPath,
      worktrees: [
        { path: detached, branch: null, head: head(detached) },
        { path: onBranch, branch: 'refs/heads/feature', head: head(onBranch) },
      ],
    });
    expect(found).toEqual([]);
  });
});
