import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import {
  Download,
  Edit3,
  Loader2,
  MapPinPlus,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ACTIVE_STATUSES,
  ELECTION_TYPES,
  ELECTION_TYPE_LABELS,
  PERIOD_STATUSES,
  REGION_LEVELS,
  REGION_LEVEL_LABELS,
  REGION_PARENT_LEVEL,
  buildAncestorCodes,
  cleanText,
  formatTpsName,
  normalizeElectionCode,
  parseNonNegInt,
  slugifyDocId,
  validateCandidatePayload,
  validateDapilPayload,
  validateRegionPayload,
  validateTpsPayload,
} from '../shared/electionSchema';
import type {
  ActiveStatus,
  CandidateDoc,
  DapilDoc,
  ElectionPeriodDoc,
  ElectionPermissions,
  ElectionType,
  ElectionUserDoc,
  PartyDoc,
  PeriodStatus,
  RegionDoc,
  RegionLevel,
  TpsDoc,
} from '../shared/electionSchema';
import {
  batchUpsertCandidates,
  batchUpsertDapils,
  batchUpsertRegions,
  batchUpsertTps,
  deleteCandidate,
  deleteDapil,
  deleteParty,
  deletePeriod,
  deleteRegion,
  deleteTps,
  formatUserFriendlyFirestoreError,
  getTpsSummaryCounts,
  listCandidates,
  listDapils,
  listParties,
  listPeriods,
  listRegions,
  listTpsBounded,
  listTpsPage,
  saveCandidate,
  saveDapil,
  saveParty,
  savePeriod,
  saveRegion,
  saveTps,
  seedCikupaRegions,
} from '../lib/firestoreClient';
import type { TpsSummaryCounts } from '../lib/firestoreClient';
import { exportToExcel } from '../lib/exporters';
import type { PageSharedProps } from '../lib/types';
import {
  ElectionExcelImportModal,
  normalizeImportHeaderKey,
} from '../components/ElectionExcelImportModal';
import type { ImportRowResult } from '../components/ElectionExcelImportModal';
import {
  CursorPagination,
  EmptyState,
  ErrorBanner,
  KpiCard,
  Modal,
  Pagination,
  StatusText,
  TableSkeleton,
  btnPrimary,
  btnSecondary,
  inputClass,
  labelClass,
} from '../components/UiPrimitives';

const FS_NOTE = 'Perubahan ini akan langsung disimpan ke database Pemilu (Firestore).';
const LS_ACTIVE_PERIOD = 'simo_psi_active_election_period';

type MasterTab = 'periode' | 'wilayah' | 'dapil' | 'tps' | 'partai';
type TpsViewMode = 'list' | 'desa' | 'kecamatan' | 'dapil';
type PartySubTab = 'partai' | 'caleg';

interface MasterPemiluProps extends PageSharedProps {
  electionUser: ElectionUserDoc;
  electionPermissions: ElectionPermissions;
}

const REGION_SORT_RANK: Record<RegionLevel, number> = {
  NEGARA: 1,
  PROVINSI: 2,
  KAB_KOTA: 3,
  KECAMATAN: 4,
  DESA: 5,
};

function readCell(rec: Record<string, string>, ...aliases: string[]): string {
  for (const a of aliases) {
    const v = rec[normalizeImportHeaderKey(a)];
    if (v !== undefined && v !== '') return v;
  }
  return '';
}

function parseElectionTypeInput(raw: string): ElectionType | null {
  const k = raw.trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (k === 'DPRRI' || k === 'DPR') return 'DPR_RI';
  if (k === 'DPRDPROV' || k === 'DPRDPROVINSI') return 'DPRD_PROV';
  if (k === 'DPRDKABKOTA' || k === 'DPRDKAB' || k === 'DPRDKOTA' || k === 'DPRDKABUPATEN') return 'DPRD_KAB_KOTA';
  return null;
}

function parseRegionLevelInput(raw: string): RegionLevel | null {
  const k = raw.trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (k === 'NEGARA' || k === 'NASIONAL' || k === 'INDONESIA') return 'NEGARA';
  if (k === 'PROVINSI' || k === 'PROPINSI') return 'PROVINSI';
  if (k === 'KABKOTA' || k === 'KABUPATEN' || k === 'KOTA' || k === 'KABUPATENKOTA') return 'KAB_KOTA';
  if (k === 'KECAMATAN' || k === 'KEC') return 'KECAMATAN';
  if (k === 'DESA' || k === 'KELURAHAN' || k === 'DESAKELURAHAN') return 'DESA';
  return null;
}

export function MasterPemiluPage({
  electionUser,
  electionPermissions: perms,
  refreshKey,
  notify,
  confirm,
  onDataChanged,
  openPrintPreview,
}: MasterPemiluProps) {
  const [tab, setTab] = useState<MasterTab>('periode');
  const [periods, setPeriods] = useState<ElectionPeriodDoc[]>([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>(() => {
    try {
      return localStorage.getItem(LS_ACTIVE_PERIOD) || '';
    } catch {
      return '';
    }
  });
  const [loadingPeriods, setLoadingPeriods] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Per-period master collections
  const [regions, setRegions] = useState<RegionDoc[]>([]);
  const [dapils, setDapils] = useState<DapilDoc[]>([]);
  const [parties, setParties] = useState<PartyDoc[]>([]);
  const [candidates, setCandidates] = useState<CandidateDoc[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  // TPS state (server-side cursor pagination + lazy bounded cache for filter/recap)
  const [tpsSummary, setTpsSummary] = useState<TpsSummaryCounts>({
    totalTps: 0,
    totalDpt: 0,
    totalDptb: 0,
    totalDpk: 0,
    totalPemilih: 0,
    totalSaksi: 0,
  });
  const [tpsPageItems, setTpsPageItems] = useState<TpsDoc[]>([]);
  const [tpsPageIndex, setTpsPageIndex] = useState(0);
  const [tpsPageSize, setTpsPageSize] = useState(25);
  const [tpsCursors, setTpsCursors] = useState<Array<DocumentSnapshot | null>>([null]);
  const [tpsHasMore, setTpsHasMore] = useState(false);
  const [tpsLoading, setTpsLoading] = useState(false);
  const [tpsBounded, setTpsBounded] = useState<TpsDoc[] | null>(null);
  const [tpsBoundedTruncated, setTpsBoundedTruncated] = useState(false);
  const [tpsView, setTpsView] = useState<TpsViewMode>('list');
  const [tpsKecFilter, setTpsKecFilter] = useState('');
  const [tpsDesaFilter, setTpsDesaFilter] = useState('');
  const [tpsDapilFilter, setTpsDapilFilter] = useState('');
  const [tpsSearch, setTpsSearch] = useState('');
  const [tpsClientPage, setTpsClientPage] = useState(1);

  // Region filters
  const [regionLevelFilter, setRegionLevelFilter] = useState<string>('ALL');
  const [regionParentFilter, setRegionParentFilter] = useState<RegionDoc | null>(null);
  const [regionSearch, setRegionSearch] = useState('');
  const [regionPage, setRegionPage] = useState(1);

  // Dapil filters
  const [dapilTypeFilter, setDapilTypeFilter] = useState<string>('ALL');
  const [dapilSearch, setDapilSearch] = useState('');

  // Party & Candidate filters
  const [partySubTab, setPartySubTab] = useState<PartySubTab>('partai');
  const [candTypeFilter, setCandTypeFilter] = useState<string>('ALL');
  const [candDapilFilter, setCandDapilFilter] = useState('');
  const [candPartyFilter, setCandPartyFilter] = useState('');
  const [candSearch, setCandSearch] = useState('');
  const [candPage, setCandPage] = useState(1);

  // Modals
  const [saving, setSaving] = useState(false);
  const [periodModal, setPeriodModal] = useState<{ open: boolean; editing: ElectionPeriodDoc | null }>({ open: false, editing: null });
  const [periodForm, setPeriodForm] = useState({
    kode: '',
    nama: '',
    tahun: String(new Date().getFullYear() + 3),
    status: 'Draf' as PeriodStatus,
    jenisPemilihan: ['DPR_RI', 'DPRD_PROV', 'DPRD_KAB_KOTA'] as ElectionType[],
    tanggalPemungutan: '',
    catatan: '',
  });

  const [regionModal, setRegionModal] = useState<{ open: boolean; editing: RegionDoc | null }>({ open: false, editing: null });
  const [regionForm, setRegionForm] = useState({
    level: 'DESA' as RegionLevel,
    parentCode: '',
    kode: '',
    nama: '',
    kodeDesaSimo: '',
    catatan: '',
  });

  const [dapilModal, setDapilModal] = useState<{ open: boolean; editing: DapilDoc | null }>({ open: false, editing: null });
  const [dapilForm, setDapilForm] = useState({
    kode: '',
    nama: '',
    jenisPemilihan: 'DPRD_KAB_KOTA' as ElectionType,
    jumlahKursi: '5',
    wilayahCodesText: '',
    wilayahRingkas: '',
    catatan: '',
  });

  const [tpsModal, setTpsModal] = useState<{ open: boolean; editing: TpsDoc | null }>({ open: false, editing: null });
  const [tpsForm, setTpsForm] = useState({
    desaCode: '',
    dapilId: '',
    nomorTps: '1',
    kode: '',
    dpt: '0',
    dptb: '0',
    dpk: '0',
    jumlahSaksiDibutuhkan: '1',
    alamat: '',
    status: 'Aktif' as ActiveStatus,
  });

  const [partyModal, setPartyModal] = useState<{ open: boolean; editing: PartyDoc | null }>({ open: false, editing: null });
  const [partyForm, setPartyForm] = useState({
    nomorUrut: '15',
    kode: '',
    nama: '',
    warnaHex: '#C81E2B',
    isPartaiUtama: false,
    status: 'Aktif' as ActiveStatus,
  });

  const [candModal, setCandModal] = useState<{ open: boolean; editing: CandidateDoc | null }>({ open: false, editing: null });
  const [candForm, setCandForm] = useState({
    jenisPemilihan: 'DPRD_KAB_KOTA' as ElectionType,
    dapilId: '',
    partyId: '',
    nomorUrut: '1',
    namaLengkap: '',
    jenisKelamin: '' as 'Laki-laki' | 'Perempuan' | '',
    idAnggotaSimo: '',
    status: 'Aktif' as ActiveStatus,
  });

  const [importKind, setImportKind] = useState<'wilayah' | 'dapil' | 'tps' | 'caleg' | null>(null);

  const selectedPeriod = useMemo(
    () => periods.find((p) => p.id === selectedPeriodId) ?? null,
    [periods, selectedPeriodId],
  );

  const selectPeriod = (id: string) => {
    setSelectedPeriodId(id);
    setRegionParentFilter(null);
    setTpsBounded(null);
    setTpsPageIndex(0);
    setTpsCursors([null]);
    try {
      if (id) localStorage.setItem(LS_ACTIVE_PERIOD, id);
      else localStorage.removeItem(LS_ACTIVE_PERIOD);
    } catch {
      // ignore
    }
  };

  const loadAllPeriods = useCallback(async () => {
    setLoadingPeriods(true);
    setError(null);
    try {
      const list = await listPeriods();
      setPeriods(list);
      setSelectedPeriodId((prev) => {
        if (prev && list.some((p) => p.id === prev)) return prev;
        const active = list.find((p) => p.status === 'Aktif') ?? list[0];
        return active ? active.id : '';
      });
    } catch (err) {
      setError(formatUserFriendlyFirestoreError(err));
    } finally {
      setLoadingPeriods(false);
    }
  }, []);

  useEffect(() => {
    void loadAllPeriods();
  }, [loadAllPeriods, refreshKey]);

  const loadPeriodMasters = useCallback(async (periodId: string) => {
    if (!periodId) {
      setRegions([]);
      setDapils([]);
      setParties([]);
      setCandidates([]);
      return;
    }
    setLoadingData(true);
    setError(null);
    try {
      const [r, d, p, c] = await Promise.all([
        listRegions(electionUser, periodId, 800),
        listDapils(electionUser, periodId),
        listParties(periodId),
        listCandidates(periodId, 800),
      ]);
      setRegions(r);
      setDapils(d);
      setParties(p);
      setCandidates(c);
    } catch (err) {
      setError(formatUserFriendlyFirestoreError(err));
    } finally {
      setLoadingData(false);
    }
  }, [electionUser]);

  useEffect(() => {
    void loadPeriodMasters(selectedPeriodId);
  }, [loadPeriodMasters, selectedPeriodId, refreshKey]);

  const loadTpsSummaryAndPage = useCallback(
    async (periodId: string, pageIdx: number, size: number, cursor: DocumentSnapshot | null) => {
      if (!periodId) {
        setTpsPageItems([]);
        setTpsSummary({ totalTps: 0, totalDpt: 0, totalDptb: 0, totalDpk: 0, totalPemilih: 0, totalSaksi: 0 });
        return;
      }
      setTpsLoading(true);
      setError(null);
      try {
        const [summary, page] = await Promise.all([
          pageIdx === 0 ? getTpsSummaryCounts(electionUser, periodId) : Promise.resolve(null),
          listTpsPage(electionUser, periodId, size, cursor),
        ]);
        if (summary) setTpsSummary(summary);
        setTpsPageItems(page.items);
        setTpsHasMore(page.hasMore);
        setTpsPageIndex(pageIdx);
        setTpsCursors((prev) => {
          const next = [...prev];
          next[pageIdx + 1] = page.lastDoc;
          return next;
        });
      } catch (err) {
        setError(formatUserFriendlyFirestoreError(err));
      } finally {
        setTpsLoading(false);
      }
    },
    [electionUser],
  );

  const ensureTpsBounded = useCallback(async (periodId: string, force = false): Promise<TpsDoc[]> => {
    if (!periodId) return [];
    if (!force && tpsBounded !== null) return tpsBounded;
    setTpsLoading(true);
    try {
      const res = await listTpsBounded(electionUser, periodId, 1500);
      setTpsBounded(res.items);
      setTpsBoundedTruncated(res.truncated);
      return res.items;
    } catch (err) {
      setError(formatUserFriendlyFirestoreError(err));
      return [];
    } finally {
      setTpsLoading(false);
    }
  }, [electionUser, tpsBounded]);

  useEffect(() => {
    if (tab === 'tps' && selectedPeriodId) {
      void loadTpsSummaryAndPage(selectedPeriodId, 0, tpsPageSize, null);
    }
  }, [tab, selectedPeriodId, tpsPageSize, refreshKey, loadTpsSummaryAndPage]);

  const hasTpsClientFilter = Boolean(tpsKecFilter || tpsDesaFilter || tpsDapilFilter || tpsSearch.trim());

  useEffect(() => {
    if (selectedPeriodId && (tpsView !== 'list' || hasTpsClientFilter || tab === 'dapil')) {
      if (tpsBounded === null) {
        void ensureTpsBounded(selectedPeriodId);
      }
    }
  }, [selectedPeriodId, tpsView, hasTpsClientFilter, tab, tpsBounded, ensureTpsBounded]);

  // Derived lookups
  const regionByCode = useMemo(() => new Map(regions.map((r) => [r.kode, r])), [regions]);
  const desaRegions = useMemo(() => regions.filter((r) => r.level === 'DESA'), [regions]);
  const kecRegions = useMemo(() => regions.filter((r) => r.level === 'KECAMATAN'), [regions]);
  const dapilById = useMemo(() => new Map(dapils.map((d) => [d.id, d])), [dapils]);
  const dapilByCode = useMemo(() => new Map(dapils.map((d) => [d.kode, d])), [dapils]);
  const partyById = useMemo(() => new Map(parties.map((p) => [p.id, p])), [parties]);
  const partyByCode = useMemo(() => new Map(parties.map((p) => [p.kode, p])), [parties]);

  const hasCikupaSeed = useMemo(() => regionByCode.has('360318'), [regionByCode]);

  const regionCounts = useMemo(() => {
    let prov = 0;
    let kab = 0;
    let kec = 0;
    let desa = 0;
    for (const r of regions) {
      if (r.level === 'PROVINSI') prov += 1;
      else if (r.level === 'KAB_KOTA') kab += 1;
      else if (r.level === 'KECAMATAN') kec += 1;
      else if (r.level === 'DESA') desa += 1;
    }
    return { prov, kab, kec, desa };
  }, [regions]);

  const filteredRegions = useMemo(() => {
    const q = regionSearch.trim().toLowerCase();
    return regions.filter((r) => {
      if (regionLevelFilter !== 'ALL' && r.level !== regionLevelFilter) return false;
      if (regionParentFilter && r.parentCode !== regionParentFilter.kode) return false;
      if (q && !r.nama.toLowerCase().includes(q) && !r.kode.toLowerCase().includes(q) && !r.kodeDesaSimo.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [regions, regionLevelFilter, regionParentFilter, regionSearch]);

  const REGION_PAGE_SIZE = 25;
  const pagedRegions = useMemo(
    () => filteredRegions.slice((regionPage - 1) * REGION_PAGE_SIZE, regionPage * REGION_PAGE_SIZE),
    [filteredRegions, regionPage],
  );

  const filteredDapils = useMemo(() => {
    const q = dapilSearch.trim().toLowerCase();
    return dapils.filter((d) => {
      if (dapilTypeFilter !== 'ALL' && d.jenisPemilihan !== dapilTypeFilter) return false;
      if (q && !d.nama.toLowerCase().includes(q) && !d.kode.toLowerCase().includes(q) && !d.wilayahRingkas.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [dapils, dapilTypeFilter, dapilSearch]);

  const tpsByDapilStats = useMemo(() => {
    const map = new Map<string, { tps: number; dpt: number; total: number }>();
    for (const t of tpsBounded ?? []) {
      const key = t.dapilId || t.dapilCode || '';
      if (!key) continue;
      const cur = map.get(key) ?? { tps: 0, dpt: 0, total: 0 };
      cur.tps += 1;
      cur.dpt += t.dpt;
      cur.total += t.totalPemilih;
      map.set(key, cur);
    }
    return map;
  }, [tpsBounded]);

  const filteredBoundedTps = useMemo(() => {
    if (!hasTpsClientFilter || !tpsBounded) return [];
    const q = tpsSearch.trim().toLowerCase();
    return tpsBounded.filter((t) => {
      if (tpsKecFilter && t.kecamatanCode !== tpsKecFilter) return false;
      if (tpsDesaFilter && t.desaCode !== tpsDesaFilter) return false;
      if (tpsDapilFilter && t.dapilId !== tpsDapilFilter) return false;
      if (
        q &&
        !t.kode.toLowerCase().includes(q) &&
        !t.namaTps.toLowerCase().includes(q) &&
        !t.desaNama.toLowerCase().includes(q) &&
        !t.alamat.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [hasTpsClientFilter, tpsBounded, tpsKecFilter, tpsDesaFilter, tpsDapilFilter, tpsSearch]);

  const displayedTps = useMemo(() => {
    if (!hasTpsClientFilter) return tpsPageItems;
    return filteredBoundedTps.slice((tpsClientPage - 1) * tpsPageSize, tpsClientPage * tpsPageSize);
  }, [hasTpsClientFilter, tpsPageItems, filteredBoundedTps, tpsClientPage, tpsPageSize]);

  const tpsRecapRows = useMemo(() => {
    if (tpsView === 'list' || !tpsBounded) return [];
    const map = new Map<string, { kode: string; nama: string; sub: string; tps: number; dpt: number; dptb: number; dpk: number; total: number; saksi: number }>();
    for (const t of tpsBounded) {
      let key = '';
      let kode = '';
      let nama = '';
      let sub = '';
      if (tpsView === 'desa') {
        key = t.desaCode || 'LAINNYA';
        kode = t.desaCode || '—';
        nama = t.desaNama || 'Belum ditetapkan';
        sub = t.kecamatanNama || '—';
      } else if (tpsView === 'kecamatan') {
        key = t.kecamatanCode || 'LAINNYA';
        kode = t.kecamatanCode || '—';
        nama = t.kecamatanNama || 'Belum ditetapkan';
        sub = t.kabKotaNama || '—';
      } else {
        key = t.dapilId || t.dapilCode || 'BELUM_DAPIL';
        kode = t.dapilCode || '—';
        nama = t.dapilNama || 'Belum terhubung ke Dapil';
        sub = dapilById.get(t.dapilId) ? `${dapilById.get(t.dapilId)!.jumlahKursi} kursi` : '—';
      }
      const cur = map.get(key) ?? { kode, nama, sub, tps: 0, dpt: 0, dptb: 0, dpk: 0, total: 0, saksi: 0 };
      cur.tps += 1;
      cur.dpt += t.dpt;
      cur.dptb += t.dptb;
      cur.dpk += t.dpk;
      cur.total += t.totalPemilih;
      cur.saksi += t.jumlahSaksiDibutuhkan;
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  }, [tpsView, tpsBounded, dapilById]);

  const filteredCandidates = useMemo(() => {
    const q = candSearch.trim().toLowerCase();
    return candidates.filter((c) => {
      if (candTypeFilter !== 'ALL' && c.jenisPemilihan !== candTypeFilter) return false;
      if (candDapilFilter && c.dapilId !== candDapilFilter) return false;
      if (candPartyFilter && c.partyId !== candPartyFilter) return false;
      if (q && !c.namaLengkap.toLowerCase().includes(q) && !c.idAnggotaSimo.toLowerCase().includes(q) && !c.partyKode.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [candidates, candTypeFilter, candDapilFilter, candPartyFilter, candSearch]);

  const CAND_PAGE_SIZE = 25;
  const pagedCandidates = useMemo(
    () => filteredCandidates.slice((candPage - 1) * CAND_PAGE_SIZE, candPage * CAND_PAGE_SIZE),
    [filteredCandidates, candPage],
  );

  // Helper to resolve full ancestor chain for a region
  const resolveRegionHierarchy = (desa: RegionDoc) => {
    const byCode = regionByCode;
    const chain: RegionDoc[] = [];
    let cur: RegionDoc | undefined = desa;
    const guard = new Set<string>();
    while (cur && !guard.has(cur.kode)) {
      guard.add(cur.kode);
      chain.push(cur);
      cur = cur.parentCode ? byCode.get(cur.parentCode) : undefined;
    }
    const findLvl = (lvl: RegionLevel) => chain.find((r) => r.level === lvl);
    return {
      negara: findLvl('NEGARA'),
      prov: findLvl('PROVINSI'),
      kab: findLvl('KAB_KOTA'),
      kec: findLvl('KECAMATAN'),
      desa,
      ancestorCodes: buildAncestorCodes(chain.map((c) => c.kode).reverse()),
    };
  };

  // -------------------------------------------------------------------------
  // Period CRUD
  // -------------------------------------------------------------------------
  const openPeriodModal = (editing: ElectionPeriodDoc | null) => {
    setPeriodForm(
      editing
        ? {
            kode: editing.kode,
            nama: editing.nama,
            tahun: String(editing.tahun),
            status: editing.status,
            jenisPemilihan: [...editing.jenisPemilihan],
            tanggalPemungutan: editing.tanggalPemungutan,
            catatan: editing.catatan,
          }
        : {
            kode: `PEMILU-${new Date().getFullYear() + 3}`,
            nama: '',
            tahun: String(new Date().getFullYear() + 3),
            status: 'Draf',
            jenisPemilihan: ['DPR_RI', 'DPRD_PROV', 'DPRD_KAB_KOTA'],
            tanggalPemungutan: '',
            catatan: '',
          },
    );
    setPeriodModal({ open: true, editing });
  };

  const handleSavePeriod = (e: FormEvent) => {
    e.preventDefault();
    if (periodForm.jenisPemilihan.length === 0) {
      notify('error', 'Pilih minimal satu jenis pemilihan.');
      return;
    }
    const editing = periodModal.editing;
    confirm({
      title: editing ? 'Perbarui Periode Pemilu?' : 'Buat Periode Pemilu Baru?',
      description: `${editing ? 'Memperbarui' : 'Menambahkan'} periode "${periodForm.nama.trim()}" (${periodForm.tahun}) dengan status ${periodForm.status}.`,
      footerNote: FS_NOTE,
      onConfirm: async () => {
        setSaving(true);
        try {
          const id = await savePeriod(
            electionUser,
            {
              kode: periodForm.kode,
              nama: periodForm.nama,
              tahun: Number(periodForm.tahun),
              status: periodForm.status,
              jenisPemilihan: periodForm.jenisPemilihan,
              tanggalPemungutan: periodForm.tanggalPemungutan,
              catatan: periodForm.catatan,
            },
            editing?.id,
          );
          setPeriodModal({ open: false, editing: null });
          await loadAllPeriods();
          if (!editing) selectPeriod(id);
          onDataChanged();
          notify('success', editing ? 'Periode pemilu diperbarui.' : 'Periode pemilu berhasil dibuat.');
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleDeletePeriod = (p: ElectionPeriodDoc) => {
    confirm({
      title: 'Hapus Periode Pemilu?',
      description: `Menghapus data periode "${p.nama}" (${p.kode}). Pastikan tidak ada data wilayah, dapil, atau TPS aktif yang masih dibutuhkan pada periode ini.`,
      confirmLabel: 'Hapus Periode',
      destructive: true,
      footerNote: FS_NOTE,
      onConfirm: async () => {
        try {
          await deletePeriod(electionUser, p);
          await loadAllPeriods();
          onDataChanged();
          notify('success', `Periode "${p.nama}" dihapus.`);
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        }
      },
    });
  };

  // -------------------------------------------------------------------------
  // Region CRUD & Cikupa Seed
  // -------------------------------------------------------------------------
  const openRegionModal = (editing: RegionDoc | null) => {
    setRegionForm(
      editing
        ? {
            level: editing.level,
            parentCode: editing.parentCode,
            kode: editing.kode,
            nama: editing.nama,
            kodeDesaSimo: editing.kodeDesaSimo,
            catatan: editing.catatan,
          }
        : {
            level: regionParentFilter
              ? (REGION_LEVELS[Math.min(REGION_LEVELS.length - 1, REGION_LEVELS.indexOf(regionParentFilter.level) + 1)] as RegionLevel)
              : 'DESA',
            parentCode: regionParentFilter?.kode || '',
            kode: '',
            nama: '',
            kodeDesaSimo: '',
            catatan: '',
          },
    );
    setRegionModal({ open: true, editing });
  };

  const availableParents = useMemo(() => {
    const reqParent = REGION_PARENT_LEVEL[regionForm.level];
    if (!reqParent) return [];
    return regions.filter((r) => r.level === reqParent);
  }, [regions, regionForm.level]);

  const handleSaveRegion = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedPeriodId) return;
    const editing = regionModal.editing;
    const parent = regionForm.level === 'NEGARA' ? undefined : regionByCode.get(regionForm.parentCode);
    if (regionForm.level !== 'NEGARA' && !parent) {
      notify('error', 'Pilih wilayah induk terlebih dahulu.');
      return;
    }
    const ancestorCodes = parent
      ? buildAncestorCodes([...parent.ancestorCodes, parent.kode, normalizeElectionCode(regionForm.kode)])
      : buildAncestorCodes([normalizeElectionCode(regionForm.kode)]);
    confirm({
      title: editing ? 'Perbarui Wilayah?' : 'Tambah Wilayah Baru?',
      description: `${REGION_LEVEL_LABELS[regionForm.level]}: ${regionForm.nama.trim()} (${normalizeElectionCode(regionForm.kode)}).`,
      footerNote: FS_NOTE,
      onConfirm: async () => {
        setSaving(true);
        try {
          await saveRegion(
            electionUser,
            {
              electionPeriodId: selectedPeriodId,
              kode: regionForm.kode,
              nama: regionForm.nama.toUpperCase(),
              level: regionForm.level,
              parentCode: parent?.kode ?? '',
              parentName: parent?.nama ?? '',
              ancestorCodes,
              kodeDesaSimo: regionForm.kodeDesaSimo,
              catatan: regionForm.catatan,
            },
            editing?.id,
          );
          setRegionModal({ open: false, editing: null });
          await loadPeriodMasters(selectedPeriodId);
          onDataChanged();
          notify('success', editing ? 'Data wilayah diperbarui.' : 'Wilayah berhasil ditambahkan.');
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleSeedCikupa = () => {
    if (!selectedPeriod) return;
    confirm({
      title: 'Inisialisasi 14 Desa Resmi Cikupa?',
      description: `Akan menambahkan hierarki wilayah Indonesia → Banten → Kabupaten Tangerang → Kecamatan Cikupa beserta 14 desa/kelurahan resmi yang terhubung ke SIMO pada periode "${selectedPeriod.nama}".\n\nTidak ada data TPS atau suara tiruan yang dibuat. Semua kode wilayah dapat diedit kapan saja.`,
      confirmLabel: 'Inisialisasi Wilayah',
      footerNote: FS_NOTE,
      onConfirm: async () => {
        try {
          const existingIds = new Set(regions.map((r) => r.id));
          const res = await seedCikupaRegions(electionUser, selectedPeriod.id, existingIds);
          await loadPeriodMasters(selectedPeriod.id);
          onDataChanged();
          notify('success', `Inisialisasi selesai: ${res.created} wilayah baru, ${res.updated} diperbarui.`);
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        }
      },
    });
  };

  const handleDeleteRegion = (r: RegionDoc) => {
    confirm({
      title: 'Hapus Wilayah?',
      description: `Menghapus ${REGION_LEVEL_LABELS[r.level]} "${r.nama}" (${r.kode}). Pastikan wilayah turunan atau TPS tidak bergantung pada kode ini.`,
      confirmLabel: 'Hapus',
      destructive: true,
      footerNote: FS_NOTE,
      onConfirm: async () => {
        try {
          await deleteRegion(electionUser, r);
          await loadPeriodMasters(selectedPeriodId);
          onDataChanged();
          notify('success', `Wilayah "${r.nama}" dihapus.`);
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        }
      },
    });
  };

  // -------------------------------------------------------------------------
  // Dapil CRUD
  // -------------------------------------------------------------------------
  const openDapilModal = (editing: DapilDoc | null) => {
    setDapilForm(
      editing
        ? {
            kode: editing.kode,
            nama: editing.nama,
            jenisPemilihan: editing.jenisPemilihan,
            jumlahKursi: String(editing.jumlahKursi),
            wilayahCodesText: editing.wilayahCodes.join(', '),
            wilayahRingkas: editing.wilayahRingkas,
            catatan: editing.catatan,
          }
        : {
            kode: '',
            nama: '',
            jenisPemilihan: 'DPRD_KAB_KOTA',
            jumlahKursi: '5',
            wilayahCodesText: hasCikupaSeed ? '360318' : '',
            wilayahRingkas: hasCikupaSeed ? 'Cikupa' : '',
            catatan: '',
          },
    );
    setDapilModal({ open: true, editing });
  };

  const handleSaveDapil = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedPeriodId) return;
    const editing = dapilModal.editing;
    const wilayahCodes = dapilForm.wilayahCodesText
      .split(/[,;\n]+/)
      .map((s) => normalizeElectionCode(s))
      .filter(Boolean);
    const ancestors: string[] = [];
    for (const c of wilayahCodes) {
      const reg = regionByCode.get(c);
      if (reg) ancestors.push(...reg.ancestorCodes, reg.kode);
      else ancestors.push(c);
    }
    confirm({
      title: editing ? 'Perbarui Dapil?' : 'Tambah Dapil Baru?',
      description: `${dapilForm.nama.trim()} (${ELECTION_TYPE_LABELS[dapilForm.jenisPemilihan]}, ${dapilForm.jumlahKursi} kursi).`,
      footerNote: FS_NOTE,
      onConfirm: async () => {
        setSaving(true);
        try {
          await saveDapil(
            electionUser,
            {
              electionPeriodId: selectedPeriodId,
              kode: dapilForm.kode,
              nama: dapilForm.nama,
              jenisPemilihan: dapilForm.jenisPemilihan,
              jumlahKursi: Number(dapilForm.jumlahKursi),
              wilayahCodes,
              wilayahRingkas: dapilForm.wilayahRingkas,
              ancestorCodes: buildAncestorCodes(ancestors),
              catatan: dapilForm.catatan,
            },
            editing?.id,
          );
          setDapilModal({ open: false, editing: null });
          await loadPeriodMasters(selectedPeriodId);
          onDataChanged();
          notify('success', editing ? 'Dapil diperbarui.' : 'Dapil berhasil ditambahkan.');
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleDeleteDapil = (d: DapilDoc) => {
    confirm({
      title: 'Hapus Dapil?',
      description: `Menghapus Dapil "${d.nama}" (${d.kode}).`,
      confirmLabel: 'Hapus',
      destructive: true,
      footerNote: FS_NOTE,
      onConfirm: async () => {
        try {
          await deleteDapil(electionUser, d);
          await loadPeriodMasters(selectedPeriodId);
          onDataChanged();
          notify('success', `Dapil "${d.nama}" dihapus.`);
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        }
      },
    });
  };

  // -------------------------------------------------------------------------
  // TPS CRUD
  // -------------------------------------------------------------------------
  const openTpsModal = (editing: TpsDoc | null) => {
    if (editing) {
      setTpsForm({
        desaCode: editing.desaCode,
        dapilId: editing.dapilId,
        nomorTps: String(editing.nomorTps),
        kode: editing.kode,
        dpt: String(editing.dpt),
        dptb: String(editing.dptb),
        dpk: String(editing.dpk),
        jumlahSaksiDibutuhkan: String(editing.jumlahSaksiDibutuhkan),
        alamat: editing.alamat,
        status: editing.status,
      });
    } else {
      const defaultDesa = desaRegions[0]?.kode || '';
      setTpsForm({
        desaCode: defaultDesa,
        dapilId: dapils[0]?.id || '',
        nomorTps: '1',
        kode: defaultDesa ? `${defaultDesa}-001` : '',
        dpt: '0',
        dptb: '0',
        dpk: '0',
        jumlahSaksiDibutuhkan: '1',
        alamat: '',
        status: 'Aktif',
      });
    }
    setTpsModal({ open: true, editing });
  };

  const refreshTpsAfterMutation = async () => {
    if (!selectedPeriodId) return;
    setTpsBounded(null);
    await loadTpsSummaryAndPage(selectedPeriodId, 0, tpsPageSize, null);
    if (tpsView !== 'list' || hasTpsClientFilter) {
      await ensureTpsBounded(selectedPeriodId, true);
    }
  };

  const handleSaveTps = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedPeriodId) return;
    const desa = regionByCode.get(tpsForm.desaCode);
    if (!desa || desa.level !== 'DESA') {
      notify('error', 'Pilih Desa/Kelurahan terlebih dahulu (tambahkan pada tab Wilayah jika belum ada).');
      return;
    }
    const hier = resolveRegionHierarchy(desa);
    const dapil = tpsForm.dapilId ? dapilById.get(tpsForm.dapilId) : undefined;
    const nomorTps = Math.max(1, Math.trunc(Number(tpsForm.nomorTps || 1)));
    const dpt = parseNonNegInt(tpsForm.dpt);
    const dptb = parseNonNegInt(tpsForm.dptb);
    const dpk = parseNonNegInt(tpsForm.dpk);
    const editing = tpsModal.editing;

    confirm({
      title: editing ? 'Perbarui Data TPS?' : 'Tambah TPS Baru?',
      description: `${formatTpsName(nomorTps, desa.nama)}\nDPT: ${dpt.toLocaleString('id-ID')} · DPTb: ${dptb.toLocaleString('id-ID')} · DPK: ${dpk.toLocaleString('id-ID')} · Total: ${(dpt + dptb + dpk).toLocaleString('id-ID')}.`,
      footerNote: FS_NOTE,
      onConfirm: async () => {
        setSaving(true);
        try {
          await saveTps(
            electionUser,
            {
              electionPeriodId: selectedPeriodId,
              kode: tpsForm.kode || `${desa.kode}-${String(nomorTps).padStart(3, '0')}`,
              nomorTps,
              negaraCode: hier.negara?.kode || 'ID',
              provinsiCode: hier.prov?.kode || '',
              provinsiNama: hier.prov?.nama || '',
              kabKotaCode: hier.kab?.kode || '',
              kabKotaNama: hier.kab?.nama || '',
              kecamatanCode: hier.kec?.kode || desa.parentCode,
              kecamatanNama: hier.kec?.nama || desa.parentName,
              desaCode: desa.kode,
              desaNama: desa.nama,
              dapilId: dapil?.id || '',
              dapilCode: dapil?.kode || '',
              dapilNama: dapil?.nama || '',
              dpt,
              dptb,
              dpk,
              jumlahSaksiDibutuhkan: Math.max(1, parseNonNegInt(tpsForm.jumlahSaksiDibutuhkan, 1)),
              alamat: tpsForm.alamat,
              status: tpsForm.status,
              ancestorCodes: hier.ancestorCodes,
            },
            editing?.id,
          );
          setTpsModal({ open: false, editing: null });
          await refreshTpsAfterMutation();
          onDataChanged();
          notify('success', editing ? 'Data TPS diperbarui.' : 'TPS berhasil ditambahkan.');
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleDeleteTps = (t: TpsDoc) => {
    confirm({
      title: 'Hapus TPS?',
      description: `Menghapus ${t.namaTps} (${t.kode}) dengan ${t.totalPemilih.toLocaleString('id-ID')} pemilih.`,
      confirmLabel: 'Hapus TPS',
      destructive: true,
      footerNote: FS_NOTE,
      onConfirm: async () => {
        try {
          await deleteTps(electionUser, t);
          await refreshTpsAfterMutation();
          onDataChanged();
          notify('success', `${t.namaTps} dihapus.`);
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        }
      },
    });
  };

  // -------------------------------------------------------------------------
  // Party & Candidate CRUD
  // -------------------------------------------------------------------------
  const openPartyModal = (editing: PartyDoc | null) => {
    setPartyForm(
      editing
        ? {
            nomorUrut: String(editing.nomorUrut),
            kode: editing.kode,
            nama: editing.nama,
            warnaHex: editing.warnaHex,
            isPartaiUtama: editing.isPartaiUtama,
            status: editing.status,
          }
        : {
            nomorUrut: '',
            kode: '',
            nama: '',
            warnaHex: '#C81E2B',
            isPartaiUtama: false,
            status: 'Aktif',
          },
    );
    setPartyModal({ open: true, editing });
  };

  const handleSaveParty = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedPeriodId) return;
    const editing = partyModal.editing;
    confirm({
      title: editing ? 'Perbarui Partai?' : 'Tambah Partai Peserta?',
      description: `#${partyForm.nomorUrut} ${partyForm.nama.trim()} (${normalizeElectionCode(partyForm.kode)}).`,
      footerNote: FS_NOTE,
      onConfirm: async () => {
        setSaving(true);
        try {
          await saveParty(
            electionUser,
            {
              electionPeriodId: selectedPeriodId,
              nomorUrut: Number(partyForm.nomorUrut),
              kode: partyForm.kode,
              nama: partyForm.nama,
              warnaHex: partyForm.warnaHex,
              isPartaiUtama: partyForm.isPartaiUtama,
              status: partyForm.status,
            },
            editing?.id,
          );
          setPartyModal({ open: false, editing: null });
          await loadPeriodMasters(selectedPeriodId);
          onDataChanged();
          notify('success', editing ? 'Data partai diperbarui.' : 'Partai berhasil ditambahkan.');
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const openCandModal = (editing: CandidateDoc | null) => {
    setCandForm(
      editing
        ? {
            jenisPemilihan: editing.jenisPemilihan,
            dapilId: editing.dapilId,
            partyId: editing.partyId,
            nomorUrut: String(editing.nomorUrut),
            namaLengkap: editing.namaLengkap,
            jenisKelamin: editing.jenisKelamin,
            idAnggotaSimo: editing.idAnggotaSimo,
            status: editing.status,
          }
        : {
            jenisPemilihan: 'DPRD_KAB_KOTA',
            dapilId: dapils.find((d) => d.jenisPemilihan === 'DPRD_KAB_KOTA')?.id || dapils[0]?.id || '',
            partyId: parties.find((p) => p.isPartaiUtama)?.id || parties[0]?.id || '',
            nomorUrut: '1',
            namaLengkap: '',
            jenisKelamin: '',
            idAnggotaSimo: '',
            status: 'Aktif',
          },
    );
    setCandModal({ open: true, editing });
  };

  const handleSaveCand = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedPeriodId) return;
    const dapil = dapilById.get(candForm.dapilId);
    const party = partyById.get(candForm.partyId);
    if (!dapil || !party) {
      notify('error', 'Pilih Dapil dan Partai terlebih dahulu.');
      return;
    }
    const editing = candModal.editing;
    confirm({
      title: editing ? 'Perbarui Data Caleg?' : 'Tambah Calon Legislatif?',
      description: `#${candForm.nomorUrut} ${candForm.namaLengkap.trim()} (${party.kode} · ${dapil.nama}).`,
      footerNote: FS_NOTE,
      onConfirm: async () => {
        setSaving(true);
        try {
          await saveCandidate(
            electionUser,
            {
              electionPeriodId: selectedPeriodId,
              jenisPemilihan: dapil.jenisPemilihan,
              dapilId: dapil.id,
              dapilNama: dapil.nama,
              partyId: party.id,
              partyKode: party.kode,
              nomorUrut: Number(candForm.nomorUrut),
              namaLengkap: candForm.namaLengkap,
              jenisKelamin: candForm.jenisKelamin,
              idAnggotaSimo: candForm.idAnggotaSimo,
              status: candForm.status,
            },
            editing?.id,
          );
          setCandModal({ open: false, editing: null });
          await loadPeriodMasters(selectedPeriodId);
          onDataChanged();
          notify('success', editing ? 'Data caleg diperbarui.' : 'Caleg berhasil ditambahkan.');
        } catch (err) {
          notify('error', formatUserFriendlyFirestoreError(err));
        } finally {
          setSaving(false);
        }
      },
    });
  };

  // -------------------------------------------------------------------------
  // Exports & Print
  // -------------------------------------------------------------------------
  const handleExportRegions = async () => {
    await exportToExcel({
      filename: `master-wilayah-${selectedPeriod?.kode || 'pemilu'}.xlsx`,
      sheetName: 'Wilayah',
      title: `Master Wilayah Pemilu — ${selectedPeriod?.nama || ''}`,
      columns: ['KODE', 'NAMA', 'TINGKAT', 'KODE_INDUK', 'NAMA_INDUK', 'KODE_DESA_SIMO', 'CATATAN'],
      rows: filteredRegions.map((r) => [r.kode, r.nama, r.level, r.parentCode, r.parentName, r.kodeDesaSimo, r.catatan]),
    });
    notify('success', 'Excel master wilayah diunduh.');
  };

  const handleExportDapils = async () => {
    await exportToExcel({
      filename: `master-dapil-${selectedPeriod?.kode || 'pemilu'}.xlsx`,
      sheetName: 'Dapil',
      title: `Master Dapil — ${selectedPeriod?.nama || ''}`,
      columns: ['KODE', 'NAMA', 'JENIS_PEMILIHAN', 'JUMLAH_KURSI', 'KODE_WILAYAH_CAKUPAN', 'RINGKASAN_WILAYAH', 'CATATAN'],
      rows: filteredDapils.map((d) => [d.kode, d.nama, d.jenisPemilihan, d.jumlahKursi, d.wilayahCodes.join(', '), d.wilayahRingkas, d.catatan]),
    });
    notify('success', 'Excel master dapil diunduh.');
  };

  const handleExportTps = async (mode: 'excel' | 'print') => {
    const all = hasTpsClientFilter ? filteredBoundedTps : await ensureTpsBounded(selectedPeriodId);
    const cols = ['Kode TPS', 'No.', 'Desa / Kelurahan', 'Kecamatan', 'Dapil', 'DPT', 'DPTb', 'DPK', 'Total', 'Saksi', 'Status'];
    const rows = all.map((t) => [t.kode, t.nomorTps, t.desaNama, t.kecamatanNama, t.dapilNama || '—', t.dpt, t.dptb, t.dpk, t.totalPemilih, t.jumlahSaksiDibutuhkan, t.status]);
    if (mode === 'excel') {
      await exportToExcel({
        filename: `master-tps-${selectedPeriod?.kode || 'pemilu'}.xlsx`,
        sheetName: 'TPS',
        title: `Master TPS & DPT — ${selectedPeriod?.nama || ''}`,
        subtitle: `DATA INTERNAL · ${all.length.toLocaleString('id-ID')} TPS`,
        columns: cols,
        rows,
      });
      notify('success', 'Excel master TPS diunduh.');
    } else {
      openPrintPreview({
        kind: 'table',
        filename: `master-tps-${selectedPeriod?.kode || 'pemilu'}`,
        title: `Master TPS & Pemilih — ${selectedPeriod?.nama || ''}`,
        subtitle: `DATA INTERNAL${tpsBoundedTruncated ? ' (1.500 baris pertama)' : ''}`,
        orientation: 'landscape',
        columns: cols,
        rows,
        summaryItems: [
          { label: 'Total TPS', value: all.length.toLocaleString('id-ID') },
          { label: 'Total DPT', value: all.reduce((s, t) => s + t.dpt, 0).toLocaleString('id-ID') },
          { label: 'DPTb + DPK', value: all.reduce((s, t) => s + t.dptb + t.dpk, 0).toLocaleString('id-ID') },
          { label: 'Total Pemilih', value: all.reduce((s, t) => s + t.totalPemilih, 0).toLocaleString('id-ID') },
        ],
        signatureRole: 'Ketua BAPILU / Sekretaris',
      });
    }
  };

  const handleExportRecap = async () => {
    const label = tpsView === 'desa' ? 'Desa' : tpsView === 'kecamatan' ? 'Kecamatan' : 'Dapil';
    await exportToExcel({
      filename: `rekap-tps-per-${label.toLowerCase()}-${selectedPeriod?.kode || 'pemilu'}.xlsx`,
      sheetName: `Rekap ${label}`,
      title: `Rekap Jumlah TPS & Pemilih per ${label} — ${selectedPeriod?.nama || ''}`,
      columns: ['Kode', label, tpsView === 'dapil' ? 'Kursi' : 'Induk', 'Jumlah TPS', 'DPT', 'DPTb', 'DPK', 'Total Pemilih', 'Saksi Dibutuhkan'],
      rows: tpsRecapRows.map((r) => [r.kode, r.nama, r.sub, r.tps, r.dpt, r.dptb, r.dpk, r.total, r.saksi]),
    });
    notify('success', `Excel rekap TPS per ${label} diunduh.`);
  };

  const handleExportCandidates = async () => {
    await exportToExcel({
      filename: `daftar-caleg-${selectedPeriod?.kode || 'pemilu'}.xlsx`,
      sheetName: 'Caleg',
      title: `Daftar Calon Legislatif — ${selectedPeriod?.nama || ''}`,
      columns: ['KODE_DAPIL', 'DAPIL', 'LEMBAGA', 'KODE_PARTAI', 'NO_URUT', 'NAMA_LENGKAP', 'JENIS_KELAMIN', 'ID_ANGGOTA_SIMO', 'STATUS'],
      rows: filteredCandidates.map((c) => [dapilById.get(c.dapilId)?.kode || c.dapilId, c.dapilNama, c.jenisPemilihan, c.partyKode, c.nomorUrut, c.namaLengkap, c.jenisKelamin, c.idAnggotaSimo, c.status]),
    });
    notify('success', 'Excel daftar caleg diunduh.');
  };

  const tabs: Array<{ key: MasterTab; label: string }> = [
    { key: 'periode', label: 'Periode Pemilu' },
    { key: 'wilayah', label: 'Wilayah (7 Tingkat)' },
    { key: 'dapil', label: 'Dapil' },
    { key: 'tps', label: 'TPS & DPT' },
    { key: 'partai', label: 'Partai & Caleg' },
  ];

  const tpsTotalPreview = parseNonNegInt(tpsForm.dpt) + parseNonNegInt(tpsForm.dptb) + parseNonNegInt(tpsForm.dpk);

  return (
    <div className="space-y-5">
      {/* Header + Period Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[#111827] dark:text-[#F3F4F6] tracking-tight">
            Master Pemilu
          </h1>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
            Periode pemilu, hierarki wilayah (Negara s.d. Desa), Dapil, TPS &amp; DPT, partai, serta daftar caleg.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor="period-select" className="text-xs font-medium text-[#4B5563] dark:text-[#9CA3AF] whitespace-nowrap">
            Periode:
          </label>
          <select
            id="period-select"
            value={selectedPeriodId}
            disabled={loadingPeriods || periods.length === 0}
            onChange={(e) => selectPeriod(e.target.value)}
            className={`${inputClass} w-56 sm:w-64 py-1.5 text-xs`}
          >
            {periods.length === 0 ? (
              <option value="">Belum tersedia</option>
            ) : (
              periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nama} ({p.tahun}) · {p.status}
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadAllPeriods()} />}

      {/* Horizontal Segmented Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-[#E4E7EC] dark:border-[#262B35] no-print">
        {tabs.map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`px-3.5 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-[#C81E2B] text-[#C81E2B] dark:text-[#FCA5A5]'
                  : 'border-transparent text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: PERIODE PEMILU */}
      {tab === 'periode' && (
        <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-[#262B35] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">Daftar Periode Pemilu</h2>
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">Satu aplikasi dapat menyimpan beberapa periode pemilu (mis. 2024 historis &amp; 2029 aktif).</p>
            </div>
            {perms.canManagePeriods && (
              <button type="button" onClick={() => openPeriodModal(null)} className={`${btnPrimary} text-xs`}>
                <Plus className="h-4 w-4" />
                Buat Periode
              </button>
            )}
          </div>
          {loadingPeriods ? (
            <TableSkeleton rows={4} cols={6} />
          ) : periods.length === 0 ? (
            <EmptyState
              title="Belum tersedia"
              description="Belum ada periode pemilu yang dibuat. Buat periode pertama (misalnya Pemilu Legislatif 2029) untuk mulai mengelola wilayah, dapil, dan TPS."
              action={
                perms.canManagePeriods && (
                  <button type="button" onClick={() => openPeriodModal(null)} className={btnPrimary}>
                    <Plus className="h-4 w-4" />
                    Buat Periode Pemilu
                  </button>
                )
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-medium">Kode</th>
                    <th className="px-4 py-2.5 text-left font-medium">Nama Periode</th>
                    <th className="px-4 py-2.5 text-right font-medium">Tahun</th>
                    <th className="px-4 py-2.5 text-left font-medium">Jenis Pemilihan</th>
                    <th className="px-4 py-2.5 text-left font-medium">Tgl. Pemungutan</th>
                    <th className="px-4 py-2.5 text-left font-medium">Status</th>
                    {perms.canManagePeriods && <th className="px-4 py-2.5 text-right font-medium">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                  {periods.map((p) => (
                    <tr
                      key={p.id}
                      className={`hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/60 ${
                        p.id === selectedPeriodId ? 'bg-[#FEF2F2]/40 dark:bg-[#2F1518]/20' : ''
                      }`}
                    >
                      <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">{p.kode}</td>
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            selectPeriod(p.id);
                            setTab('wilayah');
                          }}
                          className="font-medium text-left hover:text-[#C81E2B] dark:hover:text-[#FCA5A5] cursor-pointer"
                        >
                          {p.nama}
                        </button>
                        {p.catatan && <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] truncate max-w-xs">{p.catatan}</p>}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{p.tahun}</td>
                      <td className="px-4 py-2.5 text-xs text-[#4B5563] dark:text-[#D1D5DB]">
                        {p.jenisPemilihan.map((t) => ELECTION_TYPE_LABELS[t]).join(' · ') || '—'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">{p.tanggalPemungutan || 'Belum tersedia'}</td>
                      <td className="px-4 py-2.5 text-xs"><StatusText status={p.status} /></td>
                      {perms.canManagePeriods && (
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <button type="button" onClick={() => openPeriodModal(p)} className="p-1.5 text-[#4B5563] hover:text-[#111827] dark:hover:text-white cursor-pointer" aria-label="Edit periode">
                            <Edit3 className="h-4 w-4" />
                          </button>
                          {perms.isAdmin && (
                            <button type="button" onClick={() => handleDeletePeriod(p)} className="p-1.5 text-[#6B7280] hover:text-[#B91C1C] cursor-pointer" aria-label="Hapus periode">
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: WILAYAH */}
      {tab === 'wilayah' && (
        !selectedPeriod ? (
          <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
            <EmptyState
              title="Pilih atau buat periode pemilu"
              description="Data wilayah terikat pada periode pemilu. Buat periode terlebih dahulu pada tab Periode Pemilu."
              action={<button type="button" onClick={() => setTab('periode')} className={btnPrimary}>Ke Tab Periode</button>}
            />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <KpiCard label="Provinsi" value={regionCounts.prov} />
              <KpiCard label="Kabupaten / Kota" value={regionCounts.kab} />
              <KpiCard label="Kecamatan" value={regionCounts.kec} />
              <KpiCard label="Desa / Kelurahan" value={regionCounts.desa} emphasis={regionCounts.desa > 0} />
            </div>

            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-[#262B35] flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
                  <select
                    value={regionLevelFilter}
                    onChange={(e) => { setRegionLevelFilter(e.target.value); setRegionPage(1); }}
                    aria-label="Filter tingkat wilayah"
                    className={`${inputClass} w-44 py-1.5 text-xs`}
                  >
                    <option value="ALL">Semua Tingkat</option>
                    {REGION_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>{REGION_LEVEL_LABELS[lvl]}</option>
                    ))}
                  </select>
                  <div className="relative flex-1 min-w-[180px] max-w-xs">
                    <Search className="h-3.5 w-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={regionSearch}
                      onChange={(e) => { setRegionSearch(e.target.value); setRegionPage(1); }}
                      placeholder="Cari kode atau nama wilayah..."
                      className={`${inputClass} pl-8 py-1.5 text-xs`}
                    />
                  </div>
                  {regionParentFilter && (
                    <button
                      type="button"
                      onClick={() => { setRegionParentFilter(null); setRegionPage(1); }}
                      className="text-xs text-[#C81E2B] hover:underline cursor-pointer"
                    >
                      Induk: {regionParentFilter.nama} (Reset)
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {perms.canManageRegions && !hasCikupaSeed && perms.isNational && (
                    <button type="button" onClick={handleSeedCikupa} className={`${btnSecondary} text-xs py-1.5 px-3`}>
                      <MapPinPlus className="h-3.5 w-3.5 text-[#C81E2B]" />
                      Inisialisasi 14 Desa Cikupa
                    </button>
                  )}
                  {perms.canManageRegions && (
                    <button type="button" onClick={() => setImportKind('wilayah')} className={`${btnSecondary} text-xs py-1.5 px-3`}>
                      <Upload className="h-3.5 w-3.5" />
                      Import Excel
                    </button>
                  )}
                  <button type="button" disabled={filteredRegions.length === 0} onClick={() => void handleExportRegions()} className={`${btnSecondary} text-xs py-1.5 px-3`}>
                    <Download className="h-3.5 w-3.5" />
                    Excel
                  </button>
                  {perms.canManageRegions && (
                    <button type="button" onClick={() => openRegionModal(null)} className={`${btnPrimary} text-xs py-1.5 px-3`}>
                      <Plus className="h-3.5 w-3.5" />
                      Tambah Wilayah
                    </button>
                  )}
                </div>
              </div>

              {loadingData ? (
                <TableSkeleton rows={6} cols={6} />
              ) : filteredRegions.length === 0 ? (
                <EmptyState
                  title="Belum tersedia"
                  description={
                    regions.length === 0
                      ? 'Belum ada data wilayah pada periode ini. Anda dapat menginisialisasi 14 desa resmi Kecamatan Cikupa, menambah manual, atau mengimpor Excel.'
                      : 'Tidak ada wilayah yang cocok dengan filter.'
                  }
                  action={
                    regions.length === 0 && perms.canManageRegions && perms.isNational ? (
                      <button type="button" onClick={handleSeedCikupa} className={btnPrimary}>
                        <MapPinPlus className="h-4 w-4" />
                        Inisialisasi 14 Desa Cikupa
                      </button>
                    ) : undefined
                  }
                />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
                        <tr>
                          <th className="px-4 py-2.5 text-left font-medium">Kode</th>
                          <th className="px-4 py-2.5 text-left font-medium">Nama Wilayah</th>
                          <th className="px-4 py-2.5 text-left font-medium">Tingkat</th>
                          <th className="px-4 py-2.5 text-left font-medium">Induk</th>
                          <th className="px-4 py-2.5 text-left font-medium">Kode SIMO</th>
                          <th className="px-4 py-2.5 text-left font-medium">Catatan</th>
                          {perms.canManageRegions && <th className="px-4 py-2.5 text-right font-medium">Aksi</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                        {pagedRegions.map((r) => (
                          <tr key={r.id} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/60">
                            <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">{r.kode}</td>
                            <td className="px-4 py-2.5 font-medium">
                              {r.level !== 'DESA' ? (
                                <button
                                  type="button"
                                  onClick={() => { setRegionParentFilter(r); setRegionLevelFilter('ALL'); setRegionPage(1); }}
                                  className="text-left hover:text-[#C81E2B] dark:hover:text-[#FCA5A5] cursor-pointer"
                                  title="Klik untuk melihat wilayah di bawahnya"
                                >
                                  {r.nama}
                                </button>
                              ) : (
                                r.nama
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-xs text-[#4B5563] dark:text-[#D1D5DB] whitespace-nowrap">
                              {REGION_LEVEL_LABELS[r.level]}
                            </td>
                            <td className="px-4 py-2.5 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                              {r.parentName || '—'}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-xs text-[#4B5563] dark:text-[#9CA3AF]">
                              {r.kodeDesaSimo || '—'}
                            </td>
                            <td className="px-4 py-2.5 text-xs text-[#6B7280] dark:text-[#9CA3AF] truncate max-w-xs">
                              {r.catatan || '—'}
                            </td>
                            {perms.canManageRegions && (
                              <td className="px-4 py-2.5 text-right whitespace-nowrap">
                                <button type="button" onClick={() => openRegionModal(r)} className="p-1.5 text-[#4B5563] hover:text-[#111827] dark:hover:text-white cursor-pointer" aria-label="Edit wilayah">
                                  <Edit3 className="h-4 w-4" />
                                </button>
                                {perms.canManagePeriods && (
                                  <button type="button" onClick={() => handleDeleteRegion(r)} className="p-1.5 text-[#6B7280] hover:text-[#B91C1C] cursor-pointer" aria-label="Hapus wilayah">
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Pagination
                    page={regionPage}
                    totalPages={Math.max(1, Math.ceil(filteredRegions.length / REGION_PAGE_SIZE))}
                    total={filteredRegions.length}
                    pageSize={REGION_PAGE_SIZE}
                    onPageChange={setRegionPage}
                  />
                </>
              )}
            </div>
          </div>
        )
      )}

      {/* TAB 3: DAPIL */}
      {tab === 'dapil' && (
        !selectedPeriod ? (
          <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
            <EmptyState title="Pilih atau buat periode pemilu" description="Buat periode terlebih dahulu pada tab Periode Pemilu." />
          </div>
        ) : (
          <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-[#262B35] flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
                <select
                  value={dapilTypeFilter}
                  onChange={(e) => setDapilTypeFilter(e.target.value)}
                  aria-label="Filter jenis pemilihan"
                  className={`${inputClass} w-44 py-1.5 text-xs`}
                >
                  <option value="ALL">Semua Lembaga</option>
                  {ELECTION_TYPES.map((t) => (
                    <option key={t} value={t}>{ELECTION_TYPE_LABELS[t]}</option>
                  ))}
                </select>
                <div className="relative flex-1 min-w-[180px] max-w-xs">
                  <Search className="h-3.5 w-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={dapilSearch}
                    onChange={(e) => setDapilSearch(e.target.value)}
                    placeholder="Cari nama/kode dapil..."
                    className={`${inputClass} pl-8 py-1.5 text-xs`}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {perms.canManageDapils && (
                  <button type="button" onClick={() => setImportKind('dapil')} className={`${btnSecondary} text-xs py-1.5 px-3`}>
                    <Upload className="h-3.5 w-3.5" />
                    Import Excel
                  </button>
                )}
                <button type="button" disabled={filteredDapils.length === 0} onClick={() => void handleExportDapils()} className={`${btnSecondary} text-xs py-1.5 px-3`}>
                  <Download className="h-3.5 w-3.5" />
                  Excel
                </button>
                {perms.canManageDapils && (
                  <button type="button" onClick={() => openDapilModal(null)} className={`${btnPrimary} text-xs py-1.5 px-3`}>
                    <Plus className="h-3.5 w-3.5" />
                    Tambah Dapil
                  </button>
                )}
              </div>
            </div>

            {loadingData ? (
              <TableSkeleton rows={5} cols={7} />
            ) : filteredDapils.length === 0 ? (
              <EmptyState
                title="Belum tersedia"
                description="Belum ada Daerah Pemilihan (Dapil) pada periode ini. Tambahkan Dapil beserta jumlah kursi yang diperebutkan."
                action={
                  perms.canManageDapils && (
                    <button type="button" onClick={() => openDapilModal(null)} className={btnPrimary}>
                      <Plus className="h-4 w-4" />
                      Tambah Dapil
                    </button>
                  )
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-medium">Kode</th>
                      <th className="px-4 py-2.5 text-left font-medium">Nama Dapil</th>
                      <th className="px-4 py-2.5 text-left font-medium">Lembaga</th>
                      <th className="px-4 py-2.5 text-right font-medium">Kursi</th>
                      <th className="px-4 py-2.5 text-left font-medium">Cakupan Wilayah</th>
                      <th className="px-4 py-2.5 text-right font-medium">Jumlah TPS</th>
                      <th className="px-4 py-2.5 text-right font-medium">Total DPT</th>
                      {perms.canManageDapils && <th className="px-4 py-2.5 text-right font-medium">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                    {filteredDapils.map((d) => {
                      const stats = tpsByDapilStats.get(d.id) ?? tpsByDapilStats.get(d.kode);
                      return (
                        <tr key={d.id} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/60">
                          <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">{d.kode}</td>
                          <td className="px-4 py-2.5 font-medium">{d.nama}</td>
                          <td className="px-4 py-2.5 text-xs text-[#4B5563] dark:text-[#D1D5DB] whitespace-nowrap">
                            {ELECTION_TYPE_LABELS[d.jenisPemilihan]}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">{d.jumlahKursi}</td>
                          <td className="px-4 py-2.5 text-xs text-[#6B7280] dark:text-[#9CA3AF] max-w-xs truncate">
                            {d.wilayahRingkas || d.wilayahCodes.join(', ') || '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            {stats ? stats.tps.toLocaleString('id-ID') : '0'}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            {stats ? stats.dpt.toLocaleString('id-ID') : '0'}
                          </td>
                          {perms.canManageDapils && (
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <button type="button" onClick={() => openDapilModal(d)} className="p-1.5 text-[#4B5563] hover:text-[#111827] dark:hover:text-white cursor-pointer" aria-label="Edit dapil">
                                <Edit3 className="h-4 w-4" />
                              </button>
                              {perms.canManagePeriods && (
                                <button type="button" onClick={() => handleDeleteDapil(d)} className="p-1.5 text-[#6B7280] hover:text-[#B91C1C] cursor-pointer" aria-label="Hapus dapil">
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )
      )}

      {/* TAB 4: TPS & DPT */}
      {tab === 'tps' && (
        !selectedPeriod ? (
          <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
            <EmptyState title="Pilih atau buat periode pemilu" description="Buat periode terlebih dahulu pada tab Periode Pemilu." />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <KpiCard label="Total TPS" value={tpsSummary.totalTps} emphasis={tpsSummary.totalTps > 0} subtext={tpsSummary.totalSaksi > 0 ? `${tpsSummary.totalSaksi.toLocaleString('id-ID')} saksi dibutuhkan` : 'Belum tersedia'} />
              <KpiCard label="DPT" value={tpsSummary.totalDpt} />
              <KpiCard label="DPTb" value={tpsSummary.totalDptb} />
              <KpiCard label="DPK" value={tpsSummary.totalDpk} />
              <KpiCard label="Total Pemilih" value={tpsSummary.totalPemilih} subtext="DPT + DPTb + DPK" />
            </div>

            <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-[#262B35] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg border border-[#E4E7EC] dark:border-[#262B35] p-0.5 bg-[#F8F9FA] dark:bg-[#1C2028] overflow-x-auto">
                    {([
                      ['list', 'Daftar TPS'],
                      ['desa', 'Rekap per Desa'],
                      ['kecamatan', 'Rekap per Kecamatan'],
                      ['dapil', 'Rekap per Dapil'],
                    ] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setTpsView(key)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                          tpsView === key
                            ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-xs'
                            : 'text-[#4B5563] dark:text-[#9CA3AF]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {tpsView === 'list' ? (
                      <>
                        {perms.canManageTps && (
                          <button type="button" onClick={() => setImportKind('tps')} className={`${btnSecondary} text-xs py-1.5 px-3`}>
                            <Upload className="h-3.5 w-3.5" />
                            Import Excel
                          </button>
                        )}
                        <button type="button" disabled={tpsSummary.totalTps === 0} onClick={() => void handleExportTps('excel')} className={`${btnSecondary} text-xs py-1.5 px-3`}>
                          <Download className="h-3.5 w-3.5" />
                          Excel
                        </button>
                        <button type="button" disabled={tpsSummary.totalTps === 0} onClick={() => void handleExportTps('print')} className={`${btnSecondary} text-xs py-1.5 px-3`}>
                          <Printer className="h-3.5 w-3.5" />
                          Cetak A4
                        </button>
                        {perms.canManageTps && (
                          <button type="button" onClick={() => openTpsModal(null)} className={`${btnPrimary} text-xs py-1.5 px-3`}>
                            <Plus className="h-3.5 w-3.5" />
                            Tambah TPS
                          </button>
                        )}
                      </>
                    ) : (
                      <button type="button" disabled={tpsRecapRows.length === 0} onClick={() => void handleExportRecap()} className={`${btnSecondary} text-xs py-1.5 px-3`}>
                        <Download className="h-3.5 w-3.5" />
                        Excel Rekap
                      </button>
                    )}
                  </div>
                </div>

                {tpsView === 'list' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={tpsKecFilter}
                      onChange={(e) => { setTpsKecFilter(e.target.value); setTpsDesaFilter(''); setTpsClientPage(1); }}
                      aria-label="Filter kecamatan"
                      className={`${inputClass} w-40 py-1.5 text-xs`}
                    >
                      <option value="">Semua Kecamatan</option>
                      {kecRegions.map((k) => <option key={k.id} value={k.kode}>{k.nama}</option>)}
                    </select>
                    <select
                      value={tpsDesaFilter}
                      onChange={(e) => { setTpsDesaFilter(e.target.value); setTpsClientPage(1); }}
                      aria-label="Filter desa"
                      className={`${inputClass} w-44 py-1.5 text-xs`}
                    >
                      <option value="">Semua Desa / Kel.</option>
                      {desaRegions
                        .filter((d) => !tpsKecFilter || d.parentCode === tpsKecFilter)
                        .map((d) => <option key={d.id} value={d.kode}>{d.nama}</option>)}
                    </select>
                    <select
                      value={tpsDapilFilter}
                      onChange={(e) => { setTpsDapilFilter(e.target.value); setTpsClientPage(1); }}
                      aria-label="Filter dapil"
                      className={`${inputClass} w-44 py-1.5 text-xs`}
                    >
                      <option value="">Semua Dapil</option>
                      {dapils.map((d) => <option key={d.id} value={d.id}>{d.nama}</option>)}
                    </select>
                    <div className="relative flex-1 min-w-[160px] max-w-xs">
                      <Search className="h-3.5 w-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        value={tpsSearch}
                        onChange={(e) => { setTpsSearch(e.target.value); setTpsClientPage(1); }}
                        placeholder="Cari kode/nama TPS..."
                        className={`${inputClass} pl-8 py-1.5 text-xs`}
                      />
                    </div>
                  </div>
                )}

                {tpsBoundedTruncated && (tpsView !== 'list' || hasTpsClientFilter) && (
                  <p className="text-xs text-[#B45309] dark:text-[#FBBF24]">
                    Menampilkan rekap/filter dari 1.500 TPS pertama pada cakupan Anda untuk menjaga kecepatan dan kuota database.
                  </p>
                )}
              </div>

              {tpsLoading ? (
                <TableSkeleton rows={6} cols={8} />
              ) : tpsView === 'list' ? (
                displayedTps.length === 0 ? (
                  <EmptyState
                    title="Belum tersedia"
                    description={
                      hasTpsClientFilter
                        ? 'Tidak ada TPS yang cocok dengan filter pencarian.'
                        : 'Belum ada data TPS pada periode ini. Pastikan desa/kelurahan sudah tersedia di tab Wilayah, lalu tambah TPS manual atau impor dari Excel.'
                    }
                    action={
                      !hasTpsClientFilter && perms.canManageTps ? (
                        <button type="button" onClick={() => openTpsModal(null)} className={btnPrimary}>
                          <Plus className="h-4 w-4" />
                          Tambah TPS
                        </button>
                      ) : undefined
                    }
                  />
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
                          <tr>
                            <th className="px-4 py-2.5 text-left font-medium">Kode TPS</th>
                            <th className="px-4 py-2.5 text-left font-medium">Desa / Kecamatan</th>
                            <th className="px-4 py-2.5 text-left font-medium">Dapil</th>
                            <th className="px-3 py-2.5 text-right font-medium">DPT</th>
                            <th className="px-3 py-2.5 text-right font-medium">DPTb</th>
                            <th className="px-3 py-2.5 text-right font-medium">DPK</th>
                            <th className="px-3 py-2.5 text-right font-medium">Total</th>
                            <th className="px-3 py-2.5 text-right font-medium">Saksi</th>
                            <th className="px-4 py-2.5 text-left font-medium">Status</th>
                            {perms.canManageTps && <th className="px-4 py-2.5 text-right font-medium">Aksi</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                          {displayedTps.map((t) => (
                            <tr key={t.id} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/60">
                              <td className="px-4 py-2.5 whitespace-nowrap">
                                <p className="font-medium text-xs text-[#111827] dark:text-[#F3F4F6]">
                                  TPS {String(t.nomorTps).padStart(3, '0')}
                                </p>
                                <p className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">{t.kode}</p>
                              </td>
                              <td className="px-4 py-2.5">
                                <p className="text-xs font-medium">{t.desaNama}</p>
                                <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">{t.kecamatanNama || '—'}</p>
                              </td>
                              <td className="px-4 py-2.5 text-xs text-[#4B5563] dark:text-[#D1D5DB]">{t.dapilNama || '—'}</td>
                              <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums">{t.dpt.toLocaleString('id-ID')}</td>
                              <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums">{t.dptb.toLocaleString('id-ID')}</td>
                              <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums">{t.dpk.toLocaleString('id-ID')}</td>
                              <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums font-semibold">{t.totalPemilih.toLocaleString('id-ID')}</td>
                              <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums">{t.jumlahSaksiDibutuhkan}</td>
                              <td className="px-4 py-2.5 text-xs"><StatusText status={t.status} /></td>
                              {perms.canManageTps && (
                                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                                  <button type="button" onClick={() => openTpsModal(t)} className="p-1.5 text-[#4B5563] hover:text-[#111827] dark:hover:text-white cursor-pointer" aria-label="Edit TPS">
                                    <Edit3 className="h-4 w-4" />
                                  </button>
                                  {perms.canManagePeriods && (
                                    <button type="button" onClick={() => handleDeleteTps(t)} className="p-1.5 text-[#6B7280] hover:text-[#B91C1C] cursor-pointer" aria-label="Hapus TPS">
                                      <Trash2 className="h-4 w-4" />
                                    </button>
                                  )}
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {hasTpsClientFilter ? (
                      <Pagination
                        page={tpsClientPage}
                        totalPages={Math.max(1, Math.ceil(filteredBoundedTps.length / tpsPageSize))}
                        total={filteredBoundedTps.length}
                        pageSize={tpsPageSize}
                        onPageChange={setTpsClientPage}
                      />
                    ) : (
                      <CursorPagination
                        pageIndex={tpsPageIndex}
                        itemCount={tpsPageItems.length}
                        pageSize={tpsPageSize}
                        hasMore={tpsHasMore}
                        loading={tpsLoading}
                        totalLabel={`Total ${tpsSummary.totalTps.toLocaleString('id-ID')} TPS`}
                        onPageSizeChange={(sz) => { setTpsPageSize(sz); setTpsCursors([null]); }}
                        onPrev={() => {
                          const prevIdx = Math.max(0, tpsPageIndex - 1);
                          void loadTpsSummaryAndPage(selectedPeriodId, prevIdx, tpsPageSize, tpsCursors[prevIdx] ?? null);
                        }}
                        onNext={() => {
                          const nextIdx = tpsPageIndex + 1;
                          void loadTpsSummaryAndPage(selectedPeriodId, nextIdx, tpsPageSize, tpsCursors[nextIdx] ?? null);
                        }}
                      />
                    )}
                  </>
                )
              ) : tpsRecapRows.length === 0 ? (
                <EmptyState title="Belum tersedia" description="Belum ada TPS untuk direkap pada periode ini." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
                      <tr>
                        <th className="px-4 py-2.5 text-left font-medium">Kode</th>
                        <th className="px-4 py-2.5 text-left font-medium">
                          {tpsView === 'desa' ? 'Desa / Kelurahan' : tpsView === 'kecamatan' ? 'Kecamatan' : 'Dapil'}
                        </th>
                        <th className="px-4 py-2.5 text-left font-medium">{tpsView === 'dapil' ? 'Kursi' : 'Induk'}</th>
                        <th className="px-3 py-2.5 text-right font-medium">Jumlah TPS</th>
                        <th className="px-3 py-2.5 text-right font-medium">DPT</th>
                        <th className="px-3 py-2.5 text-right font-medium">DPTb</th>
                        <th className="px-3 py-2.5 text-right font-medium">DPK</th>
                        <th className="px-3 py-2.5 text-right font-medium">Total Pemilih</th>
                        <th className="px-3 py-2.5 text-right font-medium">Saksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                      {tpsRecapRows.map((r) => (
                        <tr key={`${r.kode}-${r.nama}`} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/60">
                          <td className="px-4 py-2 font-mono text-xs">{r.kode}</td>
                          <td className="px-4 py-2 font-medium text-xs">{r.nama}</td>
                          <td className="px-4 py-2 text-xs text-[#6B7280] dark:text-[#9CA3AF]">{r.sub}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs tabular-nums font-semibold">{r.tps.toLocaleString('id-ID')}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">{r.dpt.toLocaleString('id-ID')}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">{r.dptb.toLocaleString('id-ID')}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">{r.dpk.toLocaleString('id-ID')}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs tabular-nums font-semibold">{r.total.toLocaleString('id-ID')}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">{r.saksi.toLocaleString('id-ID')}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-[#F8F9FA] dark:bg-[#1C2028] border-t border-[#D0D5DD] dark:border-[#343B48] font-semibold text-xs">
                      <tr>
                        <td colSpan={3} className="px-4 py-2.5">Total ({tpsRecapRows.length} baris)</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{tpsRecapRows.reduce((s, r) => s + r.tps, 0).toLocaleString('id-ID')}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{tpsRecapRows.reduce((s, r) => s + r.dpt, 0).toLocaleString('id-ID')}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{tpsRecapRows.reduce((s, r) => s + r.dptb, 0).toLocaleString('id-ID')}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{tpsRecapRows.reduce((s, r) => s + r.dpk, 0).toLocaleString('id-ID')}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{tpsRecapRows.reduce((s, r) => s + r.total, 0).toLocaleString('id-ID')}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{tpsRecapRows.reduce((s, r) => s + r.saksi, 0).toLocaleString('id-ID')}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>
          </div>
        )
      )}

      {/* TAB 5: PARTAI & CALEG */}
      {tab === 'partai' && (
        !selectedPeriod ? (
          <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C]">
            <EmptyState title="Pilih atau buat periode pemilu" description="Buat periode terlebih dahulu pada tab Periode Pemilu." />
          </div>
        ) : (
          <div className="rounded-lg border border-[#E4E7EC] dark:border-[#262B35] bg-white dark:bg-[#14171C] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-[#262B35] flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-[#E4E7EC] dark:border-[#262B35] p-0.5 bg-[#F8F9FA] dark:bg-[#1C2028]">
                <button
                  type="button"
                  onClick={() => setPartySubTab('partai')}
                  className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    partySubTab === 'partai' ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-xs' : 'text-[#4B5563] dark:text-[#9CA3AF]'
                  }`}
                >
                  Partai Peserta ({parties.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPartySubTab('caleg')}
                  className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    partySubTab === 'caleg' ? 'bg-white dark:bg-[#14171C] text-[#111827] dark:text-[#F3F4F6] shadow-xs' : 'text-[#4B5563] dark:text-[#9CA3AF]'
                  }`}
                >
                  Daftar Caleg ({candidates.length})
                </button>
              </div>
              {partySubTab === 'partai' ? (
                perms.canManageParties && (
                  <button type="button" onClick={() => openPartyModal(null)} className={`${btnPrimary} text-xs py-1.5 px-3`}>
                    <Plus className="h-3.5 w-3.5" />
                    Tambah Partai
                  </button>
                )
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {perms.canManageCandidates && (
                    <button type="button" onClick={() => setImportKind('caleg')} className={`${btnSecondary} text-xs py-1.5 px-3`}>
                      <Upload className="h-3.5 w-3.5" />
                      Import Excel
                    </button>
                  )}
                  <button type="button" disabled={filteredCandidates.length === 0} onClick={() => void handleExportCandidates()} className={`${btnSecondary} text-xs py-1.5 px-3`}>
                    <Download className="h-3.5 w-3.5" />
                    Excel
                  </button>
                  {perms.canManageCandidates && (
                    <button type="button" onClick={() => openCandModal(null)} className={`${btnPrimary} text-xs py-1.5 px-3`}>
                      <Plus className="h-3.5 w-3.5" />
                      Tambah Caleg
                    </button>
                  )}
                </div>
              )}
            </div>

            {partySubTab === 'partai' ? (
              parties.length === 0 ? (
                <EmptyState
                  title="Belum tersedia"
                  description="Tambahkan partai peserta pemilu sesuai nomor urut resmi periode ini."
                  action={
                    perms.canManageParties && (
                      <button type="button" onClick={() => openPartyModal(null)} className={btnPrimary}>
                        <Plus className="h-4 w-4" />
                        Tambah Partai
                      </button>
                    )
                  }
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
                      <tr>
                        <th className="px-4 py-2.5 text-right font-medium w-16">No.</th>
                        <th className="px-4 py-2.5 text-left font-medium">Kode</th>
                        <th className="px-4 py-2.5 text-left font-medium">Nama Partai</th>
                        <th className="px-4 py-2.5 text-left font-medium">Kategori</th>
                        <th className="px-4 py-2.5 text-left font-medium">Status</th>
                        {perms.canManageParties && <th className="px-4 py-2.5 text-right font-medium">Aksi</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                      {parties.map((p) => (
                        <tr key={p.id} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/60">
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">{p.nomorUrut}</td>
                          <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">
                            <span className="inline-flex items-center gap-2">
                              <svg className="h-3 w-3 shrink-0" viewBox="0 0 12 12" aria-hidden="true">
                                <rect width="12" height="12" rx="2" fill={p.warnaHex} stroke="rgba(0,0,0,0.15)" strokeWidth="1" />
                              </svg>
                              {p.kode}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-medium">{p.nama}</td>
                          <td className="px-4 py-2.5 text-xs">
                            {p.isPartaiUtama ? (
                              <span className="font-semibold text-[#C81E2B] dark:text-[#FCA5A5]">Partai Utama</span>
                            ) : (
                              <span className="text-[#6B7280] dark:text-[#9CA3AF]">Peserta</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-xs"><StatusText status={p.status} /></td>
                          {perms.canManageParties && (
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <button type="button" onClick={() => openPartyModal(p)} className="p-1.5 text-[#4B5563] hover:text-[#111827] dark:hover:text-white cursor-pointer" aria-label="Edit partai">
                                <Edit3 className="h-4 w-4" />
                              </button>
                              {perms.canManagePeriods && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    confirm({
                                      title: 'Hapus Partai?',
                                      description: `Menghapus partai ${p.nama} (${p.kode}).`,
                                      confirmLabel: 'Hapus',
                                      destructive: true,
                                      footerNote: FS_NOTE,
                                      onConfirm: async () => {
                                        try {
                                          await deleteParty(electionUser, p);
                                          await loadPeriodMasters(selectedPeriodId);
                                          onDataChanged();
                                          notify('success', `Partai ${p.kode} dihapus.`);
                                        } catch (err) {
                                          notify('error', formatUserFriendlyFirestoreError(err));
                                        }
                                      },
                                    })
                                  }
                                  className="p-1.5 text-[#6B7280] hover:text-[#B91C1C] cursor-pointer"
                                  aria-label="Hapus partai"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : (
              <>
                <div className="px-4 py-2.5 border-b border-[#E4E7EC] dark:border-[#262B35] flex flex-wrap items-center gap-2 bg-[#F8F9FA]/60 dark:bg-[#1C2028]/40">
                  <select value={candTypeFilter} onChange={(e) => { setCandTypeFilter(e.target.value); setCandPage(1); }} aria-label="Filter lembaga" className={`${inputClass} w-40 py-1.5 text-xs`}>
                    <option value="ALL">Semua Lembaga</option>
                    {ELECTION_TYPES.map((t) => <option key={t} value={t}>{ELECTION_TYPE_LABELS[t]}</option>)}
                  </select>
                  <select value={candDapilFilter} onChange={(e) => { setCandDapilFilter(e.target.value); setCandPage(1); }} aria-label="Filter dapil" className={`${inputClass} w-44 py-1.5 text-xs`}>
                    <option value="">Semua Dapil</option>
                    {dapils.map((d) => <option key={d.id} value={d.id}>{d.nama}</option>)}
                  </select>
                  <select value={candPartyFilter} onChange={(e) => { setCandPartyFilter(e.target.value); setCandPage(1); }} aria-label="Filter partai" className={`${inputClass} w-40 py-1.5 text-xs`}>
                    <option value="">Semua Partai</option>
                    {parties.map((p) => <option key={p.id} value={p.id}>#{p.nomorUrut} {p.kode}</option>)}
                  </select>
                  <div className="relative flex-1 min-w-[160px] max-w-xs">
                    <Search className="h-3.5 w-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input type="search" value={candSearch} onChange={(e) => { setCandSearch(e.target.value); setCandPage(1); }} placeholder="Cari nama caleg / ID Anggota..." className={`${inputClass} pl-8 py-1.5 text-xs`} />
                  </div>
                </div>
                {filteredCandidates.length === 0 ? (
                  <EmptyState title="Belum tersedia" description="Belum ada daftar calon legislatif pada periode/filter ini." />
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-[#F8F9FA] dark:bg-[#1C2028] text-xs text-[#4B5563] dark:text-[#9CA3AF] border-b border-[#E4E7EC] dark:border-[#262B35]">
                          <tr>
                            <th className="px-4 py-2.5 text-right font-medium w-14">No.</th>
                            <th className="px-4 py-2.5 text-left font-medium">Nama Caleg</th>
                            <th className="px-4 py-2.5 text-left font-medium">Partai</th>
                            <th className="px-4 py-2.5 text-left font-medium">Dapil · Lembaga</th>
                            <th className="px-4 py-2.5 text-left font-medium">JK</th>
                            <th className="px-4 py-2.5 text-left font-medium">ID Anggota SIMO</th>
                            <th className="px-4 py-2.5 text-left font-medium">Status</th>
                            {perms.canManageCandidates && <th className="px-4 py-2.5 text-right font-medium">Aksi</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E4E7EC] dark:divide-[#262B35]">
                          {pagedCandidates.map((c) => (
                            <tr key={c.id} className="hover:bg-[#F8F9FA] dark:hover:bg-[#1C2028]/60">
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">{c.nomorUrut}</td>
                              <td className="px-4 py-2.5 font-medium">{c.namaLengkap}</td>
                              <td className="px-4 py-2.5 font-mono text-xs">{c.partyKode}</td>
                              <td className="px-4 py-2.5 text-xs text-[#4B5563] dark:text-[#D1D5DB]">
                                {c.dapilNama} · {ELECTION_TYPE_LABELS[c.jenisPemilihan]}
                              </td>
                              <td className="px-4 py-2.5 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                                {c.jenisKelamin === 'Laki-laki' ? 'L' : c.jenisKelamin === 'Perempuan' ? 'P' : '—'}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-xs text-[#4B5563] dark:text-[#9CA3AF]">
                                {c.idAnggotaSimo || '—'}
                              </td>
                              <td className="px-4 py-2.5 text-xs"><StatusText status={c.status} /></td>
                              {perms.canManageCandidates && (
                                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                                  <button type="button" onClick={() => openCandModal(c)} className="p-1.5 text-[#4B5563] hover:text-[#111827] dark:hover:text-white cursor-pointer" aria-label="Edit caleg">
                                    <Edit3 className="h-4 w-4" />
                                  </button>
                                  {perms.canManagePeriods && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        confirm({
                                          title: 'Hapus Caleg?',
                                          description: `Menghapus caleg #${c.nomorUrut} ${c.namaLengkap}.`,
                                          confirmLabel: 'Hapus',
                                          destructive: true,
                                          footerNote: FS_NOTE,
                                          onConfirm: async () => {
                                            try {
                                              await deleteCandidate(electionUser, c);
                                              await loadPeriodMasters(selectedPeriodId);
                                              onDataChanged();
                                              notify('success', 'Data caleg dihapus.');
                                            } catch (err) {
                                              notify('error', formatUserFriendlyFirestoreError(err));
                                            }
                                          },
                                        })
                                      }
                                      className="p-1.5 text-[#6B7280] hover:text-[#B91C1C] cursor-pointer"
                                      aria-label="Hapus caleg"
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </button>
                                  )}
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <Pagination
                      page={candPage}
                      totalPages={Math.max(1, Math.ceil(filteredCandidates.length / CAND_PAGE_SIZE))}
                      total={filteredCandidates.length}
                      pageSize={CAND_PAGE_SIZE}
                      onPageChange={setCandPage}
                    />
                  </>
                )}
              </>
            )}
          </div>
        )
      )}

      {/* MODAL: PERIODE */}
      <Modal
        open={periodModal.open}
        title={periodModal.editing ? 'Edit Periode Pemilu' : 'Buat Periode Pemilu'}
        onClose={() => setPeriodModal({ open: false, editing: null })}
        maxWidth="max-w-lg"
        footer={
          <>
            <button type="button" onClick={() => setPeriodModal({ open: false, editing: null })} className={btnSecondary}>Batal</button>
            <button type="submit" form="period-form" disabled={saving} className={btnPrimary}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Simpan
            </button>
          </>
        }
      >
        <form id="period-form" onSubmit={handleSavePeriod} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Kode Periode *</label>
              <input type="text" required maxLength={64} value={periodForm.kode} onChange={(e) => setPeriodForm({ ...periodForm, kode: e.target.value })} placeholder="PEMILU-2029" className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Tahun *</label>
              <input type="number" required min={1999} max={2100} value={periodForm.tahun} onChange={(e) => setPeriodForm({ ...periodForm, tahun: e.target.value })} className={inputClass} />
            </div>
          </div>
          <div>
            <label className={labelClass}>Nama Periode *</label>
            <input type="text" required minLength={3} maxLength={160} value={periodForm.nama} onChange={(e) => setPeriodForm({ ...periodForm, nama: e.target.value })} placeholder="Pemilu Legislatif 2029" className={inputClass} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Status *</label>
              <select value={periodForm.status} onChange={(e) => setPeriodForm({ ...periodForm, status: e.target.value as PeriodStatus })} className={inputClass}>
                {PERIOD_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>Tanggal Pemungutan</label>
              <input type="date" value={periodForm.tanggalPemungutan} onChange={(e) => setPeriodForm({ ...periodForm, tanggalPemungutan: e.target.value })} className={inputClass} />
            </div>
          </div>
          <div>
            <label className={labelClass}>Jenis Pemilihan Aktif *</label>
            <div className="flex flex-wrap gap-3 pt-1">
              {ELECTION_TYPES.map((t) => {
                const checked = periodForm.jenisPemilihan.includes(t);
                return (
                  <label key={t} className="inline-flex items-center gap-2 text-xs text-[#374151] dark:text-[#D1D5DB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setPeriodForm((prev) => ({
                          ...prev,
                          jenisPemilihan: checked ? prev.jenisPemilihan.filter((x) => x !== t) : [...prev.jenisPemilihan, t],
                        }))
                      }
                      className="rounded border-[#D0D5DD] accent-[#C81E2B]"
                    />
                    {ELECTION_TYPE_LABELS[t]}
                  </label>
                );
              })}
            </div>
          </div>
          <div>
            <label className={labelClass}>Catatan</label>
            <textarea rows={2} maxLength={600} value={periodForm.catatan} onChange={(e) => setPeriodForm({ ...periodForm, catatan: e.target.value })} className={inputClass} />
          </div>
        </form>
      </Modal>

      {/* MODAL: WILAYAH */}
      <Modal
        open={regionModal.open}
        title={regionModal.editing ? 'Edit Wilayah' : 'Tambah Wilayah'}
        onClose={() => setRegionModal({ open: false, editing: null })}
        maxWidth="max-w-lg"
        footer={
          <>
            <button type="button" onClick={() => setRegionModal({ open: false, editing: null })} className={btnSecondary}>Batal</button>
            <button type="submit" form="region-form" disabled={saving} className={btnPrimary}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Simpan
            </button>
          </>
        }
      >
        <form id="region-form" onSubmit={handleSaveRegion} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Tingkat Wilayah *</label>
              <select
                value={regionForm.level}
                onChange={(e) => setRegionForm({ ...regionForm, level: e.target.value as RegionLevel, parentCode: '' })}
                className={inputClass}
              >
                {REGION_LEVELS.map((lvl) => <option key={lvl} value={lvl}>{REGION_LEVEL_LABELS[lvl]}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>
                Wilayah Induk {regionForm.level === 'NEGARA' ? '(tidak perlu)' : '*'}
              </label>
              <select
                value={regionForm.parentCode}
                disabled={regionForm.level === 'NEGARA'}
                required={regionForm.level !== 'NEGARA'}
                onChange={(e) => setRegionForm({ ...regionForm, parentCode: e.target.value })}
                className={inputClass}
              >
                <option value="">{regionForm.level === 'NEGARA' ? '—' : 'Pilih induk...'}</option>
                {availableParents.map((p) => <option key={p.id} value={p.kode}>{p.kode} · {p.nama}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Kode Wilayah *</label>
              <input type="text" required maxLength={64} value={regionForm.kode} onChange={(e) => setRegionForm({ ...regionForm, kode: e.target.value })} placeholder="360318-BTJ" className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Kode Desa SIMO (opsional)</label>
              <input type="text" maxLength={20} value={regionForm.kodeDesaSimo} onChange={(e) => setRegionForm({ ...regionForm, kodeDesaSimo: e.target.value })} placeholder="BTJ" className={inputClass} />
            </div>
          </div>
          <div>
            <label className={labelClass}>Nama Wilayah *</label>
            <input type="text" required minLength={2} maxLength={160} value={regionForm.nama} onChange={(e) => setRegionForm({ ...regionForm, nama: e.target.value })} placeholder="BITUNG JAYA" className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Catatan</label>
            <textarea rows={2} maxLength={600} value={regionForm.catatan} onChange={(e) => setRegionForm({ ...regionForm, catatan: e.target.value })} className={inputClass} />
          </div>
        </form>
      </Modal>

      {/* MODAL: DAPIL */}
      <Modal
        open={dapilModal.open}
        title={dapilModal.editing ? 'Edit Dapil' : 'Tambah Dapil'}
        onClose={() => setDapilModal({ open: false, editing: null })}
        maxWidth="max-w-lg"
        footer={
          <>
            <button type="button" onClick={() => setDapilModal({ open: false, editing: null })} className={btnSecondary}>Batal</button>
            <button type="submit" form="dapil-form" disabled={saving} className={btnPrimary}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Simpan
            </button>
          </>
        }
      >
        <form id="dapil-form" onSubmit={handleSaveDapil} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Lembaga *</label>
              <select value={dapilForm.jenisPemilihan} onChange={(e) => setDapilForm({ ...dapilForm, jenisPemilihan: e.target.value as ElectionType })} className={inputClass}>
                {ELECTION_TYPES.map((t) => <option key={t} value={t}>{ELECTION_TYPE_LABELS[t]}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>Jumlah Kursi *</label>
              <input type="number" required min={1} max={50} value={dapilForm.jumlahKursi} onChange={(e) => setDapilForm({ ...dapilForm, jumlahKursi: e.target.value })} className={inputClass} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Kode Dapil *</label>
              <input type="text" required maxLength={64} value={dapilForm.kode} onChange={(e) => setDapilForm({ ...dapilForm, kode: e.target.value })} placeholder="TGR-5" className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Nama Dapil *</label>
              <input type="text" required minLength={2} maxLength={160} value={dapilForm.nama} onChange={(e) => setDapilForm({ ...dapilForm, nama: e.target.value })} placeholder="Kabupaten Tangerang 5" className={inputClass} />
            </div>
          </div>
          <div>
            <label className={labelClass}>Kode Wilayah Cakupan (pisahkan koma)</label>
            <input type="text" value={dapilForm.wilayahCodesText} onChange={(e) => setDapilForm({ ...dapilForm, wilayahCodesText: e.target.value })} placeholder="360318, 360319" className={inputClass} />
            <p className="text-[11px] text-[#6B7280] mt-1">Gunakan kode kecamatan/kabupaten dari tab Wilayah agar filter cakupan role bekerja otomatis.</p>
          </div>
          <div>
            <label className={labelClass}>Ringkasan Nama Wilayah</label>
            <input type="text" maxLength={300} value={dapilForm.wilayahRingkas} onChange={(e) => setDapilForm({ ...dapilForm, wilayahRingkas: e.target.value })} placeholder="Cikupa, Panongan, Curug" className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Catatan</label>
            <textarea rows={2} maxLength={600} value={dapilForm.catatan} onChange={(e) => setDapilForm({ ...dapilForm, catatan: e.target.value })} className={inputClass} />
          </div>
        </form>
      </Modal>

      {/* MODAL: TPS */}
      <Modal
        open={tpsModal.open}
        title={tpsModal.editing ? 'Edit TPS & DPT' : 'Tambah TPS & DPT'}
        onClose={() => setTpsModal({ open: false, editing: null })}
        maxWidth="max-w-lg"
        footer={
          <>
            <button type="button" onClick={() => setTpsModal({ open: false, editing: null })} className={btnSecondary}>Batal</button>
            <button type="submit" form="tps-form" disabled={saving} className={btnPrimary}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Simpan
            </button>
          </>
        }
      >
        <form id="tps-form" onSubmit={handleSaveTps} className="space-y-3.5">
          <div>
            <label className={labelClass}>Desa / Kelurahan *</label>
            <select
              required
              value={tpsForm.desaCode}
              onChange={(e) => {
                const code = e.target.value;
                setTpsForm((prev) => ({
                  ...prev,
                  desaCode: code,
                  kode: tpsModal.editing ? prev.kode : (code ? `${code}-${String(parseNonNegInt(prev.nomorTps, 1)).padStart(3, '0')}` : ''),
                }));
              }}
              className={inputClass}
            >
              <option value="">Pilih Desa / Kelurahan...</option>
              {desaRegions.map((d) => <option key={d.id} value={d.kode}>{d.nama} ({d.parentName || d.parentCode})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Nomor TPS *</label>
              <input
                type="number"
                required
                min={1}
                max={9999}
                value={tpsForm.nomorTps}
                onChange={(e) => {
                  const n = e.target.value;
                  setTpsForm((prev) => ({
                    ...prev,
                    nomorTps: n,
                    kode: tpsModal.editing ? prev.kode : (prev.desaCode ? `${prev.desaCode}-${String(parseNonNegInt(n, 1)).padStart(3, '0')}` : ''),
                  }));
                }}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Kode TPS *</label>
              <input type="text" required maxLength={64} value={tpsForm.kode} onChange={(e) => setTpsForm({ ...tpsForm, kode: e.target.value })} className={inputClass} />
            </div>
          </div>
          <div>
            <label className={labelClass}>Daerah Pemilihan (Dapil)</label>
            <select value={tpsForm.dapilId} onChange={(e) => setTpsForm({ ...tpsForm, dapilId: e.target.value })} className={inputClass}>
              <option value="">Belum ditetapkan</option>
              {dapils.map((d) => <option key={d.id} value={d.id}>{d.nama} ({ELECTION_TYPE_LABELS[d.jenisPemilihan]})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>DPT *</label>
              <input type="number" required min={0} max={10000} value={tpsForm.dpt} onChange={(e) => setTpsForm({ ...tpsForm, dpt: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>DPTb</label>
              <input type="number" min={0} max={10000} value={tpsForm.dptb} onChange={(e) => setTpsForm({ ...tpsForm, dptb: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>DPK</label>
              <input type="number" min={0} max={10000} value={tpsForm.dpk} onChange={(e) => setTpsForm({ ...tpsForm, dpk: e.target.value })} className={inputClass} />
            </div>
          </div>
          <p className="text-xs text-[#4B5563] dark:text-[#9CA3AF] font-mono tabular-nums">
            Total Pemilih: <strong className="text-[#111827] dark:text-[#F3F4F6]">{tpsTotalPreview.toLocaleString('id-ID')}</strong>
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Saksi Dibutuhkan *</label>
              <input type="number" required min={1} max={10} value={tpsForm.jumlahSaksiDibutuhkan} onChange={(e) => setTpsForm({ ...tpsForm, jumlahSaksiDibutuhkan: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Status</label>
              <select value={tpsForm.status} onChange={(e) => setTpsForm({ ...tpsForm, status: e.target.value as ActiveStatus })} className={inputClass}>
                {ACTIVE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className={labelClass}>Alamat / Lokasi TPS (opsional)</label>
            <input type="text" maxLength={300} value={tpsForm.alamat} onChange={(e) => setTpsForm({ ...tpsForm, alamat: e.target.value })} placeholder="Lapangan RT 01 / RW 02" className={inputClass} />
          </div>
        </form>
      </Modal>

      {/* MODAL: PARTAI */}
      <Modal
        open={partyModal.open}
        title={partyModal.editing ? 'Edit Partai' : 'Tambah Partai Peserta'}
        onClose={() => setPartyModal({ open: false, editing: null })}
        maxWidth="max-w-md"
        footer={
          <>
            <button type="button" onClick={() => setPartyModal({ open: false, editing: null })} className={btnSecondary}>Batal</button>
            <button type="submit" form="party-form" disabled={saving} className={btnPrimary}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Simpan
            </button>
          </>
        }
      >
        <form id="party-form" onSubmit={handleSaveParty} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Nomor Urut *</label>
              <input type="number" required min={1} max={99} value={partyForm.nomorUrut} onChange={(e) => setPartyForm({ ...partyForm, nomorUrut: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Kode / Singkatan *</label>
              <input type="text" required maxLength={64} value={partyForm.kode} onChange={(e) => setPartyForm({ ...partyForm, kode: e.target.value })} placeholder="PSI" className={inputClass} />
            </div>
          </div>
          <div>
            <label className={labelClass}>Nama Resmi Partai *</label>
            <input type="text" required minLength={2} maxLength={160} value={partyForm.nama} onChange={(e) => setPartyForm({ ...partyForm, nama: e.target.value })} placeholder="Partai Solidaritas Indonesia" className={inputClass} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Warna Identitas *</label>
              <div className="flex items-center gap-2">
                <input type="color" value={partyForm.warnaHex} onChange={(e) => setPartyForm({ ...partyForm, warnaHex: e.target.value })} className="h-9 w-11 rounded border border-[#D0D5DD] dark:border-[#343B48] bg-transparent cursor-pointer" />
                <input type="text" required maxLength={7} value={partyForm.warnaHex} onChange={(e) => setPartyForm({ ...partyForm, warnaHex: e.target.value })} className={`${inputClass} font-mono`} />
              </div>
            </div>
            <div>
              <label className={labelClass}>Status</label>
              <select value={partyForm.status} onChange={(e) => setPartyForm({ ...partyForm, status: e.target.value as ActiveStatus })} className={inputClass}>
                {ACTIVE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#374151] dark:text-[#D1D5DB] cursor-pointer">
            <input type="checkbox" checked={partyForm.isPartaiUtama} onChange={(e) => setPartyForm({ ...partyForm, isPartaiUtama: e.target.checked })} className="accent-[#C81E2B]" />
            Tandai sebagai Partai Utama (disorot pada grafik &amp; target BAPILU)
          </label>
        </form>
      </Modal>

      {/* MODAL: CALEG */}
      <Modal
        open={candModal.open}
        title={candModal.editing ? 'Edit Caleg' : 'Tambah Calon Legislatif'}
        onClose={() => setCandModal({ open: false, editing: null })}
        maxWidth="max-w-lg"
        footer={
          <>
            <button type="button" onClick={() => setCandModal({ open: false, editing: null })} className={btnSecondary}>Batal</button>
            <button type="submit" form="cand-form" disabled={saving} className={btnPrimary}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Simpan
            </button>
          </>
        }
      >
        <form id="cand-form" onSubmit={handleSaveCand} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Dapil *</label>
              <select required value={candForm.dapilId} onChange={(e) => setCandForm({ ...candForm, dapilId: e.target.value })} className={inputClass}>
                <option value="">Pilih Dapil...</option>
                {dapils.map((d) => <option key={d.id} value={d.id}>{d.nama} ({ELECTION_TYPE_LABELS[d.jenisPemilihan]})</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>Partai *</label>
              <select required value={candForm.partyId} onChange={(e) => setCandForm({ ...candForm, partyId: e.target.value })} className={inputClass}>
                <option value="">Pilih Partai...</option>
                {parties.map((p) => <option key={p.id} value={p.id}>#{p.nomorUrut} {p.kode} — {p.nama}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>No. Urut *</label>
              <input type="number" required min={1} max={99} value={candForm.nomorUrut} onChange={(e) => setCandForm({ ...candForm, nomorUrut: e.target.value })} className={inputClass} />
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>Nama Lengkap *</label>
              <input type="text" required minLength={2} maxLength={160} value={candForm.namaLengkap} onChange={(e) => setCandForm({ ...candForm, namaLengkap: e.target.value })} className={inputClass} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>Jenis Kelamin</label>
              <select value={candForm.jenisKelamin} onChange={(e) => setCandForm({ ...candForm, jenisKelamin: e.target.value as 'Laki-laki' | 'Perempuan' | '' })} className={inputClass}>
                <option value="">—</option>
                <option value="Laki-laki">Laki-laki</option>
                <option value="Perempuan">Perempuan</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>ID Anggota SIMO</label>
              <input type="text" maxLength={50} value={candForm.idAnggotaSimo} onChange={(e) => setCandForm({ ...candForm, idAnggotaSimo: e.target.value })} placeholder="Opsional" className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Status</label>
              <select value={candForm.status} onChange={(e) => setCandForm({ ...candForm, status: e.target.value as ActiveStatus })} className={inputClass}>
                {ACTIVE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>
        </form>
      </Modal>

      {/* EXCEL IMPORT MODALS */}
      {importKind === 'wilayah' && selectedPeriodId && (
        <ElectionExcelImportModal<{ id: string; data: Omit<RegionDoc, 'id' | 'createdAt' | 'updatedAt'> }>
          open
          title="Import Excel Master Wilayah"
          description="Baris diurutkan otomatis dari Negara ke Desa agar relasi induk tervalidasi."
          templateFilename="template-master-wilayah-pemilu.xlsx"
          templateColumns={['KODE', 'NAMA', 'TINGKAT', 'KODE_INDUK', 'KODE_DESA_SIMO', 'CATATAN']}
          columnHints={[
            { col: 'KODE', note: 'Wajib. Kode unik wilayah (huruf, angka, -, _, .).' },
            { col: 'NAMA', note: 'Wajib. Nama wilayah (2–160 karakter).' },
            { col: 'TINGKAT', note: 'Wajib. NEGARA, PROVINSI, KAB_KOTA, KECAMATAN, atau DESA.' },
            { col: 'KODE_INDUK', note: 'Wajib kecuali NEGARA. Harus ada di data atau baris di atasnya.' },
            { col: 'KODE_DESA_SIMO', note: 'Opsional. Contoh: BTJ, CKP.' },
            { col: 'CATATAN', note: 'Opsional. Maksimal 600 karakter.' },
          ]}
          previewHeaders={['Kode', 'Nama', 'Tingkat', 'Induk']}
          parseRows={(rows) => {
            const staged = rows.map((r) => ({
              ...r,
              level: parseRegionLevelInput(readCell(r.record, 'TINGKAT', 'LEVEL')),
            }));
            staged.sort((a, b) => (a.level ? REGION_SORT_RANK[a.level] : 99) - (b.level ? REGION_SORT_RANK[b.level] : 99));
            const known = new Map<string, { nama: string; level: RegionLevel; ancestorCodes: string[] }>(
              regions.map((r) => [r.kode, { nama: r.nama, level: r.level, ancestorCodes: r.ancestorCodes }]),
            );
            const seenCodes = new Set<string>();
            const out: ImportRowResult<{ id: string; data: Omit<RegionDoc, 'id' | 'createdAt' | 'updatedAt'> }>[] = [];
            for (const r of staged) {
              const kode = normalizeElectionCode(readCell(r.record, 'KODE', 'KODE_WILAYAH'));
              const nama = cleanText(readCell(r.record, 'NAMA', 'NAMA_WILAYAH').toUpperCase(), 160);
              const level = r.level;
              const parentCode = level === 'NEGARA' ? '' : normalizeElectionCode(readCell(r.record, 'KODE_INDUK', 'PARENT_CODE'));
              if (!kode || !nama || !level) {
                out.push({ rowNumber: r.rowNumber, ok: false, error: 'KODE, NAMA, dan TINGKAT wajib valid.' });
                continue;
              }
              if (seenCodes.has(kode)) {
                out.push({ rowNumber: r.rowNumber, ok: false, error: `Duplikat kode wilayah "${kode}" di dalam file.` });
                continue;
              }
              let parentName = '';
              let ancestorCodes = buildAncestorCodes([kode]);
              if (level !== 'NEGARA') {
                const parent = known.get(parentCode);
                if (!parent) {
                  out.push({ rowNumber: r.rowNumber, ok: false, error: `Kode induk "${parentCode || '(kosong)'}" tidak ditemukan.` });
                  continue;
                }
                if (REGION_PARENT_LEVEL[level] !== parent.level) {
                  out.push({ rowNumber: r.rowNumber, ok: false, error: `Induk ${level} harus bertingkat ${REGION_PARENT_LEVEL[level]} (ditemukan ${parent.level}).` });
                  continue;
                }
                parentName = parent.nama;
                ancestorCodes = buildAncestorCodes([...parent.ancestorCodes, parentCode, kode]);
              }
              const data: Omit<RegionDoc, 'id' | 'createdAt' | 'updatedAt'> = {
                electionPeriodId: selectedPeriodId,
                kode,
                nama,
                level,
                parentCode,
                parentName,
                ancestorCodes,
                kodeDesaSimo: cleanText(readCell(r.record, 'KODE_DESA_SIMO', 'KODE_SIMO').toUpperCase(), 20),
                catatan: cleanText(readCell(r.record, 'CATATAN', 'KETERANGAN'), 600),
                createdByUid: electionUser.uid,
              };
              const err = validateRegionPayload(data as unknown as Record<string, unknown>);
              if (err) {
                out.push({ rowNumber: r.rowNumber, ok: false, error: err });
                continue;
              }
              seenCodes.add(kode);
              known.set(kode, { nama, level, ancestorCodes });
              out.push({ rowNumber: r.rowNumber, ok: true, item: { id: slugifyDocId(selectedPeriodId, kode), data }, preview: [kode, nama, REGION_LEVEL_LABELS[level], parentName || '—'] });
            }
            return out.sort((a, b) => a.rowNumber - b.rowNumber);
          }}
          onCommit={async (items) => {
            const existingIds = new Set(regions.map((r) => r.id));
            const res = await batchUpsertRegions(electionUser, selectedPeriodId, items, existingIds, 'IMPORT');
            await loadPeriodMasters(selectedPeriodId);
            onDataChanged();
            notify('success', `Import wilayah selesai: ${res.created} baru, ${res.updated} diperbarui.`);
          }}
          onClose={() => setImportKind(null)}
        />
      )}

      {importKind === 'dapil' && selectedPeriodId && (
        <ElectionExcelImportModal<{ id: string; data: Omit<DapilDoc, 'id' | 'createdAt' | 'updatedAt'> }>
          open
          title="Import Excel Master Dapil"
          description="Impor daftar Daerah Pemilihan dan jumlah kursi."
          templateFilename="template-master-dapil-pemilu.xlsx"
          templateColumns={['KODE', 'NAMA', 'JENIS_PEMILIHAN', 'JUMLAH_KURSI', 'KODE_WILAYAH_CAKUPAN', 'RINGKASAN_WILAYAH', 'CATATAN']}
          columnHints={[
            { col: 'KODE', note: 'Wajib. Kode unik dapil.' },
            { col: 'NAMA', note: 'Wajib. Nama dapil.' },
            { col: 'JENIS_PEMILIHAN', note: 'Wajib. DPR_RI, DPRD_PROV, atau DPRD_KAB_KOTA.' },
            { col: 'JUMLAH_KURSI', note: 'Wajib. Angka bulat 1–50.' },
            { col: 'KODE_WILAYAH_CAKUPAN', note: 'Opsional. Pisahkan dengan koma atau titik koma.' },
            { col: 'RINGKASAN_WILAYAH', note: 'Opsional. Nama wilayah cakupan.' },
          ]}
          previewHeaders={['Kode', 'Nama', 'Lembaga', 'Kursi']}
          parseRows={(rows) => {
            const seen = new Set<string>();
            return rows.map((r) => {
              const kode = normalizeElectionCode(readCell(r.record, 'KODE', 'KODE_DAPIL'));
              const nama = cleanText(readCell(r.record, 'NAMA', 'NAMA_DAPIL'), 160);
              const jenis = parseElectionTypeInput(readCell(r.record, 'JENIS_PEMILIHAN', 'LEMBAGA', 'TINGKAT'));
              const kursi = parseNonNegInt(readCell(r.record, 'JUMLAH_KURSI', 'KURSI'), 0);
              if (!kode || !nama || !jenis || kursi < 1) {
                return { rowNumber: r.rowNumber, ok: false, error: 'KODE, NAMA, JENIS_PEMILIHAN, dan JUMLAH_KURSI (>=1) wajib valid.' };
              }
              const id = slugifyDocId(selectedPeriodId, jenis, kode);
              if (seen.has(id)) return { rowNumber: r.rowNumber, ok: false, error: `Duplikat dapil "${kode}" di dalam file.` };
              const wilayahCodes = readCell(r.record, 'KODE_WILAYAH_CAKUPAN', 'KODE_WILAYAH')
                .split(/[,;|]+/)
                .map((s) => normalizeElectionCode(s))
                .filter(Boolean);
              const ancestors: string[] = [kode];
              for (const c of wilayahCodes) {
                const reg = regionByCode.get(c);
                if (reg) ancestors.push(...reg.ancestorCodes, reg.kode);
                else ancestors.push(c);
              }
              const data: Omit<DapilDoc, 'id' | 'createdAt' | 'updatedAt'> = {
                electionPeriodId: selectedPeriodId,
                kode,
                nama,
                jenisPemilihan: jenis,
                jumlahKursi: kursi,
                wilayahCodes,
                wilayahRingkas: cleanText(readCell(r.record, 'RINGKASAN_WILAYAH', 'WILAYAH') || wilayahCodes.join(', '), 300),
                ancestorCodes: buildAncestorCodes(ancestors),
                catatan: cleanText(readCell(r.record, 'CATATAN'), 600),
                createdByUid: electionUser.uid,
              };
              const err = validateDapilPayload(data as unknown as Record<string, unknown>);
              if (err) return { rowNumber: r.rowNumber, ok: false, error: err };
              seen.add(id);
              return { rowNumber: r.rowNumber, ok: true, item: { id, data }, preview: [kode, nama, ELECTION_TYPE_LABELS[jenis], String(kursi)] };
            });
          }}
          onCommit={async (items) => {
            const existingIds = new Set(dapils.map((d) => d.id));
            const res = await batchUpsertDapils(electionUser, selectedPeriodId, items, existingIds);
            await loadPeriodMasters(selectedPeriodId);
            onDataChanged();
            notify('success', `Import dapil selesai: ${res.created} baru, ${res.updated} diperbarui.`);
          }}
          onClose={() => setImportKind(null)}
        />
      )}

      {importKind === 'tps' && selectedPeriodId && (
        <ElectionExcelImportModal<{ id: string; data: Omit<TpsDoc, 'id' | 'createdAt' | 'updatedAt'> }>
          open
          title="Import Excel Master TPS & DPT"
          description="Setiap baris divalidasi terhadap kode Desa dan Dapil yang sudah terdaftar."
          templateFilename="template-master-tps-pemilu.xlsx"
          templateColumns={['KODE_DESA', 'NO_TPS', 'KODE_TPS', 'KODE_DAPIL', 'DPT', 'DPTB', 'DPK', 'SAKSI_DIBUTUHKAN', 'ALAMAT', 'STATUS']}
          columnHints={[
            { col: 'KODE_DESA', note: 'Wajib. Harus cocok dengan KODE wilayah bertingkat DESA (atau KODE_DESA_SIMO).' },
            { col: 'NO_TPS', note: 'Wajib. Nomor urut TPS (1–9999).' },
            { col: 'KODE_TPS', note: 'Opsional. Otomatis KODE_DESA-001 jika kosong.' },
            { col: 'KODE_DAPIL', note: 'Opsional. Harus cocok dengan KODE di tab Dapil.' },
            { col: 'DPT / DPTB / DPK', note: 'Angka bulat >= 0.' },
            { col: 'SAKSI_DIBUTUHKAN', note: 'Opsional. Default 1 (1–10).' },
          ]}
          previewHeaders={['Kode TPS', 'Desa', 'Dapil', 'DPT', 'Total']}
          parseRows={(rows) => {
            const seen = new Set<string>();
            const desaBySimo = new Map(desaRegions.filter((d) => d.kodeDesaSimo).map((d) => [d.kodeDesaSimo, d]));
            return rows.map((r) => {
              const rawDesa = normalizeElectionCode(readCell(r.record, 'KODE_DESA', 'DESA_CODE'));
              const desa = regionByCode.get(rawDesa) ?? desaBySimo.get(rawDesa);
              if (!desa || desa.level !== 'DESA') {
                return { rowNumber: r.rowNumber, ok: false, error: `Kode desa "${rawDesa || '(kosong)'}" tidak ditemukan di tab Wilayah.` };
              }
              const nomorTps = parseNonNegInt(readCell(r.record, 'NO_TPS', 'NOMOR_TPS', 'TPS'), 0);
              if (nomorTps < 1 || nomorTps > 9999) {
                return { rowNumber: r.rowNumber, ok: false, error: 'NO_TPS harus angka 1–9999.' };
              }
              const kode = normalizeElectionCode(readCell(r.record, 'KODE_TPS') || `${desa.kode}-${String(nomorTps).padStart(3, '0')}`);
              const id = slugifyDocId(selectedPeriodId, kode);
              if (seen.has(id)) return { rowNumber: r.rowNumber, ok: false, error: `Duplikat kode TPS "${kode}" di dalam file.` };
              const rawDapil = normalizeElectionCode(readCell(r.record, 'KODE_DAPIL', 'DAPIL'));
              let dapil: DapilDoc | undefined;
              if (rawDapil) {
                dapil = dapilByCode.get(rawDapil);
                if (!dapil) return { rowNumber: r.rowNumber, ok: false, error: `Kode dapil "${rawDapil}" tidak ditemukan.` };
              }
              const dpt = parseNonNegInt(readCell(r.record, 'DPT'), 0);
              const dptb = parseNonNegInt(readCell(r.record, 'DPTB'), 0);
              const dpk = parseNonNegInt(readCell(r.record, 'DPK'), 0);
              const totalPemilih = dpt + dptb + dpk;
              const hier = resolveRegionHierarchy(desa);
              const rawStatus = readCell(r.record, 'STATUS').toLowerCase();
              const status: ActiveStatus = rawStatus === 'nonaktif' ? 'Nonaktif' : 'Aktif';
              const data: Omit<TpsDoc, 'id' | 'createdAt' | 'updatedAt'> = {
                electionPeriodId: selectedPeriodId,
                kode,
                nomorTps,
                namaTps: formatTpsName(nomorTps, desa.nama),
                negaraCode: hier.negara?.kode || 'ID',
                provinsiCode: hier.prov?.kode || '',
                provinsiNama: hier.prov?.nama || '',
                kabKotaCode: hier.kab?.kode || '',
                kabKotaNama: hier.kab?.nama || '',
                kecamatanCode: hier.kec?.kode || desa.parentCode,
                kecamatanNama: hier.kec?.nama || desa.parentName,
                desaCode: desa.kode,
                desaNama: desa.nama,
                dapilId: dapil?.id || '',
                dapilCode: dapil?.kode || '',
                dapilNama: dapil?.nama || '',
                dpt,
                dptb,
                dpk,
                totalPemilih,
                jumlahSaksiDibutuhkan: Math.max(1, Math.min(10, parseNonNegInt(readCell(r.record, 'SAKSI_DIBUTUHKAN', 'SAKSI'), 1))),
                alamat: cleanText(readCell(r.record, 'ALAMAT', 'LOKASI'), 300),
                status,
                ancestorCodes: buildAncestorCodes([...hier.ancestorCodes, dapil?.kode || '', kode]),
                createdByUid: electionUser.uid,
              };
              const err = validateTpsPayload(data as unknown as Record<string, unknown>);
              if (err) return { rowNumber: r.rowNumber, ok: false, error: err };
              seen.add(id);
              return { rowNumber: r.rowNumber, ok: true, item: { id, data }, preview: [kode, desa.nama, dapil?.kode || '—', String(dpt), String(totalPemilih)] };
            });
          }}
          onCommit={async (items) => {
            const existingList = await ensureTpsBounded(selectedPeriodId, true);
            const existingIds = new Set(existingList.map((t) => t.id));
            const res = await batchUpsertTps(electionUser, selectedPeriodId, items, existingIds);
            await refreshTpsAfterMutation();
            onDataChanged();
            notify('success', `Import TPS selesai: ${res.created} baru, ${res.updated} diperbarui.`);
          }}
          onClose={() => setImportKind(null)}
        />
      )}

      {importKind === 'caleg' && selectedPeriodId && (
        <ElectionExcelImportModal<{ id: string; data: Omit<CandidateDoc, 'id' | 'createdAt' | 'updatedAt'> }>
          open
          title="Import Excel Daftar Caleg"
          description="Pastikan Dapil dan Partai sudah terdaftar sebelum mengimpor daftar caleg."
          templateFilename="template-daftar-caleg-pemilu.xlsx"
          templateColumns={['KODE_DAPIL', 'KODE_PARTAI', 'NO_URUT', 'NAMA_LENGKAP', 'JENIS_KELAMIN', 'ID_ANGGOTA_SIMO', 'STATUS']}
          columnHints={[
            { col: 'KODE_DAPIL', note: 'Wajib. Harus cocok dengan KODE di tab Dapil.' },
            { col: 'KODE_PARTAI', note: 'Wajib. Harus cocok dengan KODE di tab Partai.' },
            { col: 'NO_URUT', note: 'Wajib. Angka 1–99.' },
            { col: 'NAMA_LENGKAP', note: 'Wajib. Nama caleg.' },
            { col: 'JENIS_KELAMIN', note: 'Opsional. L / P / Laki-laki / Perempuan.' },
            { col: 'ID_ANGGOTA_SIMO', note: 'Opsional. Tautan ke ID Anggota organisasi.' },
          ]}
          previewHeaders={['No.', 'Nama', 'Partai', 'Dapil']}
          parseRows={(rows) => {
            const seen = new Set<string>();
            return rows.map((r) => {
              const dCode = normalizeElectionCode(readCell(r.record, 'KODE_DAPIL', 'DAPIL'));
              const pCode = normalizeElectionCode(readCell(r.record, 'KODE_PARTAI', 'PARTAI'));
              const dapil = dapilByCode.get(dCode);
              const party = partyByCode.get(pCode);
              if (!dapil) return { rowNumber: r.rowNumber, ok: false, error: `Kode dapil "${dCode || '(kosong)'}" tidak ditemukan.` };
              if (!party) return { rowNumber: r.rowNumber, ok: false, error: `Kode partai "${pCode || '(kosong)'}" tidak ditemukan.` };
              const no = parseNonNegInt(readCell(r.record, 'NO_URUT', 'NOMOR_URUT'), 0);
              const nama = cleanText(readCell(r.record, 'NAMA_LENGKAP', 'NAMA'), 160);
              if (no < 1 || no > 99 || nama.length < 2) {
                return { rowNumber: r.rowNumber, ok: false, error: 'NO_URUT (1–99) dan NAMA_LENGKAP wajib valid.' };
              }
              const id = slugifyDocId(selectedPeriodId, dapil.id, party.kode, String(no).padStart(2, '0'));
              if (seen.has(id)) return { rowNumber: r.rowNumber, ok: false, error: `Duplikat nomor urut ${no} untuk ${party.kode} di ${dapil.kode}.` };
              const jkRaw = readCell(r.record, 'JENIS_KELAMIN', 'JK').toUpperCase();
              const jenisKelamin = jkRaw.startsWith('L') ? 'Laki-laki' : jkRaw.startsWith('P') ? 'Perempuan' : '';
              const data: Omit<CandidateDoc, 'id' | 'createdAt' | 'updatedAt'> = {
                electionPeriodId: selectedPeriodId,
                jenisPemilihan: dapil.jenisPemilihan,
                dapilId: dapil.id,
                dapilNama: dapil.nama,
                partyId: party.id,
                partyKode: party.kode,
                nomorUrut: no,
                namaLengkap: nama,
                jenisKelamin,
                idAnggotaSimo: cleanText(readCell(r.record, 'ID_ANGGOTA_SIMO', 'ID_ANGGOTA'), 50),
                status: readCell(r.record, 'STATUS').toLowerCase() === 'nonaktif' ? 'Nonaktif' : 'Aktif',
                createdByUid: electionUser.uid,
              };
              const err = validateCandidatePayload(data as unknown as Record<string, unknown>);
              if (err) return { rowNumber: r.rowNumber, ok: false, error: err };
              seen.add(id);
              return { rowNumber: r.rowNumber, ok: true, item: { id, data }, preview: [String(no), nama, party.kode, dapil.kode] };
            });
          }}
          onCommit={async (items) => {
            const existingIds = new Set(candidates.map((c) => c.id));
            const res = await batchUpsertCandidates(electionUser, selectedPeriodId, items, existingIds);
            await loadPeriodMasters(selectedPeriodId);
            onDataChanged();
            notify('success', `Import caleg selesai: ${res.created} baru, ${res.updated} diperbarui.`);
          }}
          onClose={() => setImportKind(null)}
        />
      )}
    </div>
  );
}
