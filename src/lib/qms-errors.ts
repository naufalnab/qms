// User-facing error classification for QMS workflow operations.
// Maps Supabase/PostgREST/Storage errors to a category and a readable
// Indonesian message without exposing SQL internals or identifiers.

export type QmsErrorKind =
  | 'session_expired'
  | 'inactive_profile'
  | 'unauthorized'
  | 'reviewer_required'
  | 'reviewer_not_eligible'
  | 'note_required'
  | 'stale_status'
  | 'metadata_locked'
  | 'duplicate_number'
  | 'master_data'
  | 'invalid_file'
  | 'network'
  | 'unknown';

export type QmsErrorInfo = { kind: QmsErrorKind; message: string };

type ErrorLike = { code?: unknown; hint?: unknown; message?: unknown; status?: unknown; statusCode?: unknown; name?: unknown };

const messages: Record<QmsErrorKind, string> = {
  session_expired: 'Sesi login Anda telah berakhir. Silakan masuk kembali, lalu ulangi tindakan ini.',
  inactive_profile: 'Akun QMS Anda belum aktif atau profilnya belum lengkap. Hubungi Admin untuk mengaktifkan akun.',
  unauthorized: 'Anda tidak memiliki izin untuk tindakan ini pada tahap alur kerja saat ini.',
  reviewer_required: 'Pilih reviewer QMSR aktif sebelum meneruskan dokumen ke review final.',
  reviewer_not_eligible: 'Reviewer yang dipilih tidak aktif atau belum terdaftar di Master Data → Reviewer. Minta Admin memeriksa konfigurasi reviewer.',
  note_required: 'Catatan review wajib diisi untuk revisi atau penolakan.',
  stale_status: 'Status dokumen sudah berubah oleh pengguna lain. Muat ulang halaman untuk melihat status terbaru.',
  metadata_locked: 'Data dokumen tidak dapat diubah pada tahap alur kerja ini.',
  duplicate_number: 'Nomor pengajuan bentrok. Silakan coba kirim ulang; nomor akan dibuat ulang otomatis.',
  master_data: 'Master data departemen atau jenis dokumen belum lengkap. Hubungi Admin.',
  invalid_file: 'Berkas tidak valid. Gunakan PDF, Word, Excel, PNG, atau JPG dengan ukuran maksimal 10 MB.',
  network: 'Koneksi ke server terputus. Periksa jaringan Anda, lalu coba lagi.',
  unknown: 'Terjadi kesalahan saat memproses permintaan. Silakan coba lagi atau hubungi Admin.',
};

const hintKinds: Record<string, QmsErrorKind> = {
  inactive_profile: 'inactive_profile',
  forbidden: 'unauthorized',
  not_found: 'unauthorized',
  reviewer_assignment_forbidden: 'unauthorized',
  invalid_transition: 'stale_status',
  stale_status: 'stale_status',
  reviewer_required: 'reviewer_required',
  reviewer_not_eligible: 'reviewer_not_eligible',
  note_required: 'note_required',
  metadata_locked: 'metadata_locked',
  master_data: 'master_data',
};

export function classifyQmsError(error: unknown): QmsErrorInfo {
  const kind = classifyKind(error);
  return { kind, message: messages[kind] };
}

export function qmsErrorMessage(error: unknown): string {
  return classifyQmsError(error).message;
}

function classifyKind(error: unknown): QmsErrorKind {
  if (!error) return 'unknown';
  const value = (typeof error === 'object' ? error : { message: String(error) }) as ErrorLike;
  const hint = typeof value.hint === 'string' ? value.hint : '';
  const code = typeof value.code === 'string' ? value.code : '';
  const message = typeof value.message === 'string' ? value.message : '';
  const status = Number(value.status ?? value.statusCode ?? NaN);
  const lower = message.toLowerCase();

  if (hint && hintKinds[hint]) return hintKinds[hint];
  if (error instanceof TypeError && /fetch|network/i.test(message)) return 'network';
  if (/failed to fetch|networkerror|network request failed|load failed/i.test(message)) return 'network';
  if (code === 'PGRST301' || code === 'PGRST303' || /jwt expired|invalid jwt|refresh token|auth session missing|sesi login/i.test(message) || status === 401) return 'session_expired';
  if (code === '23505' && /submission_number/i.test(message)) return 'duplicate_number';
  if (code === '23505') return 'duplicate_number';
  if (/active authenticated qms profile|authentication required/i.test(lower)) return 'inactive_profile';
  if (/reviewer is not an active|not an active registered/i.test(lower)) return 'reviewer_not_eligible';
  if (/assign an active|select an active registered|reviewer before/i.test(lower)) return 'reviewer_required';
  if (/review note is required/i.test(lower)) return 'note_required';
  if (/invalid qms status transition|no longer in first-stage/i.test(lower)) return 'stale_status';
  if (/locked at this workflow stage|cannot edit submission metadata/i.test(lower)) return 'metadata_locked';
  if (/mime type|invalid_mime|payload too large|exceeded the maximum allowed size|entitytoolarge/i.test(lower) || status === 413 || status === 415) return 'invalid_file';
  if (code === '42501' || code === 'PGRST116' || status === 403 || /row-level security|permission denied|not authorized|access denied|unauthorized/i.test(lower)) return 'unauthorized';
  return 'unknown';
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export const attachmentContentTypes: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

export const attachmentAccept = Object.keys(attachmentContentTypes).map(ext => `.${ext}`).join(',');

export function attachmentExtension(fileName: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  return match ? match[1].toLowerCase() : '';
}

/** Returns an Indonesian validation message, or null when the file is acceptable. */
export function validateAttachment(file: { name: string; size: number }): string | null {
  const ext = attachmentExtension(file.name);
  if (!attachmentContentTypes[ext]) {
    return 'Jenis berkas tidak didukung. Gunakan PDF, Word (.doc/.docx), Excel (.xls/.xlsx), PNG, atau JPG.';
  }
  if (file.size <= 0) return 'Berkas kosong tidak dapat diunggah.';
  if (file.size > MAX_ATTACHMENT_BYTES) return 'Ukuran berkas maksimal adalah 10 MB.';
  return null;
}
