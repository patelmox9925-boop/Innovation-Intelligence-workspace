// One command to verify everything that can be verified offline: syntax, unit tests, build, end-to-end (demo mode).
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { ROOT, isWin, venvPython, systemPython } from './lib.mjs';

const rows = [];
function run(name, cmd, args, cwd = ROOT) {
  console.log(`\n== ${name}`);
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: isWin && cmd === 'npm' });
  rows.push([r.status === 0, name]);
}
function jsFiles(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? jsFiles(p) : p.endsWith('.js') || p.endsWith('.mjs') ? [p] : [];
  });
}

const bad = jsFiles(path.join(ROOT, 'backend', 'src')).concat(jsFiles(path.join(ROOT, 'scripts'))).filter((f) => spawnSync(process.execPath, ['--check', f]).status !== 0);
rows.push([bad.length === 0, `JavaScript syntax (${bad.length ? bad.join(', ') : 'all files parse'})`]);
run('Backend tests', 'npm', ['test'], path.join(ROOT, 'backend'));
const py = venvPython() || systemPython();
if (py) run('AI service tests', py, ['-m', 'pytest', '-q'], path.join(ROOT, 'ai-service'));
else rows.push([false, 'AI service tests (Python not found)']);
run('Frontend build', 'npm', ['run', 'build'], path.join(ROOT, 'frontend'));
run('End-to-end (demo mode)', process.execPath, [path.join('scripts', 'e2e.mjs')]);

console.log('\n---- summary');
for (const [ok, n] of rows) console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}`);
process.exit(rows.every(([ok]) => ok) ? 0 : 1);
