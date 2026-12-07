import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import {
  Document,
  Packer,
  Paragraph,
  Table as DocxTable,
  TableRow as DocxTableRow,
  TableCell as DocxTableCell,
  TextRun,
  WidthType,
  AlignmentType,
  BorderStyle,
  PageOrientation,
  VerticalAlign,
  TableLayoutType,
  ShadingType,
} from "docx";
import { saveAs } from "file-saver";

export type RekapView = "ALL" | "FORMATIF" | "SUMATIF" | "STS" | "SAS";

export interface ExportData {
  kelas: string;
  mapel: string;
  guru: string;
  semester: string;
  tahunAjaran: string;
  students: { id: string; nama: string }[];
  allScores: any[];
  formatifNames: string[];
  sumatifNames: string[];
  view?: RekapView;
}

const safeFile = (s: string) =>
  String(s || "")
    .trim()
    .replace(/[^a-z0-9-_]+/gi, "_")
    .replace(/^_+|_+$/g, "") || "data";

function formatTanggalCetak(): string {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yyyy = now.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatTanggalIndonesia(): string {
  const bulan = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember",
  ];
  const now = new Date();
  return `${now.getDate()} ${bulan[now.getMonth()]} ${now.getFullYear()}`;
}

function buildSummaryRows(rows: (string | number)[][], totalCols: number): (string | number)[][] {
  if (rows.length === 0) return [];
  const avgRow: (string | number)[] = ["", "RATA-RATA KELAS"];
  const maxRow: (string | number)[] = ["", "NILAI TERTINGGI"];
  const minRow: (string | number)[] = ["", "NILAI TERENDAH"];

  for (let c = 2; c < totalCols; c++) {
    const nums: number[] = [];
    for (const r of rows) {
      const v = r[c];
      if (typeof v === "number" && !isNaN(v) && v >= 0) nums.push(v);
    }
    if (nums.length === 0) {
      avgRow.push("-");
      maxRow.push("-");
      minRow.push("-");
    } else {
      const sum = nums.reduce((a, b) => a + b, 0);
      avgRow.push(Math.round((sum / nums.length) * 10) / 10);
      maxRow.push(Math.round(Math.max(...nums) * 10) / 10);
      minRow.push(Math.round(Math.min(...nums) * 10) / 10);
    }
  }
  return [avgRow, maxRow, minRow];
}

function getViewFlags(data: ExportData) {
  const view = data.view || "ALL";
  const showF = view === "ALL" || view === "FORMATIF";
  const showS = view === "ALL" || view === "SUMATIF";
  const showSTS = view === "ALL" || view === "STS";
  const showSAS = view === "ALL" || view === "SAS";
  const showNA = view === "ALL";
  const hasAvgF = showF && data.formatifNames.length >= 1;
  const hasAvgS = showS && data.sumatifNames.length >= 1;

  let totalCols = 2;
  if (showF) totalCols += data.formatifNames.length + (hasAvgF ? 1 : 0);
  if (showS) totalCols += data.sumatifNames.length + (hasAvgS ? 1 : 0);
  if (showSTS) totalCols += 1;
  if (showSAS) totalCols += 1;
  if (showNA) totalCols += 1;

  const useDoubleHeader =
    (showF && data.formatifNames.length > 0) ||
    (showS && data.sumatifNames.length > 0);

  return { view, showF, showS, showSTS, showSAS, showNA, hasAvgF, hasAvgS, totalCols, useDoubleHeader };
}

function buildRows(data: ExportData) {
  const { students, allScores, formatifNames, sumatifNames } = data;
  const { showF, showS, showSTS, showSAS, showNA, hasAvgF, hasAvgS } = getViewFlags(data);

  const getScore = (studentId: string, jenis: string, nama?: string) =>
    allScores.find((s: any) => s.student_id === studentId && s.jenis === jenis && (nama ? s.nama_penilaian === nama : true));

  const getScoresFor = (studentId: string, jenis: string) =>
    allScores.filter((s: any) => s.student_id === studentId && s.jenis === jenis && s.nilai_type === "angka");

  const avg = (nums: number[]) =>
    nums.length > 0 ? nums.map(n => (n < 0 ? 0 : n)).reduce((a, b) => a + b, 0) / nums.length : null;

  const calcNA = (avgF: number | null, avgS: number | null, sts: number | null, sas: number | null) => {
    const f = avgF ?? 0;
    const s = avgS ?? 0;
    const st = sts !== null && sts >= 0 ? sts : 0;
    const sa = sas !== null && sas >= 0 ? sas : 0;
    return (2 * f + 2 * s + st + sa) / 6;
  };

  return students.map((st, i) => {
    const fScores = getScoresFor(st.id, "FORMATIF");
    const sScores = getScoresFor(st.id, "SUMATIF");
    const avgF = avg(fScores.map((s: any) => Number(s.nilai)));
    const avgS = avg(sScores.map((s: any) => Number(s.nilai)));
    const stsEntry = getScore(st.id, "STS");
    const sasEntry = getScore(st.id, "SAS");
    const sts = stsEntry ? Number(stsEntry.nilai) : null;
    const sas = sasEntry ? Number(sasEntry.nilai) : null;
    const na = calcNA(avgF, avgS, sts, sas);

    const row: (string | number)[] = [i + 1, st.nama];

    if (showF) {
      formatifNames.forEach(name => {
        const entry = getScore(st.id, "FORMATIF", name);
        const val = entry ? Number(entry.nilai) : null;
        row.push(val !== null ? (val < 0 ? "-" : val) : "");
      });
      if (hasAvgF) {
        row.push(avgF !== null ? Math.round(avgF * 10) / 10 : "");
      }
    }

    if (showS) {
      sumatifNames.forEach(name => {
        const entry = getScore(st.id, "SUMATIF", name);
        const val = entry ? Number(entry.nilai) : null;
        row.push(val !== null ? (val < 0 ? "-" : val) : "");
      });
      if (hasAvgS) {
        row.push(avgS !== null ? Math.round(avgS * 10) / 10 : "");
      }
    }

    if (showSTS) row.push(sts !== null ? (sts < 0 ? "-" : sts) : "");
    if (showSAS) row.push(sas !== null ? (sas < 0 ? "-" : sas) : "");
    if (showNA) row.push(na !== null ? Math.round(na * 10) / 10 : "");

    return row;
  });
}

function getViewTitle(view: RekapView): string {
  const labels: Record<string, string> = {
    ALL: "DAFTAR NILAI",
    FORMATIF: "DAFTAR NILAI - TUGAS (FORMATIF)",
    SUMATIF: "DAFTAR NILAI - ULANGAN HARIAN (SUMATIF)",
    STS: "DAFTAR NILAI - STS",
    SAS: "DAFTAR NILAI - SAS",
  };
  return labels[view] || "DAFTAR NILAI";
}

// ============ EXCEL ============
export function exportToExcel(data: ExportData) {
  const { kelas, mapel, guru, semester, tahunAjaran, formatifNames, sumatifNames } = data;
  const { view, showF, showS, showSTS, showSAS, showNA, hasAvgF, hasAvgS, totalCols, useDoubleHeader } = getViewFlags(data);
  const rows = buildRows(data);

  const wsData: any[][] = [];
  wsData.push([getViewTitle(view)]);
  wsData.push([]);

  // Metadata rapi di dalam batas kolom tabel (tidak meluber ke kolom jauh di kanan)
  if (totalCols >= 6) {
    const rightCol = Math.max(3, totalCols - 2);
    const makeMetaRow = (lLabel: string, lVal: string, rLabel?: string, rVal?: string) => {
      const r: any[] = new Array(totalCols).fill("");
      r[0] = lLabel;
      r[2] = `: ${lVal}`;
      if (rLabel) {
        r[rightCol] = rLabel;
        r[rightCol + 1] = `: ${rVal || ""}`;
      }
      return r;
    };
    wsData.push(makeMetaRow("KELAS", kelas, "SEMESTER", semester));
    wsData.push(makeMetaRow("MATA PELAJARAN", mapel, "TAHUN PELAJARAN", tahunAjaran));
    wsData.push(makeMetaRow("GURU", guru));
  } else {
    wsData.push(["KELAS", `: ${kelas}`]);
    wsData.push(["MATA PELAJARAN", `: ${mapel}`]);
    wsData.push(["GURU", `: ${guru}`]);
    wsData.push(["SEMESTER / TA", `: ${semester} (${tahunAjaran})`]);
  }
  wsData.push([]);

  const headerStartRow = wsData.length;
  const h1: any[] = ["NO", "NAMA SISWA"];
  const h2: any[] = ["", ""];
  const merges: XLSX.Range[] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: Math.max(totalCols - 1, 1) } },
  ];

  // Merge label kiri metadata jika layout >= 6 kolom
  if (totalCols >= 6) {
    merges.push({ s: { r: 2, c: 0 }, e: { r: 2, c: 1 } });
    merges.push({ s: { r: 3, c: 0 }, e: { r: 3, c: 1 } });
    merges.push({ s: { r: 4, c: 0 }, e: { r: 4, c: 1 } });
  }

  let colCursor = 2;
  if (useDoubleHeader) {
    merges.push({ s: { r: headerStartRow, c: 0 }, e: { r: headerStartRow + 1, c: 0 } });
    merges.push({ s: { r: headerStartRow, c: 1 }, e: { r: headerStartRow + 1, c: 1 } });
  }

  if (showF) {
    if (formatifNames.length > 0) {
      for (let i = 0; i < formatifNames.length; i++) {
        h1.push(i === 0 ? "TUGAS (FORMATIF)" : "");
        h2.push(formatifNames[i]);
      }
      if (formatifNames.length > 1) {
        merges.push({ s: { r: headerStartRow, c: colCursor }, e: { r: headerStartRow, c: colCursor + formatifNames.length - 1 } });
      }
      colCursor += formatifNames.length;
    }
    if (hasAvgF) {
      h1.push("RERATA");
      h2.push("TUGAS");
      colCursor += 1;
    }
  }

  if (showS) {
    if (sumatifNames.length > 0) {
      for (let i = 0; i < sumatifNames.length; i++) {
        h1.push(i === 0 ? "UL. HARIAN (SUMATIF)" : "");
        h2.push(sumatifNames[i]);
      }
      if (sumatifNames.length > 1) {
        merges.push({ s: { r: headerStartRow, c: colCursor }, e: { r: headerStartRow, c: colCursor + sumatifNames.length - 1 } });
      }
      colCursor += sumatifNames.length;
    }
    if (hasAvgS) {
      h1.push("RERATA");
      h2.push("UL. HARIAN");
      colCursor += 1;
    }
  }

  if (showSTS) {
    h1.push("STS");
    h2.push("");
    if (useDoubleHeader) merges.push({ s: { r: headerStartRow, c: colCursor }, e: { r: headerStartRow + 1, c: colCursor } });
    colCursor += 1;
  }
  if (showSAS) {
    h1.push("SAS");
    h2.push("");
    if (useDoubleHeader) merges.push({ s: { r: headerStartRow, c: colCursor }, e: { r: headerStartRow + 1, c: colCursor } });
    colCursor += 1;
  }
  if (showNA) {
    h1.push("NA");
    h2.push("");
    if (useDoubleHeader) merges.push({ s: { r: headerStartRow, c: colCursor }, e: { r: headerStartRow + 1, c: colCursor } });
    colCursor += 1;
  }

  wsData.push(h1);
  if (useDoubleHeader) wsData.push(h2);

  rows.forEach(r => wsData.push(r.map(v => (v === "" ? "-" : v))));

  const summaryRows = buildSummaryRows(rows, totalCols);
  if (summaryRows.length > 0) {
    wsData.push([]);
    summaryRows.forEach(sr => wsData.push(sr));
  }

  const ws = XLSX.utils.aoa_to_sheet(wsData);
  ws["!merges"] = merges;

  // Hitung lebar kolom otomatis agar tidak terpotong di Excel/WPS/Google Sheets
  const maxNameLen = Math.max(24, ...data.students.map(s => (s.nama || "").length + 3));
  const colWidths: { wch: number }[] = [
    { wch: 6 },
    { wch: Math.min(42, maxNameLen) },
  ];
  for (let i = 2; i < totalCols; i++) {
    const h1Len = String(h1[i] || "").length;
    const h2Len = useDoubleHeader ? String(h2[i] || "").length : 0;
    const w = Math.max(10, Math.min(18, Math.max(h1Len, h2Len) + 3));
    colWidths.push({ wch: w });
  }
  ws["!cols"] = colWidths;

  const wsRows: { hpt?: number }[] = [];
  wsRows[0] = { hpt: 24 };
  wsRows[headerStartRow] = { hpt: 22 };
  if (useDoubleHeader) wsRows[headerStartRow + 1] = { hpt: 20 };
  ws["!rows"] = wsRows;

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Rekap Nilai");
  XLSX.writeFile(wb, `Rekap_Nilai_${safeFile(view)}_${safeFile(kelas)}_${safeFile(mapel)}.xlsx`);
}

// ============ PDF ============
export function exportToPDF(data: ExportData) {
  const { kelas, mapel, guru, semester, tahunAjaran, formatifNames, sumatifNames } = data;
  const { view, showF, showS, showSTS, showSAS, showNA, hasAvgF, hasAvgS, totalCols, useDoubleHeader } = getViewFlags(data);
  const rows = buildRows(data);

  const isLandscape = totalCols > 8;
  const doc = new jsPDF({ orientation: isLandscape ? "landscape" : "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 10;

  // Judul
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(getViewTitle(view), pageWidth / 2, 14, { align: "center" });

  // Garis pemisah tipis
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(marginX, 17.5, pageWidth - marginX, 17.5);

  // Info metadata 2 kolom sejajar & anti tabrakan
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  const leftLabelX = marginX;
  const leftColonX = marginX + 32;
  const rightLabelX = isLandscape ? pageWidth - 88 : pageWidth - 72;
  const rightColonX = rightLabelX + 30;
  const leftValMaxW = rightLabelX - leftColonX - 6;

  doc.setFont("helvetica", "bold");
  doc.text("KELAS", leftLabelX, 23);
  doc.text("MATA PELAJARAN", leftLabelX, 28.5);
  doc.text("GURU", leftLabelX, 34);
  doc.text("SEMESTER", rightLabelX, 23);
  doc.text("TAHUN PELAJARAN", rightLabelX, 28.5);

  doc.setFont("helvetica", "normal");
  doc.text(`: ${kelas}`, leftColonX, 23, { maxWidth: leftValMaxW });
  doc.text(`: ${mapel}`, leftColonX, 28.5, { maxWidth: leftValMaxW });
  doc.text(`: ${guru}`, leftColonX, 34, { maxWidth: leftValMaxW });
  doc.text(`: ${semester}`, rightColonX, 23);
  doc.text(`: ${tahunAjaran}`, rightColonX, 28.5);

  const head2: any[] = [];
  if (useDoubleHeader) {
    if (showF && formatifNames.length > 0) formatifNames.forEach(n => head2.push(n));
    if (showS && sumatifNames.length > 0) sumatifNames.forEach(n => head2.push(n));
  }

  const head1: any[] = [
    useDoubleHeader ? { content: "NO", rowSpan: 2 } : "NO",
    useDoubleHeader ? { content: "NAMA SISWA", rowSpan: 2 } : "NAMA SISWA",
  ];

  if (showF) {
    if (formatifNames.length > 0) head1.push({ content: "TUGAS (FORMATIF)", colSpan: formatifNames.length });
    if (hasAvgF) head1.push(useDoubleHeader ? { content: "RERATA\nTUGAS", rowSpan: 2 } : "RERATA\nTUGAS");
  }
  if (showS) {
    if (sumatifNames.length > 0) head1.push({ content: "UL. HARIAN (SUMATIF)", colSpan: sumatifNames.length });
    if (hasAvgS) head1.push(useDoubleHeader ? { content: "RERATA\nUL. HARIAN", rowSpan: 2 } : "RERATA\nUL. HARIAN");
  }
  if (showSTS) head1.push(useDoubleHeader ? { content: "STS", rowSpan: 2 } : "STS");
  if (showSAS) head1.push(useDoubleHeader ? { content: "SAS", rowSpan: 2 } : "SAS");
  if (showNA) head1.push(useDoubleHeader ? { content: "NA", rowSpan: 2 } : "NA");

  const headRows = useDoubleHeader ? [head1, head2] : [head1];

  // Skala font & lebar kolom adaptif agar pas di kertas A4 tanpa meluber
  const usableW = pageWidth - marginX * 2;
  const noColW = 9;
  const nameColW = totalCols > 14 ? 36 : isLandscape ? 46 : 52;
  const fontSize = totalCols > 16 ? 6 : totalCols > 11 ? 6.8 : 7.8;
  const cellPad = totalCols > 14 ? 1.1 : 1.6;
  const scoreColCount = Math.max(1, totalCols - 2);
  const scoreColW = Math.max(8, (usableW - noColW - nameColW) / scoreColCount);

  const columnStyles: Record<number, any> = {
    0: { cellWidth: noColW, halign: "center" },
    1: { cellWidth: nameColW, halign: "left" },
  };
  for (let c = 2; c < totalCols; c++) {
    columnStyles[c] = { cellWidth: scoreColW, halign: "center" };
  }

  const summaryRows = buildSummaryRows(rows, totalCols);
  const bodyRows = [
    ...rows.map(r => r.map(v => (v === "" ? "-" : v))),
    ...summaryRows,
  ];
  const summaryStartIdx = rows.length;

  autoTable(doc, {
    startY: 39,
    head: headRows,
    body: bodyRows,
    styles: {
      fontSize,
      cellPadding: cellPad,
      halign: "center",
      valign: "middle",
      lineWidth: 0.2,
      lineColor: [148, 163, 184],
      textColor: [15, 23, 42],
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      lineColor: [100, 116, 139],
      fontStyle: "bold",
      halign: "center",
      valign: "middle",
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    didParseCell: (hookData: any) => {
      if (hookData.section === "body" && hookData.row.index >= summaryStartIdx) {
        hookData.cell.styles.fontStyle = "bold";
        hookData.cell.styles.fillColor = hookData.row.index === summaryStartIdx ? [226, 232, 240] : [241, 245, 249];
      }
    },
    columnStyles,
    margin: { left: marginX, right: marginX, bottom: 14 },
    showHead: "everyPage",
    theme: "grid",
  });

  // Blok tanda tangan Guru Mata Pelajaran siap cetak
  const finalY = (doc as any).lastAutoTable?.finalY ?? 60;
  let sigY = finalY + 10;
  if (sigY + 32 > pageHeight - 12) {
    doc.addPage();
    sigY = 20;
  }
  const sigX = pageWidth - marginX - 66;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(`..................., ${formatTanggalIndonesia()}`, sigX, sigY);
  doc.text("Guru Mata Pelajaran,", sigX, sigY + 5);
  doc.setFont("helvetica", "bold");
  doc.text(guru || "........................................", sigX, sigY + 23);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text("NIP. ...................................", sigX, sigY + 28);

  // Footer halaman & tanggal cetak
  const totalPages = doc.getNumberOfPages();
  const tanggal = formatTanggalCetak();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`Dicetak melalui CekNilai • ${tanggal}`, marginX, pageHeight - 6);
    doc.text(`Halaman ${p} dari ${totalPages}`, pageWidth - marginX, pageHeight - 6, { align: "right" });
  }

  doc.save(`Rekap_Nilai_${safeFile(view)}_${safeFile(kelas)}_${safeFile(mapel)}.pdf`);
}

// ============ WORD ============
export async function exportToWord(data: ExportData) {
  const { kelas, mapel, guru, semester, tahunAjaran, formatifNames, sumatifNames } = data;
  const { view, showF, showS, showSTS, showSAS, showNA, hasAvgF, hasAvgS, totalCols, useDoubleHeader } = getViewFlags(data);
  const rows = buildRows(data);

  const useLandscape = totalCols > 8;
  // A4: 11906 x 16838 twips. Margin 720 twips (0.5 inch) tiap sisi.
  const pageMargin = 720;
  const usableWidth = (useLandscape ? 16838 : 11906) - pageMargin * 2;

  const noW = 600;
  const nameW = useLandscape ? (totalCols > 14 ? 2600 : 3200) : 3200;
  const scoreCount = Math.max(1, totalCols - 2);
  const scoreW = Math.floor((usableWidth - noW - nameW) / scoreCount);
  const adjustedNameW = usableWidth - noW - scoreW * scoreCount;
  const colWidths = [noW, adjustedNameW, ...Array(scoreCount).fill(scoreW)];

  const fontSize = totalCols > 15 ? 14 : totalCols > 10 ? 15 : 17; // half-points (16 = 8pt)

  const cellBorder = {
    top: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" },
    left: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" },
    right: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" },
  };
  const noBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
    bottom: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
    left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
    right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  };
  const cellMargins = { top: 60, bottom: 60, left: 75, right: 75 };

  const makeHeaderCell = (
    text: string,
    widthDxa: number,
    opts?: { rowSpan?: number; columnSpan?: number }
  ) =>
    new DocxTableCell({
      width: { size: widthDxa, type: WidthType.DXA },
      rowSpan: opts?.rowSpan,
      columnSpan: opts?.columnSpan,
      verticalAlign: VerticalAlign.CENTER,
      shading: { fill: "E2E8F0", type: ShadingType.CLEAR, color: "auto" },
      borders: cellBorder,
      margins: cellMargins,
      children: text.split("\n").map(
        line =>
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 0 },
            children: [new TextRun({ text: line, bold: true, size: fontSize, font: "Arial", color: "0F172A" })],
          })
      ),
    });

  const makeDataCell = (text: string, widthDxa: number, align: (typeof AlignmentType)[keyof typeof AlignmentType], shaded: boolean) =>
    new DocxTableCell({
      width: { size: widthDxa, type: WidthType.DXA },
      verticalAlign: VerticalAlign.CENTER,
      shading: shaded ? { fill: "F8FAFC", type: ShadingType.CLEAR, color: "auto" } : undefined,
      borders: cellBorder,
      margins: cellMargins,
      children: [
        new Paragraph({
          alignment: align,
          spacing: { before: 0, after: 0 },
          children: [new TextRun({ text, size: fontSize, font: "Arial", color: "0F172A" })],
        }),
      ],
    });

  // Tabel info metadata tanpa border (dijamin sejajar di Word, WPS HP, Google Docs)
  const infoColWidths = [
    Math.round(usableWidth * 0.17),
    Math.round(usableWidth * 0.36),
    Math.round(usableWidth * 0.19),
    usableWidth - Math.round(usableWidth * 0.17) - Math.round(usableWidth * 0.36) - Math.round(usableWidth * 0.19),
  ];
  const makeInfoCell = (text: string, w: number, bold = false) =>
    new DocxTableCell({
      width: { size: w, type: WidthType.DXA },
      borders: noBorder,
      margins: { top: 25, bottom: 25, left: 0, right: 60 },
      children: [
        new Paragraph({
          spacing: { before: 0, after: 0 },
          children: [new TextRun({ text, bold, size: 19, font: "Arial", color: "1E293B" })],
        }),
      ],
    });

  const infoTable = new DocxTable({
    width: { size: usableWidth, type: WidthType.DXA },
    columnWidths: infoColWidths,
    layout: TableLayoutType.FIXED,
    rows: [
      new DocxTableRow({
        children: [
          makeInfoCell("KELAS", infoColWidths[0], true),
          makeInfoCell(`: ${kelas}`, infoColWidths[1]),
          makeInfoCell("SEMESTER", infoColWidths[2], true),
          makeInfoCell(`: ${semester}`, infoColWidths[3]),
        ],
      }),
      new DocxTableRow({
        children: [
          makeInfoCell("MATA PELAJARAN", infoColWidths[0], true),
          makeInfoCell(`: ${mapel}`, infoColWidths[1]),
          makeInfoCell("TAHUN PELAJARAN", infoColWidths[2], true),
          makeInfoCell(`: ${tahunAjaran}`, infoColWidths[3]),
        ],
      }),
      new DocxTableRow({
        children: [
          makeInfoCell("GURU", infoColWidths[0], true),
          makeInfoCell(`: ${guru}`, infoColWidths[1]),
          makeInfoCell("", infoColWidths[2]),
          makeInfoCell("", infoColWidths[3]),
        ],
      }),
    ],
  });

  // Build header rows (rowSpan hanya dipasang saat useDoubleHeader === true)
  const rs = useDoubleHeader ? 2 : undefined;
  const headerCells1: DocxTableCell[] = [
    makeHeaderCell("NO", colWidths[0], { rowSpan: rs }),
    makeHeaderCell("NAMA SISWA", colWidths[1], { rowSpan: rs }),
  ];
  const headerCells2: DocxTableCell[] = [];

  if (showF) {
    if (formatifNames.length > 0) {
      headerCells1.push(
        makeHeaderCell("TUGAS (FORMATIF)", scoreW * formatifNames.length, {
          columnSpan: formatifNames.length,
        })
      );
      formatifNames.forEach(n => headerCells2.push(makeHeaderCell(n, scoreW)));
    }
    if (hasAvgF) {
      headerCells1.push(makeHeaderCell("RERATA\nTUGAS", scoreW, { rowSpan: rs }));
    }
  }

  if (showS) {
    if (sumatifNames.length > 0) {
      headerCells1.push(
        makeHeaderCell("UL. HARIAN (SUMATIF)", scoreW * sumatifNames.length, {
          columnSpan: sumatifNames.length,
        })
      );
      sumatifNames.forEach(n => headerCells2.push(makeHeaderCell(n, scoreW)));
    }
    if (hasAvgS) {
      headerCells1.push(makeHeaderCell("RERATA\nUH", scoreW, { rowSpan: rs }));
    }
  }

  if (showSTS) headerCells1.push(makeHeaderCell("STS", scoreW, { rowSpan: rs }));
  if (showSAS) headerCells1.push(makeHeaderCell("SAS", scoreW, { rowSpan: rs }));
  if (showNA) headerCells1.push(makeHeaderCell("NA", scoreW, { rowSpan: rs }));

  const dataRows = rows.map(
    (r, ri) =>
      new DocxTableRow({
        cantSplit: true,
        children: r.map((v, ci) =>
          makeDataCell(
            String(v === "" ? "-" : v),
            colWidths[ci] || scoreW,
            ci === 1 ? AlignmentType.LEFT : AlignmentType.CENTER,
            ri % 2 === 1
          )
        ),
      })
  );

  const summaryRows = buildSummaryRows(rows, totalCols);
  const docxSummaryRows = summaryRows.map(
    (sr, si) =>
      new DocxTableRow({
        cantSplit: true,
        children: sr.map((v, ci) =>
          new DocxTableCell({
            width: { size: colWidths[ci] || scoreW, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            shading: { fill: si === 0 ? "E2E8F0" : "F1F5F9", type: ShadingType.CLEAR, color: "auto" },
            borders: cellBorder,
            margins: cellMargins,
            children: [
              new Paragraph({
                alignment: ci === 1 ? AlignmentType.LEFT : AlignmentType.CENTER,
                spacing: { before: 0, after: 0 },
                children: [new TextRun({ text: String(v), bold: true, size: fontSize, font: "Arial", color: "0F172A" })],
              }),
            ],
          })
        ),
      })
  );

  const tableRows = [
    new DocxTableRow({ tableHeader: true, cantSplit: true, children: headerCells1 }),
    ...(useDoubleHeader ? [new DocxTableRow({ tableHeader: true, cantSplit: true, children: headerCells2 })] : []),
    ...dataRows,
    ...docxSummaryRows,
  ];

  const table = new DocxTable({
    rows: tableRows,
    width: { size: usableWidth, type: WidthType.DXA },
    columnWidths: colWidths,
    layout: TableLayoutType.FIXED,
  });

  // Blok tanda tangan Guru Mata Pelajaran (borderless table agar selalu sejajar di semua perangkat)
  const sigRightW = 4200;
  const sigLeftW = usableWidth - sigRightW;
  const signatureTable = new DocxTable({
    width: { size: usableWidth, type: WidthType.DXA },
    columnWidths: [sigLeftW, sigRightW],
    layout: TableLayoutType.FIXED,
    rows: [
      new DocxTableRow({
        cantSplit: true,
        children: [
          new DocxTableCell({
            width: { size: sigLeftW, type: WidthType.DXA },
            borders: noBorder,
            children: [new Paragraph({ children: [] })],
          }),
          new DocxTableCell({
            width: { size: sigRightW, type: WidthType.DXA },
            borders: noBorder,
            children: [
              new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: `..................., ${formatTanggalIndonesia()}`, size: 19, font: "Arial", color: "0F172A" })] }),
              new Paragraph({ spacing: { after: 680 }, children: [new TextRun({ text: "Guru Mata Pelajaran,", size: 19, font: "Arial", color: "0F172A" })] }),
              new Paragraph({ spacing: { after: 30 }, children: [new TextRun({ text: guru || "........................................", bold: true, size: 19, font: "Arial", color: "0F172A" })] }),
              new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: "NIP. ...................................", size: 18, font: "Arial", color: "334155" })] }),
            ],
          }),
        ],
      }),
    ],
  });

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906,
              height: 16838,
              orientation: useLandscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
            },
            margin: { top: pageMargin, right: pageMargin, bottom: pageMargin, left: pageMargin },
          },
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 180 },
            children: [new TextRun({ text: getViewTitle(view), bold: true, size: 26, font: "Arial", color: "0F172A" })],
          }),
          infoTable,
          new Paragraph({ spacing: { after: 140 }, children: [] }),
          table,
          new Paragraph({ spacing: { after: 260 }, children: [] }),
          signatureTable,
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  saveAs(blob, `Rekap_Nilai_${safeFile(view)}_${safeFile(kelas)}_${safeFile(mapel)}.docx`);
}
