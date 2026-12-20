import { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  List,
  MessageCircle,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  ATTENDANCE_STATUSES,
  DEFAULT_MEETING_TYPES,
  INVITATION_RSVP_STATUSES,
  MEETING_LEVELS,
  MEETING_STATUSES,
  TASK_PRIORITIES,
  buildMeetingWhatsAppText,
  buildWhatsAppLink,
  getCoordPermissions,
} from '../shared/coordinationSchema';
import type {
  AttendanceStatus,
  CoordUserDoc,
  InvitationRsvpStatus,
  MeetingAgendaDoc,
  MeetingAttendanceDoc,
  MeetingDecisionDoc,
  MeetingDoc,
  MeetingDocumentDoc,
  MeetingInvitationDoc,
  MeetingLevel,
  MeetingMinutesDoc,
  MeetingPhotoDoc,
  MeetingStatus,
  MeetingTypeDoc,
  MinutesStatus,
  OrgMemberDoc,
  OrganizationDoc,
  TaskPriority,
} from '../shared/coordinationSchema';
import { OFFICIAL_VILLAGES, formatIndonesianDate } from '../shared/schema';
import {
  addMeetingAgenda,
  addMeetingDocument,
  addMeetingInvitations,
  addMeetingPhoto,
  approveMeetingMinutes,
  convertDecisionToTask,
  createDecision,
  createMeeting,
  deleteMeetingAgenda,
  deleteMeetingDocument,
  deleteMeetingInvitation,
  deleteMeetingPhoto,
  getMeetingMinutes,
  listDecisions,
  listMeetingAgendas,
  listMeetingAttendance,
  listMeetingDocuments,
  listMeetingInvitations,
  listMeetingPhotos,
  listMeetingTypes,
  listMeetings,
  listOrgMembers,
  listOrganizations,
  recordMeetingAttendance,
  restoreMeeting,
  saveMeetingMinutes,
  softDeleteMeeting,
  updateAttendanceRecord,
  updateInvitationRsvp,
  updateMeeting,
} from '../lib/coordinationClient';
import { formatUserFriendlyFirestoreError } from '../lib/firestoreClient';
import type { PrintDocumentSpec } from '../lib/exporters';
import { ConfirmRequest, Modal, StatusText } from '../components/UiPrimitives';
import { QrAttendanceModal, buildMeetingCheckInUrl } from '../components/QrAttendanceModal';

type DetailTab = 'agenda' | 'undangan' | 'absensi' | 'notulen' | 'keputusan' | 'dokumen';

export function ManajemenRapatPage({
  coordUser,
  autoOpenMeetingId,
  onClearAutoOpen,
  openPrintPreview,
  notify,
  confirm,
}: {
  coordUser: CoordUserDoc;
  autoOpenMeetingId?: string;
  onClearAutoOpen?: () => void;
  openPrintPreview: (spec: PrintDocumentSpec) => void;
  notify: (type: 'success' | 'error' | 'info', msg: string) => void;
  confirm: (req: ConfirmRequest) => void;
}) {
  const perms = useMemo(() => getCoordPermissions(coordUser), [coordUser]);
  const [viewMode, setViewMode] = useState<'table' | 'calendar'>('table');
  const [showDeleted, setShowDeleted] = useState(false);
  const [loading, setLoading] = useState(true);

  const [meetings, setMeetings] = useState<MeetingDoc[]>([]);
  const [meetingTypes, setMeetingTypes] = useState<MeetingTypeDoc[]>([]);
  const [orgs, setOrgs] = useState<OrganizationDoc[]>([]);
  const [members, setMembers] = useState<OrgMemberDoc[]>([]);

  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('SEMUA');
  const [filterWilayah, setFilterWilayah] = useState('SEMUA');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  // Calendar state
  const [calDate, setCalDate] = useState(() => new Date());

  // Create / Edit meeting modal
  const [formOpen, setFormOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<MeetingDoc | null>(null);
  const [form, setForm] = useState({
    judul: '',
    meetingTypeId: '',
    meetingTypeName: DEFAULT_MEETING_TYPES[0].name as string,
    penyelenggaraId: '',
    penyelenggaraNama: 'DPC PSI Kecamatan Cikupa',
    tingkat: 'DPC' as MeetingLevel,
    villageCode: '',
    villageName: 'SEMUA',
    tanggal: new Date().toISOString().slice(0, 10),
    jamMulai: '19:30',
    jamSelesai: '21:30',
    lokasi: '',
    pimpinanNama: '',
    moderatorNama: '',
    notulisNama: '',
    targetHasil: '',
    ringkasanAgenda: '',
    status: 'Terjadwal' as MeetingStatus,
  });

  // Detail workspace state
  const [selectedMeeting, setSelectedMeeting] = useState<MeetingDoc | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('agenda');
  const [detailLoading, setDetailLoading] = useState(false);
  const [agendas, setAgendas] = useState<MeetingAgendaDoc[]>([]);
  const [invitations, setInvitations] = useState<MeetingInvitationDoc[]>([]);
  const [attendance, setAttendance] = useState<MeetingAttendanceDoc[]>([]);
  const [minutes, setMinutes] = useState<MeetingMinutesDoc | null>(null);
  const [decisions, setDecisions] = useState<MeetingDecisionDoc[]>([]);
  const [documents, setDocuments] = useState<MeetingDocumentDoc[]>([]);
  const [photos, setPhotos] = useState<MeetingPhotoDoc[]>([]);

  // QR Modal
  const [qrMeeting, setQrMeeting] = useState<MeetingDoc | null>(null);
  const [qrBusy, setQrBusy] = useState(false);

  // Sub-forms
  const [agendaForm, setAgendaForm] = useState({ topik: '', pembicara: '', durasiMenit: 15, keterangan: '' });
  const [invForm, setInvForm] = useState({ nama: '', jabatan: '', phone: '', email: '' });
  const [attForm, setAttForm] = useState({ participantName: '', jabatan: '', organizationNama: '', statusKehadiran: 'Hadir' as AttendanceStatus, keterangan: '' });
  const [minForm, setMinForm] = useState({
    pembukaan: '', pokokPembahasan: '', penyampaianLaporan: '', masukanPeserta: '',
    kesimpulan: '', keputusanRingkas: '', penanggungJawab: '', batasWaktu: '', catatanTambahan: '',
    status: 'Draf' as MinutesStatus, notulisName: '',
  });
  const [decForm, setDecForm] = useState({ isiKeputusan: '', penanggungJawab: '', targetPenyelesaian: '', prioritas: 'Sedang' as TaskPriority, autoConvertToTask: true });
  const [docForm, setDocForm] = useState({ namaDokumen: '', kategori: 'Lampiran' as MeetingDocumentDoc['kategori'], url: '', deskripsi: '' });
  const [photoForm, setPhotoForm] = useState({ judul: '', url: '', keterangan: '' });

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const [m, t, o, mb] = await Promise.all([
        listMeetings(coordUser, showDeleted && perms.isSuperAdmin),
        listMeetingTypes(),
        listOrganizations(),
        listOrgMembers(coordUser),
      ]);
      setMeetings(m);
      setMeetingTypes(t);
      setOrgs(o);
      setMembers(mb);
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, [coordUser, showDeleted, perms.isSuperAdmin, notify]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadDetail = useCallback(async (meeting: MeetingDoc) => {
    setDetailLoading(true);
    try {
      const [ag, inv, att, min, dec, docs, ph] = await Promise.all([
        listMeetingAgendas(meeting.id),
        listMeetingInvitations(meeting.id),
        listMeetingAttendance(meeting.id),
        getMeetingMinutes(meeting.id),
        listDecisions(meeting.id),
        listMeetingDocuments(meeting.id),
        listMeetingPhotos(meeting.id),
      ]);
      setAgendas(ag);
      setInvitations(inv);
      setAttendance(att);
      setMinutes(min);
      setDecisions(dec);
      setDocuments(docs);
      setPhotos(ph);
      setMinForm({
        pembukaan: min?.pembukaan ?? '',
        pokokPembahasan: min?.pokokPembahasan ?? '',
        penyampaianLaporan: min?.penyampaianLaporan ?? '',
        masukanPeserta: min?.masukanPeserta ?? '',
        kesimpulan: min?.kesimpulan ?? '',
        keputusanRingkas: min?.keputusanRingkas ?? '',
        penanggungJawab: min?.penanggungJawab ?? '',
        batasWaktu: min?.batasWaktu ?? '',
        catatanTambahan: min?.catatanTambahan ?? '',
        status: min?.status ?? 'Draf',
        notulisName: min?.notulisName ?? meeting.notulisNama ?? coordUser.namaLengkap,
      });
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    } finally {
      setDetailLoading(false);
    }
  }, [coordUser.namaLengkap, notify]);

  const openMeetingDetail = useCallback((m: MeetingDoc, initialTab: DetailTab = 'agenda') => {
    setSelectedMeeting(m);
    setDetailTab(initialTab);
    void loadDetail(m);
  }, [loadDetail]);

  useEffect(() => {
    if (autoOpenMeetingId && meetings.length > 0) {
      const found = meetings.find((m) => m.id === autoOpenMeetingId);
      if (found) {
        openMeetingDetail(found, 'absensi');
        setQrMeeting(found);
        onClearAutoOpen?.();
      }
    }
  }, [autoOpenMeetingId, meetings, openMeetingDetail, onClearAutoOpen]);

  const openNewMeeting = () => {
    setEditTarget(null);
    const defaultVillage = !perms.canViewAllRegions ? coordUser.villageCode : '';
    const vObj = OFFICIAL_VILLAGES.find((v) => v.kode === defaultVillage);
    setForm({
      judul: '',
      meetingTypeId: meetingTypes[0]?.id || '',
      meetingTypeName: meetingTypes[0]?.name || DEFAULT_MEETING_TYPES[0].name,
      penyelenggaraId: orgs[0]?.id || '',
      penyelenggaraNama: orgs[0]?.nama || (defaultVillage ? `DPRt PSI ${vObj?.nama || ''}` : 'DPC PSI Kecamatan Cikupa'),
      tingkat: defaultVillage ? 'DPRt' : 'DPC',
      villageCode: defaultVillage,
      villageName: vObj?.nama || 'SEMUA',
      tanggal: new Date().toISOString().slice(0, 10),
      jamMulai: '19:30',
      jamSelesai: '21:30',
      lokasi: '',
      pimpinanNama: coordUser.namaLengkap,
      moderatorNama: '',
      notulisNama: '',
      targetHasil: '',
      ringkasanAgenda: '',
      status: 'Terjadwal',
    });
    setFormOpen(true);
  };

  const openEditMeeting = (m: MeetingDoc) => {
    setEditTarget(m);
    setForm({
      judul: m.judul,
      meetingTypeId: m.meetingTypeId,
      meetingTypeName: m.meetingTypeName,
      penyelenggaraId: m.penyelenggaraId,
      penyelenggaraNama: m.penyelenggaraNama,
      tingkat: m.tingkat,
      villageCode: m.villageCode,
      villageName: m.villageName,
      tanggal: m.tanggal,
      jamMulai: m.jamMulai,
      jamSelesai: m.jamSelesai,
      lokasi: m.lokasi,
      pimpinanNama: m.pimpinanNama,
      moderatorNama: m.moderatorNama,
      notulisNama: m.notulisNama,
      targetHasil: m.targetHasil,
      ringkasanAgenda: m.ringkasanAgenda,
      status: m.status,
    });
    setFormOpen(true);
  };

  const submitMeeting = async () => {
    if (!form.judul.trim() || !form.lokasi.trim() || !form.tanggal) {
      notify('error', 'Judul rapat, tanggal, dan lokasi wajib diisi.');
      return;
    }
    try {
      if (editTarget) {
        await updateMeeting(coordUser, editTarget, form);
        notify('success', 'Data rapat berhasil diperbarui.');
        if (selectedMeeting?.id === editTarget.id) {
          setSelectedMeeting({ ...editTarget, ...form });
        }
      } else {
        const created = await createMeeting(coordUser, form, meetings.length);
        notify('success', `Rapat baru dibuat: ${created.nomorAgenda}`);
      }
      setFormOpen(false);
      await loadList();
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    }
  };

  const handleSelfCheckIn = async (m: MeetingDoc) => {
    setQrBusy(true);
    try {
      const existingAtt = await listMeetingAttendance(m.id);
      const already = existingAtt.find((a) => a.participantUid === coordUser.uid);
      if (already) {
        notify('info', 'Anda sudah tercatat hadir pada rapat ini.');
        setQrMeeting(null);
        return;
      }
      const presentCount = existingAtt.filter((a) => a.statusKehadiran === 'Hadir' || a.statusKehadiran === 'Terlambat').length;
      await recordMeetingAttendance(
        coordUser,
        m,
        {
          participantUid: coordUser.uid,
          participantName: coordUser.namaLengkap,
          jabatan: coordUser.jabatan || coordUser.role,
          organizationNama: coordUser.villageName || 'DPC Cikupa',
          statusKehadiran: 'Hadir',
          metode: 'QR Code',
          keterangan: 'Check-in mandiri melalui QR Code',
        },
        presentCount,
      );
      notify('success', 'Kehadiran Anda berhasil dicatat (QR Code).');
      setQrMeeting(null);
      if (selectedMeeting?.id === m.id) await loadDetail(m);
      await loadList();
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    } finally {
      setQrBusy(false);
    }
  };

  const handlePrintMinutes = async () => {
    if (!selectedMeeting) return;
    const minDoc: MeetingMinutesDoc = minutes ?? {
      id: selectedMeeting.id,
      meetingId: selectedMeeting.id,
      villageCode: selectedMeeting.villageCode,
      ...minForm,
      disahkanOlehName: '',
      disahkanOlehUid: '',
      disahkanAtStr: '',
    };
    let qrDataUrl: string | null = null;
    try {
      qrDataUrl = await QRCode.toDataURL(buildMeetingCheckInUrl(selectedMeeting), { width: 180, margin: 1 });
    } catch {
      qrDataUrl = null;
    }
    openPrintPreview({
      kind: 'coord-minutes',
      filename: `Notulen-${selectedMeeting.nomorAgenda.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
      meeting: selectedMeeting,
      minutes: minDoc,
      decisions,
      qrDataUrl,
    });
  };

  const filteredMeetings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return meetings.filter((m) => {
      if (filterStatus !== 'SEMUA' && m.status !== filterStatus) return false;
      if (filterWilayah !== 'SEMUA') {
        if (filterWilayah === 'DPC') {
          if (m.villageCode) return false;
        } else if (m.villageCode !== filterWilayah) return false;
      }
      if (q && !`${m.nomorAgenda} ${m.judul} ${m.meetingTypeName} ${m.lokasi} ${m.villageName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [meetings, filterStatus, filterWilayah, search]);

  const totalPages = Math.max(1, Math.ceil(filteredMeetings.length / pageSize));
  const pagedMeetings = filteredMeetings.slice((page - 1) * pageSize, page * pageSize);

  // Calendar math
  const calYear = calDate.getFullYear();
  const calMonth = calDate.getMonth();
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const firstWeekday = new Date(calYear, calMonth, 1).getDay();
  const monthLabel = calDate.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
  const meetingsByDay = useMemo(() => {
    const map = new Map<string, MeetingDoc[]>();
    for (const m of filteredMeetings) {
      const list = map.get(m.tanggal) ?? [];
      list.push(m);
      map.set(m.tanggal, list);
    }
    return map;
  }, [filteredMeetings]);

  // =========================================================================
  // DETAIL WORKSPACE VIEW
  // =========================================================================
  if (selectedMeeting) {
    const m = selectedMeeting;
    const presentCount = attendance.filter((a) => a.statusKehadiran === 'Hadir' || a.statusKehadiran === 'Terlambat').length;
    const attDenom = attendance.length || m.totalDiundang || 0;
    const attPct = attDenom > 0 ? Math.round((presentCount / attDenom) * 100) : 0;
    const waShareUrl = buildWhatsAppLink('', buildMeetingWhatsAppText({ meeting: m, checkInUrl: buildMeetingCheckInUrl(m) }));

    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <button
              type="button"
              onClick={() => setSelectedMeeting(null)}
              className="p-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#343B48] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer"
              aria-label="Kembali ke daftar rapat"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <p className="text-[11px] font-mono text-[#C81E2B] font-semibold">{m.nomorAgenda}</p>
              <h1 className="font-display text-lg font-bold text-[#111827] dark:text-[#F3F4F6]">{m.judul}</h1>
              <p className="text-xs text-[#6B7280]">
                {m.meetingTypeName} · {formatIndonesianDate(m.tanggal)} · {m.jamMulai}{m.jamSelesai ? `-${m.jamSelesai}` : ''} WIB · {m.lokasi}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setQrMeeting(m)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#343B48] text-xs font-medium hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer"
            >
              <QrCode className="h-3.5 w-3.5 text-[#C81E2B]" /> QR Absensi
            </button>
            <a
              href={waShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#15803D]/40 text-[#15803D] dark:text-[#4ADE80] hover:bg-[#F0FDF4] dark:hover:bg-[#0B2616] text-xs font-medium"
            >
              <MessageCircle className="h-3.5 w-3.5" /> Kirim Undangan WA
            </a>
            <button
              type="button"
              onClick={handlePrintMinutes}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C81E2B] hover:bg-[#A61722] text-white text-xs font-semibold cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" /> Cetak / PDF Notulen
            </button>
          </div>
        </div>

        {/* Sub Tabs */}
        <div className="flex flex-wrap gap-1 p-1 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
          {([
            ['agenda', `Agenda (${agendas.length})`],
            ['undangan', `Undangan & RSVP (${invitations.length})`],
            ['absensi', `Absensi (${presentCount}/${attDenom} · ${attPct}%)`],
            ['notulen', `Notulen Digital (${minutes?.status || 'Draf'})`],
            ['keputusan', `Keputusan (${decisions.length})`],
            ['dokumen', `Dokumen & Foto (${documents.length + photos.length})`],
          ] as Array<[DetailTab, string]>).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setDetailTab(k)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                detailTab === k
                  ? 'bg-[#C81E2B] text-white'
                  : 'text-[#4B5563] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028]'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {detailLoading ? (
          <div className="p-10 text-center text-xs text-[#6B7280] bg-white dark:bg-[#14171C] rounded-xl border border-[#E4E7EC] dark:border-[#262B35]">
            <RefreshCw className="h-4 w-4 animate-spin inline mr-2" /> Memuat detail rapat...
          </div>
        ) : (
          <div className="p-4 sm:p-5 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] space-y-4">
            {/* AGENDA TAB */}
            {detailTab === 'agenda' && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs p-3 rounded-lg bg-[#F8F9FA] dark:bg-[#0D0F12]">
                  <div><span className="text-[#6B7280]">Pimpinan:</span> <strong>{m.pimpinanNama || '—'}</strong></div>
                  <div><span className="text-[#6B7280]">Moderator:</span> <strong>{m.moderatorNama || '—'}</strong></div>
                  <div><span className="text-[#6B7280]">Notulis:</span> <strong>{m.notulisNama || '—'}</strong></div>
                  <div className="md:col-span-3"><span className="text-[#6B7280]">Target Hasil:</span> {m.targetHasil || '—'}</div>
                </div>
                {perms.canEditMeeting && (
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                    <input value={agendaForm.topik} onChange={(e) => setAgendaForm({ ...agendaForm, topik: e.target.value })} placeholder="Topik agenda pembahasan" className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
                    <input value={agendaForm.pembicara} onChange={(e) => setAgendaForm({ ...agendaForm, pembicara: e.target.value })} placeholder="Pembicara / Pemateri" className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
                    <button
                      type="button"
                      onClick={async () => {
                        if (!agendaForm.topik.trim()) return notify('error', 'Topik agenda wajib diisi.');
                        await addMeetingAgenda(coordUser, m, { urutan: agendas.length + 1, ...agendaForm });
                        setAgendaForm({ topik: '', pembicara: '', durasiMenit: 15, keterangan: '' });
                        notify('success', 'Agenda ditambahkan.');
                        await loadDetail(m);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#C81E2B] text-white font-semibold cursor-pointer"
                    >
                      + Tambah Agenda
                    </button>
                  </div>
                )}
                <div className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                  {agendas.length === 0 ? (
                    <p className="text-xs text-[#6B7280] py-6 text-center">Belum ada rincian agenda pembahasan.</p>
                  ) : (
                    agendas.map((a) => (
                      <div key={a.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <span className="font-mono text-[#C81E2B] mr-2">#{a.urutan}</span>
                          <span className="font-semibold">{a.topik}</span>
                          <p className="text-[#6B7280]">Pembicara: {a.pembicara || '—'} · Estimasi: {a.durasiMenit} menit</p>
                        </div>
                        {perms.canEditMeeting && (
                          <button type="button" onClick={async () => { await deleteMeetingAgenda(coordUser, a); await loadDetail(m); }} className="text-[#6B7280] hover:text-[#B91C1C] cursor-pointer">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}

            {/* UNDANGAN TAB */}
            {detailTab === 'undangan' && (
              <>
                {perms.canManageInvitations && (
                  <div className="space-y-2 p-3 rounded-lg bg-[#F8F9FA] dark:bg-[#0D0F12]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold">Tambah Penerima Undangan</p>
                      {members.length > 0 && (
                        <button
                          type="button"
                          onClick={async () => {
                            const existingNames = new Set(invitations.map((i) => i.recipientName.toLowerCase()));
                            const targets = members
                              .filter((mb) => mb.statusKepengurusan === 'Aktif' && !existingNames.has(mb.namaLengkap.toLowerCase()))
                              .map((mb) => ({ memberId: mb.id, nama: mb.namaLengkap, jabatan: mb.jabatanNama, phone: mb.noKontak, email: mb.email }));
                            if (targets.length === 0) return notify('info', 'Seluruh pengurus aktif sudah diundang.');
                            const cnt = await addMeetingInvitations(coordUser, m, targets, invitations.length);
                            notify('success', `${cnt} pengurus otomatis diundang.`);
                            await loadDetail(m);
                          }}
                          className="text-xs font-semibold text-[#C81E2B] hover:underline cursor-pointer"
                        >
                          + Undang Semua Pengurus Aktif ({members.filter((x) => x.statusKepengurusan === 'Aktif').length})
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs">
                      <input value={invForm.nama} onChange={(e) => setInvForm({ ...invForm, nama: e.target.value })} placeholder="Nama penerima *" className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                      <input value={invForm.jabatan} onChange={(e) => setInvForm({ ...invForm, jabatan: e.target.value })} placeholder="Jabatan" className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                      <input value={invForm.phone} onChange={(e) => setInvForm({ ...invForm, phone: e.target.value })} placeholder="No. WA (08...)" className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                      <input value={invForm.email} onChange={(e) => setInvForm({ ...invForm, email: e.target.value })} placeholder="Email" className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                      <button
                        type="button"
                        onClick={async () => {
                          if (!invForm.nama.trim()) return notify('error', 'Nama penerima wajib diisi.');
                          await addMeetingInvitations(coordUser, m, [invForm], invitations.length);
                          setInvForm({ nama: '', jabatan: '', phone: '', email: '' });
                          notify('success', 'Undangan digital ditambahkan.');
                          await loadDetail(m);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#C81E2B] text-white font-semibold cursor-pointer"
                      >
                        + Undang
                      </button>
                    </div>
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="border-b border-[#E4E7EC] dark:border-[#262B35]">
                      <tr>
                        <th className="py-2 pr-3 font-semibold">Nama</th>
                        <th className="py-2 pr-3 font-semibold">Jabatan</th>
                        <th className="py-2 pr-3 font-semibold">Kontak</th>
                        <th className="py-2 pr-3 font-semibold">Konfirmasi RSVP</th>
                        <th className="py-2 text-right font-semibold">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                      {invitations.length === 0 ? (
                        <tr><td colSpan={5} className="py-6 text-center text-[#6B7280]">Belum ada penerima undangan.</td></tr>
                      ) : (
                        invitations.map((inv) => (
                          <tr key={inv.id}>
                            <td className="py-2 pr-3 font-medium">{inv.recipientName}</td>
                            <td className="py-2 pr-3">{inv.recipientJabatan || '—'}</td>
                            <td className="py-2 pr-3 font-mono">{inv.recipientPhone || inv.recipientEmail || '—'}</td>
                            <td className="py-2 pr-3">
                              <select
                                value={inv.statusRsvp}
                                onChange={async (e) => {
                                  await updateInvitationRsvp(inv, e.target.value as InvitationRsvpStatus);
                                  notify('success', `RSVP ${inv.recipientName} diperbarui.`);
                                  await loadDetail(m);
                                }}
                                className="px-2 py-1 rounded border text-[11px] bg-white dark:bg-[#0D0F12]"
                              >
                                {INVITATION_RSVP_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                              </select>
                            </td>
                            <td className="py-2 text-right space-x-2">
                              {inv.recipientPhone && (
                                <a
                                  href={buildWhatsAppLink(inv.recipientPhone, buildMeetingWhatsAppText({ meeting: m, checkInUrl: buildMeetingCheckInUrl(m), recipientName: inv.recipientName }))}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[#15803D] hover:underline font-medium"
                                >
                                  WA
                                </a>
                              )}
                              {perms.canManageInvitations && (
                                <button type="button" onClick={async () => { await deleteMeetingInvitation(coordUser, m, inv, invitations.length); await loadDetail(m); }} className="text-[#6B7280] hover:text-[#B91C1C] cursor-pointer">
                                  <Trash2 className="h-3.5 w-3.5 inline" />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {/* ABSENSI TAB */}
            {detailTab === 'absensi' && (
              <>
                {perms.canRecordAttendance && (
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs p-3 rounded-lg bg-[#F8F9FA] dark:bg-[#0D0F12]">
                    <input value={attForm.participantName} onChange={(e) => setAttForm({ ...attForm, participantName: e.target.value })} placeholder="Nama peserta *" className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                    <input value={attForm.jabatan} onChange={(e) => setAttForm({ ...attForm, jabatan: e.target.value })} placeholder="Jabatan" className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                    <select value={attForm.statusKehadiran} onChange={(e) => setAttForm({ ...attForm, statusKehadiran: e.target.value as AttendanceStatus })} className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]">
                      {ATTENDANCE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                    <input value={attForm.keterangan} onChange={(e) => setAttForm({ ...attForm, keterangan: e.target.value })} placeholder="Keterangan" className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                    <button
                      type="button"
                      onClick={async () => {
                        if (!attForm.participantName.trim()) return notify('error', 'Nama peserta wajib diisi.');
                        await recordMeetingAttendance(coordUser, m, { ...attForm, metode: 'Manual' }, presentCount);
                        setAttForm({ participantName: '', jabatan: '', organizationNama: '', statusKehadiran: 'Hadir', keterangan: '' });
                        notify('success', 'Absensi tercatat.');
                        await loadDetail(m);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#C81E2B] text-white font-semibold cursor-pointer"
                    >
                      + Catat Hadir
                    </button>
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="border-b border-[#E4E7EC] dark:border-[#262B35]">
                      <tr>
                        <th className="py-2 pr-3 font-semibold">Nama Peserta</th>
                        <th className="py-2 pr-3 font-semibold">Jabatan</th>
                        <th className="py-2 pr-3 font-semibold">Status</th>
                        <th className="py-2 pr-3 font-semibold">Check-In</th>
                        <th className="py-2 pr-3 font-semibold">Check-Out</th>
                        <th className="py-2 pr-3 font-semibold">Metode</th>
                        <th className="py-2 text-right font-semibold">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                      {attendance.length === 0 ? (
                        <tr><td colSpan={7} className="py-6 text-center text-[#6B7280]">Belum ada catatan absensi.</td></tr>
                      ) : (
                        attendance.map((a) => (
                          <tr key={a.id}>
                            <td className="py-2 pr-3 font-medium">{a.participantName}</td>
                            <td className="py-2 pr-3">{a.jabatan || '—'}</td>
                            <td className="py-2 pr-3"><StatusText status={a.statusKehadiran} /></td>
                            <td className="py-2 pr-3 font-mono">{a.checkInTime || '—'}</td>
                            <td className="py-2 pr-3 font-mono">{a.checkOutTime || '—'}</td>
                            <td className="py-2 pr-3">{a.metode}</td>
                            <td className="py-2 text-right">
                              {!a.checkOutTime && (perms.canRecordAttendance || a.participantUid === coordUser.uid) && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const now = new Date();
                                    const t = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
                                    await updateAttendanceRecord(coordUser, a, { checkOutTime: t });
                                    notify('success', `Check-out ${a.participantName} dicatat pukul ${t}.`);
                                    await loadDetail(m);
                                  }}
                                  className="text-[#C81E2B] hover:underline font-medium cursor-pointer"
                                >
                                  Check-Out
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {/* NOTULEN TAB */}
            {detailTab === 'notulen' && (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E4E7EC] dark:border-[#262B35]">
                  <div>
                    <span className="text-[#6B7280] mr-2">Status Notulen:</span>
                    <StatusText status={minutes?.status || 'Draf'} />
                    {minutes?.status === 'Disahkan' && minutes.disahkanOlehName && (
                      <span className="ml-2 text-[#15803D]">oleh {minutes.disahkanOlehName} ({minutes.disahkanAtStr.slice(0, 10)})</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {perms.canApproveMinutes && minutes && minutes.status !== 'Disahkan' && (
                      <button
                        type="button"
                        onClick={() =>
                          confirm({
                            title: 'Sahkan Notulen Rapat',
                            description: `Apakah Anda yakin mengesahkan notulen "${m.judul}"? Setelah disahkan, notulis tidak dapat mengubah isi notulen.`,
                            confirmLabel: 'Sahkan Notulen',
                            footerNote: 'Pengesahan tercatat permanen pada audit log.',
                            onConfirm: async () => {
                              await approveMeetingMinutes(coordUser, m);
                              notify('success', 'Notulen berhasil disahkan.');
                              await loadDetail(m);
                            },
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#15803D] text-white font-semibold cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Sahkan Notulen
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {([
                    ['pembukaan', 'Pembukaan'],
                    ['pokokPembahasan', 'Pokok Pembahasan'],
                    ['penyampaianLaporan', 'Penyampaian Laporan'],
                    ['masukanPeserta', 'Masukan Peserta'],
                    ['kesimpulan', 'Kesimpulan'],
                    ['keputusanRingkas', 'Keputusan Rapat'],
                  ] as const).map(([key, label]) => (
                    <div key={key}>
                      <label className="block font-semibold mb-1">{label}</label>
                      <textarea
                        rows={3}
                        disabled={minutes?.status === 'Disahkan' && !perms.isSuperAdmin}
                        value={minForm[key]}
                        onChange={(e) => setMinForm({ ...minForm, [key]: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12] disabled:opacity-60"
                      />
                    </div>
                  ))}
                  <div>
                    <label className="block font-semibold mb-1">Penanggung Jawab Utama</label>
                    <input value={minForm.penanggungJawab} onChange={(e) => setMinForm({ ...minForm, penanggungJawab: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Batas Waktu Penyelesaian</label>
                    <input type="date" value={minForm.batasWaktu} onChange={(e) => setMinForm({ ...minForm, batasWaktu: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Nama Notulis</label>
                    <input value={minForm.notulisName} onChange={(e) => setMinForm({ ...minForm, notulisName: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Status Pengajuan</label>
                    <select
                      disabled={minutes?.status === 'Disahkan' && !perms.isSuperAdmin}
                      value={minForm.status}
                      onChange={(e) => setMinForm({ ...minForm, status: e.target.value as MinutesStatus })}
                      className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]"
                    >
                      <option value="Draf">Draf</option>
                      <option value="Menunggu Pengesahan">Menunggu Pengesahan</option>
                      {perms.isSuperAdmin && <option value="Disahkan">Disahkan</option>}
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block font-semibold mb-1">Catatan Tambahan</label>
                    <textarea rows={2} value={minForm.catatanTambahan} onChange={(e) => setMinForm({ ...minForm, catatanTambahan: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
                  </div>
                </div>
                {perms.canEditMinutes && (minutes?.status !== 'Disahkan' || perms.isSuperAdmin) && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={async () => {
                        await saveMeetingMinutes(coordUser, m, minutes, minForm);
                        notify('success', 'Notulen digital berhasil disimpan.');
                        await loadDetail(m);
                      }}
                      className="px-4 py-2 rounded-lg bg-[#C81E2B] hover:bg-[#A61722] text-white font-semibold cursor-pointer"
                    >
                      Simpan Notulen
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* KEPUTUSAN TAB */}
            {detailTab === 'keputusan' && (
              <div className="space-y-4 text-xs">
                {perms.canEditMeeting && (
                  <div className="p-3 rounded-lg bg-[#F8F9FA] dark:bg-[#0D0F12] space-y-2">
                    <p className="font-semibold">Catat Keputusan Rapat Baru</p>
                    <textarea rows={2} value={decForm.isiKeputusan} onChange={(e) => setDecForm({ ...decForm, isiKeputusan: e.target.value })} placeholder="Isi keputusan rapat..." className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <input value={decForm.penanggungJawab} onChange={(e) => setDecForm({ ...decForm, penanggungJawab: e.target.value })} placeholder="Penanggung jawab" className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                      <input type="date" value={decForm.targetPenyelesaian} onChange={(e) => setDecForm({ ...decForm, targetPenyelesaian: e.target.value })} className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                      <select value={decForm.prioritas} onChange={(e) => setDecForm({ ...decForm, prioritas: e.target.value as TaskPriority })} className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]">
                        {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                      </select>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!decForm.isiKeputusan.trim()) return notify('error', 'Isi keputusan wajib diisi.');
                          await createDecision(coordUser, m, decForm, decisions.length);
                          setDecForm({ isiKeputusan: '', penanggungJawab: '', targetPenyelesaian: '', prioritas: 'Sedang', autoConvertToTask: true });
                          notify('success', 'Keputusan disimpan & tugas tindak lanjut dibuat.');
                          await loadDetail(m);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#C81E2B] text-white font-semibold cursor-pointer"
                      >
                        + Simpan Keputusan
                      </button>
                    </div>
                  </div>
                )}
                <div className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                  {decisions.length === 0 ? (
                    <p className="text-center text-[#6B7280] py-6">Belum ada keputusan tercatat.</p>
                  ) : (
                    decisions.map((d) => (
                      <div key={d.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-semibold text-[#C81E2B] mr-2">{d.nomorKeputusan}</span>
                          <span className="font-medium">{d.isiKeputusan}</span>
                          <p className="text-[#6B7280] mt-0.5">
                            PJ: {d.penanggungJawab || '—'} · Target: {d.targetPenyelesaian || '—'} · Prioritas: {d.prioritas}
                          </p>
                        </div>
                        {d.convertedTaskId ? (
                          <span className="text-[#15803D] font-semibold shrink-0">Sudah menjadi tugas</span>
                        ) : (
                          perms.canManageTasks && (
                            <button
                              type="button"
                              onClick={async () => {
                                await convertDecisionToTask(coordUser, m, d);
                                notify('success', 'Keputusan dikonversi menjadi tugas tindak lanjut.');
                                await loadDetail(m);
                              }}
                              className="px-2.5 py-1 rounded border border-[#C81E2B]/40 text-[#C81E2B] font-semibold hover:bg-[#FEF2F2] shrink-0 cursor-pointer"
                            >
                              Ubah ke Tugas
                            </button>
                          )
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* DOKUMEN & FOTO TAB */}
            {detailTab === 'dokumen' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
                <div className="space-y-3">
                  <h3 className="font-semibold flex items-center gap-1.5"><FileText className="h-4 w-4 text-[#C81E2B]" /> Lampiran Dokumen (Tautan Aman)</h3>
                  {perms.canEditMeeting && (
                    <div className="space-y-2 p-3 rounded-lg bg-[#F8F9FA] dark:bg-[#0D0F12]">
                      <input value={docForm.namaDokumen} onChange={(e) => setDocForm({ ...docForm, namaDokumen: e.target.value })} placeholder="Nama dokumen *" className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                      <input value={docForm.url} onChange={(e) => setDocForm({ ...docForm, url: e.target.value })} placeholder="URL https://drive.google.com/..." className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                      <div className="flex gap-2">
                        <select value={docForm.kategori} onChange={(e) => setDocForm({ ...docForm, kategori: e.target.value as MeetingDocumentDoc['kategori'] })} className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]">
                          {['Undangan', 'Materi', 'Lampiran', 'Notulen PDF', 'Lainnya'].map((k) => <option key={k} value={k}>{k}</option>)}
                        </select>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await addMeetingDocument(coordUser, m, docForm);
                              setDocForm({ namaDokumen: '', kategori: 'Lampiran', url: '', deskripsi: '' });
                              notify('success', 'Tautan dokumen ditambahkan.');
                              await loadDetail(m);
                            } catch (err) {
                              notify('error', formatUserFriendlyFirestoreError(err));
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#C81E2B] text-white font-semibold cursor-pointer"
                        >
                          + Tambah
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                    {documents.length === 0 ? <p className="py-4 text-[#6B7280]">Belum ada dokumen lampiran.</p> : documents.map((d) => (
                      <div key={d.id} className="py-2 flex items-center justify-between gap-2">
                        <a href={d.url} target="_blank" rel="noopener noreferrer" className="font-medium text-[#2563EB] hover:underline flex items-center gap-1 truncate">
                          <ExternalLink className="h-3 w-3 shrink-0" /> [{d.kategori}] {d.namaDokumen}
                        </a>
                        {perms.canEditMeeting && (
                          <button type="button" onClick={async () => { await deleteMeetingDocument(coordUser, d); await loadDetail(m); }} className="text-[#6B7280] hover:text-[#B91C1C] cursor-pointer"><Trash2 className="h-3.5 w-3.5" /></button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="font-semibold flex items-center gap-1.5"><ImageIcon className="h-4 w-4 text-[#C81E2B]" /> Dokumentasi Foto (Tautan Aman)</h3>
                  {perms.canEditMeeting && (
                    <div className="space-y-2 p-3 rounded-lg bg-[#F8F9FA] dark:bg-[#0D0F12]">
                      <input value={photoForm.judul} onChange={(e) => setPhotoForm({ ...photoForm, judul: e.target.value })} placeholder="Judul foto *" className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                      <input value={photoForm.url} onChange={(e) => setPhotoForm({ ...photoForm, url: e.target.value })} placeholder="URL https://..." className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14171C]" />
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await addMeetingPhoto(coordUser, m, photoForm);
                            setPhotoForm({ judul: '', url: '', keterangan: '' });
                            notify('success', 'Tautan foto ditambahkan.');
                            await loadDetail(m);
                          } catch (err) {
                            notify('error', formatUserFriendlyFirestoreError(err));
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#C81E2B] text-white font-semibold cursor-pointer"
                      >
                        + Tambah Foto
                      </button>
                    </div>
                  )}
                  <div className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                    {photos.length === 0 ? <p className="py-4 text-[#6B7280]">Belum ada dokumentasi foto.</p> : photos.map((p) => (
                      <div key={p.id} className="py-2 flex items-center justify-between gap-2">
                        <a href={p.url} target="_blank" rel="noopener noreferrer" className="font-medium text-[#2563EB] hover:underline flex items-center gap-1 truncate">
                          <ExternalLink className="h-3 w-3 shrink-0" /> {p.judul}
                        </a>
                        {perms.canEditMeeting && (
                          <button type="button" onClick={async () => { await deleteMeetingPhoto(coordUser, p); await loadDetail(m); }} className="text-[#6B7280] hover:text-[#B91C1C] cursor-pointer"><Trash2 className="h-3.5 w-3.5" /></button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <QrAttendanceModal
          open={Boolean(qrMeeting)}
          meeting={qrMeeting}
          onClose={() => setQrMeeting(null)}
          onSelfCheckIn={handleSelfCheckIn}
          selfCheckInBusy={qrBusy}
        />
      </div>
    );
  }

  // =========================================================================
  // MAIN LIST + CALENDAR VIEW
  // =========================================================================
  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-[#111827] dark:text-[#F3F4F6]">
            Manajemen Rapat, Agenda & Kalender
          </h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Pengelolaan lengkap CRUD rapat, undangan digital, absensi QR Code, notulen & pengesahan.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${viewMode === 'table' ? 'bg-[#C81E2B] text-white' : ''}`}
            >
              <List className="h-3.5 w-3.5" /> Daftar
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${viewMode === 'calendar' ? 'bg-[#C81E2B] text-white' : ''}`}
            >
              <CalendarIcon className="h-3.5 w-3.5" /> Kalender
            </button>
          </div>
          {perms.canCreateMeeting && (
            <button
              type="button"
              onClick={openNewMeeting}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C81E2B] hover:bg-[#A61722] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Buat Rapat Baru
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5 p-3 rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
        <input
          type="search"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          placeholder="Cari judul, nomor agenda, lokasi..."
          className="px-3 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#0D0F12] text-xs flex-1 min-w-[200px]"
        />
        <select value={filterStatus} onChange={(e) => { setFilterStatus(e.target.value); setPage(1); }} className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12] text-xs">
          <option value="SEMUA">Semua Status</option>
          {MEETING_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        {perms.canViewAllRegions && (
          <select value={filterWilayah} onChange={(e) => { setFilterWilayah(e.target.value); setPage(1); }} className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12] text-xs">
            <option value="SEMUA">Semua Wilayah</option>
            <option value="DPC">Tingkat DPC</option>
            {OFFICIAL_VILLAGES.map((v) => <option key={v.kode} value={v.kode}>DPRt {v.nama}</option>)}
          </select>
        )}
        {perms.isSuperAdmin && (
          <label className="inline-flex items-center gap-1.5 text-xs text-[#6B7280] cursor-pointer">
            <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} />
            Arsip Terhapus
          </label>
        )}
        <button type="button" onClick={loadList} className="p-1.5 rounded-lg border hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer" aria-label="Muat ulang">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {viewMode === 'table' ? (
        <div className="rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8F9FA] dark:bg-[#0D0F12] border-b border-[#E4E7EC] dark:border-[#262B35]">
              <tr>
                <th className="px-4 py-2.5 font-semibold">No. Agenda</th>
                <th className="px-4 py-2.5 font-semibold">Judul & Jenis Rapat</th>
                <th className="px-4 py-2.5 font-semibold">Tingkat / Wilayah</th>
                <th className="px-4 py-2.5 font-semibold">Tanggal & Waktu</th>
                <th className="px-4 py-2.5 font-semibold">Undangan / Hadir</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {pagedMeetings.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-[#6B7280]">
                    Belum ada jadwal rapat pada filter ini.
                  </td>
                </tr>
              ) : (
                pagedMeetings.map((m) => (
                  <tr key={m.id} className={`hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/50 ${m.isDeleted ? 'opacity-60 line-through' : ''}`}>
                    <td className="px-4 py-2.5 font-mono text-[11px] whitespace-nowrap">{m.nomorAgenda}</td>
                    <td className="px-4 py-2.5">
                      <button type="button" onClick={() => openMeetingDetail(m)} className="font-semibold text-[#111827] dark:text-[#F3F4F6] hover:text-[#C81E2B] text-left cursor-pointer">
                        {m.judul}
                      </button>
                      <p className="text-[11px] text-[#6B7280]">{m.meetingTypeName}</p>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {m.tingkat}{m.villageName && m.villageName !== 'SEMUA' ? ` · ${m.villageName}` : ''}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap font-mono text-[11px]">
                      {m.tanggal}<br />
                      <span className="text-[#6B7280]">{m.jamMulai} WIB</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono">{m.totalDiundang} / {m.totalHadir}</td>
                    <td className="px-4 py-2.5"><StatusText status={m.isDeleted ? 'Arsip' : m.status} /></td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                      {!m.isDeleted ? (
                        <>
                          <button type="button" onClick={() => openMeetingDetail(m)} className="text-[#C81E2B] font-semibold hover:underline cursor-pointer">Kelola</button>
                          <button type="button" onClick={() => setQrMeeting(m)} className="text-[#374151] dark:text-[#D1D5DB] hover:text-[#C81E2B] cursor-pointer" title="QR Absensi">
                            <QrCode className="h-3.5 w-3.5 inline" />
                          </button>
                          {perms.canEditMeeting && (
                            <button type="button" onClick={() => openEditMeeting(m)} className="text-[#6B7280] hover:underline cursor-pointer">Ubah</button>
                          )}
                          {perms.canSoftDeleteMeeting && (
                            <button
                              type="button"
                              onClick={() =>
                                confirm({
                                  title: 'Arsipkan (Soft Delete) Rapat',
                                  description: `Rapat "${m.judul}" (${m.nomorAgenda}) akan disembunyikan ke arsip penghapusan dan tercatat pada audit log.`,
                                  destructive: true,
                                  confirmLabel: 'Arsipkan Rapat',
                                  footerNote: 'Super Administrator dapat memulihkan rapat ini kapan saja.',
                                  onConfirm: async () => {
                                    await softDeleteMeeting(coordUser, m, 'Dihapus melalui manajemen rapat');
                                    notify('success', 'Rapat dipindahkan ke arsip penghapusan.');
                                    await loadList();
                                  },
                                })
                              }
                              className="text-[#6B7280] hover:text-[#B91C1C] cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5 inline" />
                            </button>
                          )}
                        </>
                      ) : (
                        perms.isSuperAdmin && (
                          <button
                            type="button"
                            onClick={async () => {
                              await restoreMeeting(coordUser, m);
                              notify('success', 'Rapat dipulihkan.');
                              await loadList();
                            }}
                            className="inline-flex items-center gap-1 text-[#15803D] font-semibold hover:underline cursor-pointer"
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Pulihkan
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-2.5 border-t border-[#E4E7EC] dark:border-[#262B35] text-xs">
              <span className="text-[#6B7280]">Halaman {page} dari {totalPages} ({filteredMeetings.length} rapat)</span>
              <div className="flex gap-1.5">
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-2.5 py-1 rounded border disabled:opacity-40 cursor-pointer">Sebelumnya</button>
                <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="px-2.5 py-1 rounded border disabled:opacity-40 cursor-pointer">Berikutnya</button>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* CALENDAR VIEW */
        <div className="rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-4">
          <div className="flex items-center justify-between mb-4">
            <button type="button" onClick={() => setCalDate(new Date(calYear, calMonth - 1, 1))} className="p-1.5 rounded-lg border hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer"><ChevronLeft className="h-4 w-4" /></button>
            <h2 className="font-display text-sm font-bold capitalize">{monthLabel}</h2>
            <button type="button" onClick={() => setCalDate(new Date(calYear, calMonth + 1, 1))} className="p-1.5 rounded-lg border hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer"><ChevronRight className="h-4 w-4" /></button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-[#6B7280] mb-1">
            {['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'].map((d) => <div key={d}>{d}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: firstWeekday }).map((_, i) => <div key={`e-${i}`} className="h-20 rounded-lg bg-[#F8F9FA]/50 dark:bg-[#0D0F12]/40" />)}
            {Array.from({ length: daysInMonth }).map((_, idx) => {
              const day = idx + 1;
              const iso = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const dayMeetings = meetingsByDay.get(iso) ?? [];
              return (
                <div key={iso} className="min-h-[82px] p-1.5 rounded-lg border border-[#E4E7EC] dark:border-[#262B35] text-left">
                  <div className="text-[11px] font-mono font-semibold text-[#6B7280]">{day}</div>
                  <div className="mt-1 space-y-1">
                    {dayMeetings.slice(0, 2).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => openMeetingDetail(m)}
                        className="w-full text-left text-[10px] px-1.5 py-0.5 rounded bg-[#FEF2F2] dark:bg-[#2F1518] text-[#C81E2B] dark:text-[#FCA5A5] truncate cursor-pointer"
                      >
                        {m.jamMulai} {m.judul}
                      </button>
                    ))}
                    {dayMeetings.length > 2 && <div className="text-[10px] text-[#6B7280]">+{dayMeetings.length - 2} lagi</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Create / Edit Meeting Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editTarget ? 'Ubah Data Rapat' : 'Buat Rapat Baru'}
        subtitle="Nomor agenda otomatis akan dibuat saat menyimpan rapat baru."
        maxWidth="max-w-3xl"
        footer={
          <>
            <button type="button" onClick={() => setFormOpen(false)} className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer">Batal</button>
            <button type="button" onClick={submitMeeting} className="px-4 py-1.5 rounded-lg bg-[#C81E2B] text-white text-xs font-semibold cursor-pointer">Simpan Rapat</button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="sm:col-span-2">
            <label className="block font-medium mb-1">Judul Rapat *</label>
            <input value={form.judul} onChange={(e) => setForm({ ...form, judul: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" placeholder="Contoh: Rapat Konsolidasi Pengurus DPRt Cikupa" />
          </div>
          <div>
            <label className="block font-medium mb-1">Jenis / Kategori Rapat</label>
            <select
              value={form.meetingTypeName}
              onChange={(e) => {
                const name = e.target.value;
                const found = meetingTypes.find((t) => t.name === name);
                setForm({ ...form, meetingTypeName: name, meetingTypeId: found?.id || '' });
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]"
            >
              {(meetingTypes.length > 0 ? meetingTypes : DEFAULT_MEETING_TYPES).map((t) => (
                <option key={t.code} value={t.name}>{t.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Tingkat Rapat</label>
            <select value={form.tingkat} onChange={(e) => setForm({ ...form, tingkat: e.target.value as MeetingLevel })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
              {MEETING_LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Penyelenggara</label>
            <input value={form.penyelenggaraNama} onChange={(e) => setForm({ ...form, penyelenggaraNama: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Wilayah</label>
            <select
              disabled={!perms.canViewAllRegions}
              value={form.villageCode}
              onChange={(e) => {
                const v = OFFICIAL_VILLAGES.find((x) => x.kode === e.target.value);
                setForm({ ...form, villageCode: e.target.value, villageName: v?.nama || 'SEMUA' });
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12] disabled:opacity-60"
            >
              {perms.canViewAllRegions && <option value="">Seluruh Kec. Cikupa (DPC)</option>}
              {OFFICIAL_VILLAGES.map((v) => <option key={v.kode} value={v.kode}>DPRt {v.nama}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Tanggal *</label>
            <input type="date" value={form.tanggal} onChange={(e) => setForm({ ...form, tanggal: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block font-medium mb-1">Jam Mulai</label>
              <input type="time" value={form.jamMulai} onChange={(e) => setForm({ ...form, jamMulai: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
            </div>
            <div>
              <label className="block font-medium mb-1">Jam Selesai</label>
              <input type="time" value={form.jamSelesai} onChange={(e) => setForm({ ...form, jamSelesai: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className="block font-medium mb-1">Lokasi Rapat *</label>
            <input value={form.lokasi} onChange={(e) => setForm({ ...form, lokasi: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" placeholder="Sekretariat DPC PSI Cikupa / Balai Desa / Zoom" />
          </div>
          <div>
            <label className="block font-medium mb-1">Pimpinan Rapat</label>
            <input value={form.pimpinanNama} onChange={(e) => setForm({ ...form, pimpinanNama: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Moderator</label>
            <input value={form.moderatorNama} onChange={(e) => setForm({ ...form, moderatorNama: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Notulis</label>
            <input value={form.notulisNama} onChange={(e) => setForm({ ...form, notulisNama: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Status Rapat</label>
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as MeetingStatus })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
              {MEETING_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block font-medium mb-1">Agenda Pembahasan</label>
            <textarea rows={2} value={form.ringkasanAgenda} onChange={(e) => setForm({ ...form, ringkasanAgenda: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-medium mb-1">Target Hasil Rapat</label>
            <textarea rows={2} value={form.targetHasil} onChange={(e) => setForm({ ...form, targetHasil: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
        </div>
      </Modal>

      <QrAttendanceModal
        open={Boolean(qrMeeting)}
        meeting={qrMeeting}
        onClose={() => setQrMeeting(null)}
        onSelfCheckIn={handleSelfCheckIn}
        selfCheckInBusy={qrBusy}
      />
    </div>
  );
}
