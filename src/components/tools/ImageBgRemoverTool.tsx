import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Eraser,
  UploadCloud,
  Download,
  Sparkles,
  RefreshCw,
  ShieldCheck,
  Zap,
  Layers,
  Palette,
  CheckCircle2,
  Sliders,
  Image as ImageIcon,
} from 'lucide-react';

/* ------------------------------------------------------------------ */
/*  Types & constants                                                  */
/* ------------------------------------------------------------------ */

type BgMode = 'transparent' | 'white' | 'black' | 'custom';
type Quality = 'fast' | 'balanced' | 'best';
type ExportFormat = 'png' | 'jpg' | 'webp';
type Status = 'idle' | 'working' | 'done';

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB upload limit
const MAX_SIDE = 4096; // larger photos are scaled down to protect browser memory

const MODEL_BY_QUALITY: Record<Quality, 'isnet_quint8' | 'isnet_fp16' | 'isnet'> = {
  fast: 'isnet_quint8',
  balanced: 'isnet_fp16',
  best: 'isnet',
};

const QUALITY_OPTIONS: { id: Quality; label: string; hint: string }[] = [
  { id: 'fast', label: 'Fast', hint: 'Smallest download' },
  { id: 'balanced', label: 'Balanced', hint: 'Recommended' },
  { id: 'best', label: 'Best', hint: 'Finest hair detail' },
];

const MIME_BY_FORMAT: Record<ExportFormat, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

const CHECKERBOARD = 'repeating-conic-gradient(#1e1e38 0% 25%, #141428 0% 50%) 50% / 20px 20px';

/* ------------------------------------------------------------------ */
/*  Image helpers (all run in the browser)                             */
/* ------------------------------------------------------------------ */

const canvasToBlob = (canvas: HTMLCanvasElement, type = 'image/png', quality?: number) =>
  new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the image.'))),
      type,
      quality
    );
  });

const makeCanvas = (w: number, h: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
};

const loadImage = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This image could not be opened. Try a JPG, PNG or WebP file.'));
    img.src = url;
  });

const blobToImage = async (blob: Blob) => {
  const url = URL.createObjectURL(blob);
  try {
    return await loadImage(url);
  } finally {
    URL.revokeObjectURL(url);
  }
};

/** Re-encodes the upload as a clean PNG (fixes EXIF rotation, odd formats) and caps the size. */
async function prepareSource(file: File): Promise<Blob> {
  const img = await blobToImage(file);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) throw new Error('This image appears to be empty.');
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const canvas = makeCanvas(cw, ch);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser could not create a drawing surface.');
  ctx.drawImage(img, 0, 0, cw, ch);
  return canvasToBlob(canvas, 'image/png');
}

/**
 * Real AI cutout. Uses the ISNet segmentation model through ONNX in the browser.
 * The model files (about 40 to 80 MB depending on quality) download once and are cached by the browser.
 */
async function runAi(
  source: Blob,
  quality: Quality,
  onProgress: (pct: number | null, label: string) => void
): Promise<Blob> {
  const { removeBackground } = await import('@imgly/background-removal');

  const downloads = new Map<string, { cur: number; total: number }>();
  const progress = (key: string, current: number, total: number) => {
    if (key.startsWith('fetch')) {
      downloads.set(key, { cur: current, total });
      let cur = 0;
      let all = 0;
      downloads.forEach((v) => {
        cur += v.cur;
        all += v.total;
      });
      const pct = all > 0 ? Math.min(100, Math.round((cur / all) * 100)) : null;
      onProgress(
        pct,
        pct !== null && pct < 100 ? `Downloading AI model (first time only) ${pct}%` : 'Removing background'
      );
    } else {
      onProgress(null, 'Removing background');
    }
  };

  const base = {
    model: MODEL_BY_QUALITY[quality],
    progress,
    output: { format: 'image/png' as const },
  };

  // Try the graphics card first, then fall back to the processor.
  if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
    try {
      return await removeBackground(source, { ...base, device: 'gpu' });
    } catch (err) {
      console.warn('GPU mode failed, retrying on CPU', err);
    }
  }
  return removeBackground(source, { ...base, device: 'cpu' });
}

/** Offline fallback: floods in from the photo edges and removes only the connected backdrop colour. */
async function basicRemove(source: Blob): Promise<Blob> {
  const img = await blobToImage(source);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Your browser could not create a drawing surface.');
  ctx.drawImage(img, 0, 0);
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Backdrop colour = median colour along the border
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const sample = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    rs.push(d[i]);
    gs.push(d[i + 1]);
    bs.push(d[i + 2]);
  };
  const stepX = Math.max(1, Math.floor(w / 200));
  const stepY = Math.max(1, Math.floor(h / 200));
  for (let x = 0; x < w; x += stepX) {
    sample(x, 0);
    sample(x, h - 1);
  }
  for (let y = 0; y < h; y += stepY) {
    sample(0, y);
    sample(w - 1, y);
  }
  const median = (arr: number[]) => arr.sort((a, b) => a - b)[arr.length >> 1];
  const br = median(rs);
  const bg = median(gs);
  const bb = median(bs);

  const TOL = 42;
  const SOFT = 22;
  const dist = (p: number) => {
    const i = p * 4;
    return Math.hypot(d[i] - br, d[i + 1] - bg, d[i + 2] - bb);
  };

  const visited = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let sp = 0;
  const seed = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const p = y * w + x;
    if (visited[p] || dist(p) >= TOL + SOFT) return;
    visited[p] = 1;
    stack[sp++] = p;
  };

  for (let x = 0; x < w; x++) {
    seed(x, 0);
    seed(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    seed(0, y);
    seed(w - 1, y);
  }

  while (sp > 0) {
    const p = stack[--sp];
    const dd = dist(p);
    const i = p * 4;
    if (dd < TOL) {
      d[i + 3] = 0;
      const x = p % w;
      const y = (p - x) / w;
      seed(x + 1, y);
      seed(x - 1, y);
      seed(x, y + 1);
      seed(x, y - 1);
    } else {
      d[i + 3] = Math.round(d[i + 3] * ((dd - TOL) / SOFT)); // soft edge pixel, does not spread
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvasToBlob(canvas, 'image/png');
}

/**
 * Edge refinement. Keeps the colours of the original photo and reshapes only the transparency,
 * so smoothing, growing and shrinking never leave dark fringes.
 */
async function composeCutout(source: Blob, cutout: Blob, smooth: number, shift: number): Promise<Blob> {
  if (smooth === 0 && shift === 0) return cutout;

  const [srcImg, cutImg] = await Promise.all([blobToImage(source), blobToImage(cutout)]);
  const w = cutImg.naturalWidth;
  const h = cutImg.naturalHeight;

  const base = makeCanvas(w, h);
  const bctx = base.getContext('2d', { willReadFrequently: true });
  const cutCanvas = makeCanvas(w, h);
  const cctx = cutCanvas.getContext('2d', { willReadFrequently: true });
  if (!bctx || !cctx) throw new Error('Canvas unavailable');

  bctx.drawImage(srcImg, 0, 0, w, h);
  cctx.drawImage(cutImg, 0, 0);
  const rgb = bctx.getImageData(0, 0, w, h);
  const cut = cctx.getImageData(0, 0, w, h).data;

  // Alpha channel drawn as a grey image so it can be blurred
  const alphaCanvas = makeCanvas(w, h);
  const actx = alphaCanvas.getContext('2d');
  if (!actx) throw new Error('Canvas unavailable');
  const alphaImg = actx.createImageData(w, h);
  for (let p = 0; p < w * h; p++) {
    const v = cut[p * 4 + 3];
    alphaImg.data[p * 4] = v;
    alphaImg.data[p * 4 + 1] = v;
    alphaImg.data[p * 4 + 2] = v;
    alphaImg.data[p * 4 + 3] = 255;
  }
  actx.putImageData(alphaImg, 0, 0);

  let alphaData: Uint8ClampedArray = alphaImg.data;
  const blurPx = Math.max(smooth, shift !== 0 ? 1.5 : 0);
  const probe = makeCanvas(1, 1).getContext('2d');
  if (blurPx > 0 && probe && 'filter' in probe) {
    // Pad with replicated edge pixels so subjects touching the photo border do not fade out
    const pad = Math.ceil(blurPx * 3);
    const padded = makeCanvas(w + pad * 2, h + pad * 2);
    const pctx = padded.getContext('2d');
    const blurred = makeCanvas(w + pad * 2, h + pad * 2);
    const blctx = blurred.getContext('2d', { willReadFrequently: true });
    if (pctx && blctx) {
      pctx.drawImage(alphaCanvas, pad, pad);
      pctx.drawImage(alphaCanvas, 0, 0, 1, h, 0, pad, pad, h);
      pctx.drawImage(alphaCanvas, w - 1, 0, 1, h, pad + w, pad, pad, h);
      pctx.drawImage(alphaCanvas, 0, 0, w, 1, pad, 0, w, pad);
      pctx.drawImage(alphaCanvas, 0, h - 1, w, 1, pad, pad + h, w, pad);
      pctx.drawImage(alphaCanvas, 0, 0, 1, 1, 0, 0, pad, pad);
      pctx.drawImage(alphaCanvas, w - 1, 0, 1, 1, pad + w, 0, pad, pad);
      pctx.drawImage(alphaCanvas, 0, h - 1, 1, 1, 0, pad + h, pad, pad);
      pctx.drawImage(alphaCanvas, w - 1, h - 1, 1, 1, pad + w, pad + h, pad, pad);
      blctx.filter = `blur(${blurPx}px)`;
      blctx.drawImage(padded, 0, 0);
      alphaData = blctx.getImageData(pad, pad, w, h).data;
    }
  }

  const mid = 0.5 - shift / 100; // positive shift grows the subject, negative shrinks it
  const half = Math.min(0.5, 0.12 + smooth * 0.08);
  const lo = mid - half;
  const range = half * 2;
  const out = rgb.data;
  for (let p = 0; p < w * h; p++) {
    const a = alphaData[p * 4] / 255;
    let t = (a - lo) / range;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    out[p * 4 + 3] = Math.round(t * t * (3 - 2 * t) * 255);
  }
  bctx.putImageData(rgb, 0, 0);
  return canvasToBlob(base, 'image/png');
}

/** Builds the final download: background fill, optional trim, chosen format. */
async function exportImage(
  cutout: Blob,
  opts: { bg: BgMode; color: string; format: ExportFormat; trim: boolean }
): Promise<Blob> {
  const img = await blobToImage(cutout);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  let sx = 0;
  let sy = 0;
  let sw = w;
  let sh = h;

  if (opts.trim) {
    const scan = makeCanvas(w, h);
    const sctx = scan.getContext('2d', { willReadFrequently: true });
    if (sctx) {
      sctx.drawImage(img, 0, 0);
      const data = sctx.getImageData(0, 0, w, h).data;
      let minX = w;
      let minY = h;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (data[(y * w + x) * 4 + 3] > 10) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX >= minX && maxY >= minY) {
        sx = minX;
        sy = minY;
        sw = maxX - minX + 1;
        sh = maxY - minY + 1;
      }
    }
  }

  const canvas = makeCanvas(sw, sh);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  // JPG cannot hold transparency, so it always gets a solid fill
  if (opts.bg !== 'transparent' || opts.format === 'jpg') {
    ctx.fillStyle =
      opts.bg === 'black' ? '#000000' : opts.bg === 'custom' ? opts.color : '#ffffff';
    ctx.fillRect(0, 0, sw, sh);
  }
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return canvasToBlob(canvas, MIME_BY_FORMAT[opts.format], 0.95);
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export default function ImageBgRemoverTool() {
  const [file, setFile] = useState<File | null>(null);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [sourceBlob, setSourceBlob] = useState<Blob | null>(null);
  const [rawCutout, setRawCutout] = useState<Blob | null>(null);
  const [refinedBlob, setRefinedBlob] = useState<Blob | null>(null);
  const [refinedUrl, setRefinedUrl] = useState<string | null>(null);

  const [status, setStatus] = useState<Status>('idle');
  const [progress, setProgress] = useState<{ pct: number | null; label: string }>({
    pct: null,
    label: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [bgMode, setBgMode] = useState<BgMode>('transparent');
  const [customColor, setCustomColor] = useState<string>('#6366f1');
  const [quality, setQuality] = useState<Quality>('balanced');
  const [processedQuality, setProcessedQuality] = useState<Quality | null>(null);
  const [smooth, setSmooth] = useState(1);
  const [shift, setShift] = useState(0);
  const [trim, setTrim] = useState(false);
  const [format, setFormat] = useState<ExportFormat>('png');
  const [view, setView] = useState<'result' | 'compare'>('result');
  const [split, setSplit] = useState(50);

  const inputRef = useRef<HTMLInputElement>(null);
  const runIdRef = useRef(0);

  const done = status === 'done' && !!refinedUrl;

  /* ---------- object URL lifecycle ---------- */

  useEffect(() => {
    if (!file) {
      setOriginalUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setOriginalUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!refinedBlob) {
      setRefinedUrl(null);
      return;
    }
    const url = URL.createObjectURL(refinedBlob);
    setRefinedUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [refinedBlob]);

  /* ---------- live edge refinement ---------- */

  useEffect(() => {
    if (!rawCutout || !sourceBlob) return;
    let cancelled = false;
    const timer = setTimeout(
      async () => {
        try {
          const blob = await composeCutout(sourceBlob, rawCutout, smooth, shift);
          if (!cancelled) setRefinedBlob(blob);
        } catch (err) {
          console.error('Edge refinement failed', err);
          if (!cancelled) setRefinedBlob(rawCutout);
        }
      },
      smooth === 0 && shift === 0 ? 0 : 120
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [rawCutout, sourceBlob, smooth, shift]);

  /* ---------- removal pipeline ---------- */

  const runRemoval = useCallback(async (f: File, q: Quality) => {
    const runId = ++runIdRef.current;
    setStatus('working');
    setError(null);
    setNotice(null);
    setRawCutout(null);
    setRefinedBlob(null);
    setView('result');
    setProgress({ pct: null, label: 'Preparing image' });

    try {
      const source = await prepareSource(f);
      if (runIdRef.current !== runId) return;
      setSourceBlob(source);

      let cutout: Blob;
      try {
        cutout = await runAi(source, q, (pct, label) => {
          if (runIdRef.current === runId) setProgress({ pct, label });
        });
      } catch (aiErr) {
        console.error('AI removal failed, switching to basic mode', aiErr);
        if (runIdRef.current !== runId) return;
        setProgress({ pct: null, label: 'Switching to basic mode' });
        cutout = await basicRemove(source);
        setNotice(
          'The AI model could not load (check your internet connection), so basic mode was used. It works best on plain backgrounds. Press Re-run to try the AI model again.'
        );
      }
      if (runIdRef.current !== runId) return;

      setRawCutout(cutout);
      setProcessedQuality(q);
      setStatus('done');
    } catch (err) {
      if (runIdRef.current !== runId) return;
      console.error('Background removal failed', err);
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try another image.');
      setStatus('idle');
    }
  }, []);

  /* ---------- file handling ---------- */

  const handleFile = useCallback(
    (selected: File | null) => {
      if (!selected) return;
      if (!selected.type.startsWith('image/')) {
        setError('Please choose an image file (JPG, PNG or WebP).');
        return;
      }
      if (selected.size > MAX_BYTES) {
        setError('This image is larger than 15 MB. Please choose a smaller one.');
        return;
      }
      setFile(selected);
      void runRemoval(selected, quality);
    },
    [quality, runRemoval]
  );

  const onDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragging(false);
      handleFile(e.dataTransfer.files?.[0] ?? null);
    },
    [handleFile]
  );

  const onSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      handleFile(e.target.files?.[0] ?? null);
      e.target.value = '';
    },
    [handleFile]
  );

  // Paste an image with Ctrl+V / Cmd+V
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const pasted = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/'));
      if (pasted) handleFile(pasted);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleFile]);

  const clearFile = () => {
    runIdRef.current++; // cancels any run still in progress
    setFile(null);
    setSourceBlob(null);
    setRawCutout(null);
    setRefinedBlob(null);
    setStatus('idle');
    setError(null);
    setNotice(null);
    setProcessedQuality(null);
    setView('result');
    if (inputRef.current) inputRef.current.value = '';
  };

  /* ---------- download ---------- */

  const handleDownload = async () => {
    if (!refinedBlob || exporting) return;
    setExporting(true);
    try {
      const blob = await exportImage(refinedBlob, { bg: bgMode, color: customColor, format, trim });
      const url = URL.createObjectURL(blob);
      const stem = file?.name?.replace(/\.[^/.]+$/, '') || 'image';
      const a = document.createElement('a');
      a.href = url;
      a.download = `removed-bg-${stem}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      console.error('Export failed', err);
      setError('The download file could not be created. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  /* ---------- derived styles ---------- */

  const previewBackground: React.CSSProperties =
    bgMode === 'transparent'
      ? { background: CHECKERBOARD }
      : { backgroundColor: bgMode === 'white' ? '#ffffff' : bgMode === 'black' ? '#000000' : customColor };

  const needsRerun = done && processedQuality !== null && processedQuality !== quality;
  const working = status === 'working';

  /* ---------- UI ---------- */

  return (
    <div className="min-h-screen bg-[#0b0b14] text-slate-100 selection:bg-indigo-500/30">
      <main className="max-w-5xl mx-auto px-6 py-10 md:py-14">
        {/* Header */}
        <header className="mb-10 md:mb-12">
          <div className="inline-flex items-center gap-2 rounded-full bg-indigo-950/60 border border-indigo-800/50 px-3 py-1 text-xs font-semibold text-indigo-300 mb-5 shadow-inner">
            <Sparkles size={12} /> AI Powered
          </div>
          <h1 className="text-4xl md:text-6xl font-extrabold tracking-tight leading-[1.1] mb-4">
            <span className="bg-gradient-to-r from-indigo-400 via-purple-400 to-pink-400 bg-clip-text text-transparent">
              AI Background Remover
            </span>
          </h1>
          <p className="text-lg md:text-xl text-slate-300 max-w-2xl leading-relaxed">
            Erase backgrounds from portraits, products, and graphics in one click. A real segmentation model runs inside
            your browser, so your photo never leaves your device.
          </p>
        </header>

        {/* Main Work Area Card */}
        <section className="rounded-3xl bg-[#12122b]/80 border border-indigo-500/10 backdrop-blur shadow-2xl shadow-black/40 p-4 md:p-6">
          {/* Error / notice */}
          {error && (
            <div
              role="alert"
              className="mb-4 rounded-2xl border border-red-500/30 bg-red-950/40 px-4 py-3 text-sm text-red-200"
            >
              {error}
            </div>
          )}
          {notice && !error && (
            <div className="mb-4 rounded-2xl border border-amber-500/30 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
              {notice}
            </div>
          )}

          {/* UPLOAD ZONE / PREVIEW */}
          <div
            onClick={() => !originalUrl && inputRef.current?.click()}
            onDrop={onDrop}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            className={`relative rounded-[20px] border-2 border-dashed transition-all overflow-hidden ${
              originalUrl
                ? 'border-indigo-500/30 bg-[#0f0f1a]'
                : `bg-[#0f0f1a]/60 hover:border-indigo-400/70 hover:bg-[#11114d]/30 cursor-pointer group ${
                    dragging ? 'border-indigo-400 bg-[#11114d]/40' : 'border-indigo-400/30'
                  }`
            }`}
          >
            <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={onSelect} />

            {!originalUrl ? (
              /* EMPTY STATE */
              <div className="p-10 sm:p-16 text-center">
                <div className="w-16 h-16 mx-auto rounded-2xl bg-indigo-950/60 border border-indigo-800/60 text-indigo-400 flex items-center justify-center mb-5 shadow-lg shadow-indigo-900/20 group-hover:scale-110 group-hover:shadow-indigo-500/20 transition-transform">
                  <UploadCloud size={32} strokeWidth={1.5} />
                </div>
                <h3 className="text-xl md:text-2xl font-bold text-white mb-2">
                  Click to upload or Drag &amp; drop image
                </h3>
                <p className="text-sm md:text-base text-slate-400 max-w-md mx-auto">
                  Supports JPG, PNG, WebP up to 15MB. You can also paste an image with Ctrl+V.
                </p>
                <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-slate-500">
                  <ImageIcon size={12} /> The first image downloads the AI model once. After that it is instant to start.
                </p>
              </div>
            ) : (
              /* ACTIVE STATE */
              <div className="p-6 sm:p-8 flex flex-col items-center justify-center relative min-h-[360px] bg-[radial-gradient(#1e1b4b_1px,transparent_1px)] [background-size:16px_16px]">
                {done && view === 'compare' ? (
                  /* Before / after slider */
                  <div className="relative inline-block max-w-full rounded-2xl overflow-hidden border border-indigo-500/20 shadow-2xl select-none">
                    <img
                      src={originalUrl}
                      alt="Original"
                      draggable={false}
                      className="block max-h-[360px] w-auto max-w-full"
                    />
                    <div
                      className="absolute inset-0"
                      style={{ ...previewBackground, clipPath: `inset(0 0 0 ${split}%)` }}
                    >
                      <img
                        src={refinedUrl!}
                        alt="Background removed"
                        draggable={false}
                        className="w-full h-full"
                      />
                    </div>
                    <div
                      className="absolute top-0 bottom-0 w-0.5 bg-white/90 shadow pointer-events-none"
                      style={{ left: `${split}%` }}
                    >
                      <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 left-0 h-8 w-8 rounded-full bg-white text-slate-900 text-xs font-extrabold flex items-center justify-center shadow-lg">
                        ⇆
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={split}
                      onChange={(e) => setSplit(Number(e.target.value))}
                      aria-label="Compare original and result"
                      className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize"
                    />
                    <span className="absolute left-3 top-3 rounded-lg bg-black/60 px-2 py-1 text-[11px] font-bold">
                      Original
                    </span>
                    <span className="absolute right-3 top-3 rounded-lg bg-black/60 px-2 py-1 text-[11px] font-bold">
                      Result
                    </span>
                  </div>
                ) : (
                  <div className="relative max-w-full rounded-2xl overflow-hidden border border-indigo-500/20 shadow-2xl">
                    <div
                      className="flex items-center justify-center"
                      style={done ? previewBackground : { background: '#0b0b14' }}
                    >
                      <img
                        src={done ? refinedUrl! : originalUrl}
                        alt={done ? 'Background removed' : 'Uploaded preview'}
                        className={`max-h-[360px] w-auto max-w-full object-contain transition-opacity duration-300 ${
                          working ? 'opacity-40' : 'opacity-100'
                        }`}
                      />
                    </div>

                    {working && (
                      <div
                        className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center"
                        role="status"
                        aria-live="polite"
                      >
                        <RefreshCw size={26} className="animate-spin text-indigo-300" />
                        <p className="text-sm font-bold text-white drop-shadow">{progress.label}</p>
                        <div className="h-1.5 w-56 max-w-full overflow-hidden rounded-full bg-white/15">
                          <div
                            className={`h-full rounded-full bg-gradient-to-r from-indigo-400 to-pink-400 transition-all duration-300 ${
                              progress.pct === null ? 'w-2/5 animate-pulse' : ''
                            }`}
                            style={progress.pct !== null ? { width: `${progress.pct}%` } : undefined}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      clearFile();
                    }}
                    className="bg-[#0b0b14]/90 hover:bg-[#16162e] text-xs font-bold text-slate-300 hover:text-white px-4 py-2 rounded-xl shadow-lg border border-indigo-500/30 backdrop-blur transition flex items-center gap-1.5"
                  >
                    <RefreshCw size={13} /> Upload Another Image
                  </button>

                  {done && (
                    <>
                      <span className="text-xs font-semibold text-emerald-400 bg-emerald-950/60 border border-emerald-800/40 px-3 py-1.5 rounded-xl flex items-center gap-1">
                        <CheckCircle2 size={13} /> Background Removed
                      </span>
                      <div className="inline-flex rounded-xl border border-indigo-500/30 overflow-hidden text-xs font-bold">
                        {(['result', 'compare'] as const).map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => setView(v)}
                            className={`px-3 py-2 transition ${
                              view === v ? 'bg-indigo-600 text-white' : 'bg-[#0b0b14]/90 text-slate-300 hover:text-white'
                            }`}
                          >
                            {v === 'result' ? 'Result' : 'Compare'}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Options */}
          <div className="mt-6 grid md:grid-cols-3 gap-4">
            {/* Background Style Switcher */}
            <div className="rounded-2xl bg-[#0f0f1a] border border-indigo-500/10 p-5">
              <label className="text-[11px] uppercase tracking-widest text-indigo-300 font-extrabold mb-3 flex items-center gap-1.5">
                <Palette size={13} /> Background Replacement
              </label>
              <div className="grid grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => setBgMode('transparent')}
                  title="Transparent"
                  className={`h-10 rounded-xl text-xs font-bold border transition flex items-center justify-center ${
                    bgMode === 'transparent'
                      ? 'border-indigo-400 ring-2 ring-indigo-500/30 text-white'
                      : 'border-white/10 text-slate-400 hover:border-white/30'
                  }`}
                  style={{
                    backgroundImage: 'repeating-conic-gradient(#312e81 0% 25%, #1e1b4b 0% 50%) 50% / 12px 12px',
                  }}
                >
                  PNG
                </button>
                <button
                  type="button"
                  onClick={() => setBgMode('white')}
                  title="Solid White"
                  className={`h-10 rounded-xl text-xs font-bold bg-white text-slate-900 border transition ${
                    bgMode === 'white' ? 'ring-2 ring-indigo-500 border-indigo-500' : 'border-transparent'
                  }`}
                >
                  White
                </button>
                <button
                  type="button"
                  onClick={() => setBgMode('black')}
                  title="Solid Black"
                  className={`h-10 rounded-xl text-xs font-bold bg-black text-white border transition ${
                    bgMode === 'black' ? 'ring-2 ring-indigo-500 border-indigo-500' : 'border-white/20'
                  }`}
                >
                  Black
                </button>
                <label
                  title="Custom Color"
                  className={`h-10 rounded-xl border flex items-center justify-center cursor-pointer transition relative overflow-hidden ${
                    bgMode === 'custom' ? 'ring-2 ring-indigo-500 border-indigo-500' : 'border-white/10'
                  }`}
                  style={{ backgroundColor: customColor }}
                >
                  <input
                    type="color"
                    value={customColor}
                    onChange={(e) => {
                      setCustomColor(e.target.value);
                      setBgMode('custom');
                    }}
                    className="opacity-0 absolute inset-0 cursor-pointer w-full h-full text-black"
                  />
                  <Sliders size={14} className="text-white drop-shadow" />
                </label>
              </div>
              <p className="mt-3 text-[11px] text-slate-500 leading-relaxed">
                Changes apply instantly to the preview and to your download.
              </p>
            </div>

            {/* AI quality */}
            <div className="rounded-2xl bg-[#0f0f1a] border border-indigo-500/10 p-5">
              <label className="text-[11px] uppercase tracking-widest text-indigo-300 font-extrabold mb-3 flex items-center gap-1.5">
                <Zap size={13} /> AI Quality
              </label>
              <div className="grid grid-cols-3 gap-2">
                {QUALITY_OPTIONS.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setQuality(q.id)}
                    disabled={working}
                    className={`rounded-xl border px-2 py-2 text-center transition disabled:opacity-50 ${
                      quality === q.id
                        ? 'border-indigo-400 ring-2 ring-indigo-500/30 bg-indigo-950/50 text-white'
                        : 'border-white/10 text-slate-400 hover:border-white/30'
                    }`}
                  >
                    <span className="block text-xs font-bold">{q.label}</span>
                    <span className="block text-[10px] text-slate-500 mt-0.5 leading-tight">{q.hint}</span>
                  </button>
                ))}
              </div>
              <p className="mt-3 text-[11px] text-slate-500 leading-relaxed">
                {needsRerun
                  ? 'Quality changed. Press Re-run to process this image again.'
                  : 'Higher quality downloads a larger model once and keeps finer detail.'}
              </p>
            </div>

            {/* Edge refinement */}
            <div className={`rounded-2xl bg-[#0f0f1a] border border-indigo-500/10 p-5 ${done ? '' : 'opacity-60'}`}>
              <label className="text-[11px] uppercase tracking-widest text-indigo-300 font-extrabold mb-3 flex items-center gap-1.5">
                <Layers size={13} /> Edge Refinement
              </label>
              <div className="space-y-3">
                <div>
                  <div className="flex justify-between text-xs text-slate-400 mb-1">
                    <span>Smooth edges</span>
                    <span className="tabular-nums">{smooth}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={6}
                    step={1}
                    value={smooth}
                    disabled={!done}
                    onChange={(e) => setSmooth(Number(e.target.value))}
                    className="w-full accent-indigo-500"
                    aria-label="Smooth edges"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-xs text-slate-400 mb-1">
                    <span>Shrink / grow</span>
                    <span className="tabular-nums">{shift > 0 ? `+${shift}` : shift}</span>
                  </div>
                  <input
                    type="range"
                    min={-30}
                    max={30}
                    step={1}
                    value={shift}
                    disabled={!done}
                    onChange={(e) => setShift(Number(e.target.value))}
                    className="w-full accent-indigo-500"
                    aria-label="Shrink or grow the cutout"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={trim}
                    disabled={!done}
                    onChange={(e) => setTrim(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  Trim empty space around the subject
                </label>
              </div>
            </div>

            {/* Action Bar */}
            <div className="md:col-span-3 rounded-2xl bg-[#0f0f1a] border border-indigo-500/10 p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="font-bold text-white mb-0.5 truncate">{file ? file.name : 'No image loaded'}</p>
                <p className="text-xs text-slate-400">
                  {file
                    ? `${(file.size / (1024 * 1024)).toFixed(2)} MB · ${
                        working ? 'Processing' : done ? 'Ready to download' : 'Ready'
                      }`
                    : 'Select a photo with a person, product or item'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
                {done ? (
                  <>
                    <select
                      value={format}
                      onChange={(e) => setFormat(e.target.value as ExportFormat)}
                      aria-label="Download format"
                      className="rounded-xl bg-[#16162e] border border-indigo-500/30 px-3 py-3 text-sm font-bold text-white"
                    >
                      <option value="png">PNG</option>
                      <option value="jpg">JPG (solid background)</option>
                      <option value="webp">WebP</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => file && void runRemoval(file, quality)}
                      className={`inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-bold transition ${
                        needsRerun
                          ? 'border-indigo-400 text-white bg-indigo-950/60'
                          : 'border-white/10 text-slate-300 hover:border-white/30'
                      }`}
                    >
                      <RefreshCw size={14} /> Re-run
                    </button>
                    <button
                      type="button"
                      onClick={handleDownload}
                      disabled={exporting}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 px-7 py-3 text-sm font-extrabold text-white shadow-xl shadow-indigo-900/30 hover:shadow-indigo-500/30 hover:-translate-y-0.5 transition disabled:opacity-50 disabled:hover:translate-y-0"
                    >
                      <Download size={16} /> {exporting ? 'Preparing...' : `Download ${format.toUpperCase()}`}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => file && void runRemoval(file, quality)}
                    disabled={!file || working}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 px-7 py-3 text-sm font-extrabold text-white shadow-xl shadow-indigo-900/30 hover:shadow-indigo-500/30 hover:-translate-y-0.5 transition disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:translate-y-0"
                  >
                    {working ? (
                      <>
                        <RefreshCw size={16} className="animate-spin" /> Erasing Background...
                      </>
                    ) : (
                      <>
                        <Eraser size={16} /> Remove Background
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Key Features */}
        <section className="mt-14">
          <h2 className="text-2xl md:text-3xl font-extrabold mb-6 tracking-tight">Key Features</h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                icon: Zap,
                t: '1-Click Fast Removal',
                d: 'Upload and the cutout starts on its own. No manual lassoing or brushes.',
              },
              {
                icon: Layers,
                t: 'Hair & Edge Precision',
                d: 'A neural segmentation model keeps fine hair, fur and soft contours, with sliders to polish the edge.',
              },
              {
                icon: Palette,
                t: 'Instant Replacer',
                d: 'Switch between transparent, white, black or any custom colour, then download as PNG, JPG or WebP.',
              },
              {
                icon: ShieldCheck,
                t: '100% Private Engine',
                d: 'Your photo is processed on your device and is never uploaded to a server.',
              },
            ].map((feat) => (
              <div
                key={feat.t}
                className="rounded-2xl bg-[#12122b] border border-indigo-500/10 p-6 hover:border-indigo-400/30 transition shadow-lg shadow-black/20"
              >
                <feat.icon className="text-indigo-300 mb-4" size={24} />
                <h3 className="font-bold text-white mb-1.5">{feat.t}</h3>
                <p className="text-sm text-slate-400 leading-relaxed">{feat.d}</p>
              </div>
            ))}
          </div>
        </section>

        {/* About Tool */}
        <section className="mt-14 rounded-3xl bg-gradient-to-br from-[#13132a] to-[#0f0f1a] border border-indigo-500/10 p-8 md:p-10 shadow-2xl">
          <h2 className="text-2xl md:text-3xl font-extrabold mb-3 tracking-tight">About AI Background Remover</h2>
          <div className="flex flex-wrap gap-2 mb-5">
            {['Background Eraser', 'Transparent PNG', 'E-commerce Cutout', 'Portrait Isolation', 'Client-Side AI'].map(
              (tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-indigo-950/70 border border-indigo-800/40 text-indigo-300 px-3 py-1 text-xs font-bold"
                >
                  #{tag}
                </span>
              )
            )}
          </div>
          <p className="text-slate-300 leading-relaxed max-w-3xl">
            Removing backgrounds manually in photo editing software takes minutes of painstaking pen-tool work. Our AI
            Background Remover automatically detects foreground elements, from human portraits and pet photos to product
            catalog shots, and cuts them out cleanly with full alpha transparency.
          </p>
        </section>

        {/* FAQ Accordion */}
        <section className="mt-14 max-w-3xl">
          <h2 className="text-2xl md:text-3xl font-extrabold mb-5 tracking-tight">Frequently Asked Questions</h2>
          <div className="space-y-3">
            {[
              {
                q: 'How does the background remover isolate subjects?',
                a: 'It runs a neural segmentation model (ISNet) in your browser. The model predicts, for every pixel, how likely it belongs to the main subject, and turns that into a smooth transparency mask.',
              },
              {
                q: 'Why is the first image slower?',
                a: 'The AI model downloads once the first time you use the tool (roughly 40 to 80 MB depending on the quality you pick). Your browser caches it, so later images start right away.',
              },
              {
                q: 'Can I use this for product listing photos (Amazon, Shopify, eBay)?',
                a: 'Yes. Switch the background to solid white, or download a transparent PNG. Use "Trim empty space" to crop tightly around the product.',
              },
              {
                q: 'Is my data secure?',
                a: 'Your photo is processed locally in your browser and is never sent to our servers. Only the AI model files are downloaded.',
              },
            ].map((item) => (
              <details
                key={item.q}
                className="group rounded-2xl bg-[#12122b] border border-indigo-500/10 open:ring-1 open:ring-indigo-400/20 transition"
              >
                <summary className="cursor-pointer px-6 py-4 font-bold text-white flex items-center justify-between select-none list-none">
                  {item.q}
                  <span className="text-indigo-400 group-open:rotate-45 transition-transform duration-200 text-xl leading-none">
                    +
                  </span>
                </summary>
                <div className="px-6 pb-5 text-slate-300 text-sm leading-relaxed">{item.a}</div>
              </details>
            ))}
          </div>
        </section>

        {/* Related Tools */}
        <section className="mt-14 border-t border-indigo-500/10 pt-10">
          <h3 className="font-extrabold text-lg mb-4">Related Image Tools</h3>
          <div className="grid sm:grid-cols-3 gap-4">
            {[
              { name: 'AI Image Upscaler', slug: 'image-upscaler-ai', desc: 'Upscale 2x, 4x, 8x with AI detail.' },
              { name: 'Image Compressor', slug: 'image-compressor', desc: 'Reduce file size up to 80% without loss.' },
              { name: 'Image Converter', slug: 'image-converter', desc: 'Convert PNG, JPG, WebP, and BMP in batch.' },
            ].map((t) => (
              <a
                key={t.slug}
                href={`/${t.slug}`}
                className="block rounded-2xl bg-[#12122b] border border-indigo-500/10 p-5 hover:border-indigo-400/40 hover:-translate-y-0.5 transition shadow-lg shadow-black/10"
              >
                <h4 className="font-extrabold text-white mb-0.5">{t.name}</h4>
                <p className="text-xs text-slate-400">{t.desc}</p>
              </a>
            ))}
          </div>
        </section>

        {/* Footer */}
        <footer className="mt-12 text-center text-xs text-slate-500">
          © {new Date().getFullYear()} All4 Tools — Your photos are processed on your device. Fast, Free &amp; Private.
        </footer>
      </main>
    </div>
  );
}
