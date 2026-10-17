// One-time setup: install Node deps, create the Python venv, install Python deps, create .env.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, isWin, systemPython, venvPython } from './lib.mjs';

function run(cmd, args, cwd) {
  console.log(`\n> ${cmd} ${args.join(' ')}   (in ${path.relative(ROOT, cwd) || '.'})`);
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: isWin });
  if (r.status !== 0) {
    console.error(`\nFailed: ${cmd} ${args.join(' ')}`);
    process.exit(r.status ?? 1);
  }
}

const major = Number(process.versions.node.split('.')[0]);
if (major < 22) {
  console.error(`Node 22.13+ is required (found ${process.version}). The backend uses the built-in node:sqlite module.`);
  process.exit(1);
}

run('npm', ['install'], path.join(ROOT, 'backend'));
run('npm', ['install'], path.join(ROOT, 'frontend'));

const sysPy = systemPython();
if (!sysPy) {
  console.error('Python 3 was not found on PATH. Install Python 3.10+ from python.org and re-run.');
  process.exit(1);
}
const aiDir = path.join(ROOT, 'ai-service');
if (!venvPython()) run(sysPy, ['-m', 'venv', '.venv'], aiDir);
run(venvPython(), ['-m', 'pip', 'install', '--upgrade', 'pip'], aiDir);
run(venvPython(), ['-m', 'pip', 'install', '-r', 'requirements.txt'], aiDir);

// Optional semantic model library (torch is large). A failure here is not fatal: the service falls back to a labelled lexical mode.
console.log('\nInstalling the optional semantic-embedding library (large download; the model itself, ~90 MB, downloads on first analysis)...');
const sem = spawnSync(venvPython(), ['-m', 'pip', 'install', '-r', 'requirements-semantic.txt'], { cwd: aiDir, stdio: 'inherit', shell: isWin });
if (sem.status !== 0) {
  console.warn('\nCould not install sentence-transformers. The app still works using a lexical fallback that is clearly labelled in results.');
  console.warn('Retry later with: ai-service\\.venv\\Scripts\\python -m pip install -r ai-service\\requirements-semantic.txt');
}

const envFile = path.join(ROOT, '.env');
if (!existsSync(envFile)) {
  copyFileSync(path.join(ROOT, '.env.example'), envFile);
  console.log('\nCreated .env from .env.example. Open it and add your own keys (never share them).');
}
console.log('\nSetup complete. Start everything with: npm run dev');
