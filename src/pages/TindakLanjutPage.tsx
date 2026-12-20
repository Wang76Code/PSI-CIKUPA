import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, ExternalLink, Plus, RefreshCw } from 'lucide-react';
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  getCoordPermissions,
  isTaskOverdue,
} from '../shared/coordinationSchema';
import type {
  CoordUserDoc,
  FollowUpTaskDoc,
  MeetingDoc,
  TaskPriority,
  TaskStatus,
} from '../shared/coordinationSchema';
import {
  createDirectFollowUpTask,
  listFollowUpTasks,
  listMeetings,
  updateFollowUpTask,
} from '../lib/coordinationClient';
import { formatUserFriendlyFirestoreError } from '../lib/firestoreClient';
import { exportToCsv, exportToExcel } from '../lib/exporters';
import type { PrintDocumentSpec } from '../lib/exporters';
import { KpiCard, Modal, StatusText } from '../components/UiPrimitives';

export function TindakLanjutPage({
  coordUser,
  openPrintPreview,
  notify,
}: {
  coordUser: CoordUserDoc;
  openPrintPreview: (spec: PrintDocumentSpec) => void;
  notify: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const perms = useMemo(() => getCoordPermissions(coordUser), [coordUser]);
  const [loading, setLoading] = useState(true);
  const [tasks, setTasks] = useState<FollowUpTaskDoc[]>([]);
  const [meetings, setMeetings] = useState<MeetingDoc[]>([]);

  const [filterStatus, setFilterStatus] = useState('SEMUA');
  const [filterOnlyOverdue, setFilterOnlyOverdue] = useState(false);
  const [search, setSearch] = useState('');

  // Create manual task modal
  const [newOpen, setNewOpen] = useState(false);
  const [newForm, setNewForm] = useState({
    meetingId: '',
    nomorKeputusan: '',
    deskripsi: '',
    penanggungJawab: '',
    tingkatOrganisasi: 'DPC',
    targetPenyelesaian: '',
    prioritas: 'Sedang' as TaskPriority,
  });

  // Update task modal
  const [editTask, setEditTask] = useState<FollowUpTaskDoc | null>(null);
  const [editForm, setEditForm] = useState({
    status: 'Belum dikerjakan' as TaskStatus,
    prioritas: 'Sedang' as TaskPriority,
    penanggungJawab: '',
    targetPenyelesaian: '',
    buktiUrl: '',
    buktiCatatan: '',
    catatanEvaluasi: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [t, m] = await Promise.all([
        listFollowUpTasks(coordUser),
        listMeetings(coordUser, false),
      ]);
      setTasks(t);
      setMeetings(m);
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, [coordUser, notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (filterStatus !== 'SEMUA' && t.status !== filterStatus) return false;
      if (filterOnlyOverdue && !isTaskOverdue(t)) return false;
      if (q && !`${t.nomorKeputusan} ${t.deskripsi} ${t.penanggungJawab} ${t.meetingTitle}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [tasks, filterStatus, filterOnlyOverdue, search]);

  const kpis = useMemo(() => {
    const total = tasks.length;
    const selesai = tasks.filter((t) => t.status === 'Selesai').length;
    const overdue = tasks.filter((t) => isTaskOverdue(t)).length;
    const proses = tasks.filter((t) => t.status === 'Sedang dikerjakan' || t.status === 'Dalam evaluasi').length;
    const pct = total > 0 ? Math.round((selesai / total) * 1000) / 10 : 0;
    return { total, selesai, overdue, proses, pct };
  }, [tasks]);

  const columns = ['No. Keputusan', 'Rapat Sumber', 'Deskripsi Pekerjaan', 'Penanggung Jawab', 'Target', 'Prioritas', 'Status', 'Bukti'];
  const buildRows = () =>
    filtered.map((t) => [
      t.nomorKeputusan || '—',
      t.meetingTitle,
      t.deskripsi,
      t.penanggungJawab || '—',
      t.targetPenyelesaian || '—',
      t.prioritas,
      isTaskOverdue(t) ? `${t.status} (TERLAMBAT)` : t.status,
      t.buktiUrl || t.buktiCatatan || '—',
    ]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-[#111827] dark:text-[#F3F4F6]">
            Monitoring Keputusan & Tindak Lanjut
          </h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Pantau status pelaksanaan keputusan rapat, tenggat waktu, bukti penyelesaian, dan evaluasi.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportToCsv({ filename: 'Tindak-Lanjut-Rapat-PSI-Cikupa', columns, rows: buildRows() })}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={() => void exportToExcel({ filename: 'Tindak-Lanjut-Rapat-PSI-Cikupa', sheetName: 'Tindak Lanjut', title: 'Monitoring Tindak Lanjut Keputusan Rapat', columns, rows: buildRows() })}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> Excel
          </button>
          <button
            type="button"
            onClick={() => openPrintPreview({ kind: 'table', filename: 'Tindak-Lanjut-Rapat-PSI-Cikupa.pdf', title: 'Laporan Tindak Lanjut Keputusan Rapat', columns, rows: buildRows(), orientation: 'landscape' })}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer"
          >
            PDF / Cetak
          </button>
          {perms.canManageTasks && meetings.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setNewForm({ meetingId: meetings[0].id, nomorKeputusan: '', deskripsi: '', penanggungJawab: '', tingkatOrganisasi: meetings[0].tingkat, targetPenyelesaian: '', prioritas: 'Sedang' });
                setNewOpen(true);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#C81E2B] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Tugas Baru
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="Total Tugas" value={kpis.total} />
        <KpiCard label="Sedang Diproses" value={kpis.proses} />
        <KpiCard label="Melewati Tenggat" value={kpis.overdue} emphasis={kpis.overdue > 0} />
        <KpiCard label="Persentase Selesai" value={`${kpis.pct}%`} subtext={`${kpis.selesai} tugas selesai`} />
      </div>

      <div className="flex flex-wrap items-center gap-2.5 p-3 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] text-xs">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari nomor keputusan, deskripsi, PJ..."
          className="px-3 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12] flex-1 min-w-[200px]"
        />
        <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
          <option value="SEMUA">Semua Status</option>
          {TASK_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#B45309]">
          <input type="checkbox" checked={filterOnlyOverdue} onChange={(e) => setFilterOnlyOverdue(e.target.checked)} />
          Hanya Melewati Tenggat
        </label>
        <button type="button" onClick={loadData} className="p-1.5 rounded-lg border hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-[#F8F9FA] dark:bg-[#0D0F12] border-b border-[#E4E7EC] dark:border-[#262B35]">
            <tr>
              <th className="px-4 py-2.5 font-semibold">No. Keputusan</th>
              <th className="px-4 py-2.5 font-semibold">Tugas & Rapat Asal</th>
              <th className="px-4 py-2.5 font-semibold">PJ & Tingkat</th>
              <th className="px-4 py-2.5 font-semibold">Target</th>
              <th className="px-4 py-2.5 font-semibold">Prioritas</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
              <th className="px-4 py-2.5 font-semibold">Bukti</th>
              <th className="px-4 py-2.5 font-semibold text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-[#6B7280]">Belum ada tugas tindak lanjut pada filter ini.</td>
              </tr>
            ) : (
              filtered.map((t) => {
                const overdue = isTaskOverdue(t);
                return (
                  <tr key={t.id} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/50">
                    <td className="px-4 py-2.5 font-mono text-[11px] whitespace-nowrap">{t.nomorKeputusan}</td>
                    <td className="px-4 py-2.5 max-w-xs">
                      <p className="font-medium text-[#111827] dark:text-[#F3F4F6]">{t.deskripsi}</p>
                      <p className="text-[11px] text-[#6B7280] truncate">{t.meetingTitle}</p>
                    </td>
                    <td className="px-4 py-2.5">
                      <p>{t.penanggungJawab || '—'}</p>
                      <p className="text-[11px] text-[#6B7280]">{t.tingkatOrganisasi}</p>
                    </td>
                    <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                      <span className={overdue ? 'text-[#B91C1C] font-semibold inline-flex items-center gap-1' : ''}>
                        {overdue && <AlertTriangle className="h-3 w-3" />}
                        {t.targetPenyelesaian || '—'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">{t.prioritas}</td>
                    <td className="px-4 py-2.5"><StatusText status={t.status} /></td>
                    <td className="px-4 py-2.5">
                      {t.buktiUrl ? (
                        <a href={t.buktiUrl} target="_blank" rel="noopener noreferrer" className="text-[#2563EB] hover:underline inline-flex items-center gap-1">
                          <ExternalLink className="h-3 w-3" /> Bukti
                        </a>
                      ) : (
                        <span className="text-[#6B7280]">{t.buktiCatatan ? 'Catatan' : '—'}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setEditTask(t);
                          setEditForm({
                            status: t.status,
                            prioritas: t.prioritas,
                            penanggungJawab: t.penanggungJawab,
                            targetPenyelesaian: t.targetPenyelesaian,
                            buktiUrl: t.buktiUrl,
                            buktiCatatan: t.buktiCatatan,
                            catatanEvaluasi: t.catatanEvaluasi,
                          });
                        }}
                        className="text-[#C81E2B] font-semibold hover:underline cursor-pointer"
                      >
                        Perbarui
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Create Task Modal */}
      <Modal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="Tambah Tugas Tindak Lanjut"
        footer={
          <>
            <button type="button" onClick={() => setNewOpen(false)} className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer">Batal</button>
            <button
              type="button"
              onClick={async () => {
                const meeting = meetings.find((m) => m.id === newForm.meetingId);
                if (!meeting || !newForm.deskripsi.trim()) return notify('error', 'Pilih rapat dan isi deskripsi pekerjaan.');
                await createDirectFollowUpTask(coordUser, meeting, newForm);
                notify('success', 'Tugas tindak lanjut ditambahkan.');
                setNewOpen(false);
                await loadData();
              }}
              className="px-4 py-1.5 rounded-lg bg-[#C81E2B] text-white text-xs font-semibold cursor-pointer"
            >
              Simpan Tugas
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-medium mb-1">Rapat Sumber *</label>
            <select value={newForm.meetingId} onChange={(e) => setNewForm({ ...newForm, meetingId: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
              {meetings.map((m) => <option key={m.id} value={m.id}>{m.nomorAgenda} — {m.judul}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Nomor Keputusan</label>
              <input value={newForm.nomorKeputusan} onChange={(e) => setNewForm({ ...newForm, nomorKeputusan: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" placeholder="KEP/01/2026" />
            </div>
            <div>
              <label className="block font-medium mb-1">Prioritas</label>
              <select value={newForm.prioritas} onChange={(e) => setNewForm({ ...newForm, prioritas: e.target.value as TaskPriority })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
                {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block font-medium mb-1">Deskripsi Pekerjaan *</label>
            <textarea rows={3} value={newForm.deskripsi} onChange={(e) => setNewForm({ ...newForm, deskripsi: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Penanggung Jawab</label>
              <input value={newForm.penanggungJawab} onChange={(e) => setNewForm({ ...newForm, penanggungJawab: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
            </div>
            <div>
              <label className="block font-medium mb-1">Target Penyelesaian</label>
              <input type="date" value={newForm.targetPenyelesaian} onChange={(e) => setNewForm({ ...newForm, targetPenyelesaian: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
            </div>
          </div>
        </div>
      </Modal>

      {/* Edit Task Modal */}
      <Modal
        open={Boolean(editTask)}
        onClose={() => setEditTask(null)}
        title="Perbarui Tindak Lanjut"
        subtitle={editTask?.nomorKeputusan}
        footer={
          <>
            <button type="button" onClick={() => setEditTask(null)} className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer">Batal</button>
            <button
              type="button"
              onClick={async () => {
                if (!editTask) return;
                try {
                  await updateFollowUpTask(coordUser, editTask, editForm);
                  notify('success', 'Tugas tindak lanjut diperbarui.');
                  setEditTask(null);
                  await loadData();
                } catch (err) {
                  notify('error', formatUserFriendlyFirestoreError(err));
                }
              }}
              className="px-4 py-1.5 rounded-lg bg-[#C81E2B] text-white text-xs font-semibold cursor-pointer"
            >
              Simpan Perubahan
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Status Pekerjaan</label>
              <select value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value as TaskStatus })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
                {TASK_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Prioritas</label>
              <select value={editForm.prioritas} onChange={(e) => setEditForm({ ...editForm, prioritas: e.target.value as TaskPriority })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
                {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Penanggung Jawab</label>
              <input value={editForm.penanggungJawab} onChange={(e) => setEditForm({ ...editForm, penanggungJawab: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
            </div>
            <div>
              <label className="block font-medium mb-1">Target Penyelesaian</label>
              <input type="date" value={editForm.targetPenyelesaian} onChange={(e) => setEditForm({ ...editForm, targetPenyelesaian: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
            </div>
          </div>
          <div>
            <label className="block font-medium mb-1">Tautan Bukti Penyelesaian (HTTPS URL)</label>
            <input value={editForm.buktiUrl} onChange={(e) => setEditForm({ ...editForm, buktiUrl: e.target.value })} placeholder="https://drive.google.com/..." className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Catatan Bukti</label>
            <textarea rows={2} value={editForm.buktiCatatan} onChange={(e) => setEditForm({ ...editForm, buktiCatatan: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Catatan Evaluasi</label>
            <textarea rows={2} value={editForm.catatanEvaluasi} onChange={(e) => setEditForm({ ...editForm, catatanEvaluasi: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
        </div>
      </Modal>
    </div>
  );
}
