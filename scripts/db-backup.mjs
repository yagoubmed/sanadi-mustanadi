#!/usr/bin/env node
/**
 * One-shot PostgreSQL database backup using pg_dump.
 * Outputs a compressed SQL dump to ./backups/ or a custom path.
 *
 * Usage:
 *   DATABASE_URL="postgresql://..." node scripts/db-backup.mjs
 *   DATABASE_URL="..." OUTPUT_DIR="./backups" FILENAME="sanadi-2026-12-14.sql.gz" node scripts/db-backup.mjs
 */

import { execSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error('FATAL: DATABASE_URL environment variable is required');
  process.exit(1);
}

const OUTPUT_DIR = process.env.OUTPUT_DIR || './backups';
const FILENAME = process.env.FILENAME || `sanadi-${new Date().toISOString().slice(0, 10)}.sql.gz`;

mkdirSync(OUTPUT_DIR, { recursive: true });
const outputPath = join(OUTPUT_DIR, FILENAME);

const pgDumpCommand = `pg_dump "${DATABASE_URL}" --no-owner --no-acl --verbose | gzip > "${outputPath}"`;

console.log(`Starting database backup to ${outputPath}...`);
try {
  execSync(pgDumpCommand, { stdio: 'inherit' });
  const size = existsSync(outputPath) ? `( ${(execSync(`stat -c%s "${outputPath}"`).toString().trim() / 1024 / 1024).toFixed(2)} MB )` : '';
  console.log(`Backup completed successfully: ${outputPath} ${size}`);
} catch (error) {
  console.error('Backup failed:', error.message);
  process.exit(1);
}
