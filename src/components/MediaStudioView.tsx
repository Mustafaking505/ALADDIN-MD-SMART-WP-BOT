import React, { useState } from "react";
import { Download, FileImage, FileText, QrCode, Volume2 } from "lucide-react";

type MediaToolId =
  | "sticker"
  | "resize"
  | "removebg"
  | "compress"
  | "imginfo"
  | "img2pdf"
  | "pdfmerge"
  | "pdfsplit"
  | "pdfinspect"
  | "qr"
  | "audioconv";

const TOOLS: Array<{ id: MediaToolId; label: string; group: "Image" | "PDF" | "Utility" }> = [
  { id: "sticker", label: "Sticker Maker", group: "Image" },
  { id: "resize", label: "Image Resizer", group: "Image" },
  { id: "removebg", label: "Background Removal", group: "Image" },
  { id: "compress", label: "File Compression", group: "Image" },
  { id: "imginfo", label: "Image Info", group: "Image" },
  { id: "img2pdf", label: "Image to PDF", group: "PDF" },
  { id: "pdfmerge", label: "PDF Merger", group: "PDF" },
  { id: "pdfsplit", label: "PDF Splitter", group: "PDF" },
  { id: "pdfinspect", label: "PDF Inspector", group: "PDF" },
  { id: "qr", label: "QR Generator", group: "Utility" },
  { id: "audioconv", label: "Audio WAV Converter", group: "Utility" },
];

export const MediaStudioView: React.FC = () => {
  const [activeTool, setActiveTool] = useState<MediaToolId>("sticker");
  const [files, setFiles] = useState<FileList | null>(null);
  const [qrText, setQrText] = useState("https://aladdin-md.ai.studio");
  const [width, setWidth] = useState("800");
  const [height, setHeight] = useState("600");
  const [quality, setQuality] = useState("65");
  const [tolerance, setTolerance] = useState("42");
  const [startPage, setStartPage] = useState("1");
  const [endPage, setEndPage] = useState("2");
  const [sampleRate, setSampleRate] = useState("24000");

  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Record<string, unknown> | null>(null);

  async function handleRun(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setResult(null);
    setProcessing(true);

    try {
      if (activeTool === "qr") {
        const res = await fetch("/api/media/qr", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: qrText }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "QR failed");
        setResult(data);
        return;
      }

      if (!files || files.length === 0) {
        throw new Error("Please select a file first.");
      }

      const form = new FormData();
      if (activeTool === "img2pdf" || activeTool === "pdfmerge") {
        Array.from(files).forEach((f) => form.append("files", f));
      } else {
        form.append("file", files[0]);
      }

      if (activeTool === "resize") {
        form.append("width", width);
        form.append("height", height);
      } else if (activeTool === "compress") {
        form.append("quality", quality);
      } else if (activeTool === "removebg") {
        form.append("tolerance", tolerance);
      } else if (activeTool === "pdfsplit") {
        form.append("startPage", startPage);
        form.append("endPage", endPage);
      } else if (activeTool === "audioconv") {
        form.append("sampleRate", sampleRate);
      }

      const endpointMap: Record<Exclude<MediaToolId, "qr">, string> = {
        sticker: "/api/media/sticker",
        resize: "/api/media/resize",
        removebg: "/api/media/removebg",
        compress: "/api/media/compress",
        imginfo: "/api/media/info",
        img2pdf: "/api/media/img2pdf",
        pdfmerge: "/api/media/pdfmerge",
        pdfsplit: "/api/media/pdfsplit",
        pdfinspect: "/api/media/pdfinspect",
        audioconv: "/api/media/audioconv",
      };

      const res = await fetch(endpointMap[activeTool], {
        method: "POST",
        body: form,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Processing failed");
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Processing failed");
    } finally {
      setProcessing(false);
    }
  }

  const isMulti = activeTool === "img2pdf" || activeTool === "pdfmerge";
  const acceptType =
    activeTool === "audioconv"
      ? "audio/*,.pcm"
      : activeTool.startsWith("pdf")
      ? "application/pdf"
      : "image/*";

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 panel-enter">
      {/* Tool Selector */}
      <div className="scroll-3d-section lg:col-span-4 p-4 rounded-2xl glass-panel space-y-2 h-fit">
        <h2 className="text-sm font-semibold text-white px-2 pb-2.5 border-b border-emerald-400/15">
          Media &amp; PDF Workbench
        </h2>
        <div className="space-y-2">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTool(t.id);
                setResult(null);
                setError("");
                setFiles(null);
              }}
              className={`w-full px-3.5 py-2.5 rounded-xl text-left text-xs font-semibold flex items-center justify-between cursor-pointer ${
                activeTool === t.id
                  ? "glass-cta-btn text-white"
                  : "btn-3d-obsidian text-slate-300 hover:text-emerald-100"
              }`}
            >
              <span>{t.label}</span>
              <span className="text-[11px] opacity-80">{t.group}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Active Tool Workspace */}
      <div className="scroll-3d-section lg:col-span-8 p-6 rounded-2xl glass-panel space-y-6">
        <div className="flex items-center justify-between border-b border-emerald-400/15 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shadow-[0_0_20px_rgba(16,185,129,0.18)]">
              {activeTool === "qr" ? (
                <QrCode className="w-5 h-5 text-emerald-300" />
              ) : activeTool === "audioconv" ? (
                <Volume2 className="w-5 h-5 text-emerald-300" />
              ) : activeTool.includes("pdf") ? (
                <FileText className="w-5 h-5 text-emerald-300" />
              ) : (
                <FileImage className="w-5 h-5 text-emerald-300" />
              )}
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">
                {TOOLS.find((t) => t.id === activeTool)?.label}
              </h3>
              <p className="text-xs text-slate-400">
                Real server-side processing via Jimp, pdf-lib, and QRCode
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleRun} className="space-y-4">
          {activeTool === "qr" ? (
            <div>
              <label className="block text-xs text-slate-300 mb-1.5">
                Text or URL to encode
              </label>
              <input
                type="text"
                value={qrText}
                onChange={(e) => setQrText(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-xl glass-input text-sm text-white focus:outline-none"
              />
            </div>
          ) : (
            <div>
              <label className="block text-xs text-slate-300 mb-1.5">
                {isMulti ? "Select Multiple Files" : "Select Input File"}
              </label>
              <input
                type="file"
                multiple={isMulti}
                accept={acceptType}
                onChange={(e) => setFiles(e.target.files)}
                className="block w-full text-xs text-slate-300 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-emerald-600 file:text-white hover:file:bg-emerald-500 cursor-pointer glass-input rounded-xl p-2"
              />
            </div>
          )}

          {activeTool === "resize" && (
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Width (px)</label>
                <input
                  type="number"
                  value={width}
                  onChange={(e) => setWidth(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl glass-input text-sm text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Height (px)</label>
                <input
                  type="number"
                  value={height}
                  onChange={(e) => setHeight(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl glass-input text-sm text-white font-mono"
                />
              </div>
            </div>
          )}

          {activeTool === "compress" && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                JPEG Quality (10–95): {quality}%
              </label>
              <input
                type="range"
                min={10}
                max={95}
                value={quality}
                onChange={(e) => setQuality(e.target.value)}
                className="w-full accent-emerald-400"
              />
            </div>
          )}

          {activeTool === "removebg" && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Edge Color Tolerance ({tolerance})
              </label>
              <input
                type="range"
                min={10}
                max={120}
                value={tolerance}
                onChange={(e) => setTolerance(e.target.value)}
                className="w-full accent-emerald-400"
              />
            </div>
          )}

          {activeTool === "pdfsplit" && (
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Start Page</label>
                <input
                  type="number"
                  min={1}
                  value={startPage}
                  onChange={(e) => setStartPage(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl glass-input text-sm text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">End Page</label>
                <input
                  type="number"
                  min={1}
                  value={endPage}
                  onChange={(e) => setEndPage(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl glass-input text-sm text-white font-mono"
                />
              </div>
            </div>
          )}

          {activeTool === "audioconv" && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Target PCM Sample Rate (Hz)
              </label>
              <select
                value={sampleRate}
                onChange={(e) => setSampleRate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl glass-input text-sm text-white font-mono"
              >
                <option value="16000">16000 Hz</option>
                <option value="24000">24000 Hz</option>
                <option value="44100">44100 Hz</option>
                <option value="48000">48000 Hz</option>
              </select>
            </div>
          )}

          <button
            type="submit"
            disabled={processing}
            className="px-5 py-2.5 rounded-xl glass-cta-btn text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
          >
            {processing ? "Processing..." : "Process File"}
          </button>
        </form>

        {error && (
          <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300">
            {error}
          </div>
        )}

        {result && (
          <div className="p-5 rounded-xl glass-card-3d space-y-4">
            <h4 className="text-xs font-medium text-emerald-300/80 uppercase tracking-wider">Output Result</h4>

            {typeof result.dataUrl === "string" &&
              result.dataUrl.startsWith("data:image/") && (
                <div className="space-y-3">
                  <img
                    src={result.dataUrl}
                    alt="Processed output"
                    referrerPolicy="no-referrer"
                    className="max-h-72 rounded-xl border border-emerald-400/20 bg-[#020806]"
                  />
                  <a
                    href={result.dataUrl}
                    download={`aladdin-${activeTool}.png`}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Image
                  </a>
                </div>
              )}

            {typeof result.dataUrl === "string" &&
              result.dataUrl.startsWith("data:application/pdf") && (
                <a
                  href={result.dataUrl}
                  download={`aladdin-${activeTool}.pdf`}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PDF ({String(result.pageCount || result.extractedPages || 1)} pages)
                </a>
              )}

            {typeof result.dataUrl === "string" &&
              result.dataUrl.startsWith("data:audio/wav") && (
                <div className="space-y-3">
                  <audio controls src={result.dataUrl} className="w-full" />
                  <a
                    href={result.dataUrl}
                    download="aladdin-converted.wav"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download WAV
                  </a>
                </div>
              )}

            <pre className="text-xs font-mono text-emerald-100/90 overflow-x-auto tabular-nums">
              {JSON.stringify(
                Object.fromEntries(
                  Object.entries(result).filter(([k]) => k !== "dataUrl")
                ),
                null,
                2
              )}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};
