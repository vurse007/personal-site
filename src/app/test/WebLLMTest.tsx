"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  clearModelCache,
  createEngine,
  isModelCached,
  type MLCEngine,
} from "@/lib/webllm";

const MODELS = [
  { id: "Qwen3-0.6B-q4f16_1-MLC", size: "~335MB" },
  { id: "Qwen3-1.7B-q4f16_1-MLC", size: "~1.2GB" },
  { id: "SmolLM2-360M-Instruct-q4f16_1-MLC", size: "~210MB" },
  { id: "Qwen3-4B-q4f16_1-MLC", size: "~2.3GB" },
];

const TEST_PROMPT = "Hi, who are you?";

type Msg = { role: "user" | "assistant"; content: string };
type Timings = {
  download?: number;
  init?: number;
  load?: number;
  firstToken?: number;
  fullReply?: number;
  conversable?: number;
};

const ms = (v?: number) => (v === undefined ? "—" : `${(v / 1000).toFixed(2)} s`);

export default function WebLLMTest() {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [modelId, setModelId] = useState(MODELS[0].id);
  const [progress, setProgress] = useState(0);
  const [progressText, setProgressText] = useState("");
  const [timings, setTimings] = useState<Timings>({});
  const [source, setSource] = useState<"cache" | "fresh download" | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "generating" | "error">("idle");
  const [error, setError] = useState("");
  const [input, setInput] = useState("");
  const [testDone, setTestDone] = useState(false);

  const engineRef = useRef<MLCEngine | null>(null);
  const loadTokenRef = useRef(0);
  const loadTimeRef = useRef(0);
  const historyRef = useRef<Msg[]>([]);

  useEffect(() => {
    setSupported(typeof navigator !== "undefined" && "gpu" in navigator && !!navigator.gpu);
  }, []);

  const stream = useCallback(async (engine: MLCEngine, history: Msg[]) => {
    const t0 = performance.now();
    let first: number | undefined;
    let reply = "";
    setMessages([...history, { role: "assistant", content: "" }]);
    setStatus("generating");
    const chunks = await engine.chat.completions.create({
      messages: history,
      stream: true,
    });
    for await (const chunk of chunks) {
      const delta = chunk.choices[0]?.delta?.content ?? "";
      if (first === undefined && delta) first = performance.now() - t0;
      reply += delta;
      setMessages([...history, { role: "assistant", content: reply }]);
    }
    const full = performance.now() - t0;
    historyRef.current = [...history, { role: "assistant", content: reply }];
    setStatus("ready");
    return { first, full };
  }, []);

  const runTest = useCallback(
    async (engine: MLCEngine) => {
      setTestDone(false);
      setTimings((t) => ({ ...t, firstToken: undefined, fullReply: undefined, conversable: undefined }));
      try {
        await engine.resetChat();
        const { first, full } = await stream(engine, [{ role: "user", content: TEST_PROMPT }]);
        setTimings((t) => ({
          ...t,
          firstToken: first,
          fullReply: full,
          conversable: (t.load ?? 0) + full,
        }));
        setTestDone(true);
      } catch (e) {
        setError(String(e));
        setStatus("error");
      }
    },
    [stream],
  );

  useEffect(() => {
    if (!supported) return;
    const token = ++loadTokenRef.current;
    const stale = () => token !== loadTokenRef.current;
    engineRef.current = null;
    historyRef.current = [];
    setMessages([]);
    setTimings({});
    setProgress(0);
    setProgressText("");
    setError("");
    setTestDone(false);
    setSource(null);
    setStatus("loading");

    (async () => {
      try {
        const cached = await isModelCached(modelId);
        if (stale()) return;
        setSource(cached ? "cache" : "fresh download");
        const start = performance.now();
        let switchAt: number | undefined;
        const engine = await createEngine(modelId, (r) => {
          if (stale()) return;
          setProgress(r.progress);
          setProgressText(r.text);
          // Fetching phase ends when WebLLM starts loading params into GPU / compiling.
          if (switchAt === undefined && /Loading model from cache|Loading GPU shader|Finish loading/i.test(r.text)) {
            switchAt = performance.now();
          }
        });
        if (stale()) return;
        const end = performance.now();
        const sw = switchAt ?? end;
        const load = end - start;
        loadTimeRef.current = load;
        engineRef.current = engine;
        setProgress(1);
        setTimings({ download: sw - start, init: end - sw, load });
        setStatus("ready");
        await runTest(engine);
      } catch (e) {
        if (stale()) return;
        setError(String(e));
        setStatus("error");
      }
    })();
  }, [modelId, supported, runTest]);

  const send = async () => {
    const engine = engineRef.current;
    const text = input.trim();
    if (!engine || !text || status !== "ready") return;
    setInput("");
    try {
      await stream(engine, [...historyRef.current, { role: "user", content: text }]);
    } catch (e) {
      setError(String(e));
      setStatus("error");
    }
  };

  const rerun = async () => {
    if (!engineRef.current || status === "loading" || status === "generating") return;
    setMessages([]);
    historyRef.current = [];
    await runTest(engineRef.current);
  };

  const clearAndReload = async () => {
    loadTokenRef.current++;
    try {
      await engineRef.current?.unload();
    } catch {}
    await clearModelCache(modelId);
    window.location.reload();
  };

  if (supported === null) return <main className="min-h-screen bg-neutral-950 p-8 text-neutral-300">Checking WebGPU…</main>;
  if (!supported)
    return (
      <main className="min-h-screen bg-neutral-950 p-8 text-neutral-100">
        <p className="rounded border border-red-700 bg-red-950 p-4 text-red-200">
          WebGPU not supported in this browser
        </p>
      </main>
    );

  const busy = status === "loading" || status === "generating";
  const rows: [string, number | undefined][] = [
    ["Download time", timings.download],
    ["Compile / init time", timings.init],
    ["Total load time (download + init)", timings.load],
    ["Time to first token", timings.firstToken],
    ["Time to full reply", timings.fullReply],
    ["Total time to conversable (load + first reply)", timings.conversable],
  ];

  return (
    <main className="min-h-screen bg-neutral-950 p-6 text-neutral-100">
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <h1 className="text-2xl font-bold">WebLLM download test</h1>

        <label className="flex flex-col gap-1 text-sm text-neutral-400">
          Model
          <select
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
            className="rounded border border-neutral-700 bg-neutral-900 p-2 text-neutral-100"
          >
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id} ({m.size})
              </option>
            ))}
          </select>
        </label>

        <section className="flex flex-col gap-2">
          <div className="h-4 w-full overflow-hidden rounded bg-neutral-800">
            <div className="h-full bg-sky-500 transition-all" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          <div className="flex justify-between gap-4 text-xs text-neutral-400">
            <span className="break-all">{progressText || (status === "loading" ? "Starting…" : "")}</span>
            <span className="shrink-0 font-mono">{Math.round(progress * 100)}%</span>
          </div>
        </section>

        <table className="w-full border-collapse text-sm">
          <tbody>
            {rows.map(([label, v]) => (
              <tr key={label} className="border-b border-neutral-800">
                <td className="py-2 text-neutral-400">{label}</td>
                <td className="py-2 text-right font-mono">{ms(v)}</td>
              </tr>
            ))}
            <tr>
              <td className="py-2 text-neutral-400">Loaded from</td>
              <td className="py-2 text-right font-mono">{source ?? "—"}</td>
            </tr>
          </tbody>
        </table>

        <div className="flex gap-3">
          <button
            onClick={rerun}
            disabled={busy || !engineRef.current}
            className="rounded bg-sky-600 px-4 py-2 text-sm font-medium disabled:opacity-40"
          >
            Re-run test
          </button>
          <button
            onClick={clearAndReload}
            className="rounded border border-neutral-600 px-4 py-2 text-sm font-medium hover:bg-neutral-800"
          >
            Clear cache and reload
          </button>
        </div>

        {error && <p className="rounded border border-red-700 bg-red-950 p-3 text-sm text-red-200">{error}</p>}

        <section className="flex flex-col gap-3">
          <div className="flex min-h-48 flex-col gap-3 rounded border border-neutral-800 bg-neutral-900 p-4">
            {messages.length === 0 && <p className="text-sm text-neutral-500">Chat will appear here once the model is ready.</p>}
            {messages.map((m, i) => (
              <div key={i} className={m.role === "user" ? "self-end rounded bg-sky-800 px-3 py-2" : "self-start whitespace-pre-wrap rounded bg-neutral-800 px-3 py-2"}>
                {m.content || "…"}
              </div>
            ))}
          </div>
          {testDone && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
              className="flex gap-2"
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Type a message…"
                disabled={status !== "ready"}
                className="flex-1 rounded border border-neutral-700 bg-neutral-900 p-2 disabled:opacity-50"
              />
              <button type="submit" disabled={status !== "ready" || !input.trim()} className="rounded bg-sky-600 px-4 py-2 text-sm font-medium disabled:opacity-40">
                Send
              </button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
