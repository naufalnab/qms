# Panduan UAT — Perbaikan Alur Pengajuan & Review Dokumen QMS

Untuk: Tim QMS (Admin, QMS, QMS Section Head, QMSR)
Rujukan: QMS-HOTFIX-20261129-001

## Apa yang berubah

1. **Kolom "Reviewer QMSR Ditugaskan" dihapus dari form pengajuan.** QMS cukup mengisi data dokumen, PIC, prioritas, dan lampiran.
2. **Reviewer QMSR sekarang dipilih oleh QMS Section Head** saat meneruskan dokumen ke review final (tombol **"Teruskan ke Review QMSR"**).
3. **Akun QMS baru langsung bisa mengirim pengajuan.** Nomor pengajuan (QMS-2026-xxxx) dibuat otomatis oleh sistem dan tidak akan bentrok.
4. **Dokumen yang menunggu review selalu tampil di antrian**, termasuk dokumen yang diajukan pada bulan sebelumnya.
5. **Jika lampiran gagal diunggah, dokumen disimpan sebagai Draft** beserta pesan yang jelas, sehingga tidak ada dokumen yang "terkirim tanpa lampiran" tanpa sepengetahuan Anda.
6. **Akun QMSR baru otomatis terdaftar sebagai reviewer.**

> Catatan: pemilihan reviewer oleh QMS Section Head adalah keputusan implementasi kami. Mohon konfirmasi apakah alur ini sesuai dengan kebutuhan Ibu/Bapak.

## Persiapan

- Admin: pastikan minimal satu akun QMSR **aktif** tercantum di **Master Data → Reviewer** dengan keterangan "dapat ditugaskan".
- Gunakan dokumen **uji coba** (contoh judul: "UJI COBA – jangan diproses"). Setelah selesai, Admin dapat mengarsipkan dokumen uji melalui tombol Hapus (riwayat tetap tersimpan).

## Skenario uji

| No | Peran | Langkah | Hasil yang diharapkan | OK? |
|---|---|---|---|---|
| 1 | Admin | Master Data → Pengguna → buat akun QMS baru | Pesan "berhasil dibuat" | ☐ |
| 2 | QMS (akun baru) | Login → Pengajuan Baru | Tidak ada kolom "Reviewer QMSR Ditugaskan"; deskripsi bagian 02: "Informasi penanggung jawab dokumen dan unggahan berkas lampiran." | ☐ |
| 3 | QMS | Isi form, lampirkan PDF (maks. 10 MB) → **Kirim Pengajuan** | Muncul "Pengajuan QMS-2026-xxxx berhasil dikirim…", status **Diajukan**, lampiran tampil | ☐ |
| 4 | QMS | Buat dokumen kedua → **Simpan Draft** | Status **Draft**, nomor berbeda dari dokumen pertama | ☐ |
| 5 | QMS Section Head | Login → **Antrian Review** | Dokumen no. 3 tampil di "Menunggu Dimulai Review (Tahap 1)"; dokumen Draft **tidak** tampil | ☐ |
| 6 | QMS Section Head | Buka dokumen → **Review QMS Section Head** | Status berubah menjadi "Review QMS Section Head" | ☐ |
| 7 | QMS Section Head | Pilih reviewer pada "Reviewer QMSR untuk Review Final" → **Teruskan ke Review QMSR** | Pesan "Dokumen diteruskan ke …" | ☐ |
| 8 | QMSR (yang dipilih) | Login → Antrian Review → buka dokumen → **Unduh** lampiran | Dokumen tampil; lampiran dapat diunduh | ☐ |
| 9 | QMSR lain | Buka tautan dokumen yang sama | "Dokumen tidak ditemukan" (tidak berhak) | ☐ |
| 10 | QMSR | Klik **Disetujui** | Status Disetujui; Tanggal Persetujuan terisi | ☐ |
| 11 | QMS | Buka dokumen → **Ditutup** | Status Ditutup; Riwayat Dokumen lengkap | ☐ |
| 12 | Revisi | Ulangi 3–6, lalu Section Head isi catatan → **Perlu Revisi**; QMS perbaiki → **Diajukan Ulang** (tanpa memilih reviewer) | Alur berjalan; catatan revisi tampil | ☐ |
| 13 | Revisi tahap 2 | Teruskan ke QMSR → QMSR isi catatan → **Perlu Revisi** → QMS ajukan ulang → Section Head meneruskan lagi | Reviewer sebelumnya **sudah terpilih otomatis** | ☐ |
| 14 | Ponsel | Ulangi langkah 2–3 dari HP (mode terang & gelap) | Form nyaman digunakan, tidak ada tampilan terpotong | ☐ |

## Jika ada kendala

Kirimkan kepada kami: nama peran, nomor pengajuan, langkah terakhir, dan tangkapan layar pesan yang muncul. Pesan kesalahan kini menjelaskan penyebabnya (misalnya sesi login berakhir, akun belum aktif, atau reviewer belum terdaftar).
