import { spawn } from 'node:child_process';

const intervalMs = Math.max(60_000, Number(process.env.S3_BACKUP_INTERVAL_MS ?? 86_400_000));

function runBackup() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/backup-s3.mjs'], {
      stdio: 'inherit',
      env: process.env,
    });
    child.on('error', (error) => {
      console.error(JSON.stringify({ level: 'error', message: 'backup process failed to start', error: error.message }));
      resolve(false);
    });
    child.on('exit', (code, signal) => {
      if (code !== 0) {
        console.error(JSON.stringify({ level: 'error', message: 'backup exited unsuccessfully', code, signal }));
      }
      resolve(code === 0);
    });
  });
}

async function main() {
  for (;;) {
    const ok = await runBackup();
    console.log(JSON.stringify({ level: 'info', message: 'backup cycle finished', ok, nextRunInMs: intervalMs }));
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

void main();
