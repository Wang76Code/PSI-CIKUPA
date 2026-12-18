import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Archive,
  ArrowUpDown,
  CreditCard,
  Download,
  Edit3,
  Eye,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  OFFICIAL_VILLAGES,
  STATUS_KEANGGOTAAN,
  calculateAge,
  formatIndonesianDate,
  normalizeMemberId,
  validateMemberId,
} from '../shared/schema';
import type {
  AnggotaRecord,
  RiwayatJabatanRecord,
  RiwayatPerubahanRecord,
  WilayahRecord,
} from '../shared/schema';
import { apiRequest } from '../lib/api';
import { downloadPrintDocumentPdf, exportToCsv, exportToExcel } from '../lib/exporters';
import type { PrintDocumentSpec } from '../lib/exporters';
import type { PageSharedProps } from '../lib/types';
import {
  EmptyState,
  ErrorBanner,
  Modal,
  Pagination,
  StatusText,
  TableSkeleton,
  btnDanger,
  btnPrimary,
  btnSecondary,
  inputClass,
  labelClass,
} from '../components/UiPrimitives';

interface AnggotaFormState {
  idAnggota: string;
  namaLengkap: string;
  nik: string;
  jenisKelamin: 'Laki-laki' | 'Perempuan' | '';
  tempatLahir: string;
  tanggalLahir: string;
  alamatLengkap: string;
  rtRw: string;
  desaKelurahan: string;
  noTelepon: string;
  email: string;
  jabatan: string;
  tanggalBergabung: string;
  statusKeanggotaan: string;
  keterangan: string;
  allowDuplicateNik: boolean;
}

const emptyForm = (defaultDesa = ''): AnggotaFormState => ({
  idAnggota: '',
  namaLengkap: '',
  nik: '',
  jenisKelamin: '',
  tempatLahir: '',
  tanggalLahir: '',
  alamatLengkap: '',
  rtRw: '',
  desaKelurahan: defaultDesa,
  noTelepon: '',
  email: '',
  jabatan: '',
  tanggalBergabung: new Date().toISOString().slice(0, 10),
  statusKeanggotaan: 'Belum Verifikasi',
  keterangan: '',
  allowDuplicateNik: false,
});

export function AnggotaPage({
  permissions,
  refreshKey,
  customLogoUrl,
  notify,
  confirm,
  onDataChanged,
  openPrintPreview,
  initialDesaFilter,
  initialOpenMemberId,
  onConsumedInitial,
}: PageSharedProps & {
  initialDesaFilter?: string;
  initialOpenMemberId?: string;
  onConsumedInitial?: () => void;
}) {
  const [items, setItems] = useState<AnggotaRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [q, setQ] = useState('');
  const [desa, setDesa] = useState(initialDesaFilter || permissions.allowedVillage || '');
  const [gender, setGender] = useState('');
  const [status, setStatus] = useState('');
  const [jabatan, setJabatan] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [includeArchive, setIncludeArchive] = useState(false);
  const [sortBy, setSortBy] = useState('idAnggota');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const [wilayahOptions, setWilayahOptions] = useState<string[]>(OFFICIAL_VILLAGES.map((v) => v.nama));

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AnggotaRecord | null>(null);
  const [form, setForm] = useState<AnggotaFormState>(emptyForm(permissions.allowedVillage || ''));
  const [formError, setFormError] = useState<string | null>(null);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailMember, setDetailMember] = useState<AnggotaRecord | null>(null);
  const [detailTab, setDetailTab] = useState<'profil' | 'jabatan' | 'perubahan'>('profil');
  const [riwayatJabatan, setRiwayatJabatan] = useState<RiwayatJabatanRecord[]>([]);
  const [riwayatPerubahan, setRiwayatPerubahan] = useState<RiwayatPerubahanRecord[]>([]);

  useEffect(() => {
    if (initialDesaFilter) {
      setDesa(initialDesaFilter);
      setPage(1);
      onConsumedInitial?.();
    }
  }, [initialDesaFilter, onConsumedInitial]);

  useEffect(() => {
    apiRequest<{ items: WilayahRecord[] }>('/wilayah')
      .then((res) => {
        if (res.items.length > 0) setWilayahOptions(res.items.map((w) => w.desaKelurahan));
      })
      .catch(() => {});
  }, [refreshKey]);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    apiRequest<{ items: AnggotaRecord[]; total: number; totalPages: number }>('/anggota', {
      query: {
        q, desa, gender, status, jabatan, dateFrom, dateTo,
        includeArchive: includeArchive ? '1' : '',
        sortBy, sortDir, page, pageSize,
      },
    })
      .then((res) => {
        setItems(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat data anggota.'))
      .finally(() => setLoading(false));
  }, [q, desa, gender, status, jabatan, dateFrom, dateTo, includeArchive, sortBy, sortDir, page, pageSize]);

  useEffect(() => {
    const t = setTimeout(load, 180);
    return () => clearTimeout(t);
  }, [load, refreshKey]);

  const openDetail = useCallback((idAnggota: string) => {
    setDetailOpen(true);
    setDetailTab('profil');
    setDetailLoading(true);
    setDetailMember(null);
    apiRequest<{ item: AnggotaRecord; riwayatJabatan: RiwayatJabatanRecord[]; riwayatPerubahan: RiwayatPerubahanRecord[] }>(
      `/anggota/${encodeURIComponent(idAnggota)}`,
    )
      .then((res) => {
        setDetailMember(res.item);
        setRiwayatJabatan(res.riwayatJabatan);
        setRiwayatPerubahan(res.riwayatPerubahan);
      })
      .catch((err) => {
        notify('error', err instanceof Error ? err.message : 'Gagal memuat detail anggota.');
        setDetailOpen(false);
      })
      .finally(() => setDetailLoading(false));
  }, [notify]);

  useEffect(() => {
    if (initialOpenMemberId) {
      openDetail(initialOpenMemberId);
      onConsumedInitial?.();
    }
  }, [initialOpenMemberId, openDetail, onConsumedInitial]);

  const toggleSort = (col: string) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('asc');
    }
    setPage(1);
  };

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm(permissions.allowedVillage || ''));
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (m: AnggotaRecord) => {
    setEditing(m);
    setForm({
      idAnggota: m.idAnggotaMissing ? '' : m.idAnggota,
      namaLengkap: m.namaLengkap,
      nik: m.nikMasked ? '' : m.nik,
      jenisKelamin: (m.jenisKelamin === 'Laki-laki' || m.jenisKelamin === 'Perempuan' ? m.jenisKelamin : ''),
      tempatLahir: m.tempatLahir,
      tanggalLahir: m.tanggalLahir,
      alamatLengkap: m.alamatLengkap,
      rtRw: m.rtRw,
      desaKelurahan: m.desaKelurahan,
      noTelepon: m.noTelepon,
      email: m.email,
      jabatan: m.jabatan,
      tanggalBergabung: m.tanggalBergabung,
      statusKeanggotaan: m.statusKeanggotaan || 'Belum Verifikasi',
      keterangan: m.keterangan,
      allowDuplicateNik: false,
    });
    setFormError(null);
    setFormOpen(true);
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.namaLengkap.trim() || !form.desaKelurahan.trim()) {
      setFormError('Nama lengkap dan Desa / Kelurahan wajib diisi.');
      return;
    }
    const cleanId = normalizeMemberId(form.idAnggota);
    const idErr = validateMemberId(cleanId);
    if (idErr) {
      setFormError(idErr);
      return;
    }
    const cleanNik = form.nik.replace(/\D/g, '');
    if (cleanNik && cleanNik.length !== 16) {
      setFormError('NIK harus terdiri dari tepat 16 digit angka.');
      return;
    }
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) {
      setFormError('Format email tidak valid.');
      return;
    }

    const editIdLabel = editing ? cleanId || (editing.idAnggotaMissing ? 'ID otomatis' : editing.idAnggota) : '';
    confirm({
      title: editing ? 'Simpan Perubahan Anggota?' : 'Tambah Anggota Baru?',
      description: editing
        ? `Perbarui data ${editIdLabel} – ${form.namaLengkap} pada sheet ANGGOTA dan sinkronkan ke sheet wilayah ${form.desaKelurahan}.`
        : `Simpan anggota baru ${cleanId ? `${cleanId} – ` : ''}${form.namaLengkap} (${form.desaKelurahan}) ke sheet ANGGOTA dan sheet wilayah terkait.`,
      confirmLabel: editing ? 'Simpan Perubahan' : 'Tambah Anggota',
      onConfirm: async () => {
        try {
          if (editing) {
            const res = await apiRequest<{ item: AnggotaRecord; warning?: string | null }>(`/anggota/${encodeURIComponent(editing.idAnggota)}`, {
              method: 'PUT',
              body: { ...form, idAnggota: cleanId, nik: cleanNik, expectedVersion: editing.version },
            });
            notify('success', `Data anggota ${res.item.idAnggota} – ${form.namaLengkap} berhasil diperbarui.`);
            if (res.warning) notify('info', res.warning);
          } else {
            const res = await apiRequest<{ item: AnggotaRecord; warning?: string | null }>('/anggota', {
              method: 'POST',
              body: { ...form, idAnggota: cleanId, nik: cleanNik },
            });
            notify('success', `Anggota baru ${res.item.idAnggota} – ${form.namaLengkap} berhasil ditambahkan.`);
            if (res.warning) notify('info', res.warning);
          }
          setFormOpen(false);
          onDataChanged();
          load();
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Gagal menyimpan data.';
          setFormError(msg);
          notify('error', msg);
        }
      },
    });
  };

  const handleArchiveOrDelete = (m: AnggotaRecord, permanent = false) => {
    confirm({
      title: permanent ? 'Hapus Permanen Anggota?' : 'Arsipkan Data Anggota?',
      description: permanent
        ? `Hapus permanen ${m.idAnggota} – ${m.namaLengkap} dari sheet ANGGOTA dan sheet wilayah ${m.desaKelurahan}. Tindakan ini tidak dapat dibatalkan.`
        : `Ubah status ${m.idAnggota} – ${m.namaLengkap} menjadi Arsip (soft delete). Riwayat tetap tersimpan dan dapat dipulihkan kapan saja.`,
      confirmLabel: permanent ? 'Hapus Permanen' : 'Arsipkan',
      destructive: true,
      onConfirm: async () => {
        try {
          await apiRequest(`/anggota/${encodeURIComponent(m.idAnggota)}`, {
            method: 'DELETE',
            query: permanent ? { permanent: 'true' } : undefined,
          });
          notify('success', permanent ? 'Anggota dihapus permanen.' : 'Anggota berhasil diarsipkan.');
          setDetailOpen(false);
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menghapus data.');
        }
      },
    });
  };

  const handleRestore = (m: AnggotaRecord) => {
    confirm({
      title: 'Pulihkan Anggota dari Arsip?',
      description: `Aktifkan kembali ${m.idAnggota} – ${m.namaLengkap} ke status Aktif.`,
      confirmLabel: 'Pulihkan',
      onConfirm: async () => {
        try {
          await apiRequest(`/anggota/${encodeURIComponent(m.idAnggota)}/restore`, { method: 'POST' });
          notify('success', `${m.namaLengkap} berhasil dipulihkan.`);
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal memulihkan anggota.');
        }
      },
    });
  };

  const fetchFilteredAnggota = async (): Promise<AnggotaRecord[]> => {
    const res = await apiRequest<{ items: AnggotaRecord[] }>('/anggota', {
      query: {
        q, desa, gender, status, jabatan, dateFrom, dateTo,
        includeArchive: includeArchive ? '1' : '',
        sortBy, sortDir, page: 1, pageSize: 5000,
      },
    });
    return res.items;
  };

  const buildAnggotaPrintSpec = (list: AnggotaRecord[]): PrintDocumentSpec => {
    const subtitleParts = [desa ? `Desa / Kelurahan ${desa}` : 'Seluruh Wilayah'];
    if (status) subtitleParts.push(`Status: ${status}`);
    if (gender) subtitleParts.push(gender);
    if (includeArchive) subtitleParts.push('Termasuk Arsip');
    return {
      kind: 'table',
      filename: `data-anggota-psi-cikupa-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: 'Daftar Data Anggota PSI DPC Kecamatan Cikupa',
      subtitle: subtitleParts.join(' · '),
      orientation: 'landscape',
      columns: ['No', 'ID Anggota', 'Nama Lengkap', 'NIK', 'L/P', 'Desa / Kelurahan', 'No. HP / WA', 'Jabatan', 'Status'],
      rows: list.map((a, i) => [
        i + 1,
        a.idAnggota,
        a.namaLengkap,
        a.nik || '—',
        a.jenisKelamin === 'Laki-laki' ? 'L' : a.jenisKelamin === 'Perempuan' ? 'P' : '—',
        a.desaKelurahan || '—',
        a.noTelepon || '—',
        a.jabatan || '—',
        a.statusKeanggotaan,
      ]),
      showSignature: true,
      logSource: 'ANGGOTA',
    };
  };

  const handleQuickExport = async (format: 'xlsx' | 'csv' | 'pdf') => {
    try {
      const list = await fetchFilteredAnggota();
      const fname = `data-anggota-psi-cikupa-${new Date().toISOString().slice(0, 10)}`;
      if (format === 'pdf') {
        await downloadPrintDocumentPdf(buildAnggotaPrintSpec(list), customLogoUrl);
      } else {
        const columns = ['ID Anggota', 'Nama Lengkap', 'NIK', 'Jenis Kelamin', 'Tempat Lahir', 'Tanggal Lahir', 'Umur', 'Alamat', 'RT/RW', 'Desa / Kelurahan', 'No. HP / WA', 'Email', 'Jabatan', 'Tanggal Bergabung', 'Status', 'Keterangan'];
        const rows = list.map((a) => [
          a.idAnggota, a.namaLengkap, a.nik, a.jenisKelamin, a.tempatLahir, a.tanggalLahir,
          a.umur, a.alamatLengkap, a.rtRw, a.desaKelurahan, a.noTelepon, a.email,
          a.jabatan, a.tanggalBergabung, a.statusKeanggotaan, a.keterangan,
        ]);
        if (format === 'xlsx') {
          await exportToExcel({ filename: fname, sheetName: 'ANGGOTA', title: 'Data Anggota PSI DPC Kecamatan Cikupa', columns, rows });
        } else {
          exportToCsv({ filename: fname, columns, rows });
        }
      }
      await apiRequest('/logs/export', { method: 'POST', body: { sumber: 'ANGGOTA', format, detail: `${list.length} baris` } }).catch(() => {});
      notify('success', `Berhasil mengekspor ${list.length} data anggota (${format.toUpperCase()}).`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal mengekspor data.');
    }
  };

  const handlePrintList = async () => {
    try {
      const list = await fetchFilteredAnggota();
      openPrintPreview(buildAnggotaPrintSpec(list));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal menyiapkan pratinjau cetak.');
    }
  };

  const buildMemberDoc = (member: AnggotaRecord, mode: 'card' | 'profile'): PrintDocumentSpec =>
    mode === 'card'
      ? { kind: 'member-card', filename: `kta-${member.idAnggota}.pdf`, member }
      : { kind: 'member-profile', filename: `profil-${member.idAnggota}.pdf`, member };

  const handleMemberPdf = async (member: AnggotaRecord, mode: 'card' | 'profile') => {
    try {
      await downloadPrintDocumentPdf(buildMemberDoc(member, mode), customLogoUrl);
      apiRequest('/logs/export', {
        method: 'POST',
        body: { sumber: 'ANGGOTA', format: 'pdf', detail: `${mode === 'card' ? 'KTA' : 'Profil'} ${member.idAnggota}` },
      }).catch(() => {});
      notify('success', `${mode === 'card' ? 'PDF KTA' : 'PDF Profil'} berhasil diunduh.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal membuat file PDF.');
    }
  };

  const resetFilters = () => {
    setQ('');
    setDesa(permissions.allowedVillage || '');
    setGender('');
    setStatus('');
    setJabatan('');
    setDateFrom('');
    setDateTo('');
    setIncludeArchive(false);
    setPage(1);
  };

  const computedAge = calculateAge(form.tanggalLahir);

  return (
    <div className="space-y-5">
      <div className="space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-3 no-print">
          <div>
            <h1 className="font-display text-2xl font-bold text-[#111827] dark:text-[#F3F4F6]">Data Anggota</h1>
            <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5 tabular-nums">
              {total.toLocaleString('id-ID')} anggota ditemukan {!permissions.canViewFullNik ? '· NIK disamarkan sesuai hak akses' : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => handleQuickExport('xlsx')} className={btnSecondary}>
              <Download className="h-4 w-4" /> Excel
            </button>
            <button type="button" onClick={() => handleQuickExport('csv')} className={btnSecondary}>
              <Download className="h-4 w-4" /> CSV
            </button>
            <button type="button" onClick={() => handleQuickExport('pdf')} className={btnSecondary}>
              <Download className="h-4 w-4" /> PDF
            </button>
            <button type="button" onClick={handlePrintList} className={btnSecondary}>
              <Printer className="h-4 w-4" /> Cetak A4
            </button>
            {permissions.canCreateAnggota && (
              <button type="button" onClick={openCreate} className={btnPrimary}>
                <Plus className="h-4 w-4" /> Tambah Anggota
              </button>
            )}
          </div>
        </div>

        {/* Filters */}
        <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-4 space-y-3 no-print">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <div className="lg:col-span-2 relative">
              <Search className="h-4 w-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={q}
                onChange={(e) => { setQ(e.target.value); setPage(1); }}
                placeholder="Cari nama, ID Anggota, NIK, no. HP..."
                className={`${inputClass} pl-9`}
              />
            </div>
            <select
              value={desa}
              disabled={!permissions.isAllRegions}
              onChange={(e) => { setDesa(e.target.value); setPage(1); }}
              aria-label="Filter desa"
              className={inputClass}
            >
              <option value="">Semua Desa / Kelurahan</option>
              {wilayahOptions.map((w) => <option key={w} value={w}>{w}</option>)}
            </select>
            <select
              value={gender}
              onChange={(e) => { setGender(e.target.value); setPage(1); }}
              aria-label="Filter jenis kelamin"
              className={inputClass}
            >
              <option value="">Semua Gender</option>
              <option value="Laki-laki">Laki-laki</option>
              <option value="Perempuan">Perempuan</option>
            </select>
            <select
              value={status}
              onChange={(e) => { setStatus(e.target.value); setPage(1); }}
              aria-label="Filter status"
              className={inputClass}
            >
              <option value="">Semua Status</option>
              {STATUS_KEANGGOTAAN.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <input
              type="text"
              value={jabatan}
              onChange={(e) => { setJabatan(e.target.value); setPage(1); }}
              placeholder="Filter jabatan..."
              aria-label="Filter jabatan"
              className={inputClass}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <label className="flex items-center gap-1.5 text-[#4B5563] dark:text-[#9CA3AF]">
                Gabung dari
                <input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} className="px-2 py-1 rounded border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028]" />
              </label>
              <label className="flex items-center gap-1.5 text-[#4B5563] dark:text-[#9CA3AF]">
                s/d
                <input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} className="px-2 py-1 rounded border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028]" />
              </label>
              <label className="flex items-center gap-1.5 text-[#4B5563] dark:text-[#9CA3AF] cursor-pointer">
                <input type="checkbox" checked={includeArchive} onChange={(e) => { setIncludeArchive(e.target.checked); setPage(1); }} className="rounded accent-[#C81E2B]" />
                Tampilkan Arsip
              </label>
            </div>
            <button type="button" onClick={resetFilters} className="text-xs font-medium text-[#C81E2B] hover:underline">
              Reset Filter
            </button>
          </div>
        </div>

        {error && <ErrorBanner message={error} onRetry={load} />}

        {/* Table */}
        <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden print-area">
          {loading ? (
            <TableSkeleton rows={8} cols={8} />
          ) : items.length === 0 ? (
            <EmptyState
              title="Tidak ada data anggota"
              description="Belum ada data pada sheet ANGGOTA yang cocok dengan filter saat ini. Tambah anggota baru, impor dari Excel/CSV, atau jalankan migrasi dari 14 sheet wilayah."
              action={permissions.canCreateAnggota ? (
                <button type="button" onClick={openCreate} className={btnPrimary}>
                  <Plus className="h-4 w-4" /> Tambah Anggota Pertama
                </button>
              ) : undefined}
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs font-medium text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
                    <tr>
                      {[
                        ['idAnggota', 'ID Anggota'],
                        ['namaLengkap', 'Nama Lengkap'],
                        ['', 'NIK'],
                        ['jenisKelamin', 'L/P'],
                        ['desaKelurahan', 'Desa / Kelurahan'],
                        ['noTelepon', 'No. HP / WA'],
                        ['jabatan', 'Jabatan'],
                        ['statusKeanggotaan', 'Status'],
                      ].map(([key, label]) => (
                        <th key={label} className="px-3.5 py-2.5 whitespace-nowrap">
                          {key ? (
                            <button type="button" onClick={() => toggleSort(key)} className="inline-flex items-center gap-1 hover:text-[#111827] dark:hover:text-white">
                              {label}
                              <ArrowUpDown className="h-3 w-3 opacity-60" />
                            </button>
                          ) : label}
                        </th>
                      ))}
                      <th className="px-3.5 py-2.5 text-right no-print">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                    {items.map((m) => (
                      <tr key={`${m.idAnggota}-${m.rowNumber ?? ''}`} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]">
                        <td className="px-3.5 py-2.5 font-mono text-xs text-[#4B5563] dark:text-[#9CA3AF] whitespace-nowrap">
                          {m.idAnggotaMissing ? (
                            <span className="text-[#B45309] dark:text-[#FBBF24]" title="ID Anggota belum terisi di spreadsheet">Belum diisi</span>
                          ) : m.idAnggota}
                        </td>
                        <td className="px-3.5 py-2.5 font-medium text-[#111827] dark:text-[#F3F4F6] whitespace-nowrap">
                          <button type="button" onClick={() => openDetail(m.idAnggota)} className="hover:text-[#C81E2B] text-left">
                            {m.namaLengkap}
                          </button>
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-xs text-[#4B5563] dark:text-[#9CA3AF] whitespace-nowrap">{m.nik || '—'}</td>
                        <td className="px-3.5 py-2.5 text-xs whitespace-nowrap">{m.jenisKelamin === 'Laki-laki' ? 'L' : m.jenisKelamin === 'Perempuan' ? 'P' : '—'}</td>
                        <td className="px-3.5 py-2.5 text-xs whitespace-nowrap">{m.desaKelurahan || '—'}</td>
                        <td className="px-3.5 py-2.5 font-mono text-xs whitespace-nowrap">{m.noTelepon || '—'}</td>
                        <td className="px-3.5 py-2.5 text-xs max-w-[160px] truncate">{m.jabatan || '—'}</td>
                        <td className="px-3.5 py-2.5 text-xs"><StatusText status={m.statusKeanggotaan} /></td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap no-print">
                          <div className="inline-flex items-center gap-1">
                            <button type="button" onClick={() => openDetail(m.idAnggota)} className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35] text-[#4B5563] dark:text-[#D1D5DB]" title="Detail" aria-label={`Detail ${m.namaLengkap}`}>
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            {permissions.canEditAnggota && m.statusKeanggotaan !== 'Arsip' && (
                              <button type="button" onClick={() => openEdit(m)} className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35] text-[#4B5563] dark:text-[#D1D5DB]" title="Edit" aria-label={`Edit ${m.namaLengkap}`}>
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {permissions.canDeleteAnggota && m.statusKeanggotaan !== 'Arsip' && (
                              <button type="button" onClick={() => handleArchiveOrDelete(m, false)} className="p-1.5 rounded hover:bg-[#FEF2F2] dark:hover:bg-[#2F1518] text-[#B91C1C] dark:text-[#F87171]" title="Arsipkan" aria-label={`Arsipkan ${m.namaLengkap}`}>
                                <Archive className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {permissions.canDeleteAnggota && m.statusKeanggotaan === 'Arsip' && (
                              <button type="button" onClick={() => handleRestore(m)} className="p-1.5 rounded hover:bg-[#F0FDF4] dark:hover:bg-[#132A1B] text-[#15803D] dark:text-[#4ADE80]" title="Pulihkan" aria-label={`Pulihkan ${m.namaLengkap}`}>
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="no-print">
                <Pagination
                  page={page}
                  totalPages={totalPages}
                  total={total}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
                />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Add / Edit Modal */}
      <Modal
        open={formOpen}
        title={editing ? (editing.idAnggotaMissing ? 'Edit Anggota' : `Edit Anggota · ${editing.idAnggota}`) : 'Tambah Anggota Baru'}
        subtitle={editing ? 'Kosongkan untuk mempertahankan ID lama (atau buat otomatis jika belum ada). Perubahan ID disinkronkan ke sheet wilayah.' : 'Isi manual sesuai nomor anggota/KTA, atau kosongkan untuk dibuat otomatis oleh sistem.'}
        onClose={() => setFormOpen(false)}
        maxWidth="max-w-3xl"
        footer={
          <>
            <button type="button" onClick={() => setFormOpen(false)} className={btnSecondary}>Batal</button>
            <button type="submit" form="anggota-form" className={btnPrimary}>
              {editing ? 'Simpan Perubahan' : 'Simpan Anggota'}
            </button>
          </>
        }
      >
        <form id="anggota-form" onSubmit={handleFormSubmit} className="space-y-4">
          {formError && <ErrorBanner message={formError} />}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-12 gap-3.5">
              <div className="sm:col-span-4">
                <label className={labelClass}>ID Anggota</label>
                <input
                  type="text"
                  maxLength={50}
                  value={form.idAnggota}
                  onChange={(e) => setForm({ ...form, idAnggota: e.target.value.toUpperCase() })}
                  placeholder="Otomatis jika kosong"
                  className={`${inputClass} font-mono uppercase`}
                />
              </div>
              <div className="sm:col-span-8">
                <label className={labelClass}>Nama Lengkap *</label>
                <input type="text" required value={form.namaLengkap} onChange={(e) => setForm({ ...form, namaLengkap: e.target.value })} className={inputClass} />
              </div>
            </div>
            <div>
              <label className={labelClass}>
                NIK (16 digit) {editing?.nikMasked ? '— dikosongkan untuk mempertahankan NIK lama' : ''}
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={16}
                disabled={Boolean(editing && !permissions.canViewFullNik)}
                value={form.nik}
                onChange={(e) => setForm({ ...form, nik: e.target.value.replace(/\D/g, '') })}
                placeholder={editing?.nikMasked ? editing.nik : '360312...'}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div>
              <label className={labelClass}>Jenis Kelamin</label>
              <select value={form.jenisKelamin} onChange={(e) => setForm({ ...form, jenisKelamin: e.target.value as AnggotaFormState['jenisKelamin'] })} className={inputClass}>
                <option value="">Pilih...</option>
                <option value="Laki-laki">Laki-laki</option>
                <option value="Perempuan">Perempuan</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Tempat Lahir</label>
              <input type="text" value={form.tempatLahir} onChange={(e) => setForm({ ...form, tempatLahir: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Tanggal Lahir {computedAge ? `(Usia: ${computedAge} th)` : ''}</label>
              <input type="date" value={form.tanggalLahir} onChange={(e) => setForm({ ...form, tanggalLahir: e.target.value })} className={inputClass} />
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>Alamat Lengkap</label>
              <input type="text" value={form.alamatLengkap} onChange={(e) => setForm({ ...form, alamatLengkap: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>RT / RW</label>
              <input type="text" value={form.rtRw} onChange={(e) => setForm({ ...form, rtRw: e.target.value })} placeholder="001 / 002" className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Desa / Kelurahan *</label>
              <select required disabled={!permissions.isAllRegions} value={form.desaKelurahan} onChange={(e) => setForm({ ...form, desaKelurahan: e.target.value })} className={inputClass}>
                <option value="">Pilih Desa / Kelurahan...</option>
                {wilayahOptions.map((w) => <option key={w} value={w}>{w}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>No. Telepon / WA</label>
              <input type="tel" value={form.noTelepon} onChange={(e) => setForm({ ...form, noTelepon: e.target.value })} placeholder="08..." className={`${inputClass} font-mono`} />
            </div>
            <div>
              <label className={labelClass}>Email</label>
              <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Jabatan Organisasi</label>
              <input type="text" value={form.jabatan} onChange={(e) => setForm({ ...form, jabatan: e.target.value })} placeholder="Anggota / Kader" className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Tanggal Bergabung</label>
              <input type="date" value={form.tanggalBergabung} onChange={(e) => setForm({ ...form, tanggalBergabung: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Status Keanggotaan</label>
              <select value={form.statusKeanggotaan} onChange={(e) => setForm({ ...form, statusKeanggotaan: e.target.value })} className={inputClass}>
                <option value="Aktif">Aktif</option>
                <option value="Belum Verifikasi">Belum Verifikasi</option>
                <option value="Tidak Aktif">Tidak Aktif</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Keterangan</label>
              <input type="text" value={form.keterangan} onChange={(e) => setForm({ ...form, keterangan: e.target.value })} className={inputClass} />
            </div>
          </div>
          {permissions.canOverrideDuplicateNik && (
            <label className="flex items-center gap-2 text-xs text-[#4B5563] dark:text-[#9CA3AF] pt-1 cursor-pointer">
              <input type="checkbox" checked={form.allowDuplicateNik} onChange={(e) => setForm({ ...form, allowDuplicateNik: e.target.checked })} className="accent-[#C81E2B]" />
              Izinkan simpan jika NIK terdeteksi duplikat (persetujuan khusus administrator)
            </label>
          )}
        </form>
      </Modal>

      {/* Detail Modal */}
      <Modal
        open={detailOpen}
        title={detailMember?.namaLengkap || 'Detail Anggota'}
        subtitle={detailMember ? `${detailMember.idAnggotaMissing ? 'ID belum diisi' : detailMember.idAnggota} · ${detailMember.desaKelurahan}` : undefined}
        onClose={() => setDetailOpen(false)}
        maxWidth="max-w-3xl"
        footer={detailMember && (
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => openPrintPreview(buildMemberDoc(detailMember, 'card'))} className={btnSecondary}>
                <CreditCard className="h-4 w-4" /> Cetak KTA
              </button>
              <button type="button" onClick={() => handleMemberPdf(detailMember, 'card')} className={btnSecondary}>
                <Download className="h-4 w-4" /> PDF KTA
              </button>
              <button type="button" onClick={() => openPrintPreview(buildMemberDoc(detailMember, 'profile'))} className={btnSecondary}>
                <Printer className="h-4 w-4" /> Cetak Profil
              </button>
              <button type="button" onClick={() => handleMemberPdf(detailMember, 'profile')} className={btnSecondary}>
                <Download className="h-4 w-4" /> PDF Profil
              </button>
            </div>
            <div className="flex items-center gap-2">
              {permissions.canPermanentDelete && detailMember.statusKeanggotaan === 'Arsip' && (
                <button type="button" onClick={() => handleArchiveOrDelete(detailMember, true)} className={btnDanger}>
                  <Trash2 className="h-4 w-4" /> Hapus Permanen
                </button>
              )}
              {permissions.canEditAnggota && detailMember.statusKeanggotaan !== 'Arsip' && (
                <button type="button" onClick={() => { setDetailOpen(false); openEdit(detailMember); }} className={btnPrimary}>
                  <Edit3 className="h-4 w-4" /> Edit Data
                </button>
              )}
            </div>
          </div>
        )}
      >
        {detailLoading ? (
          <TableSkeleton rows={5} cols={2} />
        ) : detailMember && (
          <div className="space-y-4">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F2F4F7] dark:bg-[#1C2028] w-fit">
              {[
                ['profil', 'Profil'],
                ['jabatan', `Riwayat Jabatan (${riwayatJabatan.length})`],
                ['perubahan', `Riwayat Perubahan (${riwayatPerubahan.length})`],
              ].map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDetailTab(k as typeof detailTab)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                    detailTab === k
                      ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-sm'
                      : 'text-[#6B7280] hover:text-[#111827] dark:hover:text-white'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {detailTab === 'profil' && (
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
                {[
                  ['ID Anggota', detailMember.idAnggotaMissing ? 'Belum diisi' : detailMember.idAnggota],
                  ['NIK', detailMember.nik || '—'],
                  ['Jenis Kelamin', detailMember.jenisKelamin || '—'],
                  ['Tempat, Tgl Lahir', `${detailMember.tempatLahir || '—'}, ${formatIndonesianDate(detailMember.tanggalLahir)}${detailMember.umur ? ` (${detailMember.umur} th)` : ''}`],
                  ['Desa / Kelurahan', detailMember.desaKelurahan || '—'],
                  ['RT / RW', detailMember.rtRw || '—'],
                  ['Alamat Lengkap', detailMember.alamatLengkap || '—'],
                  ['No. Telepon / WA', detailMember.noTelepon || '—'],
                  ['Email', detailMember.email || '—'],
                  ['Jabatan', detailMember.jabatan || '—'],
                  ['Tanggal Bergabung', formatIndonesianDate(detailMember.tanggalBergabung)],
                  ['Status Keanggotaan', detailMember.statusKeanggotaan],
                ].map(([label, val]) => (
                  <div key={label} className="pb-2 border-b border-[#E4E7EC] dark:border-[#262B35]">
                    <dt className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">{label}</dt>
                    <dd className="mt-0.5 font-medium text-[#111827] dark:text-[#F3F4F6]">
                      {label === 'Status Keanggotaan' ? <StatusText status={val} /> : val}
                    </dd>
                  </div>
                ))}
                <div className="sm:col-span-2">
                  <dt className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">Keterangan</dt>
                  <dd className="mt-0.5 text-sm">{detailMember.keterangan || '—'}</dd>
                </div>
              </dl>
            )}

            {detailTab === 'jabatan' && (
              riwayatJabatan.length === 0 ? (
                <EmptyState title="Belum ada riwayat jabatan" description="Perubahan penempatan DPC/DPRt tercatat otomatis jika sheet RIWAYAT_JABATAN aktif." />
              ) : (
                <div className="divide-y divide-[#E4E7EC] dark:divide-[#262B35] text-xs">
                  {riwayatJabatan.map((r) => (
                    <div key={r.idRiwayat + r.timestamp} className="py-2.5 flex items-start justify-between gap-3">
                      <div>
                        <p className="font-semibold">{r.tingkat} · {r.jabatanLama} → {r.jabatanBaru}</p>
                        <p className="text-[#6B7280] mt-0.5">{r.desaKelurahan || 'DPC'} · {r.keterangan}</p>
                      </div>
                      <span className="font-mono text-[#6B7280] shrink-0">{r.tanggalEfektif || r.timestamp.slice(0, 10)}</span>
                    </div>
                  ))}
                </div>
              )
            )}

            {detailTab === 'perubahan' && (
              riwayatPerubahan.length === 0 ? (
                <EmptyState title="Belum ada riwayat perubahan" description="Setiap perubahan profil tercatat jika sheet RIWAYAT_PERUBAHAN sudah diaktifkan di Pengaturan." />
              ) : (
                <div className="divide-y divide-[#E4E7EC] dark:divide-[#262B35] text-xs">
                  {riwayatPerubahan.map((r) => (
                    <div key={r.idRiwayat + r.timestamp} className="py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{r.aksi} oleh {r.diubahOleh}</span>
                        <span className="font-mono text-[#6B7280]">{r.timestamp}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
