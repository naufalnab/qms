import { createClient } from '@supabase/supabase-js';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export type E2EAccount = { email: string; password: string; name: string; id: string };
export type E2EAccounts = Record<'admin' | 'sec' | 'qmsr' | 'qmsrOther' | 'qmsOther', E2EAccount> & { runId: string; password: string };

export const accountsFile = path.join(__dirname, '.auth', 'accounts.json');

// Creates synthetic accounts in the LOCAL Supabase stack only.
export default async function globalSetup() {
  const url = process.env.QMS_IT_SUPABASE_URL;
  const key = process.env.QMS_IT_SERVICE_ROLE_KEY;
  if (!url || !key || !/^http:\/\/(127\.0\.0\.1|localhost)/.test(url)) throw new Error('E2E requires the local Supabase stack (scripts/run-e2e.mjs).');
  const service = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const runId = Date.now().toString(36);
  const password = `E2e-${runId}-Passw0rd!`;

  const make = async (slug: string, role: string, name: string, reviewer = false): Promise<E2EAccount> => {
    const email = `e2e-${slug}-${runId}@example.test`;
    const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } });
    if (error || !data.user) throw error ?? new Error('createUser failed');
    const profile = await service.from('profiles').upsert({ id: data.user.id, full_name: name, role, is_active: true });
    if (profile.error) throw profile.error;
    if (reviewer) {
      const r = await service.from('reviewers').upsert({ id: data.user.id, is_active: true });
      if (r.error) throw r.error;
    }
    return { email, password, name, id: data.user.id };
  };

  const accounts: E2EAccounts = {
    runId,
    password,
    admin: await make('admin', 'admin', `Admin Uji ${runId}`),
    sec: await make('sec', 'qms_section_head', `Section Head Uji ${runId}`),
    qmsr: await make('qmsr', 'qmsr', `Reviewer QMSR Uji A ${runId}`, true),
    qmsrOther: await make('qmsr2', 'qmsr', `Reviewer QMSR Uji B ${runId}`, true),
    qmsOther: await make('qms2', 'qms', `Pengaju Lain Uji ${runId}`),
  };
  mkdirSync(path.dirname(accountsFile), { recursive: true });
  writeFileSync(accountsFile, JSON.stringify(accounts, null, 2));
}
