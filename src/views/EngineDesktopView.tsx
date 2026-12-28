import { useEffect, useState } from "react";
import { Cpu, Download, Monitor, RefreshCw, Trash2 } from "lucide-react";
import { api30 } from "../lib/api30";
import type { EngineCapabilitiesReport, EngineProfileId } from "../types/studio30";
import { fmtBytes } from "../lib/format";

interface Props {
  onNotify: (msg: string) => void;
}

export function EngineDesktopView({ onNotify }: Props) {
  const [report, setReport] = useState<
    | (EngineCapabilitiesReport & {
        profiles: Record<EngineProfileId, { label: string; desc: string; presetSpeed: string; crfOffset: number; preferGpu: boolean }>;
      })
    | null
  >(null);
  const [bundle, setBundle] = useState<Array<{ filename: string; language: string; description: string; content: string }>>([]);
  const [selectedFile, setSelectedFile] = useState<string>("bocut_desktop.py");
  const [busy, setBusy] = useState(false);

  const load = async (refresh = false) => {
    setBusy(true);
    try {
      const [cap, b] = await Promise.all([
        api30.getEngineCapabilities(refresh),
        api30.getDesktopBundle(),
      ]);
      setReport(cap);
      setBundle(b.files);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load(false);
  }, []);

  const activeFile = bundle.find((f) => f.filename === selectedFile) || bundle[0] || null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">
            Видеодвижок и Windows Desktop
          </h1>
          <p className="text-[13.5px] text-[#B1C0D4]">
            Реальная проверка GPU-кодеров (NVENC / QSV / AMF / VAAPI), кэш, восстановление задач и интеграция pywebview.
          </p>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void load(true)}
            className="h-9 px-3.5 rounded-md bg-[#16202E] hover:bg-[#1F2E42] border border-white/[0.1] text-[12.5px] text-[#F4F8FE] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
            Пересканировать GPU
          </button>
          <button
            type="button"
            onClick={async () => {
              const r = await api30.clearEngineCache();
              await load(false);
              onNotify(`Очищено записей кэша: ${r.removed}`);
            }}
            className="h-9 px-3.5 rounded-md bg-[#0E1520] hover:bg-[#16202E] border border-white/[0.1] text-[12.5px] text-[#C5D3E5] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Сбросить индекс кэша
          </button>
        </div>
      </div>

      {report && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-[12.5px]">
            <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4">
              <div className="text-[#7D90A8]">Платформа / CPU</div>
              <div className="font-mono text-[15px] text-[#F4F8FE] mt-1">{report.platform} · {report.cpuCount} яд.</div>
            </div>
            <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4">
              <div className="text-[#7D90A8]">Память (свободно / всего)</div>
              <div className="font-mono text-[15px] text-[#F4F8FE] mt-1">{report.freeMemMb} / {report.totalMemMb} МБ</div>
            </div>
            <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4">
              <div className="text-[#7D90A8]">Выбранный кодер</div>
              <div className="font-mono text-[15px] text-[#4DA8FF] mt-1">{report.recommendedEncoder}</div>
            </div>
            <div className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4">
              <div className="text-[#7D90A8]">Кэш / Восст. задач</div>
              <div className="font-mono text-[15px] text-[#4ADE80] mt-1">{fmtBytes(report.cacheBytes)} · rec: {report.recoveredJobsCount}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-3">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F4F8FE]">
                <Cpu className="w-4 h-4 text-[#4DA8FF]" />
                Smoke-test видеокодеров
              </div>
              <div className="space-y-1.5 text-[12px]">
                {report.encoders.map((e) => (
                  <div key={e.name} className="p-2.5 rounded bg-[#0A0F17] border border-white/[0.06] flex items-center justify-between gap-2">
                    <div>
                      <div className="font-mono text-[#F4F8FE]">{e.name} <span className="text-[#6F8198]">({e.family})</span></div>
                      <div className="text-[11px] text-[#8FA1B8]">{e.reason}</div>
                    </div>
                    <span className={`font-mono text-[11px] shrink-0 ${e.usable ? "text-[#4ADE80]" : "text-[#F87171]"}`}>
                      {e.usable ? "USABLE" : e.compiled ? "NO DEVICE" : "MISSING"}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-4 space-y-3">
              <div className="text-[14px] font-semibold text-[#F4F8FE]">Профили качества и производительности</div>
              <div className="space-y-2 text-[12px]">
                {Object.entries(report.profiles).map(([id, p]) => (
                  <div key={id} className="p-3 rounded bg-[#0A0F17] border border-white/[0.06]">
                    <div className="flex justify-between font-medium text-[#E6EEF9]">
                      <span>{p.label}</span>
                      <span className="font-mono text-[#8EC8FF]">{p.presetSpeed}</span>
                    </div>
                    <div className="text-[11.5px] text-[#8FA1B8] mt-0.5">{p.desc}</div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      )}

      <section className="rounded-lg bg-[#0E1520] border border-white/[0.08] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-[15px] font-semibold text-[#F4F8FE] flex items-center gap-2">
              <Monitor className="w-4 h-4 text-[#4DA8FF]" />
              Пакет интеграции Windows Desktop (pywebview)
            </h2>
            <p className="text-[12px] text-[#8FA1B8]">
              Готовые исходники оболочки без Electron: запуск без браузера, системный трей, Per-Monitor DPI, кириллица в путях и установщик Inno Setup.
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {bundle.map((f) => (
              <a
                key={f.filename}
                href={`/api/v3/desktop/files/${encodeURIComponent(f.filename)}`}
                download
                className="h-8 px-2.5 rounded bg-[#16202E] hover:bg-[#1F2E42] border border-white/[0.08] text-[11.5px] font-mono text-[#8EC8FF] inline-flex items-center gap-1"
              >
                <Download className="w-3 h-3" /> {f.filename}
              </a>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {bundle.map((f) => (
            <button
              key={f.filename}
              type="button"
              onClick={() => setSelectedFile(f.filename)}
              className={`h-8 px-3 rounded text-[12px] font-mono cursor-pointer ${
                selectedFile === f.filename ? "bg-[#4DA8FF]/20 text-[#8EC8FF] border border-[#4DA8FF]/40" : "bg-[#0A0F17] text-[#9FB0C7] border border-white/[0.06]"
              }`}
            >
              {f.filename}
            </button>
          ))}
        </div>

        {activeFile && (
          <div className="space-y-1.5">
            <div className="text-[12px] text-[#B1C0D4]">{activeFile.description}</div>
            <pre className="p-3.5 rounded-md bg-[#05080D] border border-white/[0.08] text-[11.5px] font-mono text-[#C5D3E5] overflow-x-auto max-h-[340px]">
              {activeFile.content}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
