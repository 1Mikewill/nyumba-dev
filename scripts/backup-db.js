#!/usr/bin/env node
// Scheduled, off-disk-location backup of the real dev database (DATABASE_URL
// -- never TEST_DATABASE_URL, which tests truncate/rebuild every run and
// holds nothing worth keeping). Born from a real incident: an unclean
// shutdown put this project's dev Postgres through a 2.5-hour crash recovery
// with no existing backup to fall back to (WI-33). Meant to be run both
// manually and on a schedule (see --install-task below).
//
// Usage:
//   node scripts/backup-db.js              take a backup now
//   node scripts/backup-db.js --install-task   register a daily Windows
//                                               Scheduled Task that runs this
//                                               (asks for confirmation first)

import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import 'dotenv/config';

class BackupError extends Error {}

const BACKUP_DIR = join(homedir(), 'omari-db-backups');
const KEEP_LAST = 14; // ~2 weeks of daily backups

function findPgDump() {
  try {
    execFileSync('pg_dump', ['--version'], { stdio: 'ignore' });
    return 'pg_dump';
  } catch {
    // Not on PATH (common for a Scheduled Task's minimal environment) --
    // fall back to scanning the standard Windows install location.
  }
  const base = 'C:\\Program Files\\PostgreSQL';
  if (existsSync(base)) {
    const versions = readdirSync(base).filter(v => /^\d+$/.test(v)).sort((a, b) => Number(b) - Number(a));
    for (const v of versions) {
      const candidate = join(base, v, 'bin', 'pg_dump.exe');
      if (existsSync(candidate)) return candidate;
    }
  }
  throw new BackupError('Could not find pg_dump -- not on PATH and no C:\\Program Files\\PostgreSQL\\<version>\\bin\\pg_dump.exe found.');
}

function pruneOldBackups() {
  const files = readdirSync(BACKUP_DIR)
    .filter(f => f.startsWith('nyumba-backup-') && f.endsWith('.dump'))
    .map(f => ({ name: f, mtime: statSync(join(BACKUP_DIR, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  for (const f of files.slice(KEEP_LAST)) {
    unlinkSync(join(BACKUP_DIR, f.name));
    console.log(`[backup-db] pruned old backup: ${f.name}`);
  }
}

function timestamp() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

async function runBackup() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new BackupError('DATABASE_URL is not set in this shell/environment -- nothing to back up.');

  if (!existsSync(BACKUP_DIR)) mkdirSync(BACKUP_DIR, { recursive: true });
  const pgDump = findPgDump();
  const outFile = join(BACKUP_DIR, `nyumba-backup-${timestamp()}.dump`);

  await new Promise((resolve, reject) => {
    execFile(pgDump, [dbUrl, '-Fc', '-f', outFile], (err, _stdout, stderr) => {
      if (err) reject(new BackupError(`pg_dump failed: ${stderr || err.message}`));
      else resolve();
    });
  });

  const size = statSync(outFile).size;
  if (size < 1000) {
    // Same lesson as tonight's manual backup: a tiny file means an empty
    // or failed dump, not a real backup -- fail loudly instead of silently
    // "succeeding" with nothing useful in it.
    throw new BackupError(`Backup file is suspiciously small (${size} bytes) -- treating as a failed backup. Left in place for inspection: ${outFile}`);
  }

  console.log(`[backup-db] wrote ${outFile} (${(size / 1024).toFixed(1)} KB)`);
  pruneOldBackups();
}

runBackup().catch((err) => {
  console.error(err instanceof BackupError ? `[backup-db] ${err.message}` : `[backup-db] unexpected error: ${err.message}`);
  process.exitCode = 1;
});
