'use client';

import { getSlaStatus, type Submission } from '@/lib/qms';
import { DocumentCard, EmptyState, PageHeading } from '@/components/ui';
import { useQmsData } from '@/components/qms-data-provider';

export default function Actions() {
  const { submissions, user, loading, error } = useQmsData();
  const isQms = user?.role === 'qms';
  const isQmsr = user?.role === 'qmsr';
  const isSectionHead = user?.role === 'qms_section_head';
  const actionable = submissions.filter(doc => {
    if (isQms) return doc.status === 'need_revision' || doc.status === 'approved';
    if (isQmsr) return doc.status === 'qmsr_review' && doc.reviewerId === user?.id;
    if (isSectionHead) return ['submitted', 'resubmitted', 'under_review'].includes(doc.status);
    return doc.status !== 'closed' && doc.status !== 'rejected' && (doc.status === 'need_revision' || doc.status === 'approved' || getSlaStatus(doc) === 'overdue' || getSlaStatus(doc) === 'due_soon');
  });
  const groups: [string, (doc: Submission) => boolean][] = isQms
    ? [['Perlu Revisi', doc => doc.status === 'need_revision'], ['Siap Ditutup', doc => doc.status === 'approved']]
    : isQmsr || isSectionHead
      ? [['Review Saat Ini', () => true]]
      : [['Terlambat', doc => getSlaStatus(doc) === 'overdue'], ['Perlu Revisi', doc => doc.status === 'need_revision'], ['Mendekati Deadline', doc => getSlaStatus(doc) === 'due_soon'], ['Menunggu Penutupan', doc => doc.status === 'approved']];
  const title = isQms ? 'Revisi / Koreksi Saya' : isQmsr ? 'Antrian Review QMSR' : isSectionHead ? 'Antrian Review QMS Section Head' : 'Butuh Tindakan';
  const description = isQms ? 'Pengajuan Anda yang perlu direvisi atau dilengkapi.' : isQmsr || isSectionHead ? 'Dokumen yang saat ini membutuhkan review Anda.' : `${actionable.length} dokumen membutuhkan perhatian Anda.`;
  if (loading) return <div className="panel data-loading">Memuat daftar tindakan...</div>;
  if (error) return <><PageHeading eyebrow="ACTION CENTER" title="Butuh Tindakan" description="Daftar tindakan belum dapat dimuat." /><div className="panel data-error" role="alert">{error}</div></>;
  return <><PageHeading eyebrow="ACTION CENTER" title={title} description={description} />{groups.map(([name, predicate]) => { const list = actionable.filter(predicate); return list.length ? <section className="action-group" key={name}><div className="action-group-heading"><h2>{name}</h2><span>{list.length}</span></div><div className="card-grid">{list.map(doc => <DocumentCard doc={doc} key={doc.id} />)}</div></section> : null; })}{!actionable.length && <EmptyState title={isQms ? 'Tidak ada revisi saat ini' : isQmsr || isSectionHead ? 'Antrian review kosong' : 'Semua terkendali'} detail={isQms ? 'Pengajuan Anda berjalan sesuai jadwal.' : isQmsr || isSectionHead ? 'Tidak ada dokumen yang membutuhkan review Anda.' : 'Tidak ada dokumen yang membutuhkan tindakan.'} />}</>;
}
