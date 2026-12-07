import { useState, useEffect, useMemo, useCallback } from "react";
import { usePageTitle } from "@/hooks/usePageTitle";
import { useRememberKelasMapel } from "@/hooks/useRememberKelasMapel";
import { useAuth } from "@/contexts/AuthContext";
import { useAppSettings } from "@/contexts/AppSettingsContext";
import { fetchScores, fetchKelasList, fetchMapelList } from "@/lib/api";
import { supabase } from "@/integrations/supabase/client";
import { FileSpreadsheet, FileText, FileDown, Search, X, MessageSquare, Check, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { exportNilaiAsliToExcel, exportNilaiAsliToPDF, exportNilaiAsliToWord, type ExportNilaiAsliData } from "@/lib/exportNilaiAsli";
import {
  buildRemedialWhatsAppText,
  computeRemedialLists,
  copyTextToClipboard,
  detectDefaultKkm,
  type RemedialJenisFilter,
} from "@/lib/remedialWa";

import { VIEW_OPTIONS_WITH_LABELS, getJenisLabel, getJenisPrefix } from "@/lib/jenisLabels";

function calcNA(avgF: number | null, avgS: number | null, sts: number | null, sas: number | null) {
  const f = avgF ?? 0;
  const s = avgS ?? 0;
  const st = (sts !== null && sts >= 0) ? sts : 0;
  const sa = (sas !== null && sas >= 0) ? sas : 0;
  const total = 2 * f + 2 * s + st + sa;
  return (total / 6).toFixed(1);
}

export default function NilaiAsli() {
  const { user } = useAuth();
  const { semester, tahunAjaran } = useAppSettings();
  usePageTitle("Nilai Asli");
  const [kelas, setKelas] = useState("");
  const [mapel, setMapel] = useState("");
  const [view, setView] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [remidiModalOpen, setRemidiModalOpen] = useState(false);
  const [remidiThreshold, setRemidiThreshold] = useState("75");
  const [remidiJenis, setRemidiJenis] = useState<RemedialJenisFilter>("BOTH");
  const [copiedRemidiWa, setCopiedRemidiWa] = useState(false);
  const [allScores, setAllScores] = useState<any[]>([]);
  const [kelasList, setKelasList] = useState<{ id: string; nama: string }[]>([]);
  const [mapelList, setMapelList] = useState<{ id: string; nama: string }[]>([]);

  useEffect(() => {
    Promise.all([fetchKelasList(), fetchMapelList()]).then(([k, m]) => {
      setKelasList(k);
      setMapelList(m);
    });
  }, []);

  const loadScores = useCallback(async (kelasNama: string, mapelNama: string) => {
    const kelasObj = kelasList.find(k => k.nama === kelasNama);
    const mapelObj = mapelList.find(m => m.nama === mapelNama);
    if (!kelasObj || !mapelObj) return;
    const scores = await fetchScores({ kelas_id: kelasObj.id, mapel_id: mapelObj.id });
    const studentIds = [...new Set(scores.map((s: any) => s.student_id))];
    if (studentIds.length > 0) {
      const { data: profiles } = await supabase
        .from("profiles")
        .select("user_id, nama_lengkap, archived_at")
        .in("user_id", studentIds);
      const profileMap: Record<string, string> = {};
      const archivedSet = new Set<string>();
      (profiles || []).forEach((p: any) => { 
        profileMap[p.user_id] = p.nama_lengkap; 
        if (p.archived_at) archivedSet.add(p.user_id);
      });
      const activeScores = scores.filter((s: any) => !archivedSet.has(s.student_id));
      setAllScores(activeScores.map((s: any) => ({
        ...s,
        profiles: { nama_lengkap: profileMap[s.student_id] || s.student_id },
      })));
    } else {
      setAllScores(scores);
    }
  }, [kelasList, mapelList]);

  useEffect(() => {
    if (kelas && mapel) loadScores(kelas, mapel);
  }, [kelas, mapel, loadScores]);

  const defaultKkm = useMemo(() => detectDefaultKkm(allScores), [allScores]);
  useEffect(() => {
    setRemidiThreshold(String(defaultKkm));
  }, [defaultKkm, kelas, mapel]);

  const hasStsOrSas = useMemo(
    () => allScores.some((s: any) => s.jenis === "STS" || s.jenis === "SAS"),
    [allScores]
  );

  const parsedThreshold = useMemo(() => {
    const n = parseFloat(remidiThreshold.replace(",", "."));
    return isNaN(n) ? defaultKkm : Math.max(0, Math.min(100, n));
  }, [remidiThreshold, defaultKkm]);

  const remedialData = useMemo(
    () => computeRemedialLists({ students, allScores, threshold: parsedThreshold }),
    [students, allScores, parsedThreshold]
  );

  const remedialTotalCount = useMemo(() => {
    const ids = new Set<string>();
    if (remidiJenis === "BOTH" || remidiJenis === "STS") remedialData.sts.forEach((s) => ids.add(s.userId));
    if (remidiJenis === "BOTH" || remidiJenis === "SAS") remedialData.sas.forEach((s) => ids.add(s.userId));
    return ids.size;
  }, [remedialData, remidiJenis]);

  const showTable = kelas && mapel;

  const students = useMemo(() => {
    const map = new Map<string, string>();
    allScores.forEach((s: any) => {
      const profile = s.profiles || {};
      map.set(s.student_id, profile.nama_lengkap || s.student_id);
    });
    return Array.from(map, ([id, nama]) => ({ id, nama }))
      .sort((a, b) => a.nama.localeCompare(b.nama));
  }, [allScores]);

  const formatifNames = useMemo(
    () => [...new Set(allScores.filter((s: any) => s.jenis === "FORMATIF").map((s: any) => s.nama_penilaian))],
    [allScores]
  );
  const sumatifNames = useMemo(
    () => [...new Set(allScores.filter((s: any) => s.jenis === "SUMATIF").map((s: any) => s.nama_penilaian))],
    [allScores]
  );

  const kelasOptions = useMemo(
    () => (user?.role === "GURU" && user.kelas?.length ? kelasList.filter(k => user.kelas!.includes(k.nama)) : kelasList),
    [user, kelasList]
  );
  const mapelOptions = useMemo(
    () => (user?.role === "GURU" && user.mapel?.length ? mapelList.filter(m => user.mapel!.includes(m.nama)) : mapelList),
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

  const filteredStudents = useMemo(() => {
    if (!searchQuery.trim()) return students;
    const q = searchQuery.toLowerCase().trim();
    return students.filter((s) => s.nama.toLowerCase().includes(q));
  }, [students, searchQuery]);

  // Statistik kelas (Rata-rata, Tertinggi, Terendah) menggunakan nilai asli
  const classStats = useMemo(() => {
    const getOrig = (entry: any) => {
      if (!entry) return null;
      if (entry.nilai_asli !== null && entry.nilai_asli !== undefined) return Number(entry.nilai_asli);
      return Number(entry.nilai);
    };
    const summarize = (vals: (number | null)[]) => {
      const valid = vals.filter((v): v is number => v !== null && !isNaN(v) && v >= 0);
      if (valid.length === 0) return { avg: "-", max: "-", min: "-" };
      const sum = valid.reduce((a, b) => a + b, 0);
      return {
        avg: (sum / valid.length).toFixed(1),
        max: String(Math.round(Math.max(...valid) * 10) / 10),
        min: String(Math.round(Math.min(...valid) * 10) / 10),
      };
    };
    const getVal = (studentId: string, jenis: string, namaPenilaian?: string) => {
      const entry = allScores.find(
        (s: any) => s.student_id === studentId && s.jenis === jenis && (namaPenilaian ? s.nama_penilaian === namaPenilaian : true)
      );
      if (!entry || entry.nilai_type !== "angka") return null;
      const n = getOrig(entry);
      return n !== null && n >= 0 ? n : null;
    };
    const avgArr = (nums: number[]) => (nums.length > 0 ? nums.reduce((a, b) => a + b, 0) / nums.length : null);

    const perStudent = filteredStudents.map((st) => {
      const fNums = allScores
        .filter((s: any) => s.student_id === st.id && s.jenis === "FORMATIF" && s.nilai_type === "angka")
        .map((s: any) => Math.max(0, getOrig(s) ?? 0));
      const sNums = allScores
        .filter((s: any) => s.student_id === st.id && s.jenis === "SUMATIF" && s.nilai_type === "angka")
        .map((s: any) => Math.max(0, getOrig(s) ?? 0));
      const aF = avgArr(fNums);
      const aS = avgArr(sNums);
      const stVal = getVal(st.id, "STS");
      const saVal = getVal(st.id, "SAS");
      const naVal = Number(calcNA(aF, aS, stVal, saVal));
      return { avgF: aF, avgS: aS, sts: stVal, sas: saVal, na: naVal };
    });

    const formatif: Record<string, { avg: string; max: string; min: string }> = {};
    formatifNames.forEach((n) => {
      formatif[n] = summarize(filteredStudents.map((st) => getVal(st.id, "FORMATIF", n)));
    });
    const sumatif: Record<string, { avg: string; max: string; min: string }> = {};
    sumatifNames.forEach((n) => {
      sumatif[n] = summarize(filteredStudents.map((st) => getVal(st.id, "SUMATIF", n)));
    });

    return {
      formatif,
      avgF: summarize(perStudent.map((p) => p.avgF)),
      sumatif,
      avgS: summarize(perStudent.map((p) => p.avgS)),
      sts: summarize(perStudent.map((p) => p.sts)),
      sas: summarize(perStudent.map((p) => p.sas)),
      na: summarize(perStudent.map((p) => p.na)),
    };
  }, [filteredStudents, allScores, formatifNames, sumatifNames]);

  if (!user || user.role === "SISWA") return null;

  // Get the ORIGINAL value (nilai_asli if exists, otherwise nilai)
  const getOriginalNilai = (entry: any) => {
    if (!entry) return null;
    // nilai_asli stores the original input before KKM adjustment
    // If nilai_asli exists and is not null, use it (this is the raw teacher input)
    if (entry.nilai_asli !== null && entry.nilai_asli !== undefined) {
      return Number(entry.nilai_asli);
    }
    // Otherwise nilai IS the original (no KKM adjustment was applied)
    return Number(entry.nilai);
  };

  const getScore = (studentId: string, jenis: string, namaPenilaian?: string) =>
    allScores.find((s: any) => s.student_id === studentId && s.jenis === jenis && (namaPenilaian ? s.nama_penilaian === namaPenilaian : true));

  const getScoresFor = (studentId: string, jenis: string) =>
    allScores.filter((s: any) => s.student_id === studentId && s.jenis === jenis && s.nilai_type === "angka");

  const avg = (nums: number[]) => (nums.length > 0 ? nums.map(n => n < 0 ? 0 : n).reduce((a, b) => a + b, 0) / nums.length : null);

  const renderNilai = (entry: any) => {
    if (!entry) return <span className="text-muted-foreground">-</span>;
    const val = getOriginalNilai(entry);
    if (val === null || val < 0) return <span className="text-muted-foreground italic">-</span>;
    return <span>{val}</span>;
  };

  const handleExport = (type: "excel" | "pdf" | "word") => {
    const exportData: ExportNilaiAsliData = {
      kelas,
      mapel,
      guru: user.nama_lengkap || user.username || "",
      semester,
      tahunAjaran,
      students,
      allScores,
      formatifNames,
      sumatifNames,
      view: view as any,
    };
    try {
      if (type === "excel") exportNilaiAsliToExcel(exportData);
      else if (type === "pdf") exportNilaiAsliToPDF(exportData);
      else exportNilaiAsliToWord(exportData);
      toast({ title: "Berhasil", description: `File ${type.toUpperCase()} berhasil diunduh` });
    } catch (e: any) {
      toast({ title: "Gagal", description: e.message, variant: "destructive" });
    }
  };

  const handleOpenRemidiModal = () => {
    if (view === "STS") setRemidiJenis("STS");
    else if (view === "SAS") setRemidiJenis("SAS");
    else setRemidiJenis("BOTH");
    setRemidiModalOpen(true);
  };

  const remedialWaPreview = buildRemedialWhatsAppText({
    kelas,
    mapel,
    guru: user.nama_lengkap || user.username || "-",
    semester,
    tahunAjaran,
    jenisFilter: remidiJenis,
    stsList: remedialData.sts,
    sasList: remedialData.sas,
  });

  const handleCopyRemedialWa = async () => {
    if (remedialTotalCount === 0) {
      toast({
        title: "Tidak ada siswa remidi",
        description: `Tidak ada siswa dengan nilai di bawah ${parsedThreshold} pada filter yang dipilih.`,
      });
      return;
    }
    try {
      await copyTextToClipboard(remedialWaPreview);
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

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 via-orange-500 to-rose-500 flex items-center justify-center shadow-md shadow-orange-500/40">
              <FileSpreadsheet className="w-5 h-5 text-primary-foreground" strokeWidth={2.5} />
            </div>
            <h2 className="text-2xl lg:text-3xl font-bold tracking-tight text-foreground">Nilai Asli</h2>
          </div>
          <p className="text-sm text-foreground/70 mt-2.5 pl-3 border-l-[3px] border-primary font-medium">
            Nilai asli inputan guru tanpa penyesuaian KKM
          </p>
        </div>
        {showTable && students.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {hasStsOrSas && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleOpenRemidiModal}
                className="gap-1.5 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
              >
                <MessageSquare className="h-4 w-4" /> Salin WA Remidi
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => handleExport("excel")} className="gap-1.5">
              <FileSpreadsheet className="h-4 w-4" /> Excel
            </Button>
            <Button variant="outline" size="sm" onClick={() => handleExport("pdf")} className="gap-1.5">
              <FileText className="h-4 w-4" /> PDF
            </Button>
            <Button variant="outline" size="sm" onClick={() => handleExport("word")} className="gap-1.5">
              <FileDown className="h-4 w-4" /> Word
            </Button>
          </div>
        )}
      </div>

      <div className="bg-card border rounded-xl p-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1.5 uppercase tracking-wider">Kelas</label>
            <select value={kelas} onChange={(e) => handleKelasChange(e.target.value)} className="w-full px-3 py-2.5 rounded-lg border bg-background text-sm">
              <option value="">Pilih Kelas</option>
              {kelasOptions.map((k) => <option key={k.id} value={k.nama}>{k.nama}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1.5 uppercase tracking-wider">Mata Pelajaran</label>
            <select value={mapel} onChange={(e) => handleMapelChange(e.target.value)} className="w-full px-3 py-2.5 rounded-lg border bg-background text-sm">
              <option value="">Pilih Mapel</option>
              {mapelOptions.map((m) => <option key={m.id} value={m.nama}>{m.nama}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1.5 uppercase tracking-wider">Tampilan</label>
            <select value={view} onChange={(e) => setView(e.target.value)} className="w-full px-3 py-2.5 rounded-lg border bg-background text-sm">
              {VIEW_OPTIONS_WITH_LABELS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
            </select>
          </div>
        </div>
      </div>

      {showTable && (
        <div className="bg-card border rounded-xl overflow-hidden">
          {students.length > 0 && (
            <div className="px-4 py-3 border-b bg-muted/20 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Menampilkan <strong className="text-foreground">{filteredStudents.length}</strong> dari {students.length} siswa
              </p>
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
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-muted/50">
                  <th className="text-left py-3 px-4 font-semibold text-muted-foreground sticky left-0 z-20 bg-muted/50 min-w-[48px]">No</th>
                  <th className="text-left py-3 px-4 font-semibold text-muted-foreground sticky left-[48px] z-20 bg-muted/50 min-w-[180px] after:content-[''] after:absolute after:right-0 after:top-0 after:bottom-0 after:w-px after:bg-border">Nama Siswa</th>
                  {(view === "ALL" || view === "FORMATIF") && formatifNames.map((name) => (
                    <th key={`fh-${name}`} className="text-center py-3 px-4 font-semibold text-muted-foreground text-xs">
                      {view === "FORMATIF" ? name : `${getJenisPrefix("FORMATIF")}: ${name}`}
                    </th>
                  ))}
                  {(view === "ALL" || view === "FORMATIF") && formatifNames.length >= 1 && (
                    <th className="text-center py-3 px-4 font-semibold text-blue-600 text-xs">Rata-rata {getJenisPrefix("FORMATIF")}</th>
                  )}
                  {(view === "ALL" || view === "SUMATIF") && sumatifNames.map((name) => (
                    <th key={`sh-${name}`} className="text-center py-3 px-4 font-semibold text-muted-foreground text-xs">
                      {view === "SUMATIF" ? name : `${getJenisPrefix("SUMATIF")}: ${name}`}
                    </th>
                  ))}
                  {(view === "ALL" || view === "SUMATIF") && sumatifNames.length >= 1 && (
                    <th className="text-center py-3 px-4 font-semibold text-blue-600 text-xs">Rata-rata {getJenisPrefix("SUMATIF")}</th>
                  )}
                  {(view === "ALL" || view === "STS") && <th className="text-center py-3 px-4 font-semibold text-muted-foreground">STS</th>}
                  {(view === "ALL" || view === "SAS") && <th className="text-center py-3 px-4 font-semibold text-muted-foreground">SAS</th>}
                  {view === "ALL" && <th className="text-center py-3 px-4 font-semibold text-primary">Nilai Akhir</th>}
                </tr>
              </thead>
              <tbody>
                {filteredStudents.map((st, i) => {
                  // Use original values for all calculations
                  const fScores = getScoresFor(st.id, "FORMATIF");
                  const sScores = getScoresFor(st.id, "SUMATIF");
                  const fOriginalVals = fScores.map((s: any) => getOriginalNilai(s)!);
                  const sOriginalVals = sScores.map((s: any) => getOriginalNilai(s)!);
                  const avgF = avg(fOriginalVals);
                  const avgS = avg(sOriginalVals);
                  const stsEntry = getScore(st.id, "STS");
                  const sasEntry = getScore(st.id, "SAS");
                  const stsVal = stsEntry ? getOriginalNilai(stsEntry) : null;
                  const sasVal = sasEntry ? getOriginalNilai(sasEntry) : null;
                  const na = calcNA(avgF, avgS, stsVal, sasVal);

                  return (
                    <tr key={st.id} className="border-t hover:bg-muted/30 transition-colors group">
                      <td className="py-3 px-4 text-muted-foreground sticky left-0 z-10 bg-card group-hover:bg-muted/30 transition-colors">{i + 1}</td>
                      <td className="py-3 px-4 font-medium sticky left-[48px] z-10 bg-card group-hover:bg-muted/30 transition-colors after:content-[''] after:absolute after:right-0 after:top-0 after:bottom-0 after:w-px after:bg-border">{st.nama}</td>
                      {(view === "ALL" || view === "FORMATIF") && formatifNames.map((name) => (
                        <td key={`f-${st.id}-${name}`} className="py-3 px-4 text-center">{renderNilai(getScore(st.id, "FORMATIF", name))}</td>
                      ))}
                      {(view === "ALL" || view === "FORMATIF") && formatifNames.length >= 1 && (
                        <td className="py-3 px-4 text-center font-semibold text-blue-600">{avgF !== null ? avgF.toFixed(1) : "-"}</td>
                      )}
                      {(view === "ALL" || view === "SUMATIF") && sumatifNames.map((name) => (
                        <td key={`s-${st.id}-${name}`} className="py-3 px-4 text-center">{renderNilai(getScore(st.id, "SUMATIF", name))}</td>
                      ))}
                      {(view === "ALL" || view === "SUMATIF") && sumatifNames.length >= 1 && (
                        <td className="py-3 px-4 text-center font-semibold text-blue-600">{avgS !== null ? avgS.toFixed(1) : "-"}</td>
                      )}
                      {(view === "ALL" || view === "STS") && <td className="py-3 px-4 text-center">{renderNilai(stsEntry)}</td>}
                      {(view === "ALL" || view === "SAS") && <td className="py-3 px-4 text-center">{renderNilai(sasEntry)}</td>}
                      {view === "ALL" && <td className="py-3 px-4 text-center font-bold text-primary">{na ?? "-"}</td>}
                    </tr>
                  );
                })}
                {students.length === 0 && (
                  <tr><td colSpan={20} className="py-8 text-center text-muted-foreground">Belum ada data nilai untuk kelas dan mapel ini</td></tr>
                )}
                {students.length > 0 && filteredStudents.length === 0 && searchQuery && (
                  <tr><td colSpan={20} className="py-8 text-center text-muted-foreground">Tidak ada siswa dengan nama "{searchQuery}"</td></tr>
                )}
              </tbody>
              {filteredStudents.length > 0 && (
                <tfoot className="border-t-2 border-border bg-muted/40 text-xs">
                  {(
                    [
                      { key: "avg", label: "Rata-rata Kelas", tone: "text-blue-700 dark:text-blue-300 font-bold" },
                      { key: "max", label: "Nilai Tertinggi", tone: "text-emerald-700 dark:text-emerald-300 font-semibold" },
                      { key: "min", label: "Nilai Terendah", tone: "text-rose-700 dark:text-rose-300 font-semibold" },
                    ] as const
                  ).map((statRow) => (
                    <tr key={statRow.key} className="border-t">
                      <td className="py-2.5 px-4 sticky left-0 z-10 bg-muted/80" />
                      <td className={cn("py-2.5 px-4 sticky left-[48px] z-10 bg-muted/80 after:content-[''] after:absolute after:right-0 after:top-0 after:bottom-0 after:w-px after:bg-border", statRow.tone)}>
                        {statRow.label}
                      </td>
                      {(view === "ALL" || view === "FORMATIF") && formatifNames.map((name) => (
                        <td key={`st-f-${statRow.key}-${name}`} className={cn("py-2.5 px-4 text-center", statRow.tone)}>
                          {classStats.formatif[name]?.[statRow.key] ?? "-"}
                        </td>
                      ))}
                      {(view === "ALL" || view === "FORMATIF") && formatifNames.length >= 1 && (
                        <td className={cn("py-2.5 px-4 text-center", statRow.tone)}>{classStats.avgF[statRow.key]}</td>
                      )}
                      {(view === "ALL" || view === "SUMATIF") && sumatifNames.map((name) => (
                        <td key={`st-s-${statRow.key}-${name}`} className={cn("py-2.5 px-4 text-center", statRow.tone)}>
                          {classStats.sumatif[name]?.[statRow.key] ?? "-"}
                        </td>
                      ))}
                      {(view === "ALL" || view === "SUMATIF") && sumatifNames.length >= 1 && (
                        <td className={cn("py-2.5 px-4 text-center", statRow.tone)}>{classStats.avgS[statRow.key]}</td>
                      )}
                      {(view === "ALL" || view === "STS") && (
                        <td className={cn("py-2.5 px-4 text-center", statRow.tone)}>{classStats.sts[statRow.key]}</td>
                      )}
                      {(view === "ALL" || view === "SAS") && (
                        <td className={cn("py-2.5 px-4 text-center", statRow.tone)}>{classStats.sas[statRow.key]}</td>
                      )}
                      {view === "ALL" && (
                        <td className={cn("py-2.5 px-4 text-center", statRow.tone)}>{classStats.na[statRow.key]}</td>
                      )}
                    </tr>
                  ))}
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Modal Filter Batas Nilai & Preview Pesan WA Remidi (STS & SAS) */}
      {remidiModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setRemidiModalOpen(false)}
        >
          <div
            className="bg-card border rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-5 h-5 text-emerald-600" />
                <h3 className="text-base font-bold">Salin WA Remidi (STS & SAS)</h3>
              </div>
              <button
                type="button"
                onClick={() => setRemidiModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Filter Batas Nilai Bebas */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  Filter Batas Nilai (Nilai Asli di bawah &lt;)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={remidiThreshold}
                    onChange={(e) => setRemidiThreshold(e.target.value)}
                    className="w-20 px-2.5 py-1.5 rounded-lg border bg-background text-sm font-bold text-center"
                  />
                  <div className="flex flex-wrap gap-1.5">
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
                <p className="text-[11px] text-muted-foreground">
                  Anda bebas mengubah batas nilai di atas — tidak harus mengikuti KKM.
                </p>
              </div>

              {/* Filter Jenis Penilaian */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  Pilih Jenis Penilaian
                </label>
                <div className="flex flex-wrap gap-2">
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

              {/* Preview Pesan WhatsApp (Nama Saja, Tanpa Nilai) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    Preview Pesan WhatsApp (Tanpa Nilai)
                  </span>
                  <span className="text-xs font-semibold text-emerald-600">
                    {remedialTotalCount} siswa terjaring
                  </span>
                </div>
                {remedialTotalCount === 0 ? (
                  <div className="p-4 rounded-lg border bg-muted/30 text-center text-xs text-muted-foreground">
                    Tidak ada siswa dengan nilai asli di bawah <strong>{parsedThreshold}</strong> pada pilihan ini.
                  </div>
                ) : (
                  <pre className="p-3.5 rounded-lg border bg-muted/40 text-xs font-sans whitespace-pre-wrap leading-relaxed max-h-56 overflow-y-auto text-foreground">
                    {remedialWaPreview}
                  </pre>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t bg-muted/20 flex items-center justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setRemidiModalOpen(false)}>
                Tutup
              </Button>
              <Button
                size="sm"
                onClick={handleCopyRemedialWa}
                disabled={remedialTotalCount === 0}
                className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                {copiedRemidiWa ? <Check className="h-4 w-4" /> : <MessageSquare className="h-4 w-4" />}
                {copiedRemidiWa ? "Tersalin!" : "Salin ke WhatsApp"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
