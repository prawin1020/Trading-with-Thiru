import { readFileSync, rmSync, writeFileSync } from 'node:fs';

/**
 * Lets only one sync run at a time, so that two never fetch the same thing.
 * A killed job leaves its lock file behind, which the next one recognises by
 * the process being gone.
 */
export function acquireLock(path: string): () => void {
  for (;;) {
    try {
      writeFileSync(path, String(process.pid), { flag: 'wx' });
      return () => rmSync(path, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const pid = Number(readFileSync(path, 'utf8'));
    if (isRunning(pid)) throw new Error(`Another sync is running (process ${pid}). If you are sure it is not, delete ${path}`);
    rmSync(path, { force: true });
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0); // Sends nothing, only asks.
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
