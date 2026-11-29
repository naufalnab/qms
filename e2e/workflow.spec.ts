import { createClient } from '@supabase/supabase-js';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { accountsFile, type E2EAccounts } from './global-setup';

const evidenceDir = path.join(__dirname, '..', 'docs', 'hotfix', 'QMS-HOTFIX-20261129-001', 'evidence');
mkdirSync(evidenceDir, { recursive: true });
const accounts = () => JSON.parse(readFileSync(accountsFile, 'utf8')) as E2EAccounts;

type Theme = 'light' | 'dark';

async function session(browser: Browser, email: string, password: string, opts: { width?: number; height?: number; theme?: Theme } = {}) {
  const context = await browser.newContext({
    viewport: { width: opts.width ?? 1440, height: opts.height ?? 900 },
    colorScheme: opts.theme ?? 'light',
  });
  await context.addInitScript(theme => { try { localStorage.setItem('qms-theme', theme); } catch { /* ignore */ } }, opts.theme ?? 'light');
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Kata Sandi').fill(password);
  await page.getByRole('button', { name: /Masuk/ }).click();
  await page.waitForURL(url => !url.pathname.startsWith('/login'));
  await expect(page.locator('.data-loading')).toHaveCount(0, { timeout: 30_000 });
  return { context, page };
}

const shot = (page: Page, name: string) => page.screenshot({ path: path.join(evidenceDir, `${name}.png`), fullPage: true });

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

async function fillSubmission(page: Page, title: string, docNo: string) {
  await page.getByLabel(/Departemen Pemilik/).selectOption({ label: 'QA' });
  await page.getByLabel(/Jenis Dokumen/).first().selectOption({ label: 'SOP' });
  await page.getByLabel(/Nomor Dokumen/).fill(docNo);
  await page.getByLabel(/^Revisi/).fill('Rev 00');
  await page.getByLabel(/Judul Dokumen Mutu/).fill(title);
  await page.getByLabel(/Nama PIC/).fill('PIC Sintetis');
}

async function workflowButton(page: Page, name: RegExp) {
  return page.locator('.workflow-panel').getByRole('button', { name });
}

async function openDocument(page: Page, title: string) {
  await page.goto('/documents');
  await page.getByPlaceholder(/Cari nomor/).fill(title);
  await page.getByText(title).first().click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

let newQms = { email: '', password: '', name: '' };
let primaryTitle = '';
let primaryUrl = '';

test('1. Admin creates a new QMS account', async ({ browser }) => {
  const a = accounts();
  newQms = { email: `e2e-newqms-${a.runId}@example.test`, password: `New-${a.runId}-Passw0rd!`, name: `Pengaju Baru Uji ${a.runId}` };
  const { context, page } = await session(browser, a.admin.email, a.password);
  await page.goto('/master-data');
  await page.getByRole('button', { name: 'Pengguna', exact: true }).click();
  await page.getByLabel('Nama pengguna baru').fill(newQms.name);
  await page.getByLabel('Email pengguna baru').fill(newQms.email);
  await page.getByLabel(/Kata sandi awal/).fill(newQms.password);
  await page.getByLabel('Role pengguna baru').selectOption('qms');
  await page.getByRole('button', { name: 'Tambah Pengguna' }).click();
  await expect(page.getByText(/berhasil dibuat/)).toBeVisible({ timeout: 30_000 });
  await context.close();
});

test('2. New QMS account submits a document without a reviewer, with a PDF attachment', async ({ browser }) => {
  const a = accounts();
  primaryTitle = `SOP Uji Alur Utama ${a.runId}`;
  const { context, page } = await session(browser, newQms.email, newQms.password);
  await page.goto('/new');
  await expect(page.getByText('Memuat master data…')).toHaveCount(0);
  await expect(page.getByText('Informasi penanggung jawab dokumen dan unggahan berkas lampiran.')).toBeVisible();
  await expect(page.getByText(/Reviewer QMSR Ditugaskan/)).toHaveCount(0);
  await expect(page.locator('select[name="reviewer"]')).toHaveCount(0);
  await shot(page, '01-submission-form-no-reviewer-desktop-light');

  await fillSubmission(page, primaryTitle, `SOP/E2E/${a.runId}`);
  await page.getByLabel(/Unggah Dokumen Lampiran/).setInputFiles({
    name: 'lampiran-sintetis.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% synthetic E2E attachment\n'),
  });
  const submit = page.locator('.desktop-submit').getByRole('button', { name: /Kirim Pengajuan/ });
  await submit.dblclick(); // double press must not create two documents
  await page.waitForURL(/\/documents\/[0-9a-f-]+\?/);
  primaryUrl = new URL(page.url()).pathname;
  await expect(page.getByText(/berhasil dikirim dan menunggu review QMS Section Head/)).toBeVisible();
  await expect(page.getByText('lampiran-sintetis.pdf')).toBeVisible();
  await expect(page.locator('.detail-hero, body').getByText('Diajukan').first()).toBeVisible();
  await shot(page, '02-submission-success');

  // The double press created exactly one document.
  const service = createClient(process.env.QMS_IT_SUPABASE_URL!, process.env.QMS_IT_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const same = await service.from('document_submissions').select('id,reviewer_id,status').eq('document_title', primaryTitle);
  expect(same.data).toHaveLength(1);
  expect(same.data![0]).toMatchObject({ reviewer_id: null, status: 'submitted' });
  await page.goto('/documents');
  await page.getByPlaceholder(/Cari nomor/).fill(primaryTitle);
  await expect(page.getByText(primaryTitle).first()).toBeVisible();
  await context.close();
});

test('3. QMS Section Head finds it in the queue, starts review and forwards to a selected QMSR', async ({ browser }) => {
  const a = accounts();
  const { context, page } = await session(browser, a.sec.email, a.password);
  await page.goto('/actions');
  await expect(page.getByText(primaryTitle)).toBeVisible();
  await shot(page, '03-section-head-queue');
  await page.goto(primaryUrl);
  await (await workflowButton(page, /Review QMS Section Head/)).click();
  await expect(page.getByText(/Status diperbarui: Review QMS Section Head/)).toBeVisible();

  const picker = page.getByLabel('Reviewer QMSR untuk review final');
  await expect(picker).toBeVisible();
  const forwardButton = await workflowButton(page, /Teruskan ke Review QMSR/);
  await expect(forwardButton).toBeDisabled(); // two eligible reviewers -> explicit choice required
  await picker.selectOption({ label: a.qmsr.name });
  await page.getByPlaceholder(/Berikan masukan/).fill('Format sesuai, lanjut review final.');
  await shot(page, '04-reviewer-handoff');
  await forwardButton.click();
  await expect(page.getByText(new RegExp(`diteruskan ke ${a.qmsr.name}`))).toBeVisible();
  await context.close();
});

test('4. Assigned QMSR sees it, downloads the attachment and approves', async ({ browser }) => {
  const a = accounts();
  const { context, page } = await session(browser, a.qmsr.email, a.password);
  await page.goto('/actions');
  await expect(page.getByText(primaryTitle)).toBeVisible();
  await shot(page, '05-qmsr-final-review-queue');
  await page.goto(primaryUrl);
  // The app opens a short-lived signed URL in a new tab (headless Chromium
  // treats the PDF as a download), so capture the signed request itself.
  const signedRequest = context.waitForEvent('request', request =>
    request.method() === 'GET' && request.url().includes('/storage/v1/object/sign/qms-attachments/') && request.url().includes('token='));
  await page.getByRole('button', { name: /Unduh/ }).first().click();
  const signedUrl = (await signedRequest).url();
  const response = await page.request.get(signedUrl);
  expect(response.status()).toBe(200);
  expect((await response.body()).toString()).toContain('synthetic E2E attachment');
  for (const extra of context.pages()) if (extra !== page) await extra.close();
  await (await workflowButton(page, /Disetujui/)).click();
  await expect(page.getByText(/Status diperbarui: Disetujui/)).toBeVisible();
  await context.close();
});

test('5. QMS sees approval date, closes the document; audit history is complete', async ({ browser }) => {
  const { context, page } = await session(browser, newQms.email, newQms.password);
  await page.goto(primaryUrl);
  const approval = page.locator('.metadata-item').filter({ hasText: 'Tanggal Persetujuan' }).locator('b');
  await expect(approval).not.toHaveText('—');
  await shot(page, '06-approved-document');
  await (await workflowButton(page, /Ditutup/)).click();
  await expect(page.getByText(/Status diperbarui: Ditutup/)).toBeVisible();
  const timeline = page.locator('.timeline');
  for (const label of ['Pengajuan dibuat', 'Diajukan', 'Review QMS Section Head', 'Review QMSR', 'Disetujui', 'Ditutup']) {
    await expect(timeline.getByText(label, { exact: true }).first()).toBeVisible();
  }
  await page.locator('.timeline-panel').screenshot({ path: path.join(evidenceDir, '07-document-history.png') });
  await context.close();
});

test('6. Negative: other QMS user and unassigned QMSR cannot access; direct API approval rejected', async ({ browser }) => {
  const a = accounts();
  for (const outsider of [a.qmsOther, a.qmsrOther]) {
    const { context, page } = await session(browser, outsider.email, a.password);
    await page.goto(primaryUrl);
    await expect(page.getByText(/Dokumen tidak ditemukan/)).toBeVisible();
    await context.close();
  }
  const client = createClient(process.env.QMS_IT_SUPABASE_URL!, process.env.QMS_IT_ANON_KEY!, { auth: { persistSession: false } });
  await client.auth.signInWithPassword({ email: a.qmsrOther.email, password: a.password });
  const docId = primaryUrl.split('/').pop()!;
  const forged = await client.rpc('transition_document', { p_document_id: docId, p_new_status: 'approved', p_note: null });
  expect(forged.error).not.toBeNull();
  const read = await client.from('document_submissions').select('id').eq('id', docId);
  expect(read.data).toHaveLength(0);
});

test('7. Secondary: revision at both stages, resubmission without reviewer, completes', async ({ browser }) => {
  const a = accounts();
  const title = `WI Uji Revisi ${a.runId}`;
  const qms = await session(browser, newQms.email, newQms.password);
  await qms.page.goto('/new');
  await fillSubmission(qms.page, title, `WI/E2E/${a.runId}`);
  await qms.page.locator('.desktop-submit').getByRole('button', { name: /Kirim Pengajuan/ }).click();
  await qms.page.waitForURL(/\/documents\//);
  const docUrl = new URL(qms.page.url()).pathname;

  const sec = await session(browser, a.sec.email, a.password);
  const qmsr = await session(browser, a.qmsr.email, a.password);

  // Section Head requests revision.
  await sec.page.goto(docUrl);
  await (await workflowButton(sec.page, /Review QMS Section Head/)).click();
  await sec.page.getByPlaceholder(/Berikan masukan/).fill('Perbaiki nomor klausul.');
  await (await workflowButton(sec.page, /Perlu Revisi/)).click();
  await expect(sec.page.getByText(/Status diperbarui: Perlu Revisi/)).toBeVisible();

  // QMS edits (no reviewer field) and resubmits.
  await qms.page.goto(docUrl);
  await qms.page.getByRole('button', { name: 'Edit detail' }).click();
  await expect(qms.page.getByText('Reviewer QMSR', { exact: true })).toHaveCount(0);
  await qms.page.locator('form').getByRole('button', { name: 'Batal' }).click();
  await (await workflowButton(qms.page, /Diajukan Ulang/)).click();
  await expect(qms.page.getByText(/Status diperbarui: Diajukan Ulang/)).toBeVisible();

  // Section Head forwards; QMSR requests revision.
  await sec.page.goto(docUrl);
  await (await workflowButton(sec.page, /Review QMS Section Head/)).click();
  await sec.page.getByLabel('Reviewer QMSR untuk review final').selectOption({ label: a.qmsr.name });
  await (await workflowButton(sec.page, /Teruskan ke Review QMSR/)).click();
  await expect(sec.page.getByText(/diteruskan ke/)).toBeVisible();
  await qmsr.page.goto(docUrl);
  await qmsr.page.getByPlaceholder(/Berikan masukan/).fill('Lengkapi lampiran pendukung.');
  await (await workflowButton(qmsr.page, /Perlu Revisi/)).click();
  await expect(qmsr.page.getByText(/Status diperbarui: Perlu Revisi/)).toBeVisible();

  // QMS resubmits; Section Head re-forwards with the historical reviewer preselected; QMSR approves.
  await qms.page.goto(docUrl);
  await (await workflowButton(qms.page, /Diajukan Ulang/)).click();
  await expect(qms.page.getByText(/Status diperbarui: Diajukan Ulang/)).toBeVisible();
  await sec.page.goto(docUrl);
  await (await workflowButton(sec.page, /Review QMS Section Head/)).click();
  await expect(sec.page.getByLabel('Reviewer QMSR untuk review final')).toHaveValue(a.qmsr.id);
  await (await workflowButton(sec.page, /Teruskan ke Review QMSR/)).click();
  await expect(sec.page.getByText(/diteruskan ke/)).toBeVisible();
  await qmsr.page.goto(docUrl);
  await (await workflowButton(qmsr.page, /Disetujui/)).click();
  await expect(qmsr.page.getByText(/Status diperbarui: Disetujui/)).toBeVisible();

  for (const s of [qms, sec, qmsr]) await s.context.close();
});

const widths = [360, 390, 412, 768, 1024, 1440];
for (const theme of ['light', 'dark'] as Theme[]) {
  test(`8. Responsive (${theme}): submission form and handoff panel at ${widths.join('/')}px`, async ({ browser }) => {
    const a = accounts();
    const qms = await session(browser, newQms.email, newQms.password, { width: 360, height: 800, theme });
    for (const width of widths) {
      await qms.page.setViewportSize({ width, height: width < 768 ? 800 : 900 });
      await qms.page.goto('/new');
      await expect(qms.page.getByText('Memuat master data…')).toHaveCount(0);
      await expect(qms.page.getByText(/Reviewer QMSR Ditugaskan/)).toHaveCount(0);
      const buttons = width < 1024 ? qms.page.locator('.mobile-submit, .desktop-submit') : qms.page.locator('.desktop-submit');
      await expect(buttons.getByRole('button', { name: /Kirim Pengajuan/ }).first()).toBeVisible();
      await expect(qms.page.locator('html')).toHaveAttribute('data-theme', theme);
      await noHorizontalOverflow(qms.page);
      if ([360, 412, 768].includes(width)) await shot(qms.page, `08-mobile-form-${width}-${theme}`);
    }
    // Validation error is readable and values are preserved.
    await qms.page.setViewportSize({ width: 360, height: 800 });
    await qms.page.goto('/new');
    await qms.page.getByLabel(/Judul Dokumen Mutu/).fill('Nilai tetap tersimpan');
    await qms.page.getByLabel(/Status Dokumen/).selectOption('existing');
    await qms.page.getByLabel(/Unggah Dokumen Lampiran/).setInputFiles({ name: 'skrip.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') });
    await expect(qms.page.locator('.form-error')).toContainText('Jenis berkas tidak didukung');
    await expect(qms.page.getByLabel(/Judul Dokumen Mutu/)).toHaveValue('Nilai tetap tersimpan');
    await shot(qms.page, `09-validation-error-360-${theme}`);
    await qms.context.close();

    const sec = await session(browser, a.sec.email, a.password, { width: 360, height: 800, theme });
    await sec.page.goto('/actions');
    await noHorizontalOverflow(sec.page);
    await shot(sec.page, `10-section-head-queue-360-${theme}`);
    await sec.context.close();
  });
}
