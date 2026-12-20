import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Download, Printer, RefreshCw } from 'lucide-react';
import type { DashboardPayload } from '../shared/schema';
import { apiRequest } from '../lib/api';
import { exportToPdf } from '../lib/exporters';
import type { PageSharedProps } from '../lib/types';
import { EmptyState, ErrorBanner, KpiCard, btnPrimary, btnSecondary } from '../components/UiPrimitives';

const GENDER_COLORS = ['#1F2937', '#C81E2B'];
const STATUS_COLORS = ['#15803D', '#D97706', '#991B1B'];
const PENGURUS_COLORS = ['#C81E2B', '#1F2937', '#6B7280'];

function ChartPanel({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-5">
      <div className="mb-4">
        <h2 className="font-display text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">{title}</h2>
        {subtitle && <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

export function DashboardPage({
  refreshKey,
  customLogoUrl,
  notify,
  onNavigate,
  onFilterAnggotaDesa,
  onDataChanged,
  openPrintPreview,
  onOpenAuditTab,
}: PageSharedProps & {
  onFilterAnggotaDesa: (desa: string) => void;
  onOpenAuditTab: () => void;
}) {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = (force = false) => {
    setLoading(true);
    setError(null);
    apiRequest<DashboardPayload>('/dashboard', { query: force ? { refresh: '1' } : undefined })
      .then((res) => {
        setData(res);
        if (force) onDataChanged(res.syncedAt);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat dashboard.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {[1, 2].map((i) => (
            <div key={i} className="h-72 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !data) {
    return <ErrorBanner message={error} onRetry={() => load(true)} />;
  }

  if (!data) return null;

  const { kpis, charts, rekapDesa, auditHint, recentLogs } = data;
  const totalGender = kpis.lakiLaki + kpis.perempuan;
  const formatPct = (part: number, whole: number) =>
    whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '0.0%';
  const lakiPct = formatPct(kpis.lakiLaki, totalGender);
  const perempuanPct = formatPct(kpis.perempuan, totalGender);
  const totalStatus = kpis.anggotaAktif + kpis.anggotaBelumVerifikasi + kpis.anggotaTidakAktif;
  const hasMigrationHint = auditHint.unmigratedVillageRows > 0 || auditHint.unmigratedDpcRows > 0;

  const buildSummarySpec = () => {
    const dateStr = new Date().toISOString().slice(0, 10);
    const totalPct = formatPct(kpis.anggotaAktif, kpis.totalAnggota);
    return {
      kind: 'table' as const,
      filename: `ringkasan-organisasi-psi-cikupa-${dateStr}.pdf`,
      title: 'Ringkasan Organisasi & Rekapitulasi Wilayah',
      subtitle: `${data.scopeLabel} · Sinkron terakhir ${data.syncedAt}`,
      summaryItems: [
        { label: 'Total Anggota', value: kpis.totalAnggota },
        { label: 'Anggota Aktif', value: kpis.anggotaAktif },
        { label: 'Belum Verifikasi', value: kpis.anggotaBelumVerifikasi },
        { label: 'Tidak Aktif', value: kpis.anggotaTidakAktif },
        { label: 'Laki-laki', value: `${kpis.lakiLaki} (${lakiPct})` },
        { label: 'Perempuan', value: `${kpis.perempuan} (${perempuanPct})` },
        { label: 'Pengurus DPC', value: kpis.totalPengurusDpc },
        { label: 'Pengurus DPRt', value: kpis.totalPengurusDprt },
      ],
      columns: ['No', 'Desa / Kelurahan', 'Kode', 'Total', 'Aktif', 'Belum Verif.', 'Tidak Aktif', 'L (%)', 'P (%)', '% Aktif', 'DPRt'],
      rows: [
        ...rekapDesa.map((w, idx) => {
          const total = w.totalAnggota ?? 0;
          const aktif = w.aktif ?? 0;
          const lCount = w.lakiLaki ?? 0;
          const pCount = w.perempuan ?? 0;
          const gTotal = lCount + pCount;
          return [
            idx + 1,
            w.desaKelurahan,
            w.kodeDesa,
            total,
            aktif,
            w.belumVerifikasi ?? 0,
            w.tidakAktif ?? 0,
            `${lCount} (${formatPct(lCount, gTotal)})`,
            `${pCount} (${formatPct(pCount, gTotal)})`,
            formatPct(aktif, total),
            w.jumlahDprt ?? 0,
          ];
        }),
        [
          '',
          `TOTAL (${rekapDesa.length} WILAYAH)`,
          '',
          kpis.totalAnggota,
          kpis.anggotaAktif,
          kpis.anggotaBelumVerifikasi,
          kpis.anggotaTidakAktif,
          `${kpis.lakiLaki} (${lakiPct})`,
          `${kpis.perempuan} (${perempuanPct})`,
          totalPct,
          kpis.totalPengurusDprt,
        ],
      ],
      orientation: 'landscape' as const,
      showSignature: true,
      logSource: 'DASHBOARD',
    };
  };

  const handleDownloadPdf = async () => {
    try {
      const spec = buildSummarySpec();
      await exportToPdf({ ...spec, customLogoUrl });
      apiRequest('/logs/export', { method: 'POST', body: { sumber: 'DASHBOARD', format: 'pdf', detail: `${rekapDesa.length} wilayah` } }).catch(() => {});
      notify('success', 'Ringkasan organisasi PDF berhasil diunduh.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal membuat file PDF ringkasan.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Page heading */}
      <div className="flex flex-wrap items-end justify-between gap-3 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#111827] dark:text-[#F3F4F6]">
            Ringkasan Organisasi
          </h1>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5 tabular-nums">
            {data.scopeLabel} · Sinkron terakhir {data.syncedAt}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleDownloadPdf} className={btnSecondary}>
            <Download className="h-4 w-4" /> PDF
          </button>
          <button type="button" onClick={() => openPrintPreview(buildSummarySpec())} className={btnSecondary}>
            <Printer className="h-4 w-4" /> Cetak A4
          </button>
          <button type="button" onClick={() => load(true)} disabled={loading} className={btnSecondary}>
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Perbarui Data
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => load(true)} />}

      {/* Live audit migration banner */}
      {hasMigrationHint && (
        <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-lg border border-[#FCD34D] dark:border-[#854D0E] bg-[#FFFBEB] dark:bg-[#2A1F0B]">
          <div className="space-y-0.5 min-w-0">
            <p className="text-sm font-semibold text-[#92400E] dark:text-[#FDE68A]">
              Data lama pada sheet wilayah siap dimigrasi ke sheet master
            </p>
            <p className="text-xs text-[#92400E]/90 dark:text-[#FDE68A]/80">
              Terdeteksi {auditHint.unmigratedVillageRows} baris kader di 14 sheet wilayah dan {auditHint.unmigratedDpcRows} baris di DATA DPC CIKUPA yang belum masuk ke ANGGOTA / PENGURUS_DPC.
            </p>
          </div>
          <button type="button" onClick={onOpenAuditTab} className={btnPrimary}>
            Buka Audit & Migrasi
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Primary 4 KPI cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Total Anggota"
          value={kpis.totalAnggota}
          subtext="Data aktif, nonaktif & belum verifikasi"
          emphasis
          onClick={() => onNavigate('anggota')}
        />
        <KpiCard
          label="Pengurus DPC"
          value={kpis.totalPengurusDpc}
          subtext="Struktur aktif tingkat kecamatan"
          onClick={() => onNavigate('pengurus-dpc')}
        />
        <KpiCard
          label="Pengurus DPRt"
          value={kpis.totalPengurusDprt}
          subtext="Struktur aktif tingkat desa/kelurahan"
          onClick={() => onNavigate('pengurus-dprt')}
        />
        <KpiCard
          label="Desa / Kelurahan"
          value={kpis.totalDesa}
          subtext="Basis wilayah dalam cakupan akses"
          onClick={() => onNavigate('wilayah')}
        />
      </div>

      {/* Secondary 8 KPI strip (hairline-divided flat grid, completing all 12 required stats) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] divide-y sm:divide-y-0 divide-x divide-[#E4E7EC] dark:divide-[#262B35] overflow-hidden">
        {[
          { label: 'Anggota Aktif', value: kpis.anggotaAktif, tone: 'text-[#15803D] dark:text-[#4ADE80]' },
          { label: 'Tidak Aktif', value: kpis.anggotaTidakAktif, tone: 'text-[#B91C1C] dark:text-[#F87171]' },
          { label: 'Belum Verifikasi', value: kpis.anggotaBelumVerifikasi, tone: 'text-[#B45309] dark:text-[#FBBF24]' },
          { label: 'Laki-laki', value: kpis.lakiLaki, tone: 'text-[#111827] dark:text-[#F3F4F6]', pct: lakiPct },
          { label: 'Perempuan', value: kpis.perempuan, tone: 'text-[#111827] dark:text-[#F3F4F6]', pct: perempuanPct },
          { label: 'Total Rapat', value: kpis.totalRapat, tone: 'text-[#111827] dark:text-[#F3F4F6]' },
          { label: 'Total Kegiatan', value: kpis.totalKegiatan, tone: 'text-[#111827] dark:text-[#F3F4F6]' },
          { label: 'Total Kehadiran', value: kpis.totalKehadiran, tone: 'text-[#111827] dark:text-[#F3F4F6]' },
        ].map((item) => (
          <div key={item.label} className="p-3.5 sm:p-4">
            <p className="text-[11px] font-medium text-[#6B7280] dark:text-[#9CA3AF] truncate">{item.label}</p>
            <p className={`mt-1 font-mono text-xl font-semibold tabular-nums ${item.tone}`}>
              {item.value.toLocaleString('id-ID')}
            </p>
            {'pct' in item && item.pct && (
              <p className="mt-0.5 font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
                {item.pct}
              </p>
            )}
          </div>
        ))}
      </div>

      {/* Charts Row 1: Per Desa + Gender */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8">
          <ChartPanel title="Jumlah Anggota per Desa / Kelurahan" subtitle="Total kader terdaftar (tidak termasuk arsip)">
            {kpis.totalAnggota === 0 ? (
              <EmptyState title="Belum ada data anggota" description="Tambahkan anggota atau jalankan migrasi/import dari spreadsheet untuk menampilkan grafik." />
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.perDesa} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" vertical={false} />
                    <XAxis dataKey="kode" tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      labelFormatter={(_label, payload) => {
                        const row = payload?.[0]?.payload as { desa?: string } | undefined;
                        return row?.desa ?? '';
                      }}
                    />
                    <Bar dataKey="total" name="Total Anggota" fill="#C81E2B" radius={[4, 4, 0, 0]} maxBarSize={36} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </ChartPanel>
        </div>

        <div className="lg:col-span-4">
          <ChartPanel
            title="Perbandingan Jenis Kelamin"
            subtitle={
              totalGender > 0
                ? `${lakiPct} L (${kpis.lakiLaki.toLocaleString('id-ID')}) · ${perempuanPct} P (${kpis.perempuan.toLocaleString('id-ID')})`
                : 'Belum ada data'
            }
          >
            {totalGender === 0 ? (
              <EmptyState title="Belum ada data" description="Distribusi gender akan muncul setelah data anggota terisi." />
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={charts.gender} dataKey="value" nameKey="name" innerRadius={58} outerRadius={88} paddingAngle={2}>
                      {charts.gender.map((_, i) => (
                        <Cell key={i} fill={GENDER_COLORS[i % GENDER_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value: unknown) => {
                        const num = Number(value ?? 0);
                        return `${num.toLocaleString('id-ID')} (${formatPct(num, totalGender)})`;
                      }}
                    />
                    <Legend
                      verticalAlign="bottom"
                      height={28}
                      iconType="square"
                      formatter={(value: string) => {
                        const row = charts.gender.find((g) => g.name === value);
                        const num = row?.value ?? 0;
                        return `${value} (${formatPct(num, totalGender)})`;
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </ChartPanel>
        </div>
      </div>

      {/* Charts Row 2: Status + Pengurus DPC/DPRt + Pertumbuhan */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <ChartPanel title="Status Keanggotaan" subtitle="Distribusi verifikasi kader">
          {totalStatus === 0 ? (
            <EmptyState title="Belum ada data" description="Status keanggotaan tampil di sini." />
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={charts.status} dataKey="value" nameKey="name" innerRadius={48} outerRadius={76} paddingAngle={2}>
                    {charts.status.map((_, i) => (
                      <Cell key={i} fill={STATUS_COLORS[i % STATUS_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend verticalAlign="bottom" height={28} iconType="square" />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartPanel>

        <ChartPanel title="Pengurus DPC & DPRt" subtitle="Komposisi struktur organisasi">
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.pengurus} margin={{ top: 8, right: 8, left: -16, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                <Tooltip />
                <Bar dataKey="value" name="Jumlah" radius={[4, 4, 0, 0]} maxBarSize={48}>
                  {charts.pengurus.map((_, i) => (
                    <Cell key={i} fill={PENGURUS_COLORS[i % PENGURUS_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        <ChartPanel title="Pertumbuhan Anggota per Bulan" subtitle="12 bulan terakhir (berdasarkan tanggal bergabung)">
          {charts.pertumbuhan.length === 0 ? (
            <EmptyState title="Belum ada tanggal bergabung" description="Isi Tanggal Bergabung pada data anggota untuk melihat tren bulanan." />
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={charts.pertumbuhan} margin={{ top: 8, right: 8, left: -16, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" vertical={false} />
                  <XAxis dataKey="bulan" tick={{ fontSize: 10, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                  <Tooltip />
                  <Area type="monotone" dataKey="kumulatif" name="Kumulatif" stroke="#C81E2B" fill="#C81E2B" fillOpacity={0.12} strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartPanel>
      </div>

      {/* Charts Row 3: Jabatan recap + Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7">
          <ChartPanel title="Rekap Anggota Berdasarkan Jabatan" subtitle="10 jabatan terbanyak">
            {charts.perJabatan.length === 0 ? (
              <EmptyState title="Belum ada data" description="Rekap jabatan akan muncul saat anggota terdaftar." />
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.perJabatan} layout="vertical" margin={{ top: 4, right: 16, left: 10, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="jabatan" width={140} tick={{ fontSize: 11, fill: '#4B5563' }} axisLine={false} tickLine={false} />
                    <Tooltip />
                    <Bar dataKey="jumlah" name="Jumlah" fill="#1F2937" radius={[0, 4, 4, 0]} maxBarSize={20} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </ChartPanel>
        </div>

        <div className="lg:col-span-5">
          <ChartPanel title="Aktivitas Terbaru" subtitle="Catatan perubahan terakhir di database">
            {recentLogs.length === 0 ? (
              <EmptyState title="Belum ada aktivitas" description="Setiap aksi pengguna tercatat otomatis di LOG_AKTIVITAS." />
            ) : (
              <ul className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                {recentLogs.map((l, i) => (
                  <li key={`${l.timestamp}-${i}`} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#111827] dark:text-[#F3F4F6] truncate">
                        {l.aksi} · {l.sumber}
                      </span>
                      <span className="font-mono text-[11px] text-[#6B7280] shrink-0">{l.timestamp.slice(5, 16)}</span>
                    </div>
                    <p className="text-xs text-[#4B5563] dark:text-[#9CA3AF] mt-0.5 line-clamp-1">
                      {l.user}: {l.keterangan}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </ChartPanel>
        </div>
      </div>

      {/* Rekapitulasi 14 Desa Table */}
      <section className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E4E7EC] dark:border-[#262B35] flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
              Rekapitulasi Keanggotaan Tingkat Desa & Kelurahan
            </h2>
            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">Klik baris desa untuk membuka daftar anggotanya</p>
          </div>
          <button type="button" onClick={() => onNavigate('wilayah')} className="text-xs font-medium text-[#C81E2B] hover:underline whitespace-nowrap">
            Kelola Wilayah
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs font-medium text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
              <tr>
                <th className="px-4 py-2.5 w-12 text-right">No</th>
                <th className="px-4 py-2.5">Desa / Kelurahan</th>
                <th className="px-4 py-2.5">Kode</th>
                <th className="px-4 py-2.5 text-right">Total</th>
                <th className="px-4 py-2.5 text-right">Aktif</th>
                <th className="px-4 py-2.5 text-right">Belum Verif.</th>
                <th className="px-4 py-2.5 text-right">Tidak Aktif</th>
                <th className="px-4 py-2.5 text-right">L</th>
                <th className="px-4 py-2.5 text-right">P</th>
                <th className="px-4 py-2.5 text-right">% Aktif</th>
                <th className="px-4 py-2.5 text-right">DPRt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {rekapDesa.map((w, idx) => {
                const total = w.totalAnggota ?? 0;
                const aktif = w.aktif ?? 0;
                const lCount = w.lakiLaki ?? 0;
                const pCount = w.perempuan ?? 0;
                const gTotal = lCount + pCount;
                const pct = formatPct(aktif, total);
                return (
                  <tr
                    key={w.kodeDesa + w.desaKelurahan}
                    onClick={() => onFilterAnggotaDesa(w.desaKelurahan)}
                    className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028] cursor-pointer"
                  >
                    <td className="px-4 py-2.5 text-right text-[#6B7280] font-mono text-xs">{idx + 1}</td>
                    <td className="px-4 py-2.5 font-medium text-[#111827] dark:text-[#F3F4F6] whitespace-nowrap">{w.desaKelurahan}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-[#6B7280]">{w.kodeDesa}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold">{total}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#15803D] dark:text-[#4ADE80]">{aktif}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#B45309] dark:text-[#FBBF24]">{w.belumVerifikasi ?? 0}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#B91C1C] dark:text-[#F87171]">{w.tidakAktif ?? 0}</td>
                    <td className="px-4 py-2.5 text-right font-mono whitespace-nowrap">
                      <span>{lCount}</span>
                      <span className="ml-1 text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">({formatPct(lCount, gTotal)})</span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono whitespace-nowrap">
                      <span>{pCount}</span>
                      <span className="ml-1 text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">({formatPct(pCount, gTotal)})</span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-[#6B7280]">{pct}</td>
                    <td className="px-4 py-2.5 text-right font-mono">{w.jumlahDprt ?? 0}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-[#F8F9FA] dark:bg-[#1C2028] font-semibold text-xs border-t border-[#E4E7EC] dark:border-[#262B35]">
              <tr>
                <td colSpan={3} className="px-4 py-2.5">TOTAL ({rekapDesa.length} WILAYAH)</td>
                <td className="px-4 py-2.5 text-right font-mono">{kpis.totalAnggota}</td>
                <td className="px-4 py-2.5 text-right font-mono">{kpis.anggotaAktif}</td>
                <td className="px-4 py-2.5 text-right font-mono">{kpis.anggotaBelumVerifikasi}</td>
                <td className="px-4 py-2.5 text-right font-mono">{kpis.anggotaTidakAktif}</td>
                <td className="px-4 py-2.5 text-right font-mono whitespace-nowrap">
                  <span>{kpis.lakiLaki}</span>
                  <span className="ml-1 text-[11px] font-normal text-[#6B7280] dark:text-[#9CA3AF]">({lakiPct})</span>
                </td>
                <td className="px-4 py-2.5 text-right font-mono whitespace-nowrap">
                  <span>{kpis.perempuan}</span>
                  <span className="ml-1 text-[11px] font-normal text-[#6B7280] dark:text-[#9CA3AF]">({perempuanPct})</span>
                </td>
                <td className="px-4 py-2.5 text-right font-mono">
                  {formatPct(kpis.anggotaAktif, kpis.totalAnggota)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono">{kpis.totalPengurusDprt}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </div>
  );
}
