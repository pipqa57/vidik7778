import { useRef, useState } from "react";
import { Film, Loader2, Play, Upload } from "lucide-react";
import { api } from "../lib/api";
import type { AnalysisProfile, AspectRatio, JobRecord, Project, Template } from "../types/studio";
import { fmtBytes } from "../lib/format";

interface Props {
  templates: Template[];
  defaultAspect: AspectRatio;
  onCreated: (project: Project, job: JobRecord | null) => void;
}

const PROFILES: Array<{ id: AnalysisProfile; label: string; hint: string }> = [
  { id: "stream", label: "Стрим / игры", hint: "Динамика звука, смены кадров, окна ~18 сек" },
  { id: "podcast", label: "Подкаст / интервью", hint: "Границы по паузам, диалоги, окна ~24 сек" },
  { id: "video", label: "Видео / обзор", hint: "Сбалансированные смысловые сцены ~20 сек" },
  { id: "highlight", label: "Клип / хайлайт", hint: "Быстрые яркие вставки ~14 сек" },
];

const ASPECTS: AspectRatio[] = ["9:16", "16:9", "1:1", "4:5"];

export function NewProjectView({ templates, defaultAspect, onCreated }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [title, setTitle] = useState("");
  const [profile, setProfile] = useState<AnalysisProfile>("stream");
  const [targetAspect, setTargetAspect] = useState<AspectRatio>(defaultAspect);
  const [templateId, setTemplateId] = useState<string>(templates[0]?.id || "");
  const [autoAnalyze, setAutoAnalyze] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [error, setError] = useState("");

  const handleFile = (file: File | null) => {
    setError("");
    setSelectedFile(file);
    if (file && !title.trim()) {
      setTitle(file.name.replace(/\.[^.]+$/, ""));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setError("Выберите видеофайл или запустите тестовый ролик FFmpeg.");
      return;
    }
    setError("");
    setUploading(true);
    setUploadPct(0);
    try {
      const res = await api.uploadProjectVideo(
        selectedFile,
        {
          title: title.trim() || undefined,
          profile,
          targetAspect,
          templateId: templateId || null,
          autoAnalyze,
        },
        (pct) => setUploadPct(pct)
      );
      onCreated(res.project, res.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка загрузки");
    } finally {
      setUploading(false);
    }
  };

  const handleSample = async () => {
    setError("");
    setUploading(true);
    try {
      const res = await api.createSampleProject({
        title: title.trim() || "Тестовый стрим (FFmpeg 42 сек)",
        profile,
        targetAspect,
        templateId: templateId || null,
        autoAnalyze,
      });
      onCreated(res.project, res.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать тестовое видео");
    } finally {
      setUploading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6 max-w-4xl">
      <div className="space-y-1">
        <h1 className="text-[24px] font-semibold tracking-tight text-[#F4F8FE]">Новый проект</h1>
        <p className="text-[13.5px] text-[#B1C0D4]">
          Загрузите локальное видео (MP4, MOV, MKV, WEBM, AVI до 500 МБ) или создайте реальное
          многосценное видео через FFmpeg для быстрой проверки всего конвейера.
        </p>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const dropped = e.dataTransfer.files?.[0] || null;
          if (dropped) handleFile(dropped);
        }}
        className={`rounded-lg border border-dashed p-8 text-center transition-colors ${
          dragging
            ? "border-[#4DA8FF] bg-[#4DA8FF]/10"
            : "border-white/20 bg-[#0E1520] hover:border-white/30"
        }`}
      >
        <input
          ref={fileRef}
          type="file"
          accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/avi,.mkv,.mov,.mp4,.webm,.avi"
          className="hidden"
          onChange={(e) => handleFile(e.target.files?.[0] || null)}
        />
        {selectedFile ? (
          <div className="space-y-2">
            <Film className="w-7 h-7 text-[#4DA8FF] mx-auto" strokeWidth={1.6} />
            <div className="text-[14px] font-medium text-[#F4F8FE]">{selectedFile.name}</div>
            <div className="text-[12.5px] text-[#8FA1B8] font-mono tabular-nums">
              {fmtBytes(selectedFile.size)}
            </div>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="mt-2 px-3.5 py-1.5 rounded-lg bg-[#16202E] hover:bg-[#1D2A3C] text-[12.5px] text-[#F4F8FE] cursor-pointer"
            >
              Выбрать другой файл
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <Upload className="w-7 h-7 text-[#8FA1B8] mx-auto" strokeWidth={1.5} />
            <div className="text-[14px] font-medium text-[#F4F8FE]">
              Перетащите видео сюда или выберите файл на диске
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="px-4 py-2 rounded-lg bg-[#16202E] hover:bg-[#1D2A3C] border border-white/[0.08] text-[13px] font-medium text-[#F4F8FE] cursor-pointer"
              >
                Выбрать файл
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={handleSample}
                className="px-4 py-2 rounded-lg bg-[#0A0F17] hover:bg-[#141E2C] border border-white/[0.08] text-[13px] text-[#4DA8FF] flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Создать демо-видео FFmpeg</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 rounded-lg bg-[#0E1520] border border-white/[0.08] p-5">
        <label className="space-y-1.5 md:col-span-2">
          <span className="text-[12.5px] font-medium text-[#B1C0D4]">Название проекта</span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Например: Стрим по CS2 — финал"
            className="w-full h-10 px-3 rounded-lg bg-[#05080D] border border-white/[0.1] text-[13.5px] text-[#F4F8FE] placeholder:text-[#8FA1B8] focus:outline-none focus:border-[#4DA8FF]"
          />
        </label>

        <div className="space-y-2 md:col-span-2">
          <div className="text-[12.5px] font-medium text-[#B1C0D4]">Профиль AI-анализа</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {PROFILES.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setProfile(item.id)}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  profile === item.id
                    ? "bg-[#16202E] border-[#4DA8FF]/60"
                    : "bg-[#0A0F17] border-white/[0.08] hover:border-white/20"
                }`}
              >
                <div className="text-[13px] font-medium text-[#F4F8FE]">{item.label}</div>
                <div className="text-[12px] text-[#8FA1B8] mt-0.5">{item.hint}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-[12.5px] font-medium text-[#B1C0D4]">Целевой формат</div>
          <div className="flex items-center gap-1.5 p-1 rounded-lg bg-[#05080D] border border-white/[0.08]">
            {ASPECTS.map((asp) => (
              <button
                key={asp}
                type="button"
                onClick={() => setTargetAspect(asp)}
                className={`flex-1 py-2 rounded-md text-[12.5px] font-mono cursor-pointer transition-colors ${
                  targetAspect === asp
                    ? "bg-[#16202E] text-[#F4F8FE]"
                    : "text-[#8FA1B8] hover:text-[#F4F8FE]"
                }`}
              >
                {asp}
              </button>
            ))}
          </div>
        </div>

        <label className="space-y-2">
          <span className="text-[12.5px] font-medium text-[#B1C0D4]">Шаблон оформления</span>
          <select
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
            className="w-full h-10 px-3 rounded-lg bg-[#05080D] border border-white/[0.1] text-[13px] text-[#F4F8FE] focus:outline-none focus:border-[#4DA8FF]"
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.aspect})
              </option>
            ))}
          </select>
        </label>

        <label className="md:col-span-2 flex items-center gap-2.5 text-[13px] text-[#B1C0D4] cursor-pointer">
          <input
            type="checkbox"
            checked={autoAnalyze}
            onChange={(e) => setAutoAnalyze(e.target.checked)}
            className="w-4 h-4 accent-[#4DA8FF]"
          />
          <span>Сразу запустить анализ (прокси 540p, waveform, сцены, паузы и поиск моментов)</span>
        </label>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-[#F07171]/10 border border-[#F07171]/35 text-[13px] text-[#F07171]">
          {error}
        </div>
      )}

      {uploading && (
        <div className="space-y-1.5">
          <div className="flex justify-between text-[12px] text-[#B1C0D4]">
            <span>{selectedFile ? "Загрузка видеофайла…" : "Генерация видео FFmpeg…"}</span>
            {selectedFile && <span className="font-mono tabular-nums">{uploadPct}%</span>}
          </div>
          <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className="h-full bg-[#4DA8FF] transition-all"
              style={{ width: `${selectedFile ? uploadPct : 45}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={uploading}
          className="px-5 py-2.5 rounded-lg bg-[#F3F8FF] hover:bg-[#DCE9FA] text-[#07111E] text-[13px] font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          {uploading && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>{autoAnalyze ? "Создать и анализировать" : "Создать проект"}</span>
        </button>
      </div>
    </form>
  );
}
