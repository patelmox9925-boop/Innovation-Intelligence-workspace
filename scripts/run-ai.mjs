// Starts the Python FastAPI service (or runs its tests with --test).
import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT, venvPython, systemPython, isWin } from './lib.mjs';

const testMode = process.argv.includes('--test');
const python = venvPython() ?? systemPython();

if (!python) {
  console.error('[ai] Python 3 was not found. Install Python 3.10+ and run: npm run setup');
  process.exit(1);
}
if (!venvPython()) {
  console.warn('[ai] ai-service/.venv not found, using system Python. Run `npm run setup` to create it.');
}

const cwd = path.join(ROOT, 'ai-service');
const port = process.env.AI_PORT ?? '8000';
const args = testMode
  ? ['-m', 'pytest', '-q']
  : ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', port, '--reload'];

const child = spawn(python, args, { cwd, stdio: 'inherit', shell: false, detached: !isWin });
child.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
