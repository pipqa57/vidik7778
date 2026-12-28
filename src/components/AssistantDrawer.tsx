import { useEffect, useState } from "react";
import { Loader2, Play, Send, Sparkles, X } from "lucide-react";
import { api } from "../lib/api";
import type { AssistantAction, AssistantMessage, Project } from "../types/studio";

interface Props {
  open: boolean;
  project: Project | null;
  onClose: () => void;
  onActionExecuted: (msg: string) => Promise<void>;
}

const QUICK_PROMPTS = [
  "Предложи 3 вирусных хука для лучшего момента",
  "Какие клипы стоит сделать в первую очередь?",
  "Как улучшить удержание и динамику?",
];

export function AssistantDrawer({ open, project, onClose, onActionExecuted }: Props) {
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [executingKey, setExecutingKey] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !project) return;
    api
      .listAssistantMessages(project.id)
      .then(setMessages)
      .catch(() => setMessages([]));
  }, [open, project?.id]);

  if (!open) return null;

  const handleSend = async (text?: string) => {
    if (!project) return;
    const msg = (text ?? prompt).trim();
    if (!msg) return;
    setSending(true);
    setError("");
    if (!text) setPrompt("");
    try {
      const res = await api.sendAssistantMessage(project.id, msg);
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка AI-ассистента");
    } finally {
      setSending(false);
    }
  };

  const handleExecute = async (action: AssistantAction, key: string) => {
    if (!project) return;
    setExecutingKey(key);
    setError("");
    try {
      const res = await api.executeAssistantAction(project.id, action);
      await onActionExecuted(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось выполнить команду");
    } finally {
      setExecutingKey(null);
    }
  };

  return (
    <aside className="fixed right-0 top-0 bottom-0 z-40 w-full max-w-[380px] bg-[#0A0F17] border-l border-white/[0.1] flex flex-col shadow-2xl">
      <div className="h-14 px-4 border-b border-white/[0.08] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#4DA8FF]" />
          <div className="leading-tight">
            <div className="text-[13.5px] font-semibold text-[#F4F8FE]">AI-ассистент студии</div>
            <div className="text-[11px] text-[#7D90A8] truncate max-w-[230px]">
              {project ? project.title : "Проект не выбран"}
            </div>
          </div>
        </div>
        <button type="button" onClick={onClose} className="text-[#8DA0B8] hover:text-white cursor-pointer">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {!project && (
          <div className="text-[13px] text-[#8DA0B8]">Откройте проект, чтобы ассистент видел моменты, клипы и субтитры.</div>
        )}

        {project && messages.length === 0 && (
          <div className="space-y-2.5">
            <p className="text-[12.5px] text-[#9EB0C7]">
              Задайте вопрос по открытому проекту. Ассистент работает через серверный Gemini (`gemini-helium`) или локальный режим и может запускать безопасные операции в редакторе.
            </p>
            <div className="space-y-1.5">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleSend(q)}
                  className="w-full text-left px-3 py-2 rounded-md bg-[#0E1520] hover:bg-[#16202E] border border-white/[0.07] text-[12.5px] text-[#D7E3F2] cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`rounded-md p-3 text-[12.5px] leading-relaxed ${
              m.role === "user"
                ? "bg-[#152438] text-[#F4F8FE] ml-6"
                : "bg-[#0E1520] border border-white/[0.07] text-[#D7E3F2] mr-3"
            }`}
          >
            <div className="whitespace-pre-wrap">{m.content}</div>
            {m.role === "assistant" && (
              <div className="mt-1.5 text-[10px] font-mono text-[#6F8198] uppercase">
                источник: {m.source}
              </div>
            )}
            {m.actions && m.actions.length > 0 && (
              <div className="mt-2.5 space-y-1.5">
                {m.actions.map((act, idx) => {
                  const key = `${m.id}_${idx}`;
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={executingKey === key}
                      onClick={() => void handleExecute(act, key)}
                      className="w-full px-2.5 py-1.5 rounded bg-[#4DA8FF]/15 hover:bg-[#4DA8FF]/25 border border-[#4DA8FF]/35 text-[12px] text-[#9ED0FF] inline-flex items-center justify-between cursor-pointer disabled:opacity-60"
                    >
                      <span className="truncate">{act.label}</span>
                      {executingKey === key ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : <Play className="w-3 h-3 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}

        {error && <div className="text-[12px] text-[#F87171]">{error}</div>}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className="p-3 border-t border-white/[0.08] flex gap-2 shrink-0"
      >
        <input
          disabled={!project || sending}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Команда или вопрос по проекту…"
          className="flex-1 h-9 px-3 rounded-md bg-[#0E1520] border border-white/[0.1] text-[12.5px] text-[#F4F8FE] focus:outline-none focus:border-[#4DA8FF]/60"
        />
        <button
          type="submit"
          disabled={!project || sending || !prompt.trim()}
          className="h-9 px-3 rounded-md bg-[#4DA8FF] hover:bg-[#66B5FF] text-[#05080D] cursor-pointer disabled:opacity-50"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </button>
      </form>
    </aside>
  );
}
