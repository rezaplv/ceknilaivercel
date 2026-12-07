import { createContext, useContext, useState, useEffect, type ReactNode } from "react";
import { fetchSettings } from "@/lib/api";
import { normalizeImageUrl } from "@/lib/utils";

interface AppSettings {
  semester: string;
  tahunAjaran: string;
  appName: string;
  subDesc: string;
  logoUrl: string;
  bgLoginUrl: string;
  copyrightText: string;
  copyrightEnabled: boolean;
  loaded: boolean;
  setSemester: (v: string) => void;
  setTahunAjaran: (v: string) => void;
  setAppName: (v: string) => void;
  setSubDesc: (v: string) => void;
  setLogoUrl: (v: string) => void;
  setBgLoginUrl: (v: string) => void;
  setCopyrightText: (v: string) => void;
  setCopyrightEnabled: (v: boolean) => void;
  reload: () => Promise<void>;
}

const AppSettingsContext = createContext<AppSettings | null>(null);

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const [semester, setSemester] = useState("Genap");
  const [tahunAjaran, setTahunAjaran] = useState("2025/2026");
  const [appName, setAppName] = useState("Sistem Nilai");
  const [subDesc, setSubDesc] = useState("Manajemen Penilaian Sekolah");
  const [logoUrl, setLogoUrl] = useState("");
  const [bgLoginUrl, setBgLoginUrl] = useState("");
  const [copyrightText, setCopyrightText] = useState("Palevi Official");
  const [copyrightEnabled, setCopyrightEnabled] = useState(true);
  const [loaded, setLoaded] = useState(false);

  const loadSettings = async () => {
    const s = await fetchSettings();
    if (s.semester) setSemester(s.semester);
    if (s.tahun_ajaran) setTahunAjaran(s.tahun_ajaran);
    if (s.app_name) setAppName(s.app_name);
    if (s.sub_desc) setSubDesc(s.sub_desc);
    if (s.logo_url !== undefined) setLogoUrl(normalizeImageUrl(s.logo_url));
    if (s.bg_login_url !== undefined) setBgLoginUrl(normalizeImageUrl(s.bg_login_url));
    if (s.copyright_text !== undefined) setCopyrightText(s.copyright_text || "Palevi Official");
    if (s.copyright_enabled !== undefined) setCopyrightEnabled(s.copyright_enabled !== "false");
    setLoaded(true);
  };

  useEffect(() => {
    loadSettings();
  }, []);

  // Sinkronkan favicon dengan logo aplikasi (re-render ke canvas transparan agar tajam & bebas kotak hitam/putih)
  useEffect(() => {
    if (!logoUrl) return;
    const head = document.head;

    const setFavicon = (href: string, sizes?: string, rel: string = "icon") => {
      const link = document.createElement("link");
      link.rel = rel;
      link.type = "image/png";
      if (sizes) link.setAttribute("sizes", sizes);
      link.href = href;
      head.appendChild(link);
    };

    // Hapus latar kotak hitam/putih solid dari tepi luar gambar jika file logo belum transparan
    const prepareCleanSource = (img: HTMLImageElement): HTMLCanvasElement => {
      const maxDim = 256;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const srcCanvas = document.createElement("canvas");
      srcCanvas.width = w;
      srcCanvas.height = h;
      const sctx = srcCanvas.getContext("2d", { willReadFrequently: true });
      if (!sctx) return srcCanvas;

      sctx.clearRect(0, 0, w, h);
      sctx.drawImage(img, 0, 0, w, h);

      try {
        const imageData = sctx.getImageData(0, 0, w, h);
        const d = imageData.data;
        const cornerCoords = [
          0,
          (w - 1) * 4,
          (h - 1) * w * 4,
          ((h - 1) * w + (w - 1)) * 4,
        ];

        // Jika sudut sudah transparan, biarkan alpha asli apa adanya
        const allTransparent = cornerCoords.every((idx) => d[idx + 3] < 20);
        if (allTransparent) return srcCanvas;

        const r0 = d[0], g0 = d[1], b0 = d[2], a0 = d[3];
        const isDarkBox = a0 > 235 && r0 < 25 && g0 < 25 && b0 < 25;
        const isLightBox = a0 > 235 && r0 > 235 && g0 > 235 && b0 > 235;
        const cornersMatch = cornerCoords.every((idx) =>
          d[idx + 3] > 235 &&
          Math.abs(d[idx] - r0) <= 20 &&
          Math.abs(d[idx + 1] - g0) <= 20 &&
          Math.abs(d[idx + 2] - b0) <= 20
        );

        if ((isDarkBox || isLightBox) && cornersMatch) {
          const visited = new Uint8Array(w * h);
          const queue = new Int32Array(w * h);
          let qHead = 0;
          let qTail = 0;
          const tol = 32;

          const matchesBg = (pIdx: number) => {
            const i = pIdx * 4;
            return (
              d[i + 3] > 0 &&
              Math.abs(d[i] - r0) <= tol &&
              Math.abs(d[i + 1] - g0) <= tol &&
              Math.abs(d[i + 2] - b0) <= tol
            );
          };

          const enqueue = (x: number, y: number) => {
            const p = y * w + x;
            if (!visited[p] && matchesBg(p)) {
              visited[p] = 1;
              queue[qTail++] = p;
            }
          };

          for (let x = 0; x < w; x++) {
            enqueue(x, 0);
            enqueue(x, h - 1);
          }
          for (let y = 0; y < h; y++) {
            enqueue(0, y);
            enqueue(w - 1, y);
          }

          while (qHead < qTail) {
            const p = queue[qHead++];
            d[p * 4 + 3] = 0; // Jadikan piksel latar luar transparan penuh
            const x = p % w;
            const y = (p - x) / w;
            if (x > 0) enqueue(x - 1, y);
            if (x + 1 < w) enqueue(x + 1, y);
            if (y > 0) enqueue(x, y - 1);
            if (y + 1 < h) enqueue(x, y + 1);
          }

          sctx.putImageData(imageData, 0, 0);
        }
      } catch {
        // Abaikan jika canvas tainted
      }

      return srcCanvas;
    };

    const renderToCanvas = (source: CanvasImageSource, srcW: number, srcH: number, size: number): string => {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) return logoUrl;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.clearRect(0, 0, size, size);
      const pad = Math.max(1, Math.round(size * 0.03));
      const target = size - pad * 2;
      const ratio = Math.min(target / srcW, target / srcH);
      const w = srcW * ratio;
      const h = srcH * ratio;
      ctx.drawImage(source, (size - w) / 2, (size - h) / 2, w, h);
      return canvas.toDataURL("image/png");
    };

    // Gunakan URL ukuran khusus favicon agar tidak bentrok dengan cache <img> non-CORS di Chrome
    const getCorsSafeLogoUrl = (url: string): string => {
      if (url.includes("lh3.googleusercontent.com/d/")) {
        return url.replace(/=[wsh]\d+$/, "=w256");
      }
      if (url.startsWith("data:") || url.startsWith("blob:")) return url;
      const sep = url.includes("?") ? "&" : "?";
      return `${url}${sep}fav=1`;
    };

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      head
        .querySelectorAll("link[rel~='icon'], link[rel='shortcut icon'], link[rel='apple-touch-icon']")
        .forEach((el) => el.parentNode?.removeChild(el));
      try {
        const cleanSource = prepareCleanSource(img);
        const icon32 = renderToCanvas(cleanSource, cleanSource.width, cleanSource.height, 32);
        const icon64 = renderToCanvas(cleanSource, cleanSource.width, cleanSource.height, 64);
        const icon192 = renderToCanvas(cleanSource, cleanSource.width, cleanSource.height, 192);
        setFavicon(icon32, "32x32", "icon");
        setFavicon(icon32, undefined, "shortcut icon");
        setFavicon(icon64, "64x64", "icon");
        setFavicon(icon192, "192x192", "icon");
        const apple = document.createElement("link");
        apple.rel = "apple-touch-icon";
        apple.href = renderToCanvas(cleanSource, cleanSource.width, cleanSource.height, 180);
        head.appendChild(apple);
      } catch {
        setFavicon(logoUrl, undefined, "icon");
        setFavicon(logoUrl, undefined, "shortcut icon");
      }
    };
    img.onerror = () => {
      // Jika CORS gagal, tetap gunakan logoUrl langsung tanpa merusak fallback transparan
      head
        .querySelectorAll("link[rel~='icon'], link[rel='shortcut icon']")
        .forEach((el) => el.parentNode?.removeChild(el));
      setFavicon(logoUrl, undefined, "icon");
      setFavicon(logoUrl, undefined, "shortcut icon");
    };
    img.src = getCorsSafeLogoUrl(logoUrl);
  }, [logoUrl]);

  return (
    <AppSettingsContext.Provider value={{
      semester, tahunAjaran, appName, subDesc, logoUrl, bgLoginUrl, copyrightText, copyrightEnabled, loaded,
      setSemester, setTahunAjaran, setAppName, setSubDesc, setLogoUrl, setBgLoginUrl, setCopyrightText, setCopyrightEnabled,
      reload: loadSettings,
    }}>
      {children}
    </AppSettingsContext.Provider>
  );
}

export function useAppSettings() {
  const ctx = useContext(AppSettingsContext);
  if (!ctx) throw new Error("useAppSettings must be used within AppSettingsProvider");
  return ctx;
}
