import { useState, useEffect, useMemo, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { usePageTitle } from "@/hooks/usePageTitle";
import { useRememberKelasMapel } from "@/hooks/useRememberKelasMapel";
import { useAuth } from "@/contexts/AuthContext";
import { useAppSettings } from "@/contexts/AppSettingsContext";
import { fetchScores, fetchKelasList, fetchMapelList, fetchStudentsByKelas } from "@/lib/api";
import { supabase } from "@/integrations/supabase/client";
import { AlertCircle, ClipboardList, CheckCircle2, Loader2, FileSpreadsheet, FileText, FileDown, MessageSquare, Check, Search, X, ExternalLink, RefreshCw, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { exportTagihanToExcel, exportTagihanToPDF, exportTagihanToWord, type TagihanExportData } from "@/lib/exportTagihan";
import { getJenisLabel } from "@/lib/jenisLabels";
import {
  buildRemedialWhatsAppText,
  computeRemedialLists,
  copyTextToClipboard,
  detectDefaultKkm,
  type RemedialJenisFilter,
} from "@/lib/remedialWa";

type Jenis = "FORMATIF" | "SUMATIF" | "STS" | "SAS";

interface MissingRow {
  user_id: string;
  nama: string;
  missing: Record<Jenis, string[]>; // list of nama_penilaian missing per jenis
  total: number;
}

const JENIS_LIST: Jenis[] = ["FORMATIF", "SUMATIF", "STS", "SAS"];

const JENIS_COLOR: Record<Jenis, string> = {
  FORMATIF: "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30",
  SUMATIF: "bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/30",
  STS: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30",
  SAS: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30",
};

export default function Tagihan() {
  usePageTitle("Tagihan Nilai");
  const navigate = useNavigate();
  const { user } = useAuth();
  const { semester, tahunAjaran } = useAppSettings();
  const [kelas, setKelas] = useState("");
  const [mapel, setMapel] = useState("");
  const [activeTab, setActiveTab] = useState<"susulan" | "remidi">("susulan");
  const [searchQuery, setSearchQuery] = useState("");
  const [copiedWa, setCopiedWa] = useState(false);
  const [copiedRemidiWa, setCopiedRemidiWa] = useState(false);
  const [remidiThreshold, setRemidiThreshold] = useState<string>("75");
  const [remidiJenis, setRemidiJenis] = useState<RemedialJenisFilter>("BOTH");
  const [kelasList, setKelasList] = useState<{ id: string; nama: string }[]>([]);
  const [mapelList, setMapelList] = useState<{ id: string; nama: string }[]>([]);
  const [students, setStudents] = useState<{ user_id: string; nama_lengkap: string }[]>([]);
  const [allScores, setAllScores] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    Promise.all([fetchKelasList(), fetchMapelList()]).then(([k, m]) => {
      setKelasList(k);
      setMapelList(m);
    });
  }, []);

  const load = useCallback(async () => {
    if (!kelas || !mapel) return;
    const kelasObj = kelasList.find((k) => k.nama === kelas);
    const mapelObj = mapelList.find((m) => m.nama === mapel);
    if (!kelasObj || !mapelObj) return;
    setLoading(true);
    try {
      const [scores, siswa] = await Promise.all([
        fetchScores({ kelas_id: kelasObj.id, mapel_id: mapelObj.id }),
        fetchStudentsByKelas(kelas),
      ]);
      setAllScores(scores);
      setStudents(siswa.map((s: any) => ({ user_id: s.user_id, nama_lengkap: s.nama_lengkap })));
      setRemidiThreshold(String(detectDefaultKkm(scores)));
    } finally {
      setLoading(false);
    }
  }, [kelas, mapel, kelasList, mapelList]);

  useEffect(() => {
    load();
  }, [load]);

  // Realtime: refresh ketika ada perubahan nilai (insert/update/delete) untuk kelas+mapel ini
  useEffect(() => {
    if (!kelas || !mapel) return;
    const kelasObj = kelasList.find((k) => k.nama === kelas);
    const mapelObj = mapelList.find((m) => m.nama === mapel);
    if (!kelasObj || !mapelObj) return;

    const channel = supabase
      .channel(`tagihan-${kelasObj.id}-${mapelObj.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "scores", filter: `kelas_id=eq.${kelasObj.id}` },
        (payload: any) => {
          const row = payload.new ?? payload.old;
          if (row?.mapel_id === mapelObj.id) load();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [kelas, mapel, kelasList, mapelList, load]);

  // Penilaian names that exist in this class for FORMATIF / SUMATIF
  const penilaianNames = useMemo(() => {
    const f = [...new Set(allScores.filter((s: any) => s.jenis === "FORMATIF").map((s: any) => s.nama_penilaian))];
    const s = [...new Set(allScores.filter((s: any) => s.jenis === "SUMATIF").map((s: any) => s.nama_penilaian))];
    const hasSTS = allScores.some((s: any) => s.jenis === "STS");
    const hasSAS = allScores.some((s: any) => s.jenis === "SAS");
    return { FORMATIF: f as string[], SUMATIF: s as string[], STS: hasSTS, SAS: hasSAS };
  }, [allScores]);

  const isFilled = (entry: any) => {
    if (!entry) return false;
    if (entry.nilai_type === "ceklis") return true; // any ceklis row counts as filled
    return Number(entry.nilai) >= 0;
  };

  const rows: MissingRow[] = useMemo(() => {
    const result: MissingRow[] = [];
    for (const st of students) {
      const missing: Record<Jenis, string[]> = { FORMATIF: [], SUMATIF: [], STS: [], SAS: [] };

      // FORMATIF + SUMATIF: cek setiap nama_penilaian yang ada di kelas
      for (const jenis of ["FORMATIF", "SUMATIF"] as const) {
        for (const nama of penilaianNames[jenis]) {
          const entry = allScores.find(
            (s: any) => s.student_id === st.user_id && s.jenis === jenis && s.nama_penilaian === nama
          );
          if (!isFilled(entry)) missing[jenis].push(nama);
        }
      }

      // STS / SAS: single penilaian per mapel
      if (penilaianNames.STS) {
        const e = allScores.find((s: any) => s.student_id === st.user_id && s.jenis === "STS");
        if (!isFilled(e)) missing.STS.push("STS");
      }
      if (penilaianNames.SAS) {
        const e = allScores.find((s: any) => s.student_id === st.user_id && s.jenis === "SAS");
        if (!isFilled(e)) missing.SAS.push("SAS");
      }

      const total = missing.FORMATIF.length + missing.SUMATIF.length + missing.STS.length + missing.SAS.length;
      if (total > 0) result.push({ user_id: st.user_id, nama: st.nama_lengkap, missing, total });
    }
    return result.sort((a, b) => b.total - a.total || a.nama.localeCompare(b.nama));
  }, [students, allScores, penilaianNames]);

  const kelasOptions = useMemo(
    () => (user?.role === "GURU" && user.kelas?.length ? kelasList.filter((k) => user.kelas!.includes(k.nama)) : kelasList),
    [user, kelasList]
  );
  const mapelOptions = useMemo(
    () => (user?.role === "GURU" && user.mapel?.length ? mapelList.filter((m) => user.mapel!.includes(m.nama)) : mapelList),
    [user, mapelList]
  );

  const { handleKelasChange, handleMapelChange } = useRememberKelasMapel({
    kelas,
    mapel,
    setKelas,
    setMapel,
    kelasOptions,
    mapelOptions,
  });

  const filteredRows = useMemo(() => {
    if (!searchQuery.trim()) return rows;
    const q = searchQuery.toLowerCase().trim();
    return rows.filter((r) => r.nama.toLowerCase().includes(q));
  }, [rows, searchQuery]);

  // Daftar Remidi STS & SAS berdasarkan batas nilai pilihan guru (nilai asli < threshold)
  const defaultKkm = useMemo(() => detectDefaultKkm(allScores), [allScores]);
  const parsedThreshold = useMemo(() => {
    const n = parseFloat(remidiThreshold.replace(",", "."));
    return isNaN(n) ? defaultKkm : Math.max(0, Math.min(100, n));
  }, [remidiThreshold, defaultKkm]);

  const remedialData = useMemo(() => {
    const simpleStudents = students.map((s) => ({ id: s.user_id, nama: s.nama_lengkap }));
    return computeRemedialLists({ students: simpleStudents, allScores, threshold: parsedThreshold });
  }, [students, allScores, parsedThreshold]);

  // Gabungkan siswa unik yang remidi sesuai filter jenis (BOTH / STS / SAS)
  const remedialMergedRows = useMemo(() => {
    const map = new Map<string, { userId: string; nama: string; stsNilai: number | null; sasNilai: number | null }>();
    const includeSts = remidiJenis === "BOTH" || remidiJenis === "STS";
    const includeSas = remidiJenis === "BOTH" || remidiJenis === "SAS";

    if (includeSts) {
      remedialData.sts.forEach((item) => {
        map.set(item.userId, { userId: item.userId, nama: item.nama, stsNilai: item.nilaiAsli, sasNilai: null });
      });
    }
    if (includeSas) {
      remedialData.sas.forEach((item) => {
        const existing = map.get(item.userId);
        if (existing) existing.sasNilai = item.nilaiAsli;
        else map.set(item.userId, { userId: item.userId, nama: item.nama, stsNilai: null, sasNilai: item.nilaiAsli });
      });
    }
    return Array.from(map.values()).sort((a, b) => a.nama.localeCompare(b.nama, "id"));
  }, [remedialData, remidiJenis]);

  const filteredRemedialRows = useMemo(() => {
    if (!searchQuery.trim()) return remedialMergedRows;
    const q = searchQuery.toLowerCase().trim();
    return remedialMergedRows.filter((r) => r.nama.toLowerCase().includes(q));
  }, [remedialMergedRows, searchQuery]);

  const totalRemedialBadge = useMemo(() => {
    const ids = new Set<string>([
      ...remedialData.sts.map((x) => x.userId),
      ...remedialData.sas.map((x) => x.userId),
    ]);
    return ids.size;
  }, [remedialData]);

  if (!user || user.role === "SISWA") return null;

  const handleCopyRemedialWhatsApp = async () => {
    const includeSts = (remidiJenis === "BOTH" || remidiJenis === "STS") && remedialData.sts.length > 0;
    const includeSas = (remidiJenis === "BOTH" || remidiJenis === "SAS") && remedialData.sas.length > 0;
    if (!includeSts && !includeSas) {
      toast({
        title: "Tidak ada siswa remidi",
        description: `Tidak ada siswa dengan nilai di bawah ${parsedThreshold} pada filter yang dipilih.`,
      });
      return;
    }
    const text = buildRemedialWhatsAppText({
      kelas,
      mapel,
      guru: user.nama_lengkap || user.username || "-",
      semester,
      tahunAjaran,
      jenisFilter: remidiJenis,
      stsList: remedialData.sts,
      sasList: remedialData.sas,
    });
    try {
      await copyTextToClipboard(text);
      setCopiedRemidiWa(true);
      setTimeout(() => setCopiedRemidiWa(false), 2500);
      toast({
        title: "Daftar remidi tersalin untuk WhatsApp!",
        description: "Hanya nama siswa yang disalin (tanpa nilai). Tinggal paste ke grup WA kelas.",
      });
    } catch {
      toast({
        title: "Gagal menyalin",
        description: "Browser memblokir akses clipboard. Coba lagi ya.",
        variant: "destructive",
      });
    }
  };

  const handleJumpToRekap = (studentId: string, jenis: Jenis, assessmentName: string) => {
    const params = new URLSearchParams({
      kelas,
      mapel,
      view: jenis,
      penilaian: assessmentName,
      student: studentId,
    });
    navigate(`/rekap-nilai?${params.toString()}`);
  };

  const handleCopyWhatsApp = async () => {
    if (rows.length === 0) return;
    const guruName = user.nama_lengkap || user.username || "-";
    const lines: string[] = [
      `*TAGIHAN NILAI SISWA*`,
      `Kelas : *${kelas}*`,
      `Mapel : *${mapel}*`,
      `Semester : ${semester} (${tahunAjaran})`,
      `Guru : ${guruName}`,
      `Ringkasan : ${rows.length} dari ${students.length} siswa belum lengkap`,
      ``,
      `*Daftar Siswa:*`,
    ];

    rows.forEach((r, idx) => {
      lines.push(`${idx + 1}. *${r.nama}* (${r.total} tagihan)`);
      JENIS_LIST.forEach((j) => {
        if (r.missing[j].length > 0) {
          lines.push(`   • ${getJenisLabel(j)}: ${r.missing[j].join(", ")}`);
        }
      });
    });

    lines.push(``);
    lines.push(`Mohon segera menghubungi guru mata pelajaran untuk melengkapi nilai susulan. Terima kasih.`);

    const text = lines.join("\n");
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopiedWa(true);
      setTimeout(() => setCopiedWa(false), 2500);
      toast({
        title: "Teks WhatsApp tersalin!",
        description: "Tinggal paste (tempel) langsung ke grup WhatsApp kelas atau wali kelas.",
      });
    } catch {
      toast({
        title: "Gagal menyalin",
        description: "Browser memblokir akses clipboard. Coba lagi atau gunakan export PDF/Word.",
        variant: "destructive",
      });
    }
  };

  const showResult = kelas && mapel;
  const hasAnyPenilaian =
    penilaianNames.FORMATIF.length > 0 || penilaianNames.SUMATIF.length > 0 || penilaianNames.STS || penilaianNames.SAS;

  const handleExport = async (type: "excel" | "pdf" | "word") => {
    if (rows.length === 0) {
      toast({ title: "Tidak ada data", description: "Belum ada tagihan untuk diekspor." });
      return;
    }
    const data: TagihanExportData = {
      kelas,
      mapel,
      guru: user.nama_lengkap || user.username || "",
      semester,
      tahunAjaran,
      totalSiswa: students.length,
      rows: rows.map((r) => ({ nama: r.nama, missing: r.missing, total: r.total })),
    };
    try {
      if (type === "excel") exportTagihanToExcel(data);
      else if (type === "pdf") exportTagihanToPDF(data);
      else await exportTagihanToWord(data);
      toast({ title: "Berhasil", description: `File ${type.toUpperCase()} berhasil diunduh` });
    } catch (e: any) {
      toast({ title: "Gagal", description: e.message, variant: "destructive" });
    }
  };

  const canExport = showResult && rows.length > 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-rose-500 via-red-500 to-orange-500 flex items-center justify-center shadow-md shadow-rose-500/40 shrink-0">
              <ClipboardList className="w-5 h-5 text-primary-foreground" strokeWidth={2.5} />
            </div>
            <h2 className="text-2xl lg:text-3xl font-bold tracking-tight text-foreground">Tagihan Nilai</h2>
          </div>
          <p className="text-sm text-foreground/70 mt-2.5 pl-3 border-l-[3px] border-primary font-medium">
            Daftar siswa nilai kosong (susulan) & daftar remidi STS/SAS siap salin ke WhatsApp
          </p>
        </div>
        {activeTab === "susulan" && canExport && (
          <div className="flex flex-wrap gap-2 w-full sm:w-auto">
            <Button
              variant="outline"
              size="sm"
              onClick={handleCopyWhatsApp}
              className="gap-1.5 flex-1 sm:flex-initial border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
            >
              {copiedWa ? <Check className="h-4 w-4" /> : <MessageSquare className="h-4 w-4" />}
              {copiedWa ? "Tersalin!" : "Salin WA"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => handleExport("excel")} className="gap-1.5 flex-1 sm:flex-initial">
              <FileSpreadsheet className="h-4 w-4" /> Excel
            </Button>
            <Button variant="outline" size="sm" onClick={() => handleExport("pdf")} className="gap-1.5 flex-1 sm:flex-initial">
              <FileText className="h-4 w-4" /> PDF
            </Button>
            <Button variant="outline" size="sm" onClick={() => handleExport("word")} className="gap-1.5 flex-1 sm:flex-initial">
              <FileDown className="h-4 w-4" /> Word
            </Button>
          </div>
        )}
        {activeTab === "remidi" && showResult && remedialMergedRows.length > 0 && (
          <div className="flex flex-wrap gap-2 w-full sm:w-auto">
            <Button
              size="sm"
              onClick={handleCopyRemedialWhatsApp}
              className="gap-1.5 flex-1 sm:flex-initial bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {copiedRemidiWa ? <Check className="h-4 w-4" /> : <MessageSquare className="h-4 w-4" />}
              {copiedRemidiWa ? "Tersalin!" : "Salin WA Remidi"}
            </Button>
          </div>
        )}
      </div>

      {/* Filter */}
      <div className="bg-card border rounded-xl p-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1.5 uppercase tracking-wider">Kelas</label>
            <select value={kelas} onChange={(e) => handleKelasChange(e.target.value)} className="w-full px-3 py-2.5 rounded-lg border bg-background text-sm">
              <option value="">Pilih Kelas</option>
              {kelasOptions.map((k) => (
                <option key={k.id} value={k.nama}>{k.nama}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1.5 uppercase tracking-wider">Mata Pelajaran</label>
            <select value={mapel} onChange={(e) => handleMapelChange(e.target.value)} className="w-full px-3 py-2.5 rounded-lg border bg-background text-sm">
              <option value="">Pilih Mapel</option>
              {mapelOptions.map((m) => (
                <option key={m.id} value={m.nama}>{m.nama}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Result */}
      {showResult && (
        <>
          {loading ? (
            <div className="bg-card border rounded-xl p-10 flex flex-col items-center justify-center gap-3 text-muted-foreground">
              <Loader2 className="w-6 h-6 animate-spin" />
              <p className="text-sm">Memuat data tagihan...</p>
            </div>
          ) : students.length === 0 ? (
            <div className="bg-card border rounded-xl p-10 text-center text-muted-foreground text-sm">
              Belum ada siswa di kelas ini.
            </div>
          ) : !hasAnyPenilaian ? (
            <div className="bg-card border rounded-xl p-10 text-center text-muted-foreground text-sm">
              Belum ada penilaian yang dibuat untuk mapel ini.
            </div>
          ) : (
            <>
              {/* Tab Switcher: Susulan (Nilai Kosong) vs Remidi (STS & SAS) */}
              <div className="flex flex-wrap gap-2 border-b pb-3">
                <button
                  type="button"
                  onClick={() => setActiveTab("susulan")}
                  className={cn(
                    "inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all border",
                    activeTab === "susulan"
                      ? "bg-primary text-primary-foreground border-primary shadow-sm"
                      : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/50"
                  )}
                >
                  <ClipboardList className="w-4 h-4" />
                  <span>Susulan (Nilai Kosong)</span>
                  <span className={cn(
                    "px-2 py-0.5 rounded-full text-xs font-bold",
                    activeTab === "susulan" ? "bg-white/20 text-white" : "bg-muted text-foreground"
                  )}>
                    {rows.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("remidi")}
                  className={cn(
                    "inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all border",
                    activeTab === "remidi"
                      ? "bg-amber-600 text-white border-amber-600 shadow-sm"
                      : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/50"
                  )}
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Remidi (STS & SAS)</span>
                  <span className={cn(
                    "px-2 py-0.5 rounded-full text-xs font-bold",
                    activeTab === "remidi" ? "bg-white/20 text-white" : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  )}>
                    {totalRemedialBadge}
                  </span>
                </button>
              </div>

              {activeTab === "susulan" ? (
                rows.length === 0 ? (
                  <div className="bg-card border rounded-xl p-10 flex flex-col items-center justify-center gap-3 text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-10 h-10" />
                    <p className="text-sm font-semibold">Lunas! Semua siswa sudah memiliki nilai lengkap.</p>
                  </div>
                ) : (
                  <>
              {/* Summary chips + Pencarian */}
              <div className="bg-card border rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-500" />
                    <span className="text-sm font-semibold">
                      {rows.length} siswa memiliki tagihan
                    </span>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    dari {students.length} siswa • klik label tagihan untuk langsung edit nilai
                  </span>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari nama siswa..."
                    className="w-full pl-9 pr-8 py-1.5 rounded-lg border bg-background text-sm"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Desktop table */}
              <div className="hidden md:block bg-card border rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-muted/50 border-b">
                        <th className="text-left py-3 px-4 font-semibold text-muted-foreground w-12">No</th>
                        <th className="text-left py-3 px-4 font-semibold text-muted-foreground min-w-[180px]">Nama Siswa</th>
                        {JENIS_LIST.map((j) => (
                          <th key={j} className="text-left py-3 px-4 font-semibold text-muted-foreground min-w-[160px]">
                            {j}
                          </th>
                        ))}
                        <th className="text-center py-3 px-4 font-semibold text-muted-foreground w-20">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.map((r, idx) => (
                        <tr key={r.user_id} className="border-b last:border-0 hover:bg-muted/30 transition-colors">
                          <td className="py-3 px-4 text-muted-foreground">{idx + 1}</td>
                          <td className="py-3 px-4 font-medium">{r.nama}</td>
                          {JENIS_LIST.map((j) => (
                            <td key={j} className="py-3 px-4 align-top">
                              {r.missing[j].length === 0 ? (
                                <span className="text-emerald-600 dark:text-emerald-400 text-xs inline-flex items-center gap-1">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Lengkap
                                </span>
                              ) : (
                                <div className="flex flex-wrap gap-1">
                                  {r.missing[j].map((n) => (
                                    <button
                                      key={n}
                                      type="button"
                                      onClick={() => handleJumpToRekap(r.user_id, j, n)}
                                      title={`Klik untuk isi nilai ${n} milik ${r.nama} di Rekap Nilai`}
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium hover:brightness-95 transition-all cursor-pointer ${JENIS_COLOR[j]}`}
                                    >
                                      <span>{n}</span>
                                      <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                                    </button>
                                  ))}
                                </div>
                              )}
                            </td>
                          ))}
                          <td className="py-3 px-4 text-center">
                            <Badge variant="outline" className="bg-rose-500/10 text-rose-600 border-rose-500/30 font-semibold">
                              {r.total}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                      {filteredRows.length === 0 && searchQuery && (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-muted-foreground text-sm">
                            Tidak ada siswa dengan nama "{searchQuery}"
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile cards */}
              <div className="md:hidden space-y-3">
                {filteredRows.map((r, idx) => (
                  <div key={r.user_id} className="bg-card border rounded-xl p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">#{idx + 1}</p>
                        <h3 className="font-semibold text-sm break-words">{r.nama}</h3>
                      </div>
                      <Badge variant="outline" className="bg-rose-500/10 text-rose-600 border-rose-500/30 font-semibold shrink-0">
                        {r.total} tagihan
                      </Badge>
                    </div>
                    <div className="space-y-2">
                      {JENIS_LIST.map((j) =>
                        r.missing[j].length === 0 ? null : (
                          <div key={j}>
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                              {j}
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {r.missing[j].map((n) => (
                                <button
                                  key={n}
                                  type="button"
                                  onClick={() => handleJumpToRekap(r.user_id, j, n)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-medium active:scale-95 transition-all ${JENIS_COLOR[j]}`}
                                >
                                  <span>{n}</span>
                                  <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                                </button>
                              ))}
                            </div>
                          </div>
                        )
                      )}
                    </div>
                  </div>
                ))}
                {filteredRows.length === 0 && searchQuery && (
                  <div className="bg-card border rounded-xl p-8 text-center text-muted-foreground text-sm">
                    Tidak ada siswa dengan nama "{searchQuery}"
                  </div>
                )}
              </div>
                  </>
                )
              ) : (
                /* ===== TAB 2: REMIDI (STS & SAS) ===== */
                <div className="space-y-4">
                  {/* Panel Filter Nilai Bebas (tidak wajib KKM) sebelum Salin WA */}
                  <div className="bg-card border rounded-xl p-4 sm:p-5 space-y-4">
                    <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                      <div className="space-y-3 flex-1">
                        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                          <SlidersHorizontal className="w-4 h-4 text-amber-600" />
                          <span>Filter Nilai Remidi Sebelum Salin WhatsApp</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <div className="flex items-center gap-2">
                            <label className="text-xs font-medium text-muted-foreground whitespace-nowrap">
                              Tampilkan nilai di bawah (&lt;):
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={remidiThreshold}
                              onChange={(e) => setRemidiThreshold(e.target.value)}
                              className="w-20 px-2.5 py-1.5 rounded-lg border bg-background text-sm font-bold text-center"
                            />
                          </div>
                          {/* Tombol cepat batas nilai */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            {Array.from(new Set([defaultKkm, 70, 75, 80, 85]))
                              .sort((a, b) => a - b)
                              .map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => setRemidiThreshold(String(preset))}
                                  className={cn(
                                    "px-2.5 py-1 rounded-full text-xs font-medium border transition-colors",
                                    parsedThreshold === preset
                                      ? "bg-amber-600 text-white border-amber-600"
                                      : "bg-muted/50 text-muted-foreground border-border hover:bg-muted"
                                  )}
                                >
                                  {preset === defaultKkm ? `KKM (${preset})` : `< ${preset}`}
                                </button>
                              ))}
                          </div>
                        </div>

                        {/* Filter Jenis Penilaian: Semua / STS / SAS */}
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-muted-foreground">Pilih Jenis:</span>
                          {(
                            [
                              { value: "BOTH", label: `Semua (STS: ${remedialData.sts.length}, SAS: ${remedialData.sas.length})` },
                              { value: "STS", label: `STS saja (${remedialData.sts.length})` },
                              { value: "SAS", label: `SAS saja (${remedialData.sas.length})` },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setRemidiJenis(opt.value)}
                              className={cn(
                                "px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors",
                                remidiJenis === opt.value
                                  ? "bg-primary/10 text-primary border-primary/40"
                                  : "bg-background text-muted-foreground border-border hover:bg-muted/50"
                              )}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-2">
                        <Button
                          onClick={handleCopyRemedialWhatsApp}
                          disabled={remedialMergedRows.length === 0}
                          className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          {copiedRemidiWa ? <Check className="h-4 w-4" /> : <MessageSquare className="h-4 w-4" />}
                          {copiedRemidiWa ? "Pesan WA Tersalin!" : `Salin WA Remidi (${remedialMergedRows.length} siswa)`}
                        </Button>
                        <p className="text-[11px] text-muted-foreground">
                          Pesan WA hanya mencantumkan <strong>nama siswa</strong> (nilai tidak ditampilkan).
                        </p>
                      </div>
                    </div>
                  </div>

                  {!penilaianNames.STS && !penilaianNames.SAS ? (
                    <div className="bg-card border rounded-xl p-10 text-center text-muted-foreground text-sm">
                      Belum ada data nilai STS atau SAS untuk kelas dan mapel ini.
                    </div>
                  ) : remedialMergedRows.length === 0 ? (
                    <div className="bg-card border rounded-xl p-10 flex flex-col items-center justify-center gap-3 text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="w-10 h-10" />
                      <p className="text-sm font-semibold text-center">
                        Tidak ada siswa dengan nilai asli di bawah {parsedThreshold} pada filter yang dipilih!
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Bar Pencarian Remidi */}
                      <div className="bg-card border rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <AlertCircle className="w-4 h-4 text-amber-600" />
                          <span className="text-sm font-semibold">
                            {remedialMergedRows.length} siswa perlu remidi (nilai asli &lt; {parsedThreshold})
                          </span>
                          <span className="text-xs text-muted-foreground">
                            • klik label untuk langsung update nilai di Rekap Nilai
                          </span>
                        </div>
                        <div className="relative w-full sm:w-64">
                          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Cari nama siswa..."
                            className="w-full pl-9 pr-8 py-1.5 rounded-lg border bg-background text-sm"
                          />
                          {searchQuery && (
                            <button
                              type="button"
                              onClick={() => setSearchQuery("")}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Desktop Table Remidi */}
                      <div className="hidden md:block bg-card border rounded-xl overflow-hidden">
                        <div className="overflow-x-auto">
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="bg-muted/50 border-b">
                                <th className="text-left py-3 px-4 font-semibold text-muted-foreground w-12">No</th>
                                <th className="text-left py-3 px-4 font-semibold text-muted-foreground">Nama Siswa</th>
                                {(remidiJenis === "BOTH" || remidiJenis === "STS") && (
                                  <th className="text-center py-3 px-4 font-semibold text-muted-foreground w-40">STS (Nilai Asli)</th>
                                )}
                                {(remidiJenis === "BOTH" || remidiJenis === "SAS") && (
                                  <th className="text-center py-3 px-4 font-semibold text-muted-foreground w-40">SAS (Nilai Asli)</th>
                                )}
                              </tr>
                            </thead>
                            <tbody>
                              {filteredRemedialRows.map((r, idx) => (
                                <tr key={r.userId} className="border-b last:border-0 hover:bg-muted/30 transition-colors">
                                  <td className="py-3 px-4 text-muted-foreground">{idx + 1}</td>
                                  <td className="py-3 px-4 font-medium">{r.nama}</td>
                                  {(remidiJenis === "BOTH" || remidiJenis === "STS") && (
                                    <td className="py-3 px-4 text-center">
                                      {r.stsNilai !== null ? (
                                        <button
                                          type="button"
                                          onClick={() => handleJumpToRekap(r.userId, "STS", "STS")}
                                          title="Klik untuk update nilai STS di Rekap Nilai"
                                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-xs font-semibold hover:brightness-95 cursor-pointer ${JENIS_COLOR.STS}`}
                                        >
                                          <span>{r.stsNilai}</span>
                                          <ExternalLink className="w-3 h-3 opacity-70" />
                                        </button>
                                      ) : (
                                        <span className="text-emerald-600 dark:text-emerald-400 text-xs inline-flex items-center gap-1">
                                          <CheckCircle2 className="w-3.5 h-3.5" /> Aman
                                        </span>
                                      )}
                                    </td>
                                  )}
                                  {(remidiJenis === "BOTH" || remidiJenis === "SAS") && (
                                    <td className="py-3 px-4 text-center">
                                      {r.sasNilai !== null ? (
                                        <button
                                          type="button"
                                          onClick={() => handleJumpToRekap(r.userId, "SAS", "SAS")}
                                          title="Klik untuk update nilai SAS di Rekap Nilai"
                                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-xs font-semibold hover:brightness-95 cursor-pointer ${JENIS_COLOR.SAS}`}
                                        >
                                          <span>{r.sasNilai}</span>
                                          <ExternalLink className="w-3 h-3 opacity-70" />
                                        </button>
                                      ) : (
                                        <span className="text-emerald-600 dark:text-emerald-400 text-xs inline-flex items-center gap-1">
                                          <CheckCircle2 className="w-3.5 h-3.5" /> Aman
                                        </span>
                                      )}
                                    </td>
                                  )}
                                </tr>
                              ))}
                              {filteredRemedialRows.length === 0 && searchQuery && (
                                <tr>
                                  <td colSpan={4} className="py-8 text-center text-muted-foreground text-sm">
                                    Tidak ada siswa dengan nama "{searchQuery}"
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Mobile Cards Remidi */}
                      <div className="md:hidden space-y-3">
                        {filteredRemedialRows.map((r, idx) => (
                          <div key={r.userId} className="bg-card border rounded-xl p-4 space-y-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="text-xs text-muted-foreground">#{idx + 1}</p>
                                <h3 className="font-semibold text-sm">{r.nama}</h3>
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {r.stsNilai !== null && (
                                <button
                                  type="button"
                                  onClick={() => handleJumpToRekap(r.userId, "STS", "STS")}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold ${JENIS_COLOR.STS}`}
                                >
                                  <span>STS: {r.stsNilai}</span>
                                  <ExternalLink className="w-3 h-3 opacity-70" />
                                </button>
                              )}
                              {r.sasNilai !== null && (
                                <button
                                  type="button"
                                  onClick={() => handleJumpToRekap(r.userId, "SAS", "SAS")}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold ${JENIS_COLOR.SAS}`}
                                >
                                  <span>SAS: {r.sasNilai}</span>
                                  <ExternalLink className="w-3 h-3 opacity-70" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                        {filteredRemedialRows.length === 0 && searchQuery && (
                          <div className="bg-card border rounded-xl p-8 text-center text-muted-foreground text-sm">
                            Tidak ada siswa dengan nama "{searchQuery}"
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
