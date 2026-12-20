import { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, Network, Plus, RefreshCw, Sparkles, Trash2, Users } from 'lucide-react';
import {
  ORG_TYPES,
  getCoordPermissions,
} from '../shared/coordinationSchema';
import type {
  AssignmentHistoryEntry,
  CoordActiveStatus,
  CoordUserDoc,
  OrgMemberDoc,
  OrgPositionDoc,
  OrgType,
  OrganizationDoc,
} from '../shared/coordinationSchema';
import { OFFICIAL_VILLAGES } from '../shared/schema';
import {
  deleteOrgMember,
  deleteOrganization,
  listOrgMembers,
  listOrganizations,
  listPositions,
  saveOrgMember,
  saveOrganization,
  savePosition,
  seedDefaultCoordinationStructure,
} from '../lib/coordinationClient';
import { formatUserFriendlyFirestoreError } from '../lib/firestoreClient';
import { ConfirmRequest, Modal, StatusText } from '../components/UiPrimitives';

type TabKey = 'struktur' | 'jabatan' | 'pengurus';

export function StrukturOrganisasiPage({
  coordUser,
  notify,
  confirm,
}: {
  coordUser: CoordUserDoc;
  notify: (type: 'success' | 'error' | 'info', msg: string) => void;
  confirm: (req: ConfirmRequest) => void;
}) {
  const perms = useMemo(() => getCoordPermissions(coordUser), [coordUser]);
  const [tab, setTab] = useState<TabKey>('struktur');
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);

  const [orgs, setOrgs] = useState<OrganizationDoc[]>([]);
  const [positions, setPositions] = useState<OrgPositionDoc[]>([]);
  const [members, setMembers] = useState<OrgMemberDoc[]>([]);
  const [search, setSearch] = useState('');

  // Org Modal
  const [orgModal, setOrgModal] = useState(false);
  const [editOrg, setEditOrg] = useState<OrganizationDoc | null>(null);
  const [orgForm, setOrgForm] = useState({
    kode: '',
    nama: '',
    tipe: 'DPRt' as OrgType,
    parentId: 'ORG_DPC_CIKUPA',
    villageCode: '',
    villageName: '',
    alamatSekretariat: '',
    noKontak: '',
    keterangan: '',
    status: 'Aktif' as CoordActiveStatus,
    sortOrder: 50,
  });

  // Position Modal
  const [posModal, setPosModal] = useState(false);
  const [editPos, setEditPos] = useState<OrgPositionDoc | null>(null);
  const [posForm, setPosForm] = useState({
    kode: '',
    namaJabatan: '',
    tipeOrganisasi: 'DPRt' as OrgType,
    levelUrutan: 1,
    atasanJabatan: '',
    deskripsiTugas: '',
    status: 'Aktif' as CoordActiveStatus,
  });

  // Member Modal
  const [mbrModal, setMbrModal] = useState(false);
  const [editMbr, setEditMbr] = useState<OrgMemberDoc | null>(null);
  const [mbrForm, setMbrForm] = useState({
    idAnggotaSimo: '',
    namaLengkap: '',
    jabatanId: '',
    jabatanNama: '',
    organizationId: '',
    organizationNama: '',
    tipeOrganisasi: 'DPRt' as OrgType,
    villageCode: '',
    villageName: '',
    noKontak: '',
    email: '',
    atasanNama: '',
    statusKepengurusan: 'Aktif' as CoordActiveStatus,
    tanggalMulai: new Date().toISOString().slice(0, 10),
    catatan: '',
    riwayatPenugasan: [] as AssignmentHistoryEntry[],
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [o, p, m] = await Promise.all([
        listOrganizations(),
        listPositions(),
        listOrgMembers(coordUser),
      ]);
      setOrgs(o);
      setPositions(p);
      setMembers(m);
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    } finally {
      setLoading(false);
    }
  }, [coordUser, notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSeed = async () => {
    setSeeding(true);
    try {
      const res = await seedDefaultCoordinationStructure(coordUser);
      notify(
        'success',
        `Inisialisasi selesai: ${res.orgsCreated} unit organisasi, ${res.positionsCreated} jabatan, ${res.typesCreated} kategori rapat.`,
      );
      await loadAll();
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    } finally {
      setSeeding(false);
    }
  };

  const openNewOrg = () => {
    setEditOrg(null);
    setOrgForm({
      kode: '',
      nama: '',
      tipe: 'Divisi / Bidang',
      parentId: 'ORG_DPC_CIKUPA',
      villageCode: '',
      villageName: 'SEMUA',
      alamatSekretariat: '',
      noKontak: '',
      keterangan: '',
      status: 'Aktif',
      sortOrder: orgs.length + 10,
    });
    setOrgModal(true);
  };

  const openEditOrg = (o: OrganizationDoc) => {
    setEditOrg(o);
    setOrgForm({
      kode: o.kode,
      nama: o.nama,
      tipe: o.tipe,
      parentId: o.parentId,
      villageCode: o.villageCode,
      villageName: o.villageName,
      alamatSekretariat: o.alamatSekretariat,
      noKontak: o.noKontak,
      keterangan: o.keterangan,
      status: o.status,
      sortOrder: o.sortOrder,
    });
    setOrgModal(true);
  };

  const submitOrg = async () => {
    if (!orgForm.kode.trim() || !orgForm.nama.trim()) {
      notify('error', 'Kode dan nama unit organisasi wajib diisi.');
      return;
    }
    try {
      await saveOrganization(coordUser, { id: editOrg?.id, ...orgForm });
      notify('success', editOrg ? 'Unit organisasi diperbarui.' : 'Unit organisasi ditambahkan.');
      setOrgModal(false);
      await loadAll();
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    }
  };

  const openNewPos = () => {
    setEditPos(null);
    setPosForm({
      kode: '',
      namaJabatan: '',
      tipeOrganisasi: 'DPC',
      levelUrutan: positions.length + 1,
      atasanJabatan: 'Ketua DPC',
      deskripsiTugas: '',
      status: 'Aktif',
    });
    setPosModal(true);
  };

  const submitPos = async () => {
    if (!posForm.kode.trim() || !posForm.namaJabatan.trim()) {
      notify('error', 'Kode dan nama jabatan wajib diisi.');
      return;
    }
    try {
      await savePosition(coordUser, { id: editPos?.id, ...posForm });
      notify('success', editPos ? 'Jabatan diperbarui.' : 'Jabatan ditambahkan.');
      setPosModal(false);
      await loadAll();
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    }
  };

  const openNewMbr = () => {
    setEditMbr(null);
    const defaultVillage = !perms.canViewAllRegions ? coordUser.villageCode : '';
    const vObj = OFFICIAL_VILLAGES.find((v) => v.kode === defaultVillage);
    setMbrForm({
      idAnggotaSimo: '',
      namaLengkap: '',
      jabatanId: positions[0]?.id || '',
      jabatanNama: positions[0]?.namaJabatan || '',
      organizationId: orgs[0]?.id || '',
      organizationNama: orgs[0]?.nama || 'DPC PSI Kecamatan Cikupa',
      tipeOrganisasi: perms.canViewAllRegions ? 'DPC' : 'DPRt',
      villageCode: defaultVillage,
      villageName: vObj?.nama || (defaultVillage ? coordUser.villageName : 'SEMUA'),
      noKontak: '',
      email: '',
      atasanNama: '',
      statusKepengurusan: 'Aktif',
      tanggalMulai: new Date().toISOString().slice(0, 10),
      catatan: '',
      riwayatPenugasan: [],
    });
    setMbrModal(true);
  };

  const openEditMbr = (m: OrgMemberDoc) => {
    setEditMbr(m);
    setMbrForm({
      idAnggotaSimo: m.idAnggotaSimo,
      namaLengkap: m.namaLengkap,
      jabatanId: m.jabatanId,
      jabatanNama: m.jabatanNama,
      organizationId: m.organizationId,
      organizationNama: m.organizationNama,
      tipeOrganisasi: m.tipeOrganisasi,
      villageCode: m.villageCode,
      villageName: m.villageName,
      noKontak: m.noKontak,
      email: m.email,
      atasanNama: m.atasanNama,
      statusKepengurusan: m.statusKepengurusan,
      tanggalMulai: m.tanggalMulai,
      catatan: m.catatan,
      riwayatPenugasan: m.riwayatPenugasan || [],
    });
    setMbrModal(true);
  };

  const submitMbr = async () => {
    if (!mbrForm.namaLengkap.trim() || !mbrForm.jabatanNama.trim()) {
      notify('error', 'Nama lengkap dan jabatan wajib diisi.');
      return;
    }
    try {
      const nextHistory = [...mbrForm.riwayatPenugasan];
      if (!editMbr) {
        nextHistory.push({
          jabatan: mbrForm.jabatanNama,
          organisasi: mbrForm.organizationNama || 'PSI Cikupa',
          mulai: mbrForm.tanggalMulai || new Date().toISOString().slice(0, 10),
          selesai: '',
          keterangan: 'Penugasan awal',
        });
      }
      await saveOrgMember(coordUser, { id: editMbr?.id, ...mbrForm, riwayatPenugasan: nextHistory });
      notify('success', editMbr ? 'Data pengurus diperbarui.' : 'Pengurus berhasil ditambahkan.');
      setMbrModal(false);
      await loadAll();
    } catch (err) {
      notify('error', formatUserFriendlyFirestoreError(err));
    }
  };

  const q = search.trim().toLowerCase();
  const filteredOrgs = orgs.filter((o) => !q || `${o.kode} ${o.nama} ${o.tipe} ${o.villageName}`.toLowerCase().includes(q));
  const filteredPos = positions.filter((p) => !q || `${p.kode} ${p.namaJabatan} ${p.tipeOrganisasi}`.toLowerCase().includes(q));
  const filteredMembers = members.filter((m) => !q || `${m.namaLengkap} ${m.jabatanNama} ${m.organizationNama} ${m.villageName}`.toLowerCase().includes(q));

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-[#111827] dark:text-[#F3F4F6]">
            Struktur Organisasi DPC & DPRt
          </h1>
          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
            Hierarki DPC PSI Cikupa, 14 DPRt, Divisi/Bidang, Unit Kerja, Jabatan & Riwayat Penugasan.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {perms.isDpcLevel && (
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeed}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#C81E2B]/40 text-[#C81E2B] dark:text-[#FCA5A5] hover:bg-[#FEF2F2] dark:hover:bg-[#2F1518] text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {seeding ? 'Menginisialisasi...' : 'Inisialisasi Default DPC + 14 DPRt'}
            </button>
          )}
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#343B48] text-xs font-medium hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Segarkan
          </button>
        </div>
      </div>

      {/* Tabs & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] p-1">
          {([
            ['struktur', 'Unit Organisasi', Building2],
            ['jabatan', 'Master Jabatan', Network],
            ['pengurus', 'Pengurus & Penugasan', Users],
          ] as const).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                tab === key
                  ? 'bg-[#C81E2B] text-white'
                  : 'text-[#4B5563] dark:text-[#D1D5DB] hover:bg-[#F2F4F7] dark:hover:bg-[#1C2028]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari unit, jabatan, pengurus..."
            className="px-3 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#343B48] bg-white dark:bg-[#14171C] text-xs w-56"
          />
          {perms.canManageStructure && (
            <button
              type="button"
              onClick={() => (tab === 'struktur' ? openNewOrg() : tab === 'jabatan' ? openNewPos() : openNewMbr())}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C81E2B] hover:bg-[#A61722] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              {tab === 'struktur' ? 'Unit Baru' : tab === 'jabatan' ? 'Jabatan Baru' : 'Pengurus Baru'}
            </button>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="rounded-xl border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-x-auto">
        {tab === 'struktur' && (
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8F9FA] dark:bg-[#0D0F12] border-b border-[#E4E7EC] dark:border-[#262B35]">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Kode</th>
                <th className="px-4 py-2.5 font-semibold">Nama Unit Organisasi</th>
                <th className="px-4 py-2.5 font-semibold">Tingkat / Tipe</th>
                <th className="px-4 py-2.5 font-semibold">Wilayah</th>
                <th className="px-4 py-2.5 font-semibold">Kontak</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                {perms.canManageStructure && <th className="px-4 py-2.5 font-semibold text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {filteredOrgs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-[#6B7280]">
                    Belum ada data struktur. Klik "Inisialisasi Default DPC + 14 DPRt" untuk menyiapkan hierarki resmi.
                  </td>
                </tr>
              ) : (
                filteredOrgs.map((o) => (
                  <tr key={o.id} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/50">
                    <td className="px-4 py-2.5 font-mono">{o.kode}</td>
                    <td className="px-4 py-2.5 font-medium">{o.nama}</td>
                    <td className="px-4 py-2.5">{o.tipe}</td>
                    <td className="px-4 py-2.5">{o.villageName || 'SEMUA'}</td>
                    <td className="px-4 py-2.5">{o.noKontak || '—'}</td>
                    <td className="px-4 py-2.5"><StatusText status={o.status} /></td>
                    {perms.canManageStructure && (
                      <td className="px-4 py-2.5 text-right space-x-2">
                        <button type="button" onClick={() => openEditOrg(o)} className="text-[#C81E2B] hover:underline font-medium cursor-pointer">
                          Ubah
                        </button>
                        {perms.isSuperAdmin && (
                          <button
                            type="button"
                            onClick={() =>
                              confirm({
                                title: 'Hapus Unit Organisasi',
                                description: `Hapus "${o.nama}" dari struktur?`,
                                destructive: true,
                                footerNote: 'Perubahan dicatat pada audit log Koordinasi & Rapat.',
                                onConfirm: async () => {
                                  await deleteOrganization(coordUser, o);
                                  notify('success', 'Unit organisasi dihapus.');
                                  await loadAll();
                                },
                              })
                            }
                            className="text-[#6B7280] hover:text-[#B91C1C] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5 inline" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === 'jabatan' && (
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8F9FA] dark:bg-[#0D0F12] border-b border-[#E4E7EC] dark:border-[#262B35]">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Urutan</th>
                <th className="px-4 py-2.5 font-semibold">Kode</th>
                <th className="px-4 py-2.5 font-semibold">Nama Jabatan</th>
                <th className="px-4 py-2.5 font-semibold">Tingkat</th>
                <th className="px-4 py-2.5 font-semibold">Atasan Struktural</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                {perms.isDpcLevel && <th className="px-4 py-2.5 font-semibold text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {filteredPos.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-[#6B7280]">
                    Belum ada master jabatan.
                  </td>
                </tr>
              ) : (
                filteredPos.map((p) => (
                  <tr key={p.id} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/50">
                    <td className="px-4 py-2.5 font-mono">{p.levelUrutan}</td>
                    <td className="px-4 py-2.5 font-mono">{p.kode}</td>
                    <td className="px-4 py-2.5 font-medium">{p.namaJabatan}</td>
                    <td className="px-4 py-2.5">{p.tipeOrganisasi}</td>
                    <td className="px-4 py-2.5">{p.atasanJabatan || '—'}</td>
                    <td className="px-4 py-2.5"><StatusText status={p.status} /></td>
                    {perms.isDpcLevel && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setEditPos(p);
                            setPosForm({
                              kode: p.kode,
                              namaJabatan: p.namaJabatan,
                              tipeOrganisasi: p.tipeOrganisasi,
                              levelUrutan: p.levelUrutan,
                              atasanJabatan: p.atasanJabatan,
                              deskripsiTugas: p.deskripsiTugas,
                              status: p.status,
                            });
                            setPosModal(true);
                          }}
                          className="text-[#C81E2B] hover:underline font-medium cursor-pointer"
                        >
                          Ubah
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === 'pengurus' && (
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8F9FA] dark:bg-[#0D0F12] border-b border-[#E4E7EC] dark:border-[#262B35]">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Nama Pengurus</th>
                <th className="px-4 py-2.5 font-semibold">Jabatan</th>
                <th className="px-4 py-2.5 font-semibold">Unit / Wilayah</th>
                <th className="px-4 py-2.5 font-semibold">Atasan Struktural</th>
                <th className="px-4 py-2.5 font-semibold">Kontak</th>
                <th className="px-4 py-2.5 font-semibold">Riwayat</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                {perms.canManageStructure && <th className="px-4 py-2.5 font-semibold text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
              {filteredMembers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-[#6B7280]">
                    Belum ada data pengurus pada cakupan ini.
                  </td>
                </tr>
              ) : (
                filteredMembers.map((m) => (
                  <tr key={m.id} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/50">
                    <td className="px-4 py-2.5 font-medium">{m.namaLengkap}</td>
                    <td className="px-4 py-2.5">{m.jabatanNama}</td>
                    <td className="px-4 py-2.5">{m.organizationNama} {m.villageName && m.villageName !== 'SEMUA' ? `(${m.villageName})` : ''}</td>
                    <td className="px-4 py-2.5">{m.atasanNama || '—'}</td>
                    <td className="px-4 py-2.5 font-mono">{m.noKontak || m.email || '—'}</td>
                    <td className="px-4 py-2.5">{m.riwayatPenugasan?.length || 0} catatan</td>
                    <td className="px-4 py-2.5"><StatusText status={m.statusKepengurusan} /></td>
                    {perms.canManageStructure && (
                      <td className="px-4 py-2.5 text-right space-x-2">
                        <button type="button" onClick={() => openEditMbr(m)} className="text-[#C81E2B] hover:underline font-medium cursor-pointer">
                          Ubah
                        </button>
                        {perms.isDpcLevel && (
                          <button
                            type="button"
                            onClick={() =>
                              confirm({
                                title: 'Hapus Data Pengurus',
                                description: `Hapus "${m.namaLengkap}" dari daftar struktur?`,
                                destructive: true,
                                footerNote: 'Perubahan dicatat pada audit log Koordinasi & Rapat.',
                                onConfirm: async () => {
                                  await deleteOrgMember(coordUser, m);
                                  notify('success', 'Pengurus dihapus.');
                                  await loadAll();
                                },
                              })
                            }
                            className="text-[#6B7280] hover:text-[#B91C1C] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5 inline" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Org Modal */}
      <Modal
        open={orgModal}
        onClose={() => setOrgModal(false)}
        title={editOrg ? 'Ubah Unit Organisasi' : 'Tambah Unit Organisasi'}
        footer={
          <>
            <button type="button" onClick={() => setOrgModal(false)} className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer">Batal</button>
            <button type="button" onClick={submitOrg} className="px-4 py-1.5 rounded-lg bg-[#C81E2B] text-white text-xs font-semibold cursor-pointer">Simpan</button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-medium mb-1">Kode Unit *</label>
            <input value={orgForm.kode} onChange={(e) => setOrgForm({ ...orgForm, kode: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" placeholder="DIV-OKK" />
          </div>
          <div>
            <label className="block font-medium mb-1">Nama Unit *</label>
            <input value={orgForm.nama} onChange={(e) => setOrgForm({ ...orgForm, nama: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" placeholder="Divisi OKK & Kaderisasi" />
          </div>
          <div>
            <label className="block font-medium mb-1">Tipe Struktur</label>
            <select value={orgForm.tipe} onChange={(e) => setOrgForm({ ...orgForm, tipe: e.target.value as OrgType })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
              {ORG_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Wilayah Kerja</label>
            <select
              value={orgForm.villageCode}
              onChange={(e) => {
                const code = e.target.value;
                const v = OFFICIAL_VILLAGES.find((x) => x.kode === code);
                setOrgForm({ ...orgForm, villageCode: code, villageName: v?.nama || 'SEMUA' });
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]"
            >
              <option value="">Seluruh Kec. Cikupa (DPC)</option>
              {OFFICIAL_VILLAGES.map((v) => <option key={v.kode} value={v.kode}>{v.nama}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">No. Kontak</label>
            <input value={orgForm.noKontak} onChange={(e) => setOrgForm({ ...orgForm, noKontak: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Status</label>
            <select value={orgForm.status} onChange={(e) => setOrgForm({ ...orgForm, status: e.target.value as CoordActiveStatus })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
              <option value="Aktif">Aktif</option>
              <option value="Nonaktif">Nonaktif</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block font-medium mb-1">Alamat Sekretariat</label>
            <input value={orgForm.alamatSekretariat} onChange={(e) => setOrgForm({ ...orgForm, alamatSekretariat: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
        </div>
      </Modal>

      {/* Position Modal */}
      <Modal
        open={posModal}
        onClose={() => setPosModal(false)}
        title={editPos ? 'Ubah Master Jabatan' : 'Tambah Master Jabatan'}
        footer={
          <>
            <button type="button" onClick={() => setPosModal(false)} className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer">Batal</button>
            <button type="button" onClick={submitPos} className="px-4 py-1.5 rounded-lg bg-[#C81E2B] text-white text-xs font-semibold cursor-pointer">Simpan</button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-medium mb-1">Kode *</label>
            <input value={posForm.kode} onChange={(e) => setPosForm({ ...posForm, kode: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Nama Jabatan *</label>
            <input value={posForm.namaJabatan} onChange={(e) => setPosForm({ ...posForm, namaJabatan: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Tipe Organisasi</label>
            <select value={posForm.tipeOrganisasi} onChange={(e) => setPosForm({ ...posForm, tipeOrganisasi: e.target.value as OrgType })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
              {ORG_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Atasan Jabatan</label>
            <input value={posForm.atasanJabatan} onChange={(e) => setPosForm({ ...posForm, atasanJabatan: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Urutan Hierarki</label>
            <input type="number" min={1} value={posForm.levelUrutan} onChange={(e) => setPosForm({ ...posForm, levelUrutan: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Status</label>
            <select value={posForm.status} onChange={(e) => setPosForm({ ...posForm, status: e.target.value as CoordActiveStatus })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
              <option value="Aktif">Aktif</option>
              <option value="Nonaktif">Nonaktif</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block font-medium mb-1">Deskripsi Tugas</label>
            <textarea rows={2} value={posForm.deskripsiTugas} onChange={(e) => setPosForm({ ...posForm, deskripsiTugas: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
        </div>
      </Modal>

      {/* Member Modal */}
      <Modal
        open={mbrModal}
        onClose={() => setMbrModal(false)}
        title={editMbr ? 'Ubah Data Pengurus' : 'Tambah Pengurus Struktur'}
        footer={
          <>
            <button type="button" onClick={() => setMbrModal(false)} className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer">Batal</button>
            <button type="button" onClick={submitMbr} className="px-4 py-1.5 rounded-lg bg-[#C81E2B] text-white text-xs font-semibold cursor-pointer">Simpan</button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-medium mb-1">Nama Lengkap *</label>
            <input value={mbrForm.namaLengkap} onChange={(e) => setMbrForm({ ...mbrForm, namaLengkap: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Jabatan *</label>
            <input
              list="coord-pos-list"
              value={mbrForm.jabatanNama}
              onChange={(e) => setMbrForm({ ...mbrForm, jabatanNama: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]"
              placeholder="Pilih atau ketik jabatan"
            />
            <datalist id="coord-pos-list">
              {positions.map((p) => <option key={p.id} value={p.namaJabatan} />)}
            </datalist>
          </div>
          <div>
            <label className="block font-medium mb-1">Unit Organisasi</label>
            <select
              value={mbrForm.organizationId}
              onChange={(e) => {
                const org = orgs.find((o) => o.id === e.target.value);
                setMbrForm({
                  ...mbrForm,
                  organizationId: e.target.value,
                  organizationNama: org?.nama || '',
                  tipeOrganisasi: org?.tipe || mbrForm.tipeOrganisasi,
                  villageCode: org?.villageCode || mbrForm.villageCode,
                  villageName: org?.villageName || mbrForm.villageName,
                });
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]"
            >
              <option value="">-- Pilih Unit --</option>
              {orgs.map((o) => <option key={o.id} value={o.id}>{o.nama}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">Wilayah Kerja</label>
            <select
              disabled={!perms.canViewAllRegions}
              value={mbrForm.villageCode}
              onChange={(e) => {
                const v = OFFICIAL_VILLAGES.find((x) => x.kode === e.target.value);
                setMbrForm({ ...mbrForm, villageCode: e.target.value, villageName: v?.nama || 'SEMUA' });
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12] disabled:opacity-60"
            >
              {perms.canViewAllRegions && <option value="">Seluruh Kec. Cikupa (DPC)</option>}
              {OFFICIAL_VILLAGES.map((v) => <option key={v.kode} value={v.kode}>{v.nama}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">No. Kontak / WA</label>
            <input value={mbrForm.noKontak} onChange={(e) => setMbrForm({ ...mbrForm, noKontak: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Email</label>
            <input type="email" value={mbrForm.email} onChange={(e) => setMbrForm({ ...mbrForm, email: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Atasan Struktural</label>
            <input value={mbrForm.atasanNama} onChange={(e) => setMbrForm({ ...mbrForm, atasanNama: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]" />
          </div>
          <div>
            <label className="block font-medium mb-1">Status Kepengurusan</label>
            <select value={mbrForm.statusKepengurusan} onChange={(e) => setMbrForm({ ...mbrForm, statusKepengurusan: e.target.value as CoordActiveStatus })} className="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#0D0F12]">
              <option value="Aktif">Aktif</option>
              <option value="Nonaktif">Nonaktif</option>
            </select>
          </div>
        </div>
      </Modal>
    </div>
  );
}
