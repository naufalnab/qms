'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  demoSubmissions,
  type AppRole,
  type AppUser,
  type Submission,
  type Company,
  type Department,
  type DocumentType,
  type Reviewer,
  type ReviewerOption
} from '@/lib/qms';
import { demoMasterData, loadMasterData, loadSubmissions } from '@/lib/qms-data';
import { getSupabaseBrowserClient, isDemoMode } from '@/lib/supabase/client';
import { classifyQmsError } from '@/lib/qms-errors';

class QmsLoadError extends Error {}

function isTransientAuthError(error: { status?: number; name?: string; message?: string }) {
  const status = Number(error.status ?? 0);
  return status >= 500 || status === 0 && /fetch|network|timeout/i.test(error.message || '') || error.name === 'AuthRetryableFetchError';
}

type QmsData = {
  submissions: Submission[];
  filteredSubmissions: Submission[];
  departments: Department[];
  documentTypes: DocumentType[];
  reviewers: Reviewer[];
  availableReviewers: ReviewerOption[];
  user: AppUser | null;
  company: Company | 'all';
  setCompany: (c: Company | 'all') => void;
  loading: boolean;
  error: string;
  reload: () => Promise<void>;
};

const demoUser: AppUser = { id: 'demo-admin', fullName: 'Rosalia Pratiwi', role: 'admin' };

const QmsDataContext = createContext<QmsData>({
  submissions: demoSubmissions,
  filteredSubmissions: demoSubmissions,
  ...demoMasterData,
  user: isDemoMode ? demoUser : null,
  company: 'all',
  setCompany: () => {},
  loading: false,
  error: '',
  reload: async () => {}
});

export function QmsDataProvider({ children }: { children: React.ReactNode }) {
  const [submissions, setSubmissions] = useState<Submission[]>(isDemoMode ? demoSubmissions : []);
  const [masters, setMasters] = useState<Pick<QmsData, 'departments' | 'documentTypes' | 'reviewers' | 'availableReviewers'>>(
    isDemoMode ? demoMasterData : { departments: [], documentTypes: [], reviewers: [], availableReviewers: [] }
  );
  const [user, setUser] = useState<AppUser | null>(isDemoMode ? demoUser : null);
  const [company, setCompany] = useState<Company | 'all'>('all');
  const [loading, setLoading] = useState(!isDemoMode);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    if (isDemoMode) {
      setSubmissions(demoSubmissions);
      setMasters(demoMasterData);
      setUser(demoUser);
      setLoading(false);
      return;
    }
    const client = getSupabaseBrowserClient();
    if (!client) {
      setError('Konfigurasi Supabase tidak tersedia.');
      setLoading(false);
      return;
    }
    setLoading(true);
    let stage = 'session';
    try {
      // Resolve identity first so authorization problems are reported as such
      // instead of being hidden behind a generic data-loading error.
      // Retry transient auth-server failures (5xx / network) before concluding
      // that the session is invalid.
      let authResult = await client.auth.getUser();
      for (let attempt = 1; attempt <= 2 && authResult.error && isTransientAuthError(authResult.error); attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 400 * attempt));
        authResult = await client.auth.getUser();
      }
      const { data: { user: authUser }, error: authError } = authResult;
      if (authError && isTransientAuthError(authError)) {
        throw new QmsLoadError('Server autentikasi sedang tidak merespons. Periksa koneksi Anda lalu muat ulang halaman.');
      }
      if (authError || !authUser) {
        throw new QmsLoadError('Sesi login Anda telah berakhir atau tidak valid. Silakan keluar lalu masuk kembali.');
      }

      stage = 'profile';
      const { data: profile, error: profileError } = await client
        .from('profiles')
        .select('id,full_name,role,is_active')
        .eq('id', authUser.id)
        .maybeSingle();
      if (profileError) throw profileError;
      if (!profile) {
        throw new QmsLoadError('Akun Anda belum memiliki profil QMS. Minta Admin melengkapi akun di Master Data → Pengguna.');
      }
      if (!profile.is_active) {
        throw new QmsLoadError('Akun QMS Anda sedang nonaktif. Hubungi Admin untuk mengaktifkan kembali.');
      }
      const role = profile.role as AppRole;
      if (!['admin', 'qms', 'qms_section_head', 'qmsr'].includes(role)) {
        throw new QmsLoadError('Role akun Anda tidak dikenali. Hubungi Admin untuk memperbaiki role pengguna.');
      }

      stage = 'documents';
      const [documents, masterData] = await Promise.all([loadSubmissions(client), loadMasterData(client)]);

      setUser({ id: authUser.id, fullName: profile.full_name, role });
      setSubmissions(documents);
      setMasters(masterData);
      setError('');
    } catch (loadError) {
      setUser(null);
      if (loadError instanceof QmsLoadError) {
        setError(loadError.message);
      } else {
        const info = classifyQmsError(loadError);
        console.error('[qms] data load failed', { stage, kind: info.kind });
        setError(`Data dokumen gagal dimuat. ${info.message}`);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void reload();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [reload]);

  const filteredSubmissions = useMemo(() => {
    if (company === 'all') return submissions;
    return submissions.filter(s => s.company === company);
  }, [submissions, company]);

  const value = useMemo(
    () => ({
      submissions,
      filteredSubmissions,
      ...masters,
      user,
      company,
      setCompany,
      loading,
      error,
      reload
    }),
    [submissions, filteredSubmissions, masters, user, company, setCompany, loading, error, reload]
  );

  return <QmsDataContext.Provider value={value}>{children}</QmsDataContext.Provider>;
}

export const useQmsData = () => useContext(QmsDataContext);
