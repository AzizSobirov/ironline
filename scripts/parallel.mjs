// Bir nechta npm skriptni parallel ishga tushiradi (qo'shimcha paketsiz).
// Har qatorga [nom] prefiksi qo'shiladi; bittasi to'xtasa yoki Ctrl+C bosilsa — hammasi to'xtaydi.
// Ishlatish: node scripts/parallel.mjs dev:host server
import { spawn } from 'node:child_process';

const names = process.argv.slice(2);
if (names.length === 0) {
  console.error('Ishlatish: node scripts/parallel.mjs <skript> [skript...]');
  process.exit(1);
}

const COLORS = [36, 35, 33, 32, 34];
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const children = [];
let stopping = false;

const stopAll = (code) => {
  if (stopping) return;
  stopping = true;
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  setTimeout(() => process.exit(code), 300).unref();
};

names.forEach((name, i) => {
  const tag = `\x1b[${COLORS[i % COLORS.length]}m[${name}]\x1b[0m `;
  const child = spawn(npm, ['run', '--silent', name], { stdio: ['inherit', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  children.push(child);
  for (const [stream, out] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    let buf = '';
    stream.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) out.write(tag + l + '\n');
    });
    stream.on('end', () => buf && out.write(tag + buf + '\n'));
  }
  child.on('exit', (code) => {
    if (!stopping) console.log(`${tag}to'xtadi (kod ${code ?? 0}) — qolganlari ham to'xtatiladi`);
    stopAll(code ?? 0);
  });
});

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
