import { execFileSync } from 'node:child_process';

const root = execFileSync('git', ['-c', 'safe.directory=*', 'rev-parse', '--show-toplevel'], {
  encoding: 'utf8',
}).trim();

execFileSync('git', ['-c', 'safe.directory=*', 'config', 'core.hooksPath', '.githooks'], {
  cwd: root,
  stdio: 'inherit',
});

console.log('Installed tracked commit hook from .githooks');
