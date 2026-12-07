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

export type Jenis = "FORMATIF" | "SUMATIF" | "STS" | "SAS";

export interface TagihanRow {
  nama: string;
  missing: Record<Jenis, string[]>;
  total: number;
}

export interface TagihanExportData {
  kelas: string;
  mapel: string;
  guru: string;
  semester: string;
  tahunAjaran: string;
  totalSiswa: number;
  rows: TagihanRow[];
}

const JENIS_LIST: Jenis[] = ["FORMATIF", "SUMATIF", "STS", "SAS"];
const fmt = (arr: string[]) => (arr.length === 0 ? "-" : arr.join(", "));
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

// ============ EXCEL ============
export function exportTagihanToExcel(d: TagihanExportData) {
  const cols = ["NO", "NAMA SISWA", ...JENIS_LIST, "TOTAL"];
  const body = d.rows.map((r, i) => [
    i + 1,
    r.nama,
    fmt(r.missing.FORMATIF),
    fmt(r.missing.SUMATIF),
    fmt(r.missing.STS),
    fmt(r.missing.SAS),
    r.total,
  ]);

  const aoa: any[][] = [
    ["TAGIHAN NILAI SISWA"],
    [],
    ["KELAS", `: ${d.kelas}`, "", "SEMESTER", `: ${d.semester}`],
    ["MATA PELAJARAN", `: ${d.mapel}`, "", "TAHUN PELAJARAN", `: ${d.tahunAjaran}`],
    ["GURU", `: ${d.guru}`, "", "RINGKASAN", `: ${d.rows.length} dari ${d.totalSiswa} siswa memiliki tagihan`],
    [],
    cols,
    ...body,
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 6 } },
    { s: { r: 4, c: 4 }, e: { r: 4, c: 6 } },
  ];

  const maxLen = (colIdx: number, minW: number, maxW: number) => {
    const m = Math.max(
      String(cols[colIdx] || "").length,
      ...body.map(r => String(r[colIdx] || "").length)
    );
    return Math.max(minW, Math.min(maxW, m + 4));
  };

  ws["!cols"] = [
    { wch: 6 },
    { wch: maxLen(1, 24, 40) },
    { wch: maxLen(2, 20, 38) },
    { wch: maxLen(3, 20, 38) },
    { wch: maxLen(4, 14, 24) },
    { wch: maxLen(5, 14, 24) },
    { wch: 10 },
  ];

  ws["!rows"] = [{ hpt: 24 }, {}, {}, {}, {}, {}, { hpt: 22 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Tagihan Nilai");
  XLSX.writeFile(wb, `Tagihan_${safeFile(d.kelas)}_${safeFile(d.mapel)}.xlsx`);
}

// ============ PDF ============
export function exportTagihanToPDF(d: TagihanExportData) {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 10;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text("TAGIHAN NILAI SISWA", pageWidth / 2, 14, { align: "center" });

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(marginX, 17.5, pageWidth - marginX, 17.5);

  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  const leftLabelX = marginX;
  const leftColonX = marginX + 32;
  const rightLabelX = pageWidth - 105;
  const rightColonX = rightLabelX + 32;
  const leftValMaxW = rightLabelX - leftColonX - 6;

  doc.setFont("helvetica", "bold");
  doc.text("KELAS", leftLabelX, 23);
  doc.text("MATA PELAJARAN", leftLabelX, 28.5);
  doc.text("GURU", leftLabelX, 34);
  doc.text("SEMESTER", rightLabelX, 23);
  doc.text("TAHUN PELAJARAN", rightLabelX, 28.5);
  doc.text("RINGKASAN", rightLabelX, 34);

  doc.setFont("helvetica", "normal");
  doc.text(`: ${d.kelas}`, leftColonX, 23, { maxWidth: leftValMaxW });
  doc.text(`: ${d.mapel}`, leftColonX, 28.5, { maxWidth: leftValMaxW });
  doc.text(`: ${d.guru}`, leftColonX, 34, { maxWidth: leftValMaxW });
  doc.text(`: ${d.semester}`, rightColonX, 23);
  doc.text(`: ${d.tahunAjaran}`, rightColonX, 28.5);
  doc.text(`: ${d.rows.length} dari ${d.totalSiswa} siswa memiliki tagihan`, rightColonX, 34);

  // Total lebar usable A4 landscape = 297 - 20 = 277 mm
  autoTable(doc, {
    startY: 39,
    head: [["NO", "NAMA SISWA", "FORMATIF", "SUMATIF", "STS", "SAS", "TOTAL"]],
    body: d.rows.map((r, i) => [
      i + 1,
      r.nama,
      fmt(r.missing.FORMATIF),
      fmt(r.missing.SUMATIF),
      fmt(r.missing.STS),
      fmt(r.missing.SAS),
      r.total,
    ]),
    styles: {
      fontSize: 8,
      cellPadding: 2,
      valign: "middle",
      lineWidth: 0.2,
      lineColor: [203, 213, 225],
      textColor: [15, 23, 42],
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: [225, 29, 72],
      textColor: [255, 255, 255],
      lineColor: [190, 18, 60],
      fontStyle: "bold",
      halign: "center",
      valign: "middle",
    },
    alternateRowStyles: {
      fillColor: [255, 241, 242],
    },
    columnStyles: {
      0: { cellWidth: 11, halign: "center" },
      1: { cellWidth: 54, halign: "left" },
      2: { cellWidth: 66, halign: "left" },
      3: { cellWidth: 66, halign: "left" },
      4: { cellWidth: 32, halign: "center" },
      5: { cellWidth: 32, halign: "center" },
      6: { cellWidth: 16, halign: "center", fontStyle: "bold" },
    },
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
  doc.text(d.guru || "........................................", sigX, sigY + 23);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text("NIP. ...................................", sigX, sigY + 28);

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

  doc.save(`Tagihan_${safeFile(d.kelas)}_${safeFile(d.mapel)}.pdf`);
}

// ============ WORD ============
export async function exportTagihanToWord(d: TagihanExportData) {
  // A4 Landscape: 16838 x 11906 twips. Margin 720 twips tiap sisi -> usableWidth = 15398 DXA.
  const pageMargin = 720;
  const usableWidth = 16838 - pageMargin * 2;
  const widths = [650, 3000, 3700, 3700, 1750, 1750, 848]; // Total persis = 15398 DXA

  const cellBorder = {
    top: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
    left: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
    right: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  };
  const noBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
    bottom: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
    left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
    right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  };
  const cellMargins = { top: 70, bottom: 70, left: 90, right: 90 };

  const headerCell = (txt: string, w: number) =>
    new DocxTableCell({
      width: { size: w, type: WidthType.DXA },
      verticalAlign: VerticalAlign.CENTER,
      shading: { fill: "E11D48", type: ShadingType.CLEAR, color: "auto" },
      borders: cellBorder,
      margins: cellMargins,
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 0, after: 0 },
          children: [new TextRun({ text: txt, bold: true, color: "FFFFFF", size: 17, font: "Arial" })],
        }),
      ],
    });

  const dataCell = (txt: string | number, w: number, shaded: boolean, bold = false, center = false) =>
    new DocxTableCell({
      width: { size: w, type: WidthType.DXA },
      verticalAlign: VerticalAlign.CENTER,
      shading: shaded ? { fill: "FFF1F2", type: ShadingType.CLEAR, color: "auto" } : undefined,
      borders: cellBorder,
      margins: cellMargins,
      children: [
        new Paragraph({
          alignment: center ? AlignmentType.CENTER : AlignmentType.LEFT,
          spacing: { before: 0, after: 0 },
          children: [new TextRun({ text: String(txt), bold, size: 17, font: "Arial", color: "0F172A" })],
        }),
      ],
    });

  const infoColWidths = [2400, 5200, 2600, usableWidth - 2400 - 5200 - 2600];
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
          makeInfoCell(`: ${d.kelas}`, infoColWidths[1]),
          makeInfoCell("SEMESTER", infoColWidths[2], true),
          makeInfoCell(`: ${d.semester}`, infoColWidths[3]),
        ],
      }),
      new DocxTableRow({
        children: [
          makeInfoCell("MATA PELAJARAN", infoColWidths[0], true),
          makeInfoCell(`: ${d.mapel}`, infoColWidths[1]),
          makeInfoCell("TAHUN PELAJARAN", infoColWidths[2], true),
          makeInfoCell(`: ${d.tahunAjaran}`, infoColWidths[3]),
        ],
      }),
      new DocxTableRow({
        children: [
          makeInfoCell("GURU", infoColWidths[0], true),
          makeInfoCell(`: ${d.guru}`, infoColWidths[1]),
          makeInfoCell("RINGKASAN", infoColWidths[2], true),
          makeInfoCell(`: ${d.rows.length} dari ${d.totalSiswa} siswa memiliki tagihan`, infoColWidths[3]),
        ],
      }),
    ],
  });

  const headerRow = new DocxTableRow({
    children: ["NO", "NAMA SISWA", "FORMATIF", "SUMATIF", "STS", "SAS", "TOTAL"].map((t, i) => headerCell(t, widths[i])),
    tableHeader: true,
    cantSplit: true,
  });

  const dataRows = d.rows.map(
    (r, i) =>
      new DocxTableRow({
        cantSplit: true,
        children: [
          dataCell(i + 1, widths[0], i % 2 === 1, false, true),
          dataCell(r.nama, widths[1], i % 2 === 1, false, false),
          dataCell(fmt(r.missing.FORMATIF), widths[2], i % 2 === 1, false, false),
          dataCell(fmt(r.missing.SUMATIF), widths[3], i % 2 === 1, false, false),
          dataCell(fmt(r.missing.STS), widths[4], i % 2 === 1, false, true),
          dataCell(fmt(r.missing.SAS), widths[5], i % 2 === 1, false, true),
          dataCell(r.total, widths[6], i % 2 === 1, true, true),
        ],
      })
  );

  const table = new DocxTable({
    width: { size: usableWidth, type: WidthType.DXA },
    columnWidths: widths,
    layout: TableLayoutType.FIXED,
    rows: [headerRow, ...dataRows],
  });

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
              new Paragraph({ spacing: { after: 30 }, children: [new TextRun({ text: d.guru || "........................................", bold: true, size: 19, font: "Arial", color: "0F172A" })] }),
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
              orientation: PageOrientation.LANDSCAPE,
            },
            margin: { top: pageMargin, right: pageMargin, bottom: pageMargin, left: pageMargin },
          },
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 180 },
            children: [new TextRun({ text: "TAGIHAN NILAI SISWA", bold: true, size: 26, font: "Arial", color: "0F172A" })],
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
  saveAs(blob, `Tagihan_${safeFile(d.kelas)}_${safeFile(d.mapel)}.docx`);
}
