'use client';

import Link from 'next/link';
import { useMemo, useState, type CSSProperties } from 'react';
import { currentMonthKey, formatDate, getActionRequired, getSlaStatus, statusLabels, statusOrder, todayLabel, type Status } from '@/lib/qms';
import { EmptyState, PageHeading, SlaBadge, StatusBadge } from '@/components/ui';
import { useQmsData } from '@/components/qms-data-provider';

const statusTone: Record<Status, string> = {
  draft: 'var(--status-draft-fg)', submitted: 'var(--status-submitted-fg)', under_review: 'var(--status-review-fg)',
  qmsr_review: 'var(--status-review-fg)', need_revision: 'var(--status-revision-fg)', resubmitted: 'var(--status-resubmitted-fg)',
  approved: 'var(--status-approved-fg)', rejected: 'var(--status-rejected-fg)', closed: 'var(--status-closed-fg)',
};

export default function Dashboard() {
  const [period, setPeriod] = useState(currentMonthKey());
  const [department, setDepartment] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [pic, setPic] = useState('');
  const { submissions, departments, documentTypes, user, loading, error, reload } = useQmsData();

  const isQms = user?.role === 'qms';
  const isQmsr = user?.role === 'qmsr';
  const isSectionHead = user?.role === 'qms_section_head';
  const isReviewDashboard = isQmsr || isSectionHead;
  const title = isQms ? 'Pengajuan Saya'
    : isQmsr ? 'Antrian Review Saya'
      : isSectionHead ? 'Antrian Approval'
        : `Selamat datang${user?.fullName ? `, ${user.fullName}` : ''}`;
  const description = isQms ? 'Tracking dokumen Anda dan revisi yang perlu ditindaklanjuti.'
    : isReviewDashboard ? 'Dokumen yang membutuhkan review Anda pada tahap workflow saat ini.'
      : 'Berikut ringkasan pengajuan dokumen QMS hari ini.';

  const filtered = useMemo(() => submissions.filter(doc =>
    (period === 'all' || doc.requested.startsWith(period))
    && (!department || doc.department === department)
    && (!type || doc.type === type)
    && (!status || doc.status === status)
    && (!pic || doc.pic === pic)), [submissions, period, department, type, status, pic]);

  const count = (value: Status) => filtered.filter(doc => doc.status === value).length;
  const currentQueue = filtered.filter(doc => isQmsr
    ? doc.status === 'qmsr_review'
    : isSectionHead && ['submitted', 'resubmitted', 'under_review'].includes(doc.status));
  const dashboardDocs = isReviewDashboard ? currentQueue : filtered;
  const overdue = dashboardDocs.filter(doc => getSlaStatus(doc) === 'overdue' && doc.status !== 'closed');
  const dueSoon = dashboardDocs.filter(doc => getSlaStatus(doc) === 'due_soon' && doc.status !== 'closed');

  const attention = isQms
    ? filtered.filter(doc => doc.status === 'need_revision' || doc.status === 'approved')
    : isReviewDashboard
      ? currentQueue
      : filtered.filter(doc => doc.status !== 'rejected' && (
        doc.status === 'need_revision' || doc.status === 'approved' || getSlaStatus(doc) === 'overdue' || getSlaStatus(doc) === 'due_soon'
      ));

  const reviewedBySectionHead = submissions.filter(doc => doc.history.some(event => event.action === statusLabels.under_review)).length;
  const completedQmsrReviews = filtered.filter(doc => ['need_revision', 'approved', 'rejected'].includes(doc.status)).length;
  const kpis: [string, number, string, string, string][] = isQms ? [
    ['Total Pengajuan Saya', filtered.length, '▤', 'neutral', '/documents'],
    ['Dalam Review', count('under_review') + count('qmsr_review') + count('submitted') + count('resubmitted'), '◷', 'blue', '/documents'],
    ['Perlu Revisi', count('need_revision'), '↻', 'amber', '/documents?status=need_revision'],
    ['Disetujui', count('approved') + count('closed'), '✓', 'green', '/documents?status=approved'],
  ] : isQmsr ? [
    ['Menunggu Review', currentQueue.length, '◷', 'blue', '/actions'],
    ['Segera Jatuh Tempo', dueSoon.length, '⌛', 'amber', '/actions'],
    ['Terlambat', overdue.length, '!', 'red', '/actions'],
    ['Selesai Direview', completedQmsrReviews, '✓', 'green', '/documents'],
  ] : isSectionHead ? [
    ['Menunggu Review', currentQueue.length, '◷', 'blue', '/actions'],
    ['Segera Jatuh Tempo', dueSoon.length, '⌛', 'amber', '/actions'],
    ['Terlambat', overdue.length, '!', 'red', '/actions'],
    ['Selesai Direview', reviewedBySectionHead, '✓', 'green', '/documents'],
  ] : [
    ['Total Pengajuan', filtered.length, '▤', 'neutral', '/documents'],
    ['Dalam Review', count('under_review') + count('qmsr_review') + count('submitted') + count('resubmitted'), '◷', 'blue', '/documents?status=under_review'],
    ['Perlu Revisi', count('need_revision'), '↻', 'amber', '/documents?status=need_revision'],
    ['Terlambat', overdue.length, '!', 'red', '/documents?sla=overdue'],
  ];

  if (loading) return <div className="panel data-loading">Memuat data pengajuan...</div>;
  if (error) return <div className="panel data-error" role="alert"><b>Dashboard belum dapat menampilkan data</b><p>{error}</p><button className="button secondary" onClick={() => void reload()}>Coba lagi</button></div>;

  return <>
    <PageHeading eyebrow={todayLabel().toLocaleUpperCase('id-ID')} title={title} description={description}
      action={(isQms || user?.role === 'admin') ? <Link className="button primary" href="/new"><span>＋</span> Pengajuan Baru</Link> : undefined} />
    <section className="filter-panel">
      <div className="filter-caption"><span className="filter-glyph">⌁</span><div><b>Filter ringkasan</b><small>Semua informasi menyesuaikan filter aktif</small></div></div>
      <div className="filter-fields">
        <label>Periode<select value={period} onChange={event => setPeriod(event.target.value)}>
          <option value={currentMonthKey()}>{new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(new Date())}</option>
          <option value="all">Semua Periode</option>
          {Array.from({ length: 6 }, (_, index) => {
            const date = new Date(); date.setMonth(date.getMonth() - index - 1);
            const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
            return <option key={value} value={value}>{new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(date)}</option>;
          })}
        </select></label>
        <label>Departemen<select value={department} onChange={event => setDepartment(event.target.value)}><option value="">Semua Departemen</option>{departments.map(item => <option key={item.id}>{item.name}</option>)}</select></label>
        <label>Jenis Dokumen<select value={type} onChange={event => setType(event.target.value)}><option value="">Semua Jenis</option>{documentTypes.map(item => <option key={item.id}>{item.name}</option>)}</select></label>
        <label>Status<select value={status} onChange={event => setStatus(event.target.value)}><option value="">Semua Status</option>{statusOrder.map(value => <option key={value} value={value}>{statusLabels[value]}</option>)}</select></label>
        <label className="pic-filter">PIC / Requestor<select value={pic} onChange={event => setPic(event.target.value)}><option value="">Semua PIC</option>{Array.from(new Set(submissions.map(doc => doc.pic))).map(name => <option key={name}>{name}</option>)}</select></label>
      </div>
    </section>

    <section className="kpi-grid">{kpis.map(([label, value, icon, color, href]) => <Link className="kpi-card" href={href} key={label}>
      <div className="kpi-top"><span>{label}</span><i className={`kpi-icon ${color}`}>{icon}</i></div><strong>{value}</strong><small>Dari filter aktif <span>↗</span></small>
    </Link>)}</section>

    <div className="dashboard-grid">
      <section className="panel attention-panel">
        <div className="section-heading"><div><div className="eyebrow">{isReviewDashboard ? 'ANTRIAN WORKFLOW' : 'PRIORITAS HARI INI'}</div>
          <h2>{isQms ? 'Revisi / Koreksi yang Perlu Saya Tindaklanjuti' : isReviewDashboard ? 'Antrian Review Saya' : 'Butuh Tindakan'} <span className="count-pill">{attention.length}</span></h2>
          <p>{isQms ? 'Catatan reviewer pada pengajuan Anda' : isReviewDashboard ? 'Dokumen yang berada pada tahap review Anda' : 'Dokumen yang membutuhkan perhatian Anda'}</p>
        </div><Link className="text-link" href="/actions">Lihat semua <span>→</span></Link></div>
        {attention.length ? <div className="attention-list">{attention.slice(0, 5).map(doc => <Link href={`/documents/${doc.id}`} className="attention-row" key={doc.id}>
          <div className={`attention-mark ${getSlaStatus(doc)}`}><span>{doc.status === 'need_revision' ? '↻' : doc.status === 'approved' ? '✓' : '!'}</span></div>
          <div className="attention-copy"><div className="card-topline"><span className="doc-number">{doc.docNo}</span><SlaBadge doc={doc} /></div><b>{doc.title}</b><small>{doc.department} <span>·</span> PIC: {doc.pic}</small></div>
          <div className="attention-action"><small>{formatDate(doc.due)}</small><span>{isReviewDashboard ? 'Review' : getActionRequired(doc)}　›</span></div>
        </Link>)}</div> : <EmptyState
          title={isQms ? 'Tidak ada revisi yang perlu ditindaklanjuti' : isReviewDashboard ? 'Antrian review kosong' : 'Tidak ada dokumen yang perlu ditindaklanjuti'}
          detail={isQms ? 'Pengajuan Anda berjalan sesuai jadwal.' : isReviewDashboard ? 'Tidak ada dokumen pada tahap review Anda.' : 'Semua pengajuan pada filter ini berjalan sesuai jadwal.'} />}
      </section>

      <section className="panel status-panel"><div className="section-heading"><div><div className="eyebrow">GAMBARAN UMUM</div><h2>Status Pengajuan</h2><p>Distribusi status pada periode aktif</p></div><span className="tiny-calendar">◷</span></div>
        <div className="status-list">{statusOrder.map(value => {
          const total = dashboardDocs.filter(doc => doc.status === value).length;
          const percentage = dashboardDocs.length ? Math.round(total / dashboardDocs.length * 100) : 0;
          return <div className="status-line" key={value}><span className="status-dot" style={{ '--dot-color': statusTone[value] } as CSSProperties} /><span className="status-line-label">{statusLabels[value]}</span><b>{total}</b><div className="progress-track"><i style={{ width: `${percentage}%`, '--bar-color': statusTone[value] } as CSSProperties} /></div></div>;
        })}</div>
      </section>
    </div>

    <div className="lower-grid">
      <section className="panel sla-panel"><div className="section-heading"><div><div className="eyebrow">PANTAU TENGGAT</div><h2>{isReviewDashboard ? 'SLA Antrian Review' : 'Monitoring SLA'}</h2></div><Link className="text-link" href="/documents">Detail →</Link></div>
        <div className="sla-summary"><div className="sla-stat"><span className="sla-orb green">✓</span><div><strong>{dashboardDocs.filter(doc => getSlaStatus(doc) === 'on_time').length}</strong><small>Tepat Waktu</small></div></div>
          <div className="sla-stat"><span className="sla-orb orange">⌛</span><div><strong>{dueSoon.length}</strong><small>Segera Jatuh Tempo</small></div></div>
          <div className="sla-stat"><span className="sla-orb red">!</span><div><strong>{overdue.length}</strong><small>Terlambat</small></div></div>
          <div className="sla-stat"><span className="sla-orb gray">✓</span><div><strong>{dashboardDocs.filter(doc => doc.status === 'closed').length}</strong><small>Selesai</small></div></div>
        </div>
      </section>
      <section className="panel recent-panel"><div className="section-heading"><div><div className="eyebrow">{isReviewDashboard ? 'ANTRIAN SAAT INI' : 'AKTIVITAS TERBARU'}</div><h2>{isReviewDashboard ? 'Dokumen Menunggu Review' : 'Dokumen Terbaru'}</h2></div><Link className="text-link" href="/documents">Semua →</Link></div>
        <div className="recent-list">{[...dashboardDocs].sort((a, b) => b.requested.localeCompare(a.requested)).slice(0, 4).map(doc => <Link href={`/documents/${doc.id}`} className="recent-row" key={doc.id}><span className="file-icon">▤</span><span className="recent-name"><b>{doc.docNo}</b><small>{doc.title}</small></span><StatusBadge status={doc.status} /></Link>)}</div>
      </section>
    </div>
  </>;
}
