import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, CalendarDays, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  COORD_MODULE_TITLE,
  DEFAULT_MEETING_TYPES,
  MEETING_LEVELS,
  formatCoordScopeBadge,
  isTaskOverdue,
} from '../shared/coordinationSchema';
import type {
  CoordUserDoc,
  FollowUpTaskDoc,
  MeetingAttendanceDoc,
  MeetingDecisionDoc,
  MeetingDoc,
} from '../shared/coordinationSchema';
import { OFFICIAL_VILLAGES } from '../shared/schema';
import {
  listDecisions,
  listFollowUpTasks,
  listMeetingAttendance,
  listMeetings,
} from '../lib/coordinationClient';
import { formatUserFriendlyFirestoreError } from '../lib/firestoreClient';
import { KpiCard, StatusText } from '../components/UiPrimitives';

const PIE_COLORS = ['#15803D', '#2563EB', '#D97706', '#6B7280', '#C81E2B'];

export function KoordinasiDashboardPage({
  coordUser,
  onNavigateMeetings,
  onNavigateTasks,
  onNavigateStructure,
  notify,
}: {
  coordUser: CoordUserDoc;
  onNavigateMeetings: () => void;
  onNavigateTasks: () => void;
  onNavigateStructure: () => void;
  notify: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [meetings, setMeetings] = useState<MeetingDoc[]>([]);
  const [attendance, setAttendance] = useState<MeetingAttendanceDoc[]>([]);
  const [decisions, setDecisions] = useState<MeetingDecisionDoc[]>([]);
  const [tasks, setTasks] = useState<FollowUpTaskDoc[]>([]);

  // Filters
  const [filterWilayah, setFilterWilayah] = useState('SEMUA');
  const [filterTingkat, setFilterTingkat] = useState('SEMUA');
  const [filterJenis, setFilterJenis] = useState('SEMUA');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [m, a, d, t] = await Promise.all([
        listMeetings(coordUser, false),
        listMeetingAttendance(),
        listDecisions(undefined, coordUser),
        listFollowUpTasks(coordUser),
      ]);
      setMeetings(m);
      setAttendance(a);
      setDecisions(d);
      setTasks(t);
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, [coordUser, notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredMeetings = useMemo(() => {
    return meetings.filter((m) => {
      if (filterWilayah !== 'SEMUA') {
        if (filterWilayah === 'DPC') {
          if (m.villageCode) return false;
        } else if (m.villageCode !== filterWilayah) {
          return false;
        }
      }
      if (filterTingkat !== 'SEMUA' && m.tingkat !== filterTingkat) return false;
      if (filterJenis !== 'SEMUA' && m.meetingTypeName !== filterJenis) return false;
      if (dateFrom && m.tanggal < dateFrom) return false;
      if (dateTo && m.tanggal > dateTo) return false;
      return true;
    });
  }, [meetings, filterWilayah, filterTingkat, filterJenis, dateFrom, dateTo]);

  const filteredMeetingIds = useMemo(
    () => new Set(filteredMeetings.map((m) => m.id)),
    [filteredMeetings],
  );

  const filteredAttendance = useMemo(
    () => attendance.filter((a) => filteredMeetingIds.has(a.meetingId)),
    [attendance, filteredMeetingIds],
  );

  const filteredDecisions = useMemo(
    () => decisions.filter((d) => filteredMeetingIds.has(d.meetingId)),
    [decisions, filteredMeetingIds],
  );

  const filteredTasks = useMemo(
    () => tasks.filter((t) => filteredMeetingIds.has(t.meetingId)),
    [tasks, filteredMeetingIds],
  );

  const today = new Date().toISOString().slice(0, 10);
  const currentMonth = today.slice(0, 7);

  const kpis = useMemo(() => {
    const totalAll = filteredMeetings.length;
    const totalDpc = filteredMeetings.filter((m) => m.tingkat === 'DPC' || m.tingkat === 'DPC & DPRt' || !m.villageCode).length;
    const totalDprt = filteredMeetings.filter((m) => m.tingkat === 'DPRt' || Boolean(m.villageCode)).length;
    const bulanBerjalan = filteredMeetings.filter((m) => m.tanggal.startsWith(currentMonth)).length;
    const totalPeserta = filteredAttendance.length || filteredMeetings.reduce((acc, m) => acc + (m.totalHadir || 0), 0);
    const totalDiundang = filteredMeetings.reduce((acc, m) => acc + (m.totalDiundang || 0), 0);
    const hadirCount = filteredAttendance.filter((a) => a.statusKehadiran === 'Hadir' || a.statusKehadiran === 'Terlambat').length;
    const denom = filteredAttendance.length > 0 ? filteredAttendance.length : totalDiundang;
    const pctKehadiran = denom > 0 ? Math.round((hadirCount / denom) * 1000) / 10 : 0;

    const totalKeputusan = filteredDecisions.length;
    const belumSelesai = filteredTasks.filter((t) => t.status !== 'Selesai').length;
    const overdue = filteredTasks.filter((t) => isTaskOverdue(t)).length;
    const selesai = filteredTasks.filter((t) => t.status === 'Selesai').length;
    const pctTugas = filteredTasks.length > 0 ? Math.round((selesai / filteredTasks.length) * 1000) / 10 : 0;

    return {
      totalAll,
      totalDpc,
      totalDprt,
      bulanBerjalan,
      totalPeserta,
      pctKehadiran,
      totalKeputusan,
      belumSelesai,
      overdue,
      pctTugas,
    };
  }, [filteredMeetings, filteredAttendance, filteredDecisions, filteredTasks, currentMonth]);

  const dprtChartData = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of OFFICIAL_VILLAGES) map.set(v.nama, 0);
    for (const m of filteredMeetings) {
      if (m.villageName && m.villageName !== 'SEMUA') {
        map.set(m.villageName, (map.get(m.villageName) ?? 0) + 1);
      }
    }
    return Array.from(map.entries()).map(([nama, jumlah]) => ({
      nama: nama.length > 10 ? `${nama.slice(0, 10)}.` : nama,
      full: nama,
      jumlah,
    }));
  }, [filteredMeetings]);

  const monthlyTrendData = useMemo(() => {
    const map = new Map<string, { bulan: string; dpc: number; dprt: number }>();
    for (const m of filteredMeetings) {
      if (!m.tanggal || m.tanggal.length < 7) continue;
      const key = m.tanggal.slice(0, 7);
      const entry = map.get(key) ?? { bulan: key, dpc: 0, dprt: 0 };
      if (m.villageCode) entry.dprt++;
      else entry.dpc++;
      map.set(key, entry);
    }
    return Array.from(map.values()).sort((a, b) => a.bulan.localeCompare(b.bulan)).slice(-8);
  }, [filteredMeetings]);

  const taskStatusData = useMemo(() => {
    const statuses = ['Selesai', 'Sedang dikerjakan', 'Dalam evaluasi', 'Ditunda', 'Belum dikerjakan'];
    return statuses
      .map((name) => ({ name, value: filteredTasks.filter((t) => t.status === name).length }))
      .filter((x) => x.value > 0);
  }, [filteredTasks]);

  const upcomingMeetings = useMemo(
    () =>
      filteredMeetings
        .filter((m) => m.tanggal >= today && m.status !== 'Dibatalkan' && m.status !== 'Selesai')
        .sort((a, b) => a.tanggal.localeCompare(b.tanggal))
        .slice(0, 6),
    [filteredMeetings, today],
  );

  const overdueTasks = useMemo(
    () => filteredTasks.filter((t) => isTaskOverdue(t)).slice(0, 6),
    [filteredTasks],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-[#111827] dark:text-[#F3F4F6]">
            Dashboard Eksekutif Koordinasi & Rapat
          </h1>
          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
            {COORD_MODULE_TITLE} · Cakupan: {formatCoordScopeBadge(coordUser)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onNavigateStructure}
            className="px-3 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#343B48] text-xs font-medium text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer"
          >
            Struktur Organisasi
          </button>
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C81E2B] hover:bg-[#A61722] text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 p-4 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
        <div>
          <label className="block text-[11px] font-medium text-[#6B7280] mb-1">Wilayah</label>
          <select
            value={filterWilayah}
            onChange={(e) => setFilterWilayah(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#0D0F12] text-xs"
          >
            <option value="SEMUA">Seluruh Wilayah</option>
            <option value="DPC">Tingkat DPC Cikupa</option>
            {OFFICIAL_VILLAGES.map((v) => (
              <option key={v.kode} value={v.kode}>
                DPRt {v.nama}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-[#6B7280] mb-1">Tingkat Rapat</label>
          <select
            value={filterTingkat}
            onChange={(e) => setFilterTingkat(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#0D0F12] text-xs"
          >
            <option value="SEMUA">Semua Tingkat</option>
            {MEETING_LEVELS.map((l) => (
              <option key={l} value={l}>{l}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-[#6B7280] mb-1">Jenis Rapat</label>
          <select
            value={filterJenis}
            onChange={(e) => setFilterJenis(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#0D0F12] text-xs"
          >
            <option value="SEMUA">Semua Jenis</option>
            {DEFAULT_MEETING_TYPES.map((t) => (
              <option key={t.code} value={t.name}>{t.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-[#6B7280] mb-1">Dari Tanggal</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#0D0F12] text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-[#6B7280] mb-1">Sampai Tanggal</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#0D0F12] text-xs"
          />
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <KpiCard label="Total Rapat Struktur" value={kpis.totalAll} subtext={`Bulan ini: ${kpis.bulanBerjalan}`} emphasis onClick={onNavigateMeetings} />
        <KpiCard label="Rapat DPC" value={kpis.totalDpc} subtext="Koordinasi & konsolidasi DPC" />
        <KpiCard label="Rapat DPRt" value={kpis.totalDprt} subtext="Aktivitas tingkat desa/kelurahan" />
        <KpiCard label="Total Peserta Tercatat" value={kpis.totalPeserta} subtext={`Tingkat hadir: ${kpis.pctKehadiran}%`} />
        <KpiCard label="Keputusan & Tindak Lanjut" value={kpis.totalKeputusan} subtext={`Selesai: ${kpis.pctTugas}%`} onClick={onNavigateTasks} />
      </div>

      {/* Alert strip for overdue tasks */}
      {kpis.overdue > 0 && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-[#F59E0B]/40 bg-[#FFFBEB] dark:bg-[#291F0B] text-xs">
          <div className="flex items-center gap-2.5 text-[#92400E] dark:text-[#FCD34D]">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Terdapat <strong>{kpis.overdue}</strong> tugas tindak lanjut melewati tenggat waktu dan{' '}
              <strong>{kpis.belumSelesai}</strong> belum selesai.
            </span>
          </div>
          <button
            type="button"
            onClick={onNavigateTasks}
            className="font-semibold text-[#B45309] dark:text-[#FDE68A] underline shrink-0 cursor-pointer"
          >
            Tinjau Sekarang
          </button>
        </div>
      )}

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 p-4 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
          <h2 className="font-display text-sm font-semibold mb-3">Aktivitas Rapat per DPRt (14 Desa/Kelurahan)</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dprtChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" />
                <XAxis dataKey="nama" tick={{ fontSize: 10 }} interval={0} angle={-28} textAnchor="end" height={54} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="jumlah" name="Jumlah Rapat" fill="#C81E2B" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
          <h2 className="font-display text-sm font-semibold mb-3">Status Tindak Lanjut Keputusan</h2>
          {taskStatusData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-[#6B7280]">
              Belum ada data tindak lanjut pada filter ini.
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={taskStatusData} dataKey="value" nameKey="name" cx="50%" cy="46%" outerRadius={72} label>
                    {taskStatusData.map((_, i) => (
                      <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Trend Chart */}
      <div className="p-4 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
        <h2 className="font-display text-sm font-semibold mb-3">Tren Rapat Bulanan (DPC vs DPRt)</h2>
        {monthlyTrendData.length === 0 ? (
          <div className="h-48 flex items-center justify-center text-xs text-[#6B7280]">
            Belum ada riwayat rapat untuk ditampilkan pada grafik tren.
          </div>
        ) : (
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlyTrendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" />
                <XAxis dataKey="bulan" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line type="monotone" dataKey="dpc" name="Rapat DPC" stroke="#C81E2B" strokeWidth={2} />
                <Line type="monotone" dataKey="dprt" name="Rapat DPRt" stroke="#2563EB" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Bottom Operational Lists */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-sm font-semibold flex items-center gap-1.5">
              <CalendarDays className="h-4 w-4 text-[#C81E2B]" /> Agenda Rapat Mendatang
            </h2>
            <button type="button" onClick={onNavigateMeetings} className="text-xs font-medium text-[#C81E2B] hover:underline cursor-pointer">
              Lihat Semua
            </button>
          </div>
          {upcomingMeetings.length === 0 ? (
            <p className="text-xs text-[#6B7280] py-6 text-center">Belum ada agenda rapat mendatang.</p>
          ) : (
            <div className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {upcomingMeetings.map((m) => (
                <div key={m.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#111827] dark:text-[#F3F4F6] truncate">{m.judul}</p>
                    <p className="text-[#6B7280] truncate">{m.nomorAgenda} · {m.lokasi}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono font-medium">{m.tanggal}</p>
                    <StatusText status={m.status} className="text-[11px]" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-sm font-semibold flex items-center gap-1.5">
              <ShieldAlert className="h-4 w-4 text-[#B45309]" /> Tugas Melewati Tenggat Waktu
            </h2>
            <button type="button" onClick={onNavigateTasks} className="text-xs font-medium text-[#C81E2B] hover:underline cursor-pointer">
              Kelola Tindak Lanjut
            </button>
          </div>
          {overdueTasks.length === 0 ? (
            <p className="text-xs text-[#6B7280] py-6 text-center">Tidak ada tugas yang melewati tenggat waktu.</p>
          ) : (
            <div className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {overdueTasks.map((t) => (
                <div key={t.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#111827] dark:text-[#F3F4F6] truncate">{t.deskripsi}</p>
                    <p className="text-[#6B7280] truncate">
                      {t.nomorKeputusan} · PJ: {t.penanggungJawab || '—'}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono font-semibold text-[#B91C1C] dark:text-[#F87171]">{t.targetPenyelesaian}</p>
                    <StatusText status={t.status} className="text-[11px]" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
