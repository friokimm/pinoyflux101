'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const DEBOUNCE_MS = Number(process.env.GIT_SYNC_DEBOUNCE_MS || 8000);
const ONCE = process.argv.includes('--once');

const IGNORED_SEGMENTS = new Set([
  '.git',
  'node_modules',
  'data',
  'backups',
  'logs',
  '.vscode',
]);

function isIgnoredRelativePath(relPath) {
  if (!relPath) return true;
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/');
  if (parts.some((p) => IGNORED_SEGMENTS.has(p))) return true;
  const base = parts[parts.length - 1];
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) return true;
  if (/\.(sqlite|sqlite-wal|sqlite-shm|db|log|tmp)$/i.test(base)) return true;
  return false;
}

function runGit(args) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd: ROOT_DIR, windowsHide: true, maxBuffer: 10 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          error.stdout = stdout;
          error.stderr = stderr;
          return reject(error);
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      },
    );
  });
}

async function getCurrentBranch() {
  const { stdout } = await runGit(['rev-parse', '--abbrev-ref', 'HEAD']);
  return stdout.trim() || 'main';
}

function buildCommitMessage(statusLines) {
  const files = statusLines
    .map((line) => line.slice(3).trim().replace(/^"|"$/g, ''))
    .filter(Boolean);
  if (files.length === 0) return 'Auto-sync updates';
  if (files.length <= 3) return `Auto-sync: ${files.join(', ')}`;
  return `Auto-sync: ${files.slice(0, 2).join(', ')} and ${files.length - 2} more files`;
}

let syncing = false;
let rerunRequested = false;
let debounceTimer = null;

async function syncOnce() {
  if (syncing) {
    rerunRequested = true;
    return;
  }
  syncing = true;
  try {
    const statusBefore = await runGit(['status', '--porcelain']);
    const lines = statusBefore.stdout
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean);

    if (lines.length === 0) {
      if (ONCE) console.log('[git-sync] Already up to date (no local changes).');
      return;
    }

    const branch = await getCurrentBranch();
    await runGit(['add', '-A']);

    const staged = await runGit(['status', '--porcelain']);
    const stagedLines = staged.stdout
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean);

    if (stagedLines.length === 0) {
      return;
    }

    const message = buildCommitMessage(stagedLines);
    console.log(`[git-sync] Committing: ${message}`);
    await runGit(['commit', '-m', message]);

    try {
      await runGit(['push', 'origin', branch]);
      console.log(`[git-sync] Pushed to origin/${branch} at ${new Date().toLocaleTimeString()}`);
    } catch (pushErr) {
      const errText = `${pushErr.stderr || ''}\n${pushErr.stdout || ''}`;
      if (/rejected|non-fast-forward|fetch first/i.test(errText)) {
        console.log('[git-sync] Remote has newer commits; rebasing before pushing...');
        try {
          await runGit(['pull', '--rebase', 'origin', branch]);
          await runGit(['push', 'origin', branch]);
          console.log(`[git-sync] Rebased and pushed to origin/${branch}.`);
        } catch (rebaseErr) {
          await runGit(['rebase', '--abort']).catch(() => {});
          console.error(
            '[git-sync] Push failed due to a conflict with GitHub. Resolve manually with `git pull`.',
            rebaseErr.stderr || rebaseErr.message,
          );
        }
      } else {
        console.error('[git-sync] Push failed:', errText.trim() || pushErr.message);
      }
    }
  } catch (err) {
    console.error('[git-sync] Error:', (err.stderr || err.message || '').trim());
  } finally {
    syncing = false;
    if (rerunRequested) {
      rerunRequested = false;
      scheduleSync();
    }
  }
}

function scheduleSync(changedFile) {
  if (debounceTimer) clearTimeout(debounceTimer);
  if (changedFile) {
    console.log(`[git-sync] Change detected (${changedFile}); syncing in ${Math.round(DEBOUNCE_MS / 1000)}s...`);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    syncOnce();
  }, DEBOUNCE_MS);
}

async function main() {
  if (ONCE) {
    await syncOnce();
    return;
  }

  const branch = await getCurrentBranch();
  console.log(`[git-sync] Watching ${ROOT_DIR} -> origin/${branch} (debounce ${Math.round(DEBOUNCE_MS / 1000)}s)`);
  console.log('[git-sync] Save any tracked file to automatically commit and push to GitHub. Press Ctrl+C to stop.');

  // Run an initial check in case changes were already made before starting the watcher
  await syncOnce();

  const watcher = fs.watch(ROOT_DIR, { recursive: true }, (_eventType, filename) => {
    if (!filename) return;
    if (isIgnoredRelativePath(filename)) return;
    scheduleSync(filename.replace(/\\/g, '/'));
  });

  watcher.on('error', (err) => {
    console.error('[git-sync] Watcher error:', err.message);
  });

  const shutdown = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    watcher.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[git-sync] Fatal error:', err.message);
  process.exit(1);
});
