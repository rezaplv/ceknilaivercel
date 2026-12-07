export type RemedialJenisFilter = "BOTH" | "STS" | "SAS";

export interface RemedialStudentItem {
  userId: string;
  nama: string;
  nilaiAsli: number;
  kkmAsal: number;
}

export function getRawNilai(entry: any): number | null {
  if (!entry) return null;
  if (entry.nilai_type && entry.nilai_type !== "angka") return null;
  const raw =
    entry.nilai_asli !== null && entry.nilai_asli !== undefined
      ? Number(entry.nilai_asli)
      : Number(entry.nilai);
  if (isNaN(raw) || raw < 0) return null;
  return raw;
}

/**
 * Ambil KKM bawaan dari data skor STS/SAS jika ada, fallback ke 75.
 */
export function detectDefaultKkm(allScores: any[]): number {
  for (const s of allScores) {
    if ((s.jenis === "STS" || s.jenis === "SAS") && s.kkm !== null && s.kkm !== undefined) {
      const n = Number(s.kkm);
      if (!isNaN(n) && n > 0 && n <= 100) return Math.round(n);
    }
  }
  return 75;
}

/**
 * Kumpulkan daftar siswa STS & SAS yang nilai aslinya di bawah batas nilai (threshold) pilihan guru.
 */
export function computeRemedialLists(params: {
  students: { id: string; nama: string }[];
  allScores: any[];
  threshold: number;
}) {
  const { students, allScores, threshold } = params;
  const sts: RemedialStudentItem[] = [];
  const sas: RemedialStudentItem[] = [];

  for (const st of students) {
    const stsEntry = allScores.find((s: any) => s.student_id === st.id && s.jenis === "STS");
    const stsRaw = getRawNilai(stsEntry);
    if (stsRaw !== null && stsRaw < threshold) {
      sts.push({
        userId: st.id,
        nama: st.nama,
        nilaiAsli: stsRaw,
        kkmAsal: stsEntry?.kkm ? Number(stsEntry.kkm) : 75,
      });
    }

    const sasEntry = allScores.find((s: any) => s.student_id === st.id && s.jenis === "SAS");
    const sasRaw = getRawNilai(sasEntry);
    if (sasRaw !== null && sasRaw < threshold) {
      sas.push({
        userId: st.id,
        nama: st.nama,
        nilaiAsli: sasRaw,
        kkmAsal: sasEntry?.kkm ? Number(sasEntry.kkm) : 75,
      });
    }
  }

  sts.sort((a, b) => a.nama.localeCompare(b.nama, "id"));
  sas.sort((a, b) => a.nama.localeCompare(b.nama, "id"));

  return { sts, sas };
}

/**
 * Buat pesan WhatsApp daftar siswa remidi (NAMA SAJA, tanpa menampilkan angka nilai).
 */
export function buildRemedialWhatsAppText(params: {
  kelas: string;
  mapel: string;
  guru: string;
  semester: string;
  tahunAjaran: string;
  jenisFilter: RemedialJenisFilter;
  stsList: RemedialStudentItem[];
  sasList: RemedialStudentItem[];
}): string {
  const { kelas, mapel, guru, semester, tahunAjaran, jenisFilter, stsList, sasList } = params;

  const includeSts = (jenisFilter === "BOTH" || jenisFilter === "STS") && stsList.length > 0;
  const includeSas = (jenisFilter === "BOTH" || jenisFilter === "SAS") && sasList.length > 0;

  let titleSuffix = "STS & SAS";
  if (includeSts && !includeSas) titleSuffix = "STS";
  else if (!includeSts && includeSas) titleSuffix = "SAS";

  const lines: string[] = [
    `*DAFTAR SISWA REMIDI (${titleSuffix})*`,
    `Kelas : *${kelas}*`,
    `Mapel : *${mapel}*`,
    `Semester : ${semester} (${tahunAjaran})`,
    `Guru : ${guru || "-"}`,
    ``,
  ];

  if (includeSts) {
    lines.push(`*📌 Remidi STS (${stsList.length} siswa):*`);
    stsList.forEach((item, idx) => {
      lines.push(`${idx + 1}. ${item.nama}`);
    });
    lines.push(``);
  }

  if (includeSas) {
    lines.push(`*📌 Remidi SAS (${sasList.length} siswa):*`);
    sasList.forEach((item, idx) => {
      lines.push(`${idx + 1}. ${item.nama}`);
    });
    lines.push(``);
  }

  lines.push(`Mohon siswa yang tercantum di atas segera menghubungi guru mata pelajaran untuk mengikuti remidi. Terima kasih.`);
  return lines.join("\n");
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  document.body.removeChild(ta);
}
