/**
 * Loads the chat models in the background: a small one first, then on
 * desktops a better one that quietly takes its place. Nothing here is ever
 * surfaced in the interface; the chat just asks for whichever is ready.
 */
export type ChatMessage = { role: "system" | "user"; content: string };
export type ModelRequest =
  | { type: "load"; modelId: string }
  | { type: "generate"; messages: ChatMessage[] }
  | { type: "stop" };
export type ModelReply =
  | { type: "ready" }
  | { type: "text"; text: string }
  | { type: "done" }
  | { type: "error"; message: string };

const SMALL = "Qwen3-0.6B";
const LARGE = "Qwen3-1.7B";
const CRASH_FLAG = "chat-loading";

function createWorker(): Worker {
  return new Worker(new URL("./webllm.worker.ts", import.meta.url), { type: "module" });
}

class Model {
  private worker = createWorker();
  private retired = false;
  busy = false;

  load(modelId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const fail = (reason: unknown) => {
        this.worker.terminate();
        reject(reason);
      };
      this.worker.onerror = fail;
      this.worker.onmessage = ({ data }: MessageEvent<ModelReply>) =>
        data.type === "ready" ? resolve() : fail(data);
      this.send({ type: "load", modelId });
    });
  }

  /** Streams a reply. Resolves false if the model failed. */
  generate(messages: ChatMessage[], onText: (text: string) => void): Promise<boolean> {
    this.busy = true;
    return new Promise((resolve) => {
      const finish = (ok: boolean) => {
        this.busy = false;
        if (this.retired) this.worker.terminate();
        resolve(ok);
      };
      this.worker.onerror = () => finish(false);
      this.worker.onmessage = ({ data }: MessageEvent<ModelReply>) => {
        if (data.type === "text") onText(data.text);
        else finish(data.type === "done");
      };
      this.send({ type: "generate", messages });
    });
  }

  stop() {
    if (this.busy) this.send({ type: "stop" });
  }

  /** Frees the model once any reply in progress has finished. */
  retire() {
    this.retired = true;
    if (!this.busy) this.worker.terminate();
  }

  private send(message: ModelRequest) {
    this.worker.postMessage(message);
  }
}

let started = false;
let active: Model | null = null;

/** The best model that can answer right now, if any. */
export const readyModel = () => (active && !active.busy ? active : null);

async function swapIn(modelId: string) {
  const model = new Model();
  await model.load(modelId);
  active?.retire();
  active = model;
}

/* Only the parts of these browser APIs used below; TypeScript's DOM types lack them. */
type Gpu = { requestAdapter(): Promise<{ features: { has(name: string): boolean } } | null> };
type Nav = Navigator & {
  gpu?: Gpu;
  deviceMemory?: number;
  connection?: { saveData?: boolean };
  userAgentData?: { mobile?: boolean };
};

async function load() {
  const nav = navigator as Nav;
  if (nav.connection?.saveData) return;
  const adapter = await nav.gpu?.requestAdapter();
  if (!adapter) return;

  // If loading a model took this tab down, don't do it again on reload.
  if (sessionStorage.getItem(CRASH_FLAG)) return;
  sessionStorage.setItem(CRASH_FLAG, "1");
  const settle = () => sessionStorage.removeItem(CRASH_FLAG);
  window.addEventListener("pagehide", settle);

  const build = adapter.features.has("shader-f16") ? "q4f16_1" : "q4f32_1";
  const desktop =
    !nav.userAgentData?.mobile &&
    !/Android|iPhone|iPad|Mobile/i.test(nav.userAgent) &&
    matchMedia("(pointer: fine)").matches &&
    (nav.deviceMemory ?? 8) >= 8;
  try {
    await swapIn(`${SMALL}-${build}-MLC`).catch(() => {});
    if (desktop) await swapIn(`${LARGE}-${build}-MLC`).catch(() => {});
  } finally {
    settle();
    window.removeEventListener("pagehide", settle);
  }
}

export function startModels() {
  if (started) return;
  started = true;
  load().catch(() => {}); // the chat still answers from the notes
}
