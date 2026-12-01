#!/usr/bin/env bun
// Interactive git worktree manager (macOS + Windows).
//
// Usage:
//   worktree-tidy              # run from any directory inside the repo
//   worktree-tidy --force      # pass --force to git worktree remove

import { checkbox, confirm, select } from '@inquirer/prompts';
import { execFileSync } from 'node:child_process';

import { listDirtyWorktrees } from './dirty-worktrees';
import { printable } from './display';
import { listIgnoredEnvFiles } from './ignored-env-files';
import { removeWorktrees } from './remove-worktrees';
import { listUnreachableHeads } from './unreachable-heads';
import { loadWorktreeRows, type WorktreeRow } from './worktree-rows';

function exhaustiveCheck(param: never): never {
  throw new Error(`Exhaustive check failed: ${String(param)}`);
}

function readArgForce(argv: string[]): boolean {
  return argv.includes('--force') || argv.includes('-f');
}

function gitTopLevel(cwd: string): string {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
    cwd,
  }).trim();
}

function gitCommonDir(cwd: string): string {
  return execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    encoding: 'utf8',
    cwd,
  }).trim();
}

function formatBranch(row: Pick<WorktreeRow, 'branch' | 'head'>): string {
  const { branch, head } = row;
  if (!branch) return head ? `detached at ${head.slice(0, 7)}` : 'detached';
  if (branch.startsWith('refs/heads/')) return branch.slice('refs/heads/'.length);
  return branch;
}

function pruneWorktrees(cwd: string): void {
  execFileSync('git', ['worktree', 'prune', '--verbose'], { stdio: 'inherit', cwd });
}

type Action = 'selected' | 'all' | 'prune' | 'exit';

const USAGE = `Usage: worktree-tidy [--force | -f]
Pick linked worktrees of the repo you're in to remove. It asks before deleting anything.
--force passes --force to git worktree remove (it still asks).`;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  // Agents try --help first; it used to start the picker and wait for keys.
  if (args.includes('--help') || args.includes('-h')) {
    console.log(USAGE);
    return;
  }
  const force = readArgForce(args);
  const cwd = process.cwd();

  let topLevel: string;
  try {
    topLevel = gitTopLevel(cwd);
  } catch {
    console.error('Not a git repository (run this from inside a checkout).');
    process.exitCode = 1;
    return;
  }

  const commonDir = gitCommonDir(topLevel);
  const rows = loadWorktreeRows({ cwd: topLevel });
  // Removals run from the primary checkout, since the current one may be in the batch.
  const primaryPath = rows.find((r) => r.kind === 'primary')?.path ?? topLevel;
  const here = (path: string) => (path === topLevel ? ' (you are here)' : '');

  console.log(`Common git dir: ${printable(commonDir)}`);
  console.log(`Current checkout: ${printable(topLevel)}\n`);
  console.log('Worktrees:');
  for (const row of rows) {
    console.log(`  [${row.kind}] ${printable(row.path)}${here(row.path)}`);
    console.log(`          ${printable(formatBranch(row))}`);
    if (row.prunable) console.log(`          ${printable(row.prunable)}`);
    if (row.locked) {
      console.log(`          locked: ${printable(row.locked)}. Run \`git worktree unlock\` on it to make it removable.`);
    }
  }
  console.log('');

  const linked = rows.filter((r) => r.kind === 'linked');
  const prunable = rows.filter((r) => r.kind === 'prunable');
  if (linked.length === 0 && prunable.length === 0) {
    console.log('No linked worktrees to remove.');
    return;
  }

  const choices: { name: string; value: Action }[] = [];
  if (linked.length > 0) {
    choices.push(
      { name: 'Remove selected linked worktrees', value: 'selected' },
      { name: `Remove all linked worktrees (${linked.length})`, value: 'all' },
    );
  }
  if (prunable.length > 0) {
    choices.push({
      name: `Prune stale worktree records (${prunable.length})`,
      value: 'prune',
    });
  }
  choices.push({ name: 'Exit', value: 'exit' });

  const action = await select<Action>({ message: 'What do you want to do?', choices });

  if (action === 'exit') return;

  if (action === 'prune') {
    console.log('Git will forget these worktrees. Prune never deletes folders:');
    for (const row of prunable) console.log(`  ${printable(row.path)} (${printable(formatBranch(row))})`);
    if (prunable.some((r) => !r.branch)) {
      console.log(
        '\nA detached worktree\'s commit may not be on any branch, and Git can garbage-collect it after pruning.' +
          '\nTo keep one, run `git branch <name> <commit>` first.',
      );
    }
    console.log('');

    const okPrune = await confirm({
      message: `Prune ${prunable.length} stale worktree record(s)?`,
      default: false,
    });

    if (!okPrune) {
      console.log('Cancelled.');
      return;
    }

    pruneWorktrees(topLevel);
    console.log('Done.');
    return;
  }

  let targets: string[] = [];
  if (action === 'all') targets = linked.map((r) => r.path);
  else if (action === 'selected') {
    const picked = await checkbox({
      message: 'Choose worktrees to remove',
      choices: linked.map((r) => ({
        name: `${printable(r.path)} (${printable(formatBranch(r))})${here(r.path)}`,
        value: r.path,
      })),
      required: true,
    });
    targets = picked;
  } else exhaustiveCheck(action);

  if (targets.length === 0) {
    console.log('Nothing selected.');
    return;
  }

  const dirtyWorktrees = listDirtyWorktrees({ paths: targets });
  if (dirtyWorktrees.length > 0) {
    console.log('These worktrees have local changes that would be deleted:');
    for (const worktree of dirtyWorktrees) {
      console.log(`\n${printable(worktree.path)}`);
      for (const change of worktree.changes) console.log(`  ${printable(change)}`);
    }
    console.log('');

    const acceptDirtyDelete = await confirm({
      message: `Delete the changes shown above and force-remove ${dirtyWorktrees.length} dirty worktree(s)?`,
      default: false,
    });

    if (!acceptDirtyDelete) {
      console.log('Cancelled.');
      return;
    }
  }

  const envWorktrees = listIgnoredEnvFiles({ paths: targets });
  if (envWorktrees.length > 0) {
    console.log('These worktrees have ignored env files that git deletes along with the worktree:');
    for (const worktree of envWorktrees) {
      console.log(`\n${printable(worktree.path)}`);
      for (const file of worktree.files) console.log(`  ${printable(file)}`);
    }
    console.log('');

    const acceptEnvDelete = await confirm({
      message: `Delete the env files shown above with ${envWorktrees.length} worktree(s)? Copy out anything you need first.`,
      default: false,
    });

    if (!acceptEnvDelete) {
      console.log('Cancelled.');
      return;
    }
  }

  const unreachable = listUnreachableHeads({ cwd: primaryPath, paths: targets });
  if (unreachable.length > 0) {
    console.log('These detached worktrees have commits that no branch, tag or remote has:');
    for (const worktree of unreachable) {
      console.log(`  ${printable(worktree.path)} at ${worktree.head.slice(0, 7)}`);
    }
    console.log('\nRemoving them deletes the last reference to that work, and Git can garbage-collect it.');
    console.log('To keep one, run `git branch <name> <commit>` first.\n');

    const acceptUnreachable = await confirm({
      message: `Remove ${unreachable.length} worktree(s) whose commits are on no branch?`,
      default: false,
    });

    if (!acceptUnreachable) {
      console.log('Cancelled.');
      return;
    }
  }

  // Only the worktrees confirmed as dirty above get --force (or all, with -f), so a
  // clean one that changes while the prompts are open is refused by git, not wiped.
  const dirtyPaths = new Set(dirtyWorktrees.map((w) => w.path));
  const removals = targets.map((path) => ({ path, force: force || dirtyPaths.has(path) }));
  const ok = await confirm({
    message: `Remove ${targets.length} worktree(s)?\n${removals
      .map((r) => `${printable(r.path)}${r.force ? ' (--force)' : ''}`)
      .join('\n')}`,
    default: false,
  });

  if (!ok) {
    console.log('Cancelled.');
    return;
  }

  // Leave the folder being removed, so this process doesn't hold it open (Windows refuses then).
  process.chdir(primaryPath);
  const result = removeWorktrees({ cwd: primaryPath, targets: removals });
  if (result.failed.length > 0) {
    console.error(`\nRemoved ${result.removed.length}. These failed:`);
    for (const failure of result.failed) {
      console.error(`  ${printable(failure.path)}: ${printable(failure.error.split('\n')[0] ?? '')}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log('Done.');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
