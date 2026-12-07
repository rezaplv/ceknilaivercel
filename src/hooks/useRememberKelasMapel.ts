import { useEffect, useCallback } from "react";

const STORAGE_KELAS = "ceknilai_last_kelas";
const STORAGE_MAPEL = "ceknilai_last_mapel";

interface OptionItem {
  id: string;
  nama: string;
}

/**
 * Mengingat pilihan Kelas & Mapel terakhir antar halaman (Input Nilai, Rekap Nilai,
 * Nilai Asli, Tagihan) serta otomatis memilih jika guru hanya mengampu 1 kelas/mapel.
 */
export function useRememberKelasMapel(params: {
  kelas: string;
  mapel: string;
  setKelas: (v: string) => void;
  setMapel: (v: string) => void;
  kelasOptions: OptionItem[];
  mapelOptions: OptionItem[];
  skipInitialRestore?: boolean;
}) {
  const { kelas, mapel, setKelas, setMapel, kelasOptions, mapelOptions, skipInitialRestore = false } = params;

  // Restore pilihan terakhir atau auto-pilih jika opsi cuma 1
  useEffect(() => {
    if (skipInitialRestore) return;
    if (!kelas && kelasOptions.length > 0) {
      let saved = "";
      try {
        saved = sessionStorage.getItem(STORAGE_KELAS) || "";
      } catch {
        // ignore storage errors
      }
      if (saved && kelasOptions.some((k) => k.nama === saved)) {
        setKelas(saved);
      } else if (kelasOptions.length === 1) {
        setKelas(kelasOptions[0].nama);
      }
    }
  }, [kelas, kelasOptions, setKelas, skipInitialRestore]);

  useEffect(() => {
    if (skipInitialRestore) return;
    if (!mapel && mapelOptions.length > 0) {
      let saved = "";
      try {
        saved = sessionStorage.getItem(STORAGE_MAPEL) || "";
      } catch {
        // ignore storage errors
      }
      if (saved && mapelOptions.some((m) => m.nama === saved)) {
        setMapel(saved);
      } else if (mapelOptions.length === 1) {
        setMapel(mapelOptions[0].nama);
      }
    }
  }, [mapel, mapelOptions, setMapel, skipInitialRestore]);

  // Simpan setiap kali kelas atau mapel berubah
  useEffect(() => {
    if (!kelas) return;
    try {
      sessionStorage.setItem(STORAGE_KELAS, kelas);
    } catch {
      // ignore
    }
  }, [kelas]);

  useEffect(() => {
    if (!mapel) return;
    try {
      sessionStorage.setItem(STORAGE_MAPEL, mapel);
    } catch {
      // ignore
    }
  }, [mapel]);

  const handleKelasChange = useCallback(
    (v: string) => {
      setKelas(v);
      try {
        if (v) sessionStorage.setItem(STORAGE_KELAS, v);
        else sessionStorage.removeItem(STORAGE_KELAS);
      } catch {
        // ignore
      }
    },
    [setKelas]
  );

  const handleMapelChange = useCallback(
    (v: string) => {
      setMapel(v);
      try {
        if (v) sessionStorage.setItem(STORAGE_MAPEL, v);
        else sessionStorage.removeItem(STORAGE_MAPEL);
      } catch {
        // ignore
      }
    },
    [setMapel]
  );

  return { handleKelasChange, handleMapelChange };
}
