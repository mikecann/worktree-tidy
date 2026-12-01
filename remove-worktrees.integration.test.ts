import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { removeWorktrees } from './remove-worktrees';
import { createTempDir, removeTempDirs, runGit } from './test-helpers';

function createRepoWithWorktrees(names: string[]): { mainPath: string; paths: string[] } {
  const root = createTempDir('worktree-tidy-remove-');
  const mainPath = join(root, 'main');
  runGit({ cwd: root, args: ['init', '--initial-branch=main', mainPath] });
  writeFileSync(join(mainPath, 'tracked.txt'), 'baseline\n');
  runGit({ cwd: mainPath, args: ['add', '.'] });
  runGit({ cwd: mainPath, args: ['commit', '-m', 'initial'] });
  const paths = names.map((name) => {
    const path = join(root, name);
    runGit({ cwd: mainPath, args: ['worktree', 'add', '-b', name, path] });
    return path;
  });
  return { mainPath, paths };
}

afterEach(removeTempDirs);

describe('removeWorktrees integration', () => {
  it('keeps going after one removal fails and reports which ones failed', () => {
    const { mainPath, paths } = createRepoWithWorktrees(['wt-a', 'wt-b', 'wt-c']);
    const [a, b, c] = paths as [string, string, string];
    // Locked after the listing, so git refuses it mid-batch.
    runGit({ cwd: mainPath, args: ['worktree', 'lock', b] });

    const result = removeWorktrees({ cwd: mainPath, targets: paths.map((path) => ({ path, force: false })), stdio: 'ignore' });

    expect(result.removed).toEqual([a, c]);
    expect(result.failed.map((f) => f.path)).toEqual([b]);
    expect(existsSync(a)).toBe(false);
    expect(existsSync(b)).toBe(true);
    expect(existsSync(c)).toBe(false);
  });

  it('forces only the worktrees it was told to, so a clean one that changed is refused', () => {
    const { mainPath, paths } = createRepoWithWorktrees(['wt-dirty', 'wt-clean']);
    const [dirty, clean] = paths as [string, string];
    writeFileSync(join(dirty, 'tracked.txt'), 'confirmed change\n');
    // Changed after the dirty check ran, so nobody was shown it.
    writeFileSync(join(clean, 'tracked.txt'), 'late change\n');

    const result = removeWorktrees({
      cwd: mainPath,
      targets: [{ path: dirty, force: true }, { path: clean, force: false }],
      stdio: 'ignore',
    });

    expect(result.removed).toEqual([dirty]);
    expect(result.failed.map((f) => f.path)).toEqual([clean]);
    expect(existsSync(join(clean, 'tracked.txt'))).toBe(true);
  });

  it('can remove the worktree it is run from without breaking the ones after it', () => {
    const { mainPath, paths } = createRepoWithWorktrees(['wt-here', 'wt-next']);
    const result = removeWorktrees({ cwd: mainPath, targets: paths.map((path) => ({ path, force: false })), stdio: 'ignore' });
    expect(result.removed).toEqual(paths);
    expect(result.failed).toEqual([]);
  });
});
