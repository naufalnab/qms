// Runs the authenticated database integration tests against the LOCAL
// Supabase stack started with `npx supabase start`. Refuses non-local URLs so
// the suite can never touch production by accident.
import { execSync, spawnSync } from 'node:child_process';

const raw = execSync('npx -y supabase@2.58.5 status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const env = Object.fromEntries(
  raw.split(/\r?\n/).map(line => /^([A-Z_]+)="?(.*?)"?$/.exec(line)).filter(Boolean).map(m => [m[1], m[2]])
);
if (!env.API_URL || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(env.API_URL)) {
  console.error('Local Supabase stack not found (run `npx supabase start`). Refusing to run against a non-local URL.');
  process.exit(1);
}
const result = spawnSync('npx', ['vitest', 'run', 'tests/integration', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: true,
  env: {
    ...process.env,
    QMS_IT_SUPABASE_URL: env.API_URL,
    QMS_IT_ANON_KEY: env.ANON_KEY,
    QMS_IT_SERVICE_ROLE_KEY: env.SERVICE_ROLE_KEY,
  },
});
process.exit(result.status ?? 1);
