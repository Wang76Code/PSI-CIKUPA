import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Download, Edit3, Plus, Printer, Trash2 } from 'lucide-react';
import { OFFICIAL_VILLAGES, normalizeMemberId, validateMemberId } from '../shared/schema';
import type {
  AnggotaRecord,
  JabatanRecord,
  PengurusRecord,
  RiwayatJabatanRecord,
  WilayahRecord,
} from '../shared/schema';
import { apiRequest } from '../lib/api';
import { downloadPrintDocumentPdf, exportToExcel } from '../lib/exporters';
import type { PrintDocumentSpec } from '../lib/exporters';
import type { PageSharedProps } from '../lib/types';
import {
  EmptyState,
  ErrorBanner,
  Modal,
  OfficialLetterhead,
  StatusText,
  TableSkeleton,
  btnPrimary,
  btnSecondary,
  inputClass,
  labelClass,
} from '../components/UiPrimitives';

interface PengurusForm {
  idAnggota: string;
  namaLengkap: string;
  nik: string;
  jenisKelamin: string;
  tempatLahir: string;
  tanggalLahir: string;
  jabatan: string;
  desaKelurahan: string;
  noTelepon: string;
  email: string;
  statusPengurus: 'Aktif' | 'Tidak Aktif';
  keterangan: string;
}

const initForm = (desa = ''): PengurusForm => ({
  idAnggota: '',
  namaLengkap: '',
  nik: '',
  jenisKelamin: '',
  tempatLahir: '',
  tanggalLahir: '',
  jabatan: '',
  desaKelurahan: desa,
  noTelepon: '',
  email: '',
  statusPengurus: 'Aktif',
  keterangan: '',
});

export function PengurusPage({
  tingkat,
  permissions,
  refreshKey,
  customLogoUrl,
  notify,
  confirm,
  onDataChanged,
  onNavigate,
  openPrintPreview,
}: PageSharedProps & { tingkat: 'DPC' | 'DPRt' }) {
  const canManage = tingkat === 'DPC' ? permissions.canManageDpc : permissions.canManageDprt;
  const [tab, setTab] = useState<'daftar' | 'struktur' | 'riwayat'>('daftar');
  const [items, setItems] = useState<PengurusRecord[]>([]);
  const [riwayat, setRiwayat] = useState<RiwayatJabatanRecord[]>([]);
  const [jabatanList, setJabatanList] = useState<JabatanRecord[]>([]);
  const [anggotaList, setAnggotaList] = useState<AnggotaRecord[]>([]);
  const [wilayahOptions, setWilayahOptions] = useState<string[]>(OFFICIAL_VILLAGES.map((v) => v.nama));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [filterDesa, setFilterDesa] = useState(tingkat === 'DPRt' ? permissions.allowedVillage || '' : '');
  const [filterJabatan, setFilterJabatan] = useState('');
  const [filterStatus, setFilterStatus] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PengurusRecord | null>(null);
  const [form, setForm] = useState<PengurusForm>(initForm(permissions.allowedVillage || ''));
  const [linkedMemberId, setLinkedMemberId] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    Promise.all([
      apiRequest<{ items: PengurusRecord[] }>(`/pengurus/${tingkat.toLowerCase()}`),
      apiRequest<{ items: JabatanRecord[] }>('/jabatan', { query: { tingkat } }),
      apiRequest<{ items: RiwayatJabatanRecord[] }>('/riwayat-jabatan', { query: { tingkat } }),
      apiRequest<{ items: WilayahRecord[] }>('/wilayah'),
    ])
      .then(([pRes, jRes, rRes, wRes]) => {
        setItems(pRes.items);
        setJabatanList(jRes.items.filter((j) => j.status.toLowerCase() === 'aktif'));
        setRiwayat(rRes.items);
        if (wRes.items.length > 0) setWilayahOptions(wRes.items.map((w) => w.desaKelurahan));
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat data pengurus.'))
      .finally(() => setLoading(false));
  }, [tingkat]);

  useEffect(() => {
    setFilterDesa(tingkat === 'DPRt' ? permissions.allowedVillage || '' : '');
    setFilterJabatan('');
    setTab('daftar');
    load();
  }, [load, refreshKey, tingkat, permissions.allowedVillage]);

  const openCreate = () => {
    setEditing(null);
    setLinkedMemberId('');
    setForm(initForm(tingkat === 'DPRt' ? filterDesa || permissions.allowedVillage || '' : ''));
    apiRequest<{ items: AnggotaRecord[] }>('/anggota', { query: { pageSize: 1000 } })
      .then((res) => setAnggotaList(res.items))
      .catch(() => {});
    setFormOpen(true);
  };

  const openEdit = (p: PengurusRecord) => {
    setEditing(p);
    setLinkedMemberId('');
    setForm({
      idAnggota: p.idAnggotaMissing ? '' : p.idAnggota,
      namaLengkap: p.namaLengkap,
      nik: p.nikMasked ? '' : p.nik,
      jenisKelamin: p.jenisKelamin,
      tempatLahir: p.tempatLahir,
      tanggalLahir: p.tanggalLahir,
      jabatan: p.jabatan,
      desaKelurahan: p.desaKelurahan,
      noTelepon: p.noTelepon,
      email: p.email,
      statusPengurus: p.statusPengurus === 'Tidak Aktif' ? 'Tidak Aktif' : 'Aktif',
      keterangan: p.keterangan,
    });
    setFormOpen(true);
  };

  const pickMember = (idAnggota: string) => {
    const m = anggotaList.find((a) => a.idAnggota === idAnggota);
    if (!m) {
      setLinkedMemberId('');
      setForm((f) => ({ ...f, idAnggota: '' }));
      return;
    }
    setLinkedMemberId(m.idAnggota);
    setForm((f) => ({
      ...f,
      idAnggota: m.idAnggotaMissing ? '' : m.idAnggota,
      namaLengkap: m.namaLengkap,
      nik: m.nikMasked ? '' : m.nik,
      jenisKelamin: m.jenisKelamin,
      tempatLahir: m.tempatLahir,
      tanggalLahir: m.tanggalLahir,
      desaKelurahan: m.desaKelurahan || f.desaKelurahan,
      noTelepon: m.noTelepon,
      email: m.email,
    }));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleanId = normalizeMemberId(form.idAnggota);
    const idErr = validateMemberId(cleanId);
    if (idErr) {
      notify('error', idErr);
      return;
    }
    confirm({
      title: editing ? `Perbarui Pengurus ${tingkat}?` : `Tetapkan Pengurus ${tingkat}?`,
      description: editing
        ? `Ubah jabatan/data ${form.namaLengkap} menjadi ${form.jabatan} (${form.statusPengurus}). Perubahan akan dicatat di RIWAYAT_JABATAN.`
        : `Tambahkan ${form.namaLengkap} sebagai ${form.jabatan} tingkat ${tingkat}${form.desaKelurahan ? ` (${form.desaKelurahan})` : ''}.`,
      onConfirm: async () => {
        try {
          if (editing) {
            const res = await apiRequest<{ item: PengurusRecord }>(`/pengurus/${tingkat.toLowerCase()}/${encodeURIComponent(editing.idAnggota)}`, {
              method: 'PUT',
              body: { ...form, idAnggota: cleanId, expectedVersion: editing.version },
            });
            notify('success', `Pengurus ${res.item.idAnggota} – ${form.namaLengkap} berhasil diperbarui.`);
          } else {
            const submitId = cleanId || linkedMemberId;
            const res = await apiRequest<{ item: PengurusRecord }>(`/pengurus/${tingkat.toLowerCase()}`, {
              method: 'POST',
              body: { ...form, idAnggota: submitId },
            });
            notify('success', `${form.namaLengkap} (${res.item.idAnggota}) ditetapkan sebagai ${form.jabatan}.`);
          }
          setFormOpen(false);
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menyimpan pengurus.');
        }
      },
    });
  };

  const handleDelete = (p: PengurusRecord) => {
    confirm({
      title: `Lepas dari Pengurus ${tingkat}?`,
      description: `Hapus ${p.namaLengkap} dari daftar PENGURUS_${tingkat.toUpperCase()} (${p.jabatan}).\nData profil anggota di sheet ANGGOTA tetap dipertahankan.`,
      confirmLabel: 'Lepas Jabatan',
      destructive: true,
      onConfirm: async () => {
        try {
          await apiRequest(`/pengurus/${tingkat.toLowerCase()}/${encodeURIComponent(p.idAnggota)}`, { method: 'DELETE' });
          notify('success', `${p.namaLengkap} dilepas dari daftar pengurus ${tingkat}.`);
          onDataChanged();
          load();
        } catch (err) {
          notify('error', err instanceof Error ? err.message : 'Gagal menghapus pengurus.');
        }
      },
    });
  };

  const filtered = items.filter((p) => {
    if (filterDesa && p.desaKelurahan !== filterDesa) return false;
    if (filterJabatan && !p.jabatan.toLowerCase().includes(filterJabatan.toLowerCase())) return false;
    if (filterStatus && p.statusPengurus.toLowerCase() !== filterStatus.toLowerCase()) return false;
    return true;
  });

  const groupedByDesa = new Map<string, PengurusRecord[]>();
  for (const p of filtered) {
    const k = p.desaKelurahan || 'Belum Ditetapkan';
    const arr = groupedByDesa.get(k) ?? [];
    arr.push(p);
    groupedByDesa.set(k, arr);
  }

  const buildPrintSpec = (): PrintDocumentSpec => {
    const dateStr = new Date().toISOString().slice(0, 10);
    const sub = filterDesa ? `Desa / Kelurahan ${filterDesa}` : 'Semua Wilayah';
    if (tab === 'struktur') {
      const groups =
        tingkat === 'DPRt'
          ? [...groupedByDesa.entries()]
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([desaName, rows]) => ({
                heading: `DPRt ${desaName}`,
                members: rows.filter((r) => r.statusPengurus === 'Aktif'),
              }))
              .filter((g) => g.members.length > 0)
          : [{ members: filtered.filter((p) => p.statusPengurus === 'Aktif') }];
      return {
        kind: 'org-structure',
        filename: `struktur-${tingkat.toLowerCase()}-${dateStr}.pdf`,
        title: `Struktur Organisasi ${tingkat} PSI Kecamatan Cikupa`,
        subtitle: sub,
        groups,
        showSignature: true,
        logSource: `PENGURUS_${tingkat}`,
      };
    }
    if (tab === 'riwayat') {
      return {
        kind: 'table',
        filename: `riwayat-jabatan-${tingkat.toLowerCase()}-${dateStr}.pdf`,
        title: `Riwayat Jabatan Pengurus ${tingkat}`,
        subtitle: 'Kabupaten Tangerang',
        columns: ['No', 'Tanggal', 'Nama', 'Desa', 'Jabatan Lama', 'Jabatan Baru', 'Status', 'Dicatat Oleh'],
        rows: riwayat.map((r, i) => [
          i + 1, r.tanggalEfektif || '—', r.namaLengkap, r.desaKelurahan || '—',
          r.jabatanLama || '—', r.jabatanBaru || '—', r.status || '—', r.dicatatOleh || '—',
        ]),
        showSignature: true,
        logSource: `PENGURUS_${tingkat}`,
      };
    }
    const columns = tingkat === 'DPRt'
      ? ['No', 'Desa / Kelurahan', 'Jabatan', 'ID Anggota', 'Nama Lengkap', 'No. HP / WA', 'Status']
      : ['No', 'Jabatan', 'ID Anggota', 'Nama Lengkap', 'Desa / Kelurahan', 'No. HP / WA', 'Email', 'Status'];
    const rows = filtered.map((p, i) =>
      tingkat === 'DPRt'
        ? [i + 1, p.desaKelurahan, p.jabatan, p.idAnggota, p.namaLengkap, p.noTelepon || '—', p.statusPengurus]
        : [i + 1, p.jabatan, p.idAnggota, p.namaLengkap, p.desaKelurahan || '—', p.noTelepon || '—', p.email || '—', p.statusPengurus],
    );
    return {
      kind: 'table',
      filename: `pengurus-${tingkat.toLowerCase()}-${dateStr}.pdf`,
      title: `Daftar Pengurus ${tingkat} PSI Kecamatan Cikupa`,
      subtitle: sub,
      columns,
      rows,
      showSignature: true,
      logSource: `PENGURUS_${tingkat}`,
    };
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    try {
      const dateStr = new Date().toISOString().slice(0, 10);
      if (format === 'xlsx') {
        const columns = tingkat === 'DPRt'
          ? ['No', 'Desa / Kelurahan', 'Jabatan', 'ID Anggota', 'Nama Lengkap', 'No. HP / WA', 'Status']
          : ['No', 'Jabatan', 'ID Anggota', 'Nama Lengkap', 'Desa / Kelurahan', 'No. HP / WA', 'Email', 'Status'];
        const rows = filtered.map((p, i) =>
          tingkat === 'DPRt'
            ? [i + 1, p.desaKelurahan, p.jabatan, p.idAnggota, p.namaLengkap, p.noTelepon || '—', p.statusPengurus]
            : [i + 1, p.jabatan, p.idAnggota, p.namaLengkap, p.desaKelurahan || '—', p.noTelepon || '—', p.email || '—', p.statusPengurus],
        );
        await exportToExcel({
          filename: `pengurus-${tingkat.toLowerCase()}-${dateStr}`,
          sheetName: `PENGURUS_${tingkat}`,
          title: `Daftar Pengurus ${tingkat} PSI Kecamatan Cikupa`,
          columns,
          rows,
        });
      } else {
        await downloadPrintDocumentPdf(buildPrintSpec(), customLogoUrl);
      }
      apiRequest('/logs/export', { method: 'POST', body: { sumber: `PENGURUS_${tingkat}`, format, detail: `${tab} (${filtered.length} baris)` } }).catch(() => {});
      notify('success', `Data pengurus berhasil diunduh (${format.toUpperCase()}).`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal mengekspor data pengurus.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#111827] dark:text-[#F3F4F6]">
            Pengurus {tingkat}
          </h1>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5 tabular-nums">
            {filtered.length} pengurus {tingkat === 'DPC' ? 'tingkat kecamatan' : 'tingkat desa / kelurahan'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => handleExport('xlsx')} className={btnSecondary}>
            <Download className="h-4 w-4" /> Excel
          </button>
          <button type="button" onClick={() => handleExport('pdf')} className={btnSecondary}>
            <Download className="h-4 w-4" /> PDF
          </button>
          <button type="button" onClick={() => openPrintPreview(buildPrintSpec())} className={btnSecondary}>
            <Printer className="h-4 w-4" /> Cetak A4
          </button>
          {canManage && (
            <button type="button" onClick={openCreate} className={btnPrimary}>
              <Plus className="h-4 w-4" /> Tambah Pengurus
            </button>
          )}
        </div>
      </div>

      {/* Tabs + Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#E4E7EC]/60 dark:bg-[#1C2028]">
          {[
            ['daftar', 'Daftar'],
            ['struktur', 'Struktur Organisasi'],
            ['riwayat', `Riwayat Jabatan (${riwayat.length})`],
          ].map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k as typeof tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                tab === k
                  ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-sm'
                  : 'text-[#4B5563] dark:text-[#9CA3AF]'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {tab !== 'riwayat' && (
          <div className="flex flex-wrap items-center gap-2">
            {tingkat === 'DPRt' && (
              <select
                value={filterDesa}
                disabled={!permissions.isAllRegions}
                onChange={(e) => setFilterDesa(e.target.value)}
                aria-label="Filter desa"
                className="px-3 py-1.5 text-xs rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028]"
              >
                <option value="">Semua Desa</option>
                {wilayahOptions.map((w) => <option key={w} value={w}>{w}</option>)}
              </select>
            )}
            <select
              value={filterJabatan}
              onChange={(e) => setFilterJabatan(e.target.value)}
              aria-label="Filter jabatan"
              className="px-3 py-1.5 text-xs rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028]"
            >
              <option value="">Semua Jabatan</option>
              {jabatanList.map((j) => <option key={j.idJabatan} value={j.namaJabatan}>{j.namaJabatan}</option>)}
            </select>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              aria-label="Filter status"
              className="px-3 py-1.5 text-xs rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#1C2028]"
            >
              <option value="">Semua Status</option>
              <option value="Aktif">Aktif</option>
              <option value="Tidak Aktif">Tidak Aktif</option>
            </select>
          </div>
        )}
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading ? (
        <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
          <TableSkeleton rows={6} cols={6} />
        </div>
      ) : tab === 'daftar' ? (
        <div className="space-y-4 print-area">
          {filtered.length === 0 ? (
            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
              <EmptyState
                title={`Belum ada data pengurus ${tingkat}`}
                description={`Tambahkan penempatan pengurus ${tingkat} atau jalankan migrasi dari DATA DPC CIKUPA melalui Pengaturan.`}
                action={canManage ? <button type="button" onClick={openCreate} className={btnPrimary}><Plus className="h-4 w-4" /> Tambah Pengurus</button> : undefined}
              />
            </div>
          ) : tingkat === 'DPRt' ? (
            [...groupedByDesa.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([desaName, rows]) => (
              <section key={desaName} className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden print-break-inside-avoid">
                <div className="px-4 py-2.5 bg-[#F8F9FA] dark:bg-[#1C2028] border-b border-[#E4E7EC] dark:border-[#262B35] flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold">DPRt {desaName}</h2>
                  <span className="text-xs text-[#6B7280] font-mono tabular-nums">{rows.length} pengurus</span>
                </div>
                <PengurusTable rows={rows} canManage={canManage} onEdit={openEdit} onDelete={handleDelete} />
              </section>
            ))
          ) : (
            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
              <PengurusTable rows={filtered} canManage={canManage} onEdit={openEdit} onDelete={handleDelete} />
            </div>
          )}
        </div>
      ) : tab === 'struktur' ? (
        <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-6 print-area">
          <OfficialLetterhead
            title={`Struktur Organisasi ${tingkat} PSI Kecamatan Cikupa`}
            subtitle={filterDesa ? `Wilayah ${filterDesa}` : 'Kabupaten Tangerang'}
            customLogoUrl={customLogoUrl}
          />
          {filtered.filter((p) => p.statusPengurus === 'Aktif').length === 0 ? (
            <EmptyState title="Struktur aktif kosong" description="Belum ada pengurus berstatus Aktif untuk ditampilkan." />
          ) : tingkat === 'DPRt' ? (
            <div className="space-y-6">
              {[...groupedByDesa.entries()].sort(([a], [b]) => a.localeCompare(b, 'id')).map(([desaName, rows]) => {
                const aktif = rows.filter((r) => r.statusPengurus === 'Aktif');
                if (aktif.length === 0) return null;
                return (
                  <div key={desaName} className="print-break-inside-avoid">
                    <h3 className="font-display text-sm font-bold text-[#C81E2B] mb-2.5 pb-1 border-b border-[#E4E7EC] dark:border-[#262B35]">
                      DPRt {desaName}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {aktif.map((p) => (
                        <div key={p.idAnggota + p.jabatan} className="p-3.5 rounded-lg border border-[#E4E7EC] dark:border-[#262B35]">
                          <p className="text-xs font-medium text-[#C81E2B]">{p.jabatan}</p>
                          <p className="font-semibold text-sm mt-0.5">{p.namaLengkap}</p>
                          <p className="text-xs text-[#6B7280] font-mono mt-1">{p.idAnggota}{p.noTelepon ? ` · ${p.noTelepon}` : ''}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {filtered.filter((p) => p.statusPengurus === 'Aktif').map((p) => (
                <div key={p.idAnggota + p.jabatan} className="p-4 rounded-lg border border-[#E4E7EC] dark:border-[#262B35]">
                  <p className="text-xs font-semibold text-[#C81E2B]">{p.jabatan}</p>
                  <p className="font-display font-bold text-base mt-1">{p.namaLengkap}</p>
                  <p className="text-xs text-[#6B7280] mt-1 font-mono">{p.idAnggota}</p>
                  <p className="text-xs text-[#6B7280] mt-0.5">{p.desaKelurahan || '—'}{p.noTelepon ? ` · ${p.noTelepon}` : ''}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
          {riwayat.length === 0 ? (
            <EmptyState title="Belum ada riwayat jabatan" description="Aktifkan sheet RIWAYAT_JABATAN di Pengaturan agar setiap pergantian pengurus tercatat." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs font-medium text-[#4B5563] border-b border-[#E4E7EC] dark:border-[#262B35]">
                  <tr>
                    <th className="px-4 py-2.5">Tanggal</th>
                    <th className="px-4 py-2.5">Nama</th>
                    <th className="px-4 py-2.5">Desa</th>
                    <th className="px-4 py-2.5">Jabatan Lama</th>
                    <th className="px-4 py-2.5">Jabatan Baru</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Dicatat Oleh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35] text-xs">
                  {riwayat.map((r) => (
                    <tr key={r.idRiwayat + r.timestamp}>
                      <td className="px-4 py-2.5 font-mono">{r.tanggalEfektif || r.timestamp.slice(0, 10)}</td>
                      <td className="px-4 py-2.5 font-medium">{r.namaLengkap}</td>
                      <td className="px-4 py-2.5">{r.desaKelurahan || 'DPC'}</td>
                      <td className="px-4 py-2.5 text-[#6B7280]">{r.jabatanLama}</td>
                      <td className="px-4 py-2.5 font-medium">{r.jabatanBaru}</td>
                      <td className="px-4 py-2.5"><StatusText status={r.status} /></td>
                      <td className="px-4 py-2.5 font-mono text-[#6B7280]">{r.dicatatOleh}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Form Modal */}
      <Modal
        open={formOpen}
        title={editing ? `Edit Pengurus ${tingkat}` : `Tambah Pengurus ${tingkat}`}
        onClose={() => setFormOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setFormOpen(false)} className={btnSecondary}>Batal</button>
            <button type="submit" form="pengurus-form" className={btnPrimary}>Simpan</button>
          </>
        }
      >
        <form id="pengurus-form" onSubmit={handleSubmit} className="space-y-3.5">
          {!editing && anggotaList.length > 0 && (
            <div>
              <label className={labelClass}>Ambil dari Data Anggota (opsional, disarankan)</label>
              <select
                value={anggotaList.some((a) => a.idAnggota === (linkedMemberId || form.idAnggota)) ? (linkedMemberId || form.idAnggota) : ''}
                onChange={(e) => pickMember(e.target.value)}
                className={inputClass}
              >
                <option value="">— Pilih anggota atau isi manual di bawah —</option>
                {anggotaList.map((a) => (
                  <option key={`${a.idAnggota}-${a.rowNumber ?? ''}`} value={a.idAnggota}>
                    {a.namaLengkap} ({a.idAnggotaMissing ? 'Belum ada ID' : a.idAnggota} · {a.desaKelurahan})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-12 gap-3.5">
              <div className="sm:col-span-4">
                <label className={labelClass}>ID Anggota</label>
                <input
                  type="text"
                  maxLength={50}
                  value={form.idAnggota}
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase();
                    setLinkedMemberId('');
                    setForm({ ...form, idAnggota: val });
                  }}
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
              <label className={labelClass}>Jabatan ({tingkat}) *</label>
              {jabatanList.length > 0 ? (
                <select required value={form.jabatan} onChange={(e) => setForm({ ...form, jabatan: e.target.value })} className={inputClass}>
                  <option value="">Pilih Jabatan...</option>
                  {jabatanList.map((j) => <option key={j.idJabatan} value={j.namaJabatan}>{j.namaJabatan}</option>)}
                </select>
              ) : (
                <div>
                  <input type="text" required value={form.jabatan} onChange={(e) => setForm({ ...form, jabatan: e.target.value })} placeholder="Isi jabatan atau buat di Master Jabatan" className={inputClass} />
                  <button type="button" onClick={() => { setFormOpen(false); onNavigate('jabatan'); }} className="text-[11px] text-[#C81E2B] hover:underline mt-1">
                    Kelola Master Jabatan →
                  </button>
                </div>
              )}
            </div>
            <div>
              <label className={labelClass}>Desa / Kelurahan {tingkat === 'DPRt' ? '*' : ''}</label>
              <select
                required={tingkat === 'DPRt'}
                disabled={tingkat === 'DPRt' && !permissions.isAllRegions}
                value={form.desaKelurahan}
                onChange={(e) => setForm({ ...form, desaKelurahan: e.target.value })}
                className={inputClass}
              >
                <option value="">Pilih Desa...</option>
                {wilayahOptions.map((w) => <option key={w} value={w}>{w}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>NIK (16 digit)</label>
              <input type="text" maxLength={16} disabled={Boolean(editing && !permissions.canViewFullNik)} value={form.nik} onChange={(e) => setForm({ ...form, nik: e.target.value.replace(/\D/g, '') })} className={`${inputClass} font-mono`} />
            </div>
            <div>
              <label className={labelClass}>Jenis Kelamin</label>
              <select value={form.jenisKelamin} onChange={(e) => setForm({ ...form, jenisKelamin: e.target.value })} className={inputClass}>
                <option value="">Pilih...</option>
                <option value="Laki-laki">Laki-laki</option>
                <option value="Perempuan">Perempuan</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>No. Telepon / WA</label>
              <input type="tel" value={form.noTelepon} onChange={(e) => setForm({ ...form, noTelepon: e.target.value })} className={`${inputClass} font-mono`} />
            </div>
            <div>
              <label className={labelClass}>Email</label>
              <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Status Pengurus</label>
              <select value={form.statusPengurus} onChange={(e) => setForm({ ...form, statusPengurus: e.target.value as 'Aktif' | 'Tidak Aktif' })} className={inputClass}>
                <option value="Aktif">Aktif</option>
                <option value="Tidak Aktif">Tidak Aktif</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Keterangan</label>
              <input type="text" value={form.keterangan} onChange={(e) => setForm({ ...form, keterangan: e.target.value })} className={inputClass} />
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function PengurusTable({
  rows,
  canManage,
  onEdit,
  onDelete,
}: {
  rows: PengurusRecord[];
  canManage: boolean;
  onEdit: (p: PengurusRecord) => void;
  onDelete: (p: PengurusRecord) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm text-left">
        <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs font-medium text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
          <tr>
            <th className="px-4 py-2.5">ID Anggota</th>
            <th className="px-4 py-2.5">Jabatan</th>
            <th className="px-4 py-2.5">Nama Lengkap</th>
            <th className="px-4 py-2.5">Desa / Kelurahan</th>
            <th className="px-4 py-2.5">No. HP / WA</th>
            <th className="px-4 py-2.5">Status</th>
            {canManage && <th className="px-4 py-2.5 text-right no-print">Aksi</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
          {rows.map((p) => (
            <tr key={`${p.idAnggota}-${p.jabatan}-${p.rowNumber}`} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]">
              <td className="px-4 py-2.5 font-mono text-xs text-[#6B7280] whitespace-nowrap">
                {p.idAnggotaMissing ? (
                  <span className="text-[#B45309] dark:text-[#FBBF24]" title="ID Anggota belum terisi di spreadsheet">Belum diisi</span>
                ) : p.idAnggota}
              </td>
              <td className="px-4 py-2.5 font-semibold text-xs whitespace-nowrap">{p.jabatan}</td>
              <td className="px-4 py-2.5 font-medium whitespace-nowrap">{p.namaLengkap}</td>
              <td className="px-4 py-2.5 text-xs whitespace-nowrap">{p.desaKelurahan || '—'}</td>
              <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">{p.noTelepon || '—'}</td>
              <td className="px-4 py-2.5 text-xs"><StatusText status={p.statusPengurus} /></td>
              {canManage && (
                <td className="px-4 py-2.5 text-right whitespace-nowrap no-print">
                  <button type="button" onClick={() => onEdit(p)} className="p-1.5 rounded hover:bg-[#E4E7EC]/60 dark:hover:bg-[#262B35]" title="Edit" aria-label={`Edit ${p.namaLengkap}`}>
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" onClick={() => onDelete(p)} className="p-1.5 rounded hover:bg-[#FEF2F2] dark:hover:bg-[#2F1518] text-[#B91C1C]" title="Lepas" aria-label={`Lepas ${p.namaLengkap}`}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
