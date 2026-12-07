import { useState, useEffect, useMemo, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { usePageTitle } from "@/hooks/usePageTitle";
import { useRememberKelasMapel } from "@/hooks/useRememberKelasMapel";
import { useAuth } from "@/contexts/AuthContext";
import { useAppSettings } from "@/contexts/AppSettingsContext";
import { fetchScores, fetchKelasList, fetchMapelList, updateScoreValue, renameNamaPenilaian, snapshotAndDeleteScoresByJenis, fetchScoreArchive, restoreScoreArchive, purgeScoreArchive } from "@/lib/api";
import { supabase } from "@/integrations/supabase/client";
import { Trash2, Pencil, Check, X, FileSpreadsheet, FileText, FileDown, History, Undo2, Search, Sparkles, AlertTriangle, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { exportToExcel, exportToPDF, exportToWord, type ExportData } from "@/lib/exportRekapNilai";

import { VIEW_OPTIONS_WITH_LABELS, getJenisLabel, getJenisPrefix } from "@/lib/jenisLabels";

function calcNA(avgF: number | null, avgS: number | null, sts: number | null, sas: number | null) {
  const f = avgF ?? 0;
  const s = avgS ?? 0;
  const st = (sts !== null && sts >= 0) ? sts : 0;
  const sa = (sas !== null && sas >= 0) ? sas : 0;
  const total = 2 * f + 2 * s + st + sa;
  return (total / 6).toFixed(1);
}

interface EditingCell {
  scoreId: string;
  value: string;
}

export default function RekapNilai() {
  const { user } = useAuth();
  const { semester, tahunAjaran } = useAppSettings();
  const [searchParams] = useSearchParams();
  usePageTitle("Rekap Nilai");
  const [kelas, setKelas] = useState("");
  const [mapel, setMapel] = useState("");
  const [view, setView] = useState("ALL");
  const [allScores, setAllScores] = useState<any[]>([]);
  const [kelasList, setKelasList] = useState<{ id: string; nama: string }[]>([]);
  const [mapelList, setMapelList] = useState<{ id: string; nama: string }[]>([]);
  const [deleteConfirm, setDeleteConfirm] = useState<{ jenis: string; nama?: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState<EditingCell | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editingHeader, setEditingHeader] = useState<{ jenis: string; oldName: string; newName: string } | null>(null);
  const [savingHeader, setSavingHeader] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightPenilaian, setHighlightPenilaian] = useState<string | null>(null);
  const [isHighlighted, setIsHighlighted] = useState(false);
  const [showMissingDetail, setShowMissingDetail] = useState(true);
  const [highlightStudentId, setHighlightStudentId] = useState<string | null>(null);
  const [pendingJumpStudent, setPendingJumpStudent] = useState<{ studentId: string; penilaian?: string; jenis?: string } | null>(null);

  useEffect(() => {
    const qKelas = searchParams.get("kelas");
    const qMapel = searchParams.get("mapel");
    const qView = searchParams.get("view");
    const qPenilaian = searchParams.get("penilaian");
    const qStudent = searchParams.get("student");
    if (qKelas) setKelas(qKelas);
    if (qMapel) setMapel(qMapel);
    if (qView) setView(qView);
    if (qPenilaian) {
      setHighlightPenilaian(qPenilaian);
      setIsHighlighted(true);
    }
    if (qStudent) {
      setPendingJumpStudent({
        studentId: qStudent,
        penilaian: qPenilaian || undefined,
        jenis: qView || undefined,
      });
    }
  }, [searchParams]);

  // Auto-scroll ke kolom penilaian yang baru diinput & sorot warnanya
  useEffect(() => {
    if (!highlightPenilaian || allScores.length === 0) return;
    const scrollTimer = setTimeout(() => {
      const safeId = ["STS", "SAS"].includes(highlightPenilaian.toUpperCase())
        ? `col-${highlightPenilaian.toLowerCase()}`
        : `col-${encodeURIComponent(highlightPenilaian.toLowerCase().trim())}`;
      const el = document.getElementById(safeId);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
      }
    }, 350);

    const fadeTimer = setTimeout(() => {
      setIsHighlighted(false);
    }, 6000);

    return () => {
      clearTimeout(scrollTimer);
      clearTimeout(fadeTimer);
    };
  }, [highlightPenilaian, allScores]);

  // Auto-scroll & buka edit saat melompat dari halaman Tagihan Nilai
  useEffect(() => {
    if (!pendingJumpStudent || allScores.length === 0) return;
    const { studentId, penilaian, jenis } = pendingJumpStudent;
    const timer = setTimeout(() => {
      setHighlightStudentId(studentId);
      setTimeout(() => setHighlightStudentId(null), 5000);

      const rowEl = document.getElementById(`row-${studentId}`);
      if (rowEl) {
        rowEl.scrollIntoView({ behavior: "smooth", block: "center" });
      }

      if (penilaian) {
        const targetEntry = allScores.find((s: any) => {
          if (s.student_id !== studentId) return false;
          if (jenis && ["STS", "SAS"].includes(jenis.toUpperCase())) return s.jenis === jenis.toUpperCase();
          if (jenis && s.jenis !== jenis.toUpperCase()) return false;
          return (s.nama_penilaian || "").toLowerCase().trim() === penilaian.toLowerCase().trim();
        });
        if (targetEntry) {
          const val = Number(targetEntry.nilai);
          setEditing({ scoreId: targetEntry.id, value: val < 0 ? "" : String(val) });
        }
      }
      setPendingJumpStudent(null);
    }, 450);
    return () => clearTimeout(timer);
  }, [pendingJumpStudent, allScores]);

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

  const showTable = kelas && mapel;

  const [showArchive, setShowArchive] = useState(false);
  const [archiveList, setArchiveList] = useState<any[]>([]);
  const [loadingArchive, setLoadingArchive] = useState(false);

  const loadArchive = useCallback(async () => {
    setLoadingArchive(true);
    const data = await fetchScoreArchive();
    setArchiveList(data);
    setLoadingArchive(false);
  }, []);

  const handleDelete = async () => {
    if (!deleteConfirm) return;
    const kelasObj = kelasList.find(k => k.nama === kelas);
    const mapelObj = mapelList.find(m => m.nama === mapel);
    if (!kelasObj || !mapelObj) return;
    setDeleting(true);
    try {
      const ctx = deleteConfirm.nama ? "rekap_single" : "rekap_bulk";
      const n = await snapshotAndDeleteScoresByJenis(kelasObj.id, mapelObj.id, deleteConfirm.jenis, deleteConfirm.nama, ctx);
      toast({ title: "Berhasil", description: `${n} nilai dihapus & disimpan ke Riwayat Hapus (dapat dipulihkan)` });
      loadScores(kelas, mapel);
    } catch (e: any) {
      toast({ title: "Gagal", description: e.message, variant: "destructive" });
    } finally {
      setDeleting(false);
      setDeleteConfirm(null);
    }
  };

  const handleRestoreArchive = async (id: string) => {
    try {
      const n = await restoreScoreArchive(id);
      toast({ title: "Dipulihkan", description: `${n} nilai berhasil dipulihkan` });
      loadArchive();
      if (kelas && mapel) loadScores(kelas, mapel);
    } catch (e: any) {
      toast({ title: "Gagal", description: e.message, variant: "destructive" });
    }
  };

  const handlePurgeArchive = async (id: string) => {
    if (!confirm("Hapus permanen entri arsip ini? Tidak bisa dipulihkan lagi.")) return;
    await purgeScoreArchive(id);
    toast({ title: "Dihapus permanen" });
    loadArchive();
  };

  const handleHeaderRename = async () => {
    if (!editingHeader) return;
    const trimmed = editingHeader.newName.trim();
    if (!trimmed || trimmed === editingHeader.oldName) {
      setEditingHeader(null);
      return;
    }
    const kelasObj = kelasList.find(k => k.nama === kelas);
    const mapelObj = mapelList.find(m => m.nama === mapel);
    if (!kelasObj || !mapelObj) return;
    setSavingHeader(true);
    try {
      await renameNamaPenilaian(kelasObj.id, mapelObj.id, editingHeader.jenis, editingHeader.oldName, trimmed);
      toast({ title: "Berhasil", description: `Nama penilaian diubah menjadi "${trimmed}"` });
      setEditingHeader(null);
      loadScores(kelas, mapel);
    } catch (e: any) {
      toast({ title: "Gagal", description: e.message, variant: "destructive" });
    } finally {
      setSavingHeader(false);
    }
  };

  const handleEditSave = async () => {
    if (!editing) return;
    const raw = editing.value.trim();
    const parsed = parseFloat(raw.replace(",", "."));
    const isNonNumeric = raw === "" || isNaN(parsed);
    const nilaiAsli = isNonNumeric ? -1 : parsed;
    if (!isNonNumeric && (nilaiAsli < 0 || nilaiAsli > 100)) {
      toast({ title: "Error", description: "Nilai harus antara 0-100, atau gunakan '.' / '-' untuk Belum Mengerjakan", variant: "destructive" });
      return;
    }
    if (!isNonNumeric && !Number.isInteger(nilaiAsli)) {
      toast({
        title: "⚠️ Gunakan Angka Bulat!",
        description: `Nilai "${raw}" tidak boleh desimal/koma. Silakan bulatkan ke ${Math.round(nilaiAsli)}.`,
        variant: "destructive",
      });
      return;
    }
    // For FORMATIF/SUMATIF/STS/SAS: check if it was previously auto-kkm (nilai_asli !== null)
    const scoreEntry = allScores.find((s: any) => s.id === editing.scoreId);
    const jenis = scoreEntry?.jenis;
    const kkm = scoreEntry ? Number(scoreEntry.kkm) : 75;
    const wasAutoKkm = scoreEntry?.nilai_asli !== null && scoreEntry?.nilai_asli !== undefined;
    const isBelowKkm = wasAutoKkm && nilaiAsli >= 0 && nilaiAsli < kkm && ["FORMATIF", "SUMATIF", "STS", "SAS"].includes(jenis);
    const finalNilai = isBelowKkm ? kkm : nilaiAsli;
    const finalNilaiAsli = isBelowKkm ? nilaiAsli : null;

    setSavingEdit(true);
    try {
      await updateScoreValue(editing.scoreId, finalNilai, finalNilaiAsli);
      toast({ title: "Berhasil", description: "Nilai berhasil diperbarui" });
      setEditing(null);
      loadScores(kelas, mapel);
    } catch (e: any) {
      toast({ title: "Gagal", description: e.message, variant: "destructive" });
    } finally {
      setSavingEdit(false);
    }
  };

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

  const filteredStudents = useMemo(() => {
    if (!searchQuery.trim()) return students;
    const q = searchQuery.toLowerCase().trim();
    return students.filter(s => s.nama.toLowerCase().includes(q));
  }, [students, searchQuery]);

  // Deteksi siswa yang belum ada nilainya per penilaian
  const missingByAssessment = useMemo(() => {
    if (students.length === 0) return [];
    const result: { jenis: string; name: string; missing: { id: string; nama: string; scoreId?: string }[] }[] = [];

    const findMissing = (jenis: string, namaPenilaian?: string) => {
      return students
        .map(st => {
          const score = namaPenilaian
            ? allScores.find((s: any) => s.student_id === st.id && s.jenis === jenis && s.nama_penilaian === namaPenilaian)
            : allScores.find((s: any) => s.student_id === st.id && s.jenis === jenis);
          const isMissing = !score || Number(score.nilai) < 0;
          return isMissing ? { id: st.id, nama: st.nama, scoreId: score?.id } : null;
        })
        .filter(Boolean) as { id: string; nama: string; scoreId?: string }[];
    };

    if (view === "ALL" || view === "FORMATIF") {
      formatifNames.forEach(name => {
        const m = findMissing("FORMATIF", name);
        if (m.length > 0) result.push({ jenis: "FORMATIF", name, missing: m });
      });
    }
    if (view === "ALL" || view === "SUMATIF") {
      sumatifNames.forEach(name => {
        const m = findMissing("SUMATIF", name);
        if (m.length > 0) result.push({ jenis: "SUMATIF", name, missing: m });
      });
    }
    if (view === "ALL" || view === "STS") {
      const m = findMissing("STS");
      if (m.length > 0) result.push({ jenis: "STS", name: "STS", missing: m });
    }
    if (view === "ALL" || view === "SAS") {
      const m = findMissing("SAS");
      if (m.length > 0) result.push({ jenis: "SAS", name: "SAS", missing: m });
    }

    // Jika highlightPenilaian aktif, prioritaskan penilaian itu di urutan pertama
    if (highlightPenilaian) {
      result.sort((a, b) => {
        const aMatch = a.name.toLowerCase().trim() === highlightPenilaian.toLowerCase().trim() ? 0 : 1;
        const bMatch = b.name.toLowerCase().trim() === highlightPenilaian.toLowerCase().trim() ? 0 : 1;
        return aMatch - bMatch;
      });
    }

    return result;
  }, [students, allScores, view, formatifNames, sumatifNames, highlightPenilaian]);

  const kelasOptions = useMemo(
    () => (user?.role === "GURU" && user.kelas?.length ? kelasList.filter(k => user.kelas!.includes(k.nama)) : kelasList),
    [user, kelasList]
  );
  const mapelOptions = useMemo(
    () => (user?.role === "GURU" && user.mapel?.length ? mapelList.filter(m => user.mapel!.includes(m.nama)) : mapelList),
    [user, mapelList]
  );

  const hasUrlFilter = Boolean(searchParams.get("kelas") || searchParams.get("mapel"));
  const { handleKelasChange, handleMapelChange } = useRememberKelasMapel({
    kelas,
    mapel,
    setKelas,
    setMapel,
    kelasOptions,
    mapelOptions,
    skipInitialRestore: hasUrlFilter,
  });

  // Statistik kelas (Rata-rata, Tertinggi, Terendah) per kolom untuk tfoot
  const classStats = useMemo(() => {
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
      const n = Number(entry.nilai);
      return n >= 0 ? n : null;
    };

    const avgArr = (nums: number[]) => (nums.length > 0 ? nums.reduce((a, b) => a + b, 0) / nums.length : null);

    const perStudent = filteredStudents.map((st) => {
      const fNums = allScores
        .filter((s: any) => s.student_id === st.id && s.jenis === "FORMATIF" && s.nilai_type === "angka")
        .map((s: any) => Math.max(0, Number(s.nilai)));
      const sNums = allScores
        .filter((s: any) => s.student_id === st.id && s.jenis === "SUMATIF" && s.nilai_type === "angka")
        .map((s: any) => Math.max(0, Number(s.nilai)));
      const aF = avgArr(fNums);
      const aS = avgArr(sNums);
      const stVal = getVal(st.id, "STS");
      const saVal = getVal(st.id, "SAS");
      const naVal = Number(calcNA(aF, aS, stVal, saVal));
      return { id: st.id, avgF: aF, avgS: aS, sts: stVal, sas: saVal, na: naVal };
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

  const getScore = (studentId: string, jenis: string, namaPenilaian?: string) =>
    allScores.find((s: any) => s.student_id === studentId && s.jenis === jenis && (namaPenilaian ? s.nama_penilaian === namaPenilaian : true));

  const getScoresFor = (studentId: string, jenis: string) =>
    allScores.filter((s: any) => s.student_id === studentId && s.jenis === jenis && s.nilai_type === "angka");

  const avg = (nums: number[]) => (nums.length > 0 ? nums.map(n => n < 0 ? 0 : n).reduce((a, b) => a + b, 0) / nums.length : null);

  const handleExport = (type: "excel" | "pdf" | "word") => {
    const exportData: ExportData = {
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
      if (type === "excel") exportToExcel(exportData);
      else if (type === "pdf") exportToPDF(exportData);
      else exportToWord(exportData);
      toast({ title: "Berhasil", description: `File ${type.toUpperCase()} berhasil diunduh` });
    } catch (e: any) {
      toast({ title: "Gagal", description: e.message, variant: "destructive" });
    }
  };

  // Klik nama siswa di banner "belum dinilai" → scroll ke baris + buka edit
  const handleMissingStudentClick = (studentId: string, assessmentName: string, scoreId?: string) => {
    // Highlight row
    setHighlightStudentId(studentId);
    setTimeout(() => setHighlightStudentId(null), 4000);

    // Scroll ke baris siswa
    const rowEl = document.getElementById(`row-${studentId}`);
    if (rowEl) {
      rowEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }

    // Scroll ke kolom penilaian (horizontal)
    setTimeout(() => {
      const colKey = ["STS", "SAS"].includes(assessmentName.toUpperCase())
        ? `col-${assessmentName.toLowerCase()}`
        : `col-${encodeURIComponent(assessmentName.toLowerCase().trim())}`;
      const colEl = document.getElementById(colKey);
      if (colEl) {
        colEl.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
      }
    }, 200);

    // Auto-buka mode edit jika score entry sudah ada
    if (scoreId) {
      setTimeout(() => {
        setEditing({ scoreId, value: "" });
      }, 500);
    }
  };

  const renderEditableNilai = (entry: any) => {
    if (!entry) return <span className="text-muted-foreground">-</span>;
    if (entry.nilai_type === "ceklis") return entry.nilai === 1 ? "✓" : "✗";

    const isEditing = editing?.scoreId === entry.id;

    if (isEditing) {
      return (
        <div className="flex items-center justify-center gap-1">
          <input
            type="text"
            inputMode="numeric"
            value={editing.value}
            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleEditSave();
              if (e.key === "Escape") setEditing(null);
            }}
            autoFocus
            className="w-16 px-2 py-1 rounded border bg-background text-sm text-center"
            placeholder="0-100"
            disabled={savingEdit}
          />
          <button onClick={handleEditSave} disabled={savingEdit} className="p-1 rounded hover:bg-green-100 text-green-600 transition-colors" title="Simpan">
            <Check className="h-3.5 w-3.5" />
          </button>
          <button onClick={() => setEditing(null)} disabled={savingEdit} className="p-1 rounded hover:bg-red-100 text-red-500 transition-colors" title="Batal">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      );
    }

    const belumMengerjakan = Number(entry.nilai) < 0;
    return (
      <button
        onClick={() => setEditing({ scoreId: entry.id, value: belumMengerjakan ? "-" : String(entry.nilai) })}
        className="group/edit inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-primary/10 transition-colors cursor-pointer"
        title="Klik untuk edit"
      >
        <span>{belumMengerjakan ? <span className="text-muted-foreground italic">-</span> : entry.nilai}</span>
        <Pencil className="h-3 w-3 text-muted-foreground opacity-0 group-hover/edit:opacity-100 transition-opacity" />
      </button>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 via-orange-500 to-rose-500 flex items-center justify-center shadow-md shadow-orange-500/40">
              <FileSpreadsheet className="w-5 h-5 text-primary-foreground" strokeWidth={2.5} />
            </div>
            <h2 className="text-2xl lg:text-3xl font-bold tracking-tight text-foreground">Rekap Nilai</h2>
          </div>
          <p className="text-sm text-foreground/70 mt-2.5 pl-3 border-l-[3px] border-primary font-medium">
            Lihat rekapitulasi nilai siswa — klik nilai untuk mengedit
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => { setShowArchive(true); loadArchive(); }} className="gap-1.5">
            <History className="h-4 w-4" /> Riwayat Hapus
          </Button>
          {showTable && students.length > 0 && (
            <>
              <Button variant="outline" size="sm" onClick={() => handleExport("excel")} className="gap-1.5">
                <FileSpreadsheet className="h-4 w-4" /> Excel
              </Button>
              <Button variant="outline" size="sm" onClick={() => handleExport("pdf")} className="gap-1.5">
                <FileText className="h-4 w-4" /> PDF
              </Button>
              <Button variant="outline" size="sm" onClick={() => handleExport("word")} className="gap-1.5">
                <FileDown className="h-4 w-4" /> Word
              </Button>
            </>
          )}
        </div>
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
        <>
          <div className="bg-card border rounded-xl p-4">
            <h3 className="text-sm font-semibold text-muted-foreground mb-3 uppercase tracking-wider">Hapus Nilai Berdasarkan Jenis</h3>
            <div className="flex flex-col gap-4">
              {formatifNames.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-2">TUGAS (FORMATIF)</p>
                  <div className="flex flex-wrap gap-2">
                    {formatifNames.map((name) => (
                      <Button key={`del-f-${name}`} variant="outline" size="sm" onClick={() => setDeleteConfirm({ jenis: "FORMATIF", nama: name })} className="text-destructive border-destructive/30 hover:bg-destructive/10">
                        <Trash2 className="h-3.5 w-3.5 mr-1" /> {name}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              
              {sumatifNames.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-2">ULANGAN HARIAN (SUMATIF)</p>
                  <div className="flex flex-wrap gap-2">
                    {sumatifNames.map((name) => (
                      <Button key={`del-s-${name}`} variant="outline" size="sm" onClick={() => setDeleteConfirm({ jenis: "SUMATIF", nama: name })} className="text-destructive border-destructive/30 hover:bg-destructive/10">
                        <Trash2 className="h-3.5 w-3.5 mr-1" /> {name}
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              {(allScores.some((s: any) => s.jenis === "STS") || allScores.some((s: any) => s.jenis === "SAS")) && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-2">UJIAN (STS / SAS)</p>
                  <div className="flex flex-wrap gap-2">
                    {allScores.some((s: any) => s.jenis === "STS") && (
                      <Button variant="outline" size="sm" onClick={() => setDeleteConfirm({ jenis: "STS" })} className="text-destructive border-destructive/30 hover:bg-destructive/10">
                        <Trash2 className="h-3.5 w-3.5 mr-1" /> STS
                      </Button>
                    )}
                    {allScores.some((s: any) => s.jenis === "SAS") && (
                      <Button variant="outline" size="sm" onClick={() => setDeleteConfirm({ jenis: "SAS" })} className="text-destructive border-destructive/30 hover:bg-destructive/10">
                        <Trash2 className="h-3.5 w-3.5 mr-1" /> SAS
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {students.length > 0 && (
            <div className="bg-card border rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative max-w-sm flex-1 min-w-[240px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari nama siswa..."
                    className="w-full pl-9 pr-8 py-2 rounded-lg border bg-background text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 transition-all"
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-muted text-muted-foreground transition-colors"
                      title="Hapus pencarian"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {highlightPenilaian && (
                  <div className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-xs">
                    <Sparkles className="w-4 h-4 text-amber-500 shrink-0 animate-pulse" />
                    <span>Fokus Kolom: <strong>{highlightPenilaian}</strong></span>
                    <button
                      onClick={() => { setHighlightPenilaian(null); setIsHighlighted(false); }}
                      className="ml-1 p-0.5 rounded hover:bg-amber-500/20 text-muted-foreground hover:text-foreground transition-colors"
                      title="Tutup fokus"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
              {searchQuery && (
                <p className="text-xs text-muted-foreground">
                  Menampilkan {filteredStudents.length} dari {students.length} siswa
                </p>
              )}
            </div>
          )}

          {missingByAssessment.length > 0 && (
            <div className="bg-card border border-amber-500/30 rounded-xl overflow-hidden">
              <button
                onClick={() => setShowMissingDetail(!showMissingDetail)}
                className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left hover:bg-muted/30 transition-colors"
              >
                <div className="flex items-center gap-2 text-sm">
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    {missingByAssessment.reduce((sum, a) => sum + a.missing.length, 0)} siswa belum dinilai
                  </span>
                  <span className="text-muted-foreground text-xs">
                    di {missingByAssessment.length} penilaian — klik nama untuk langsung isi nilai
                  </span>
                </div>
                {showMissingDetail
                  ? <ChevronUp className="w-4 h-4 text-muted-foreground shrink-0" />
                  : <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                }
              </button>
              {showMissingDetail && (
                <div className="px-4 pb-4 space-y-3 border-t border-amber-500/20 pt-3">
                  {missingByAssessment.map((item) => {
                    const isActive = highlightPenilaian && highlightPenilaian.toLowerCase().trim() === item.name.toLowerCase().trim();
                    return (
                      <div key={`missing-${item.jenis}-${item.name}`}>
                        <p className={cn(
                          "text-xs font-semibold mb-1.5 uppercase tracking-wider",
                          isActive ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"
                        )}>
                          {getJenisPrefix(item.jenis)}: {item.name}
                          <span className="normal-case font-normal ml-1.5 text-muted-foreground">
                            ({item.missing.length} siswa)
                          </span>
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {item.missing.map((st) => (
                            <button
                              key={`ms-${st.id}-${item.name}`}
                              onClick={() => handleMissingStudentClick(st.id, item.name, st.scoreId)}
                              className={cn(
                                "inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer",
                                "bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20",
                                "hover:bg-amber-500/20 hover:border-amber-500/40 hover:shadow-sm"
                              )}
                              title={`Klik untuk langsung isi nilai ${st.nama}`}
                            >
                              <span>👤</span>
                              <span>{st.nama}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="bg-card border rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-muted/50">
                    <th className="text-left py-3 px-4 font-semibold text-muted-foreground sticky left-0 z-20 bg-muted/50 min-w-[48px]">No</th>
                    <th className="text-left py-3 px-4 font-semibold text-muted-foreground sticky left-[48px] z-20 bg-muted/50 min-w-[180px] after:content-[''] after:absolute after:right-0 after:top-0 after:bottom-0 after:w-px after:bg-border">Nama Siswa</th>
                    {(view === "ALL" || view === "FORMATIF") && formatifNames.map((name) => {
                      const isTarget = highlightPenilaian && highlightPenilaian.toLowerCase().trim() === name.toLowerCase().trim();
                      return (
                        <th
                          key={`fh-${name}`}
                          id={`col-${encodeURIComponent(name.toLowerCase().trim())}`}
                          className={cn(
                            "text-center py-3 px-4 font-semibold text-muted-foreground text-xs transition-all duration-500",
                            isTarget && isHighlighted && "bg-amber-500/25 text-amber-600 dark:text-amber-400 ring-2 ring-amber-500 shadow-lg shadow-amber-500/20 font-bold animate-pulse",
                            isTarget && !isHighlighted && "bg-amber-500/10 text-amber-600 dark:text-amber-400 font-bold"
                          )}
                        >
                          {editingHeader?.jenis === "FORMATIF" && editingHeader?.oldName === name ? (
                            <div className="flex items-center justify-center gap-1">
                              <input
                                type="text"
                                value={editingHeader.newName}
                                onChange={(e) => setEditingHeader({ ...editingHeader, newName: e.target.value })}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") handleHeaderRename();
                                  if (e.key === "Escape") setEditingHeader(null);
                                }}
                                autoFocus
                                className="w-32 px-2 py-1 rounded border bg-background text-xs text-center"
                                disabled={savingHeader}
                              />
                              <button onClick={handleHeaderRename} disabled={savingHeader} className="p-1 rounded hover:bg-accent text-primary transition-colors" title="Simpan">
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button onClick={() => setEditingHeader(null)} disabled={savingHeader} className="p-1 rounded hover:bg-accent text-destructive transition-colors" title="Batal">
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setEditingHeader({ jenis: "FORMATIF", oldName: name, newName: name })}
                              className="group/hdr inline-flex items-center gap-1 hover:text-primary transition-colors cursor-pointer"
                              title="Klik untuk rename"
                            >
                              <span>{view === "FORMATIF" ? name : `${getJenisPrefix("FORMATIF")}: ${name}`}</span>
                              <Pencil className="h-3 w-3 opacity-0 group-hover/hdr:opacity-100 transition-opacity" />
                            </button>
                          )}
                        </th>
                      );
                    })}
                    {(view === "ALL" || view === "FORMATIF") && formatifNames.length >= 1 && (
                      <th className="text-center py-3 px-4 font-semibold text-blue-600 text-xs">Rata-rata {getJenisPrefix("FORMATIF")}</th>
                    )}
                    {(view === "ALL" || view === "SUMATIF") && sumatifNames.map((name) => {
                      const isTarget = highlightPenilaian && highlightPenilaian.toLowerCase().trim() === name.toLowerCase().trim();
                      return (
                        <th
                          key={`sh-${name}`}
                          id={`col-${encodeURIComponent(name.toLowerCase().trim())}`}
                          className={cn(
                            "text-center py-3 px-4 font-semibold text-muted-foreground text-xs transition-all duration-500",
                            isTarget && isHighlighted && "bg-amber-500/25 text-amber-600 dark:text-amber-400 ring-2 ring-amber-500 shadow-lg shadow-amber-500/20 font-bold animate-pulse",
                            isTarget && !isHighlighted && "bg-amber-500/10 text-amber-600 dark:text-amber-400 font-bold"
                          )}
                        >
                          {editingHeader?.jenis === "SUMATIF" && editingHeader?.oldName === name ? (
                            <div className="flex items-center justify-center gap-1">
                              <input
                                type="text"
                                value={editingHeader.newName}
                                onChange={(e) => setEditingHeader({ ...editingHeader, newName: e.target.value })}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") handleHeaderRename();
                                  if (e.key === "Escape") setEditingHeader(null);
                                }}
                                autoFocus
                                className="w-32 px-2 py-1 rounded border bg-background text-xs text-center"
                                disabled={savingHeader}
                              />
                              <button onClick={handleHeaderRename} disabled={savingHeader} className="p-1 rounded hover:bg-accent text-primary transition-colors" title="Simpan">
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button onClick={() => setEditingHeader(null)} disabled={savingHeader} className="p-1 rounded hover:bg-accent text-destructive transition-colors" title="Batal">
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setEditingHeader({ jenis: "SUMATIF", oldName: name, newName: name })}
                              className="group/hdr inline-flex items-center gap-1 hover:text-primary transition-colors cursor-pointer"
                              title="Klik untuk rename"
                            >
                              <span>{view === "SUMATIF" ? name : `${getJenisPrefix("SUMATIF")}: ${name}`}</span>
                              <Pencil className="h-3 w-3 opacity-0 group-hover/hdr:opacity-100 transition-opacity" />
                            </button>
                          )}
                        </th>
                      );
                    })}
                    {(view === "ALL" || view === "SUMATIF") && sumatifNames.length >= 1 && (
                      <th className="text-center py-3 px-4 font-semibold text-blue-600 text-xs">Rata-rata {getJenisPrefix("SUMATIF")}</th>
                    )}
                    {(view === "ALL" || view === "STS") && (
                      <th
                        id="col-sts"
                        className={cn(
                          "text-center py-3 px-4 font-semibold text-muted-foreground transition-all duration-500",
                          highlightPenilaian?.toUpperCase().trim() === "STS" && isHighlighted && "bg-amber-500/25 text-amber-600 dark:text-amber-400 ring-2 ring-amber-500 shadow-lg shadow-amber-500/20 font-bold animate-pulse",
                          highlightPenilaian?.toUpperCase().trim() === "STS" && !isHighlighted && "bg-amber-500/10 text-amber-600 dark:text-amber-400 font-bold"
                        )}
                      >
                        STS
                      </th>
                    )}
                    {(view === "ALL" || view === "SAS") && (
                      <th
                        id="col-sas"
                        className={cn(
                          "text-center py-3 px-4 font-semibold text-muted-foreground transition-all duration-500",
                          highlightPenilaian?.toUpperCase().trim() === "SAS" && isHighlighted && "bg-amber-500/25 text-amber-600 dark:text-amber-400 ring-2 ring-amber-500 shadow-lg shadow-amber-500/20 font-bold animate-pulse",
                          highlightPenilaian?.toUpperCase().trim() === "SAS" && !isHighlighted && "bg-amber-500/10 text-amber-600 dark:text-amber-400 font-bold"
                        )}
                      >
                        SAS
                      </th>
                    )}
                    {view === "ALL" && <th className="text-center py-3 px-4 font-semibold text-primary">Nilai Akhir</th>}
                  </tr>
                </thead>
                <tbody>
                  {filteredStudents.map((st, i) => {
                    const fScores = getScoresFor(st.id, "FORMATIF");
                    const sScores = getScoresFor(st.id, "SUMATIF");
                    const avgF = avg(fScores.map((s: any) => Number(s.nilai)));
                    const avgS = avg(sScores.map((s: any) => Number(s.nilai)));
                    const stsEntry = getScore(st.id, "STS");
                    const sasEntry = getScore(st.id, "SAS");
                    const stsVal = stsEntry ? Number(stsEntry.nilai) : null;
                    const sasVal = sasEntry ? Number(sasEntry.nilai) : null;
                    const na = calcNA(avgF, avgS, stsVal, sasVal);

                    return (
                      <tr
                        key={st.id}
                        id={`row-${st.id}`}
                        className={cn(
                          "border-t hover:bg-muted/30 transition-all group",
                          highlightStudentId === st.id && "bg-amber-500/15 animate-pulse ring-1 ring-amber-500/40"
                        )}
                      >
                        <td className="py-3 px-4 text-muted-foreground sticky left-0 z-10 bg-card group-hover:bg-muted/30 transition-colors">{i + 1}</td>
                        <td className="py-3 px-4 font-medium sticky left-[48px] z-10 bg-card group-hover:bg-muted/30 transition-colors after:content-[''] after:absolute after:right-0 after:top-0 after:bottom-0 after:w-px after:bg-border">{st.nama}</td>
                        {(view === "ALL" || view === "FORMATIF") && formatifNames.map((name) => {
                          const isTarget = highlightPenilaian && highlightPenilaian.toLowerCase().trim() === name.toLowerCase().trim();
                          return (
                            <td
                              key={`f-${st.id}-${name}`}
                              className={cn(
                                "py-3 px-4 text-center transition-colors duration-500",
                                isTarget && isHighlighted && "bg-amber-500/15 font-semibold",
                                isTarget && !isHighlighted && "bg-amber-500/5 font-medium"
                              )}
                            >
                              {renderEditableNilai(getScore(st.id, "FORMATIF", name))}
                            </td>
                          );
                        })}
                        {(view === "ALL" || view === "FORMATIF") && formatifNames.length >= 1 && (
                          <td className="py-3 px-4 text-center font-semibold text-blue-600">{avgF !== null ? avgF.toFixed(1) : "-"}</td>
                        )}
                        {(view === "ALL" || view === "SUMATIF") && sumatifNames.map((name) => {
                          const isTarget = highlightPenilaian && highlightPenilaian.toLowerCase().trim() === name.toLowerCase().trim();
                          return (
                            <td
                              key={`s-${st.id}-${name}`}
                              className={cn(
                                "py-3 px-4 text-center transition-colors duration-500",
                                isTarget && isHighlighted && "bg-amber-500/15 font-semibold",
                                isTarget && !isHighlighted && "bg-amber-500/5 font-medium"
                              )}
                            >
                              {renderEditableNilai(getScore(st.id, "SUMATIF", name))}
                            </td>
                          );
                        })}
                        {(view === "ALL" || view === "SUMATIF") && sumatifNames.length >= 1 && (
                          <td className="py-3 px-4 text-center font-semibold text-blue-600">{avgS !== null ? avgS.toFixed(1) : "-"}</td>
                        )}
                        {(view === "ALL" || view === "STS") && (
                          <td
                            className={cn(
                              "py-3 px-4 text-center transition-colors duration-500",
                              highlightPenilaian?.toUpperCase().trim() === "STS" && isHighlighted && "bg-amber-500/15 font-semibold",
                              highlightPenilaian?.toUpperCase().trim() === "STS" && !isHighlighted && "bg-amber-500/5 font-medium"
                            )}
                          >
                            {renderEditableNilai(stsEntry)}
                          </td>
                        )}
                        {(view === "ALL" || view === "SAS") && (
                          <td
                            className={cn(
                              "py-3 px-4 text-center transition-colors duration-500",
                              highlightPenilaian?.toUpperCase().trim() === "SAS" && isHighlighted && "bg-amber-500/15 font-semibold",
                              highlightPenilaian?.toUpperCase().trim() === "SAS" && !isHighlighted && "bg-amber-500/5 font-medium"
                            )}
                          >
                            {renderEditableNilai(sasEntry)}
                          </td>
                        )}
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
                  {students.length > 0 && view === "FORMATIF" && formatifNames.length === 0 && (
                    <tr><td colSpan={20} className="py-8 text-center text-muted-foreground">Belum ada data nilai Tugas (Formatif) untuk kelas dan mapel ini</td></tr>
                  )}
                  {students.length > 0 && view === "SUMATIF" && sumatifNames.length === 0 && (
                    <tr><td colSpan={20} className="py-8 text-center text-muted-foreground">Belum ada data nilai Ulangan Harian (Sumatif) untuk kelas dan mapel ini</td></tr>
                  )}
                  {students.length > 0 && view === "STS" && !allScores.some((s: any) => s.jenis === "STS") && (
                    <tr><td colSpan={20} className="py-8 text-center text-muted-foreground">Belum ada data nilai STS untuk kelas dan mapel ini</td></tr>
                  )}
                  {students.length > 0 && view === "SAS" && !allScores.some((s: any) => s.jenis === "SAS") && (
                    <tr><td colSpan={20} className="py-8 text-center text-muted-foreground">Belum ada data nilai SAS untuk kelas dan mapel ini</td></tr>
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
        </>
      )}

      {deleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-card border rounded-xl p-6 max-w-md w-full mx-4 shadow-lg">
            <h3 className="text-lg font-semibold mb-2">Konfirmasi Hapus</h3>
            <p className="text-sm text-muted-foreground mb-4">
              Yakin menghapus semua nilai <strong>{deleteConfirm.nama || deleteConfirm.jenis}</strong> untuk kelas <strong>{kelas}</strong> mapel <strong>{mapel}</strong>?
              <br /><span className="text-xs italic text-primary">Data akan disimpan ke <strong>Riwayat Hapus</strong> dan dapat dipulihkan kapan saja.</span>
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDeleteConfirm(null)} disabled={deleting}>Batal</Button>
              <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
                {deleting ? "Menghapus..." : "Hapus"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {showArchive && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setShowArchive(false)}>
          <div className="bg-card border rounded-xl shadow-lg w-full max-w-3xl max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-5 border-b">
              <div className="flex items-center gap-2">
                <History className="h-5 w-5 text-primary" />
                <h3 className="text-lg font-bold">Riwayat Hapus Nilai</h3>
              </div>
              <button onClick={() => setShowArchive(false)} className="p-1.5 rounded-lg hover:bg-muted">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 text-xs text-muted-foreground border-b bg-muted/30">
              {user?.role === "ADMIN" ? "Menampilkan arsip dari semua guru." : "Menampilkan arsip nilai yang Anda hapus. Pulihkan dalam 30 hari."}
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              {loadingArchive ? (
                <div className="text-center py-8 text-muted-foreground">Memuat...</div>
              ) : archiveList.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">Belum ada riwayat hapus.</div>
              ) : (
                <div className="space-y-2">
                  {archiveList.map((a) => (
                    <div key={a.id} className="border rounded-lg p-3 flex items-center justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium truncate">
                          {a.kelas_nama} • {a.mapel_nama} • {a.jenis}
                          {a.nama_penilaian && <span className="text-muted-foreground"> — {a.nama_penilaian}</span>}
                        </div>
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {a.note} • {new Date(a.deleted_at).toLocaleString("id-ID")}
                          {user?.role === "ADMIN" && <> • oleh <strong>{a.deleted_by_nama}</strong></>}
                        </div>
                      </div>
                      <div className="flex gap-1 flex-shrink-0">
                        <Button size="sm" variant="outline" onClick={() => handleRestoreArchive(a.id)} className="gap-1">
                          <Undo2 className="h-3.5 w-3.5" /> Pulihkan
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => handlePurgeArchive(a.id)} className="text-destructive">
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
