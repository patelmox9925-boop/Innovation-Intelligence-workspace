// One-command dev startup: backend (3001), AI service (8000), frontend (5173).
import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT, isWin, killTree } from './lib.mjs';

const services = [
  { name: 'api', color: 34, cmd: 'npm', args: ['run', 'dev', '--prefix', 'backend'] },
  { name: 'ai ', color: 35, cmd: 'node', args: [path.join('scripts', 'run-ai.mjs')] },
  { name: 'web', color: 32, cmd: 'npm', args: ['run', 'dev', '--prefix', 'frontend'] },
];

const demo = process.argv.includes('--demo');
if (demo) {
  process.env.DEMO_MODE = 'true';
  console.log('\nDEMO MODE: simulated GitHub and language models with fictional data. No keys or network needed.\n');
}
const children = [];
let shuttingDown = false;

function prefixLines(tag, color, stream, out) {
  let buf = '';
  stream.on('data', (chunk) => {
    buf += chunk.toString();
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? '';
    for (const line of lines) out.write(`\x1b[${color}m[${tag}]\x1b[0m ${line}\n`);
  });
}

for (const s of services) {
  // shell:true lets Windows resolve npm.cmd without extra handling.
  const child = spawn(s.cmd, s.args, { cwd: ROOT, shell: isWin, detached: !isWin, env: process.env });
  prefixLines(s.name, s.color, child.stdout, process.stdout);
  prefixLines(s.name, s.color, child.stderr, process.stderr);
  child.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`[${s.name}] exited with code ${code}. Stopping the others.`);
      shutdown(code ?? 1);
    }
  });
  children.push(child);
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const c of children) killTree(c);
  setTimeout(() => process.exit(code), 300);
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => shutdown(0));

console.log('Starting api (3001), ai (8000), web (5173). Press Ctrl+C to stop all.');
