// Builds and starts the app against the LOCAL Supabase stack, then runs the
// Playwright suite. Process env overrides .env.local, so production
// credentials are never used. Refuses non-local Supabase URLs.
import { execSync, spawn, spawnSync } from 'node:child_process';

const raw = execSync('npx -y supabase@2.58.5 status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const local = Object.fromEntries(
  raw.split(/\r?\n/).map(line => /^([A-Z_]+)="?(.*?)"?$/.exec(line)).filter(Boolean).map(m => [m[1], m[2]])
);
if (!local.API_URL || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(local.API_URL)) {
  console.error('Local Supabase stack not found (run `npx supabase start`).');
  process.exit(1);
}

const port = '3100';
const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: local.API_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: local.ANON_KEY,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: local.ANON_KEY,
  SUPABASE_SECRET_KEY: local.SERVICE_ROLE_KEY,
  SUPABASE_SERVICE_ROLE_KEY: local.SERVICE_ROLE_KEY,
  NEXT_PUBLIC_SITE_URL: `http://localhost:${port}`,
  QMS_IT_SUPABASE_URL: local.API_URL,
  QMS_IT_ANON_KEY: local.ANON_KEY,
  QMS_IT_SERVICE_ROLE_KEY: local.SERVICE_ROLE_KEY,
  QMS_E2E_BASE_URL: `http://localhost:${port}`,
};

if (!process.argv.includes('--no-build')) {
  const build = spawnSync('npx', ['next', 'build'], { stdio: 'inherit', shell: true, env });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const server = spawn('npx', ['next', 'start', '-p', port], { shell: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
server.stderr.on('data', chunk => process.stderr.write(chunk));
const ready = async () => {
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(`http://localhost:${port}/login`)).ok) return true; } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  return false;
};

let code = 1;
try {
  if (!(await ready())) throw new Error('App did not start');
  const args = process.argv.slice(2).filter(arg => arg !== '--no-build');
  code = spawnSync('npx', ['playwright', 'test', ...args], { stdio: 'inherit', shell: true, env }).status ?? 1;
} catch (error) {
  console.error(error);
} finally {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/t', '/f'], { stdio: 'ignore' });
  else server.kill('SIGTERM');
}
process.exit(code);
