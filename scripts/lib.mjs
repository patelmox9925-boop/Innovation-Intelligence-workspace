// Shared helpers for the dev scripts. Cross-platform (Windows / macOS / Linux).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const isWin = process.platform === 'win32';

/** Path to the python inside ai-service/.venv, or null if the venv does not exist yet. */
export function venvPython() {
  const p = isWin
    ? path.join(ROOT, 'ai-service', '.venv', 'Scripts', 'python.exe')
    : path.join(ROOT, 'ai-service', '.venv', 'bin', 'python');
  return existsSync(p) ? p : null;
}

/** Find a system Python 3 (used only to create the venv). */
export function systemPython() {
  const candidates = isWin ? ['python', 'py'] : ['python3', 'python'];
  for (const cmd of candidates) {
    const r = spawnSync(cmd, ['--version'], { encoding: 'utf8', shell: isWin });
    if (r.status === 0 && /Python 3\.(\d+)/.test(`${r.stdout}${r.stderr}`)) return cmd;
  }
  return null;
}

/** Kill a child process and everything it spawned. */
export function killTree(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  if (isWin) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
}
