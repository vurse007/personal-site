import { GROUNDED, GROUNDED_SMALL, GROUNDED_SMALL_URL, GROUNDED_URL } from "./groundedModel";

/**
 * The backup for when the chat's allowance on the server runs out: models that
 * run in the browser. Loads them in the background once `startModels` is
 * called, each quietly replacing the last.
 * Desktop models can reason before they answer. Nothing here is ever surfaced in the interface; the
 * chat just asks for whichever is ready.
 */
export type ChatMessage = { role: "system" | "user"; content: string };
export type ModelRequest =
  | { type: "load"; modelId: string }
  | { type: "generate"; messages: ChatMessage[]; maxTokens?: number; think?: boolean }
  | { type: "complete"; prompt: string; maxTokens: number }
  | { type: "stop" };
export type ModelReply =
  | { type: "ready" }
  | { type: "progress"; msLeft: number }
  | { type: "text"; text: string }
  | { type: "done" }
  | { type: "error"; message: string };

const PHONE = "Qwen3-0.6B";
const DESKTOP = "Qwen3.5-2B";
const DESKTOP_UPGRADE = "Qwen3.5-4B";
const UPGRADE_MEMORY_GB = 16; // it shares memory with the model it replaces until the swap
const UPGRADE_DISK_BYTES = 5e9;
const WORTH_WAITING_MS = 45000; // a question waits for the model if it should be ready within this
const DECIDE_MS = 3000; // but gives it at least this long, so there is a speed to judge by
const LONGEST_WAIT_MS = 60000; // whatever the estimate said
const SETUP_MS = 7000; // from downloaded to ready
const CRASH_FLAG = "chat-loading";

function createWorker(): Worker {
  return new Worker(new URL("./webllm.worker.ts", import.meta.url), { type: "module" });
}

export class Model {
  private worker = createWorker();
  private retired = false;
  busy = false;

  /**
   * "grounded" only ever answers from passages, in its own format, and
   * "grounded-small" does in a shorter one, for phones; "chat" takes
   * instructions, and "small" is a chat model too weak to reason first.
   */
  constructor(readonly kind: "grounded" | "grounded-small" | "chat" | "small") {}

  load(modelId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const fail = (reason: unknown) => {
        this.worker.terminate();
        reject(reason);
      };
      this.worker.onerror = fail;
      this.worker.onmessage = ({ data }: MessageEvent<ModelReply>) => {
        if (data.type === "progress") downloadedAt = performance.now() + data.msLeft;
        else if (data.type === "ready") resolve();
        else fail(data);
      };
      this.send({ type: "load", modelId });
    });
  }

  /** Streams a reply. Resolves false if the model failed. */
  generate(
    messages: ChatMessage[],
    onText: (text: string) => void,
    options: { think?: boolean; maxTokens?: number } = {},
  ): Promise<boolean> {
    return this.stream({ type: "generate", messages, ...options }, onText);
  }

  /** Carries on from a prompt exactly as written. Otherwise the same. */
  complete(prompt: string, onText: (text: string) => void, maxTokens: number): Promise<boolean> {
    return this.stream({ type: "complete", prompt, maxTokens }, onText);
  }

  private stream(request: ModelRequest, onText: (text: string) => void): Promise<boolean> {
    this.busy = true;
    return new Promise((resolve) => {
      const finish = (ok: boolean) => {
        this.busy = false;
        if (!ok && active === this) active = null; // e.g. the GPU was lost: fall back to the notes
        if (this.retired) this.worker.terminate();
        resolve(ok);
      };
      this.worker.onerror = () => finish(false);
      this.worker.onmessage = ({ data }: MessageEvent<ModelReply>) => {
        if (data.type === "text") onText(data.text);
        else if (data.type !== "progress") finish(data.type === "done");
      };
      this.send(request);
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
let pending = false; // the first model is still on its way
let downloadedAt: number | null = null; // when its download should be done, once that can be told
let active: Model | null = null;

/** The best model that can answer right now, if any. */
const readyModel = () => (active && !active.busy ? active : null);

/** How long until the first model can answer, in ms. Unknown when there is nothing to download, which means soon. */
const untilReady = () => (downloadedAt === null ? 0 : Math.max(0, downloadedAt - performance.now()) + SETUP_MS);

/**
 * The best model, once one is free. Waits out a reply in progress, or loading
 * that is nearly done; null if the model is too far off to be worth waiting for.
 */
export async function modelSoon(): Promise<Model | null> {
  const start = performance.now();
  while (!readyModel() && (pending || active)) {
    const waited = performance.now() - start;
    if (waited > LONGEST_WAIT_MS) break;
    if (pending && waited > DECIDE_MS && untilReady() > WORTH_WAITING_MS) break;
    await new Promise((resolve) => window.setTimeout(resolve, 120));
  }
  return readyModel();
}

async function swapIn(modelId: string) {
  const model = new Model(modelId === GROUNDED ? "grounded" : modelId === GROUNDED_SMALL ? "grounded-small" : modelId.startsWith(PHONE) ? "small" : "chat");
  await model.load(modelId);
  active?.retire();
  active = model;
  pending = false;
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
  const phone =
    nav.userAgentData?.mobile ||
    /Android|iPhone|iPad|Mobile/i.test(nav.userAgent) ||
    !matchMedia("(any-pointer: fine)").matches ||
    Math.min(screen.width, screen.height) < 600;
  try {
    if (phone && GROUNDED_SMALL_URL && build === "q4f16_1") {
      const ok = await swapIn(GROUNDED_SMALL).then(() => true, () => false);
      if (ok) return;
    }
    if (phone) return await swapIn(`${PHONE}-${build}-MLC`);
    if (GROUNDED_URL && build === "q4f16_1") {
      // Trained for exactly this, it beats bigger general models, so there is nothing to upgrade to.
      const ok = await swapIn(GROUNDED).then(() => true, () => false);
      if (ok) return;
    }
    await swapIn(`${DESKTOP}-${build}-MLC`);
    const { quota = 0, usage = 0 } = await navigator.storage.estimate();
    if ((nav.deviceMemory ?? 0) >= UPGRADE_MEMORY_GB && quota - usage > UPGRADE_DISK_BYTES) {
      await swapIn(`${DESKTOP_UPGRADE}-${build}-MLC`);
    }
  } finally {
    settle();
    window.removeEventListener("pagehide", settle);
  }
}

export function startModels() {
  if (started) return;
  started = pending = true;
  load()
    .catch(() => {}) // the chat still answers from the notes
    .finally(() => (pending = false));
}
