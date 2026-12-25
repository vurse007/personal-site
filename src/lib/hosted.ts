import type { Verdict } from "./grounded";
import type { Exchange, Plan } from "./intent";
import { onChatUsed, postChat } from "./cortex";
import { startModels } from "./modelTiers";
import type { Passage, Retrieved } from "./retrieval";

/**
 * The chat's main model, which runs beside the search on the server and has a
 * daily allowance there. As that runs low, a backup model starts loading in
 * the browser to take over; until then nothing is downloaded.
 */
const RUNNING_LOW = 0.7; // share of the allowance used
const PLAN_TIMEOUT_MS = 12000;
const ANSWER_TIMEOUT_MS = 45000; // the whole reply, with thinking
const START_MS = 12000; // by when it should have begun
const TRIES = 2;
const RETRY_AFTER_MS = 10000; // once every try has failed, as opposed to a spent allowance
const CONTEXT = 6; // passages
const CLEAR_MATCH = 0.5; // search score below which the model gets to think the passages over

let used = 0;
let closedUntil = 0;
let asked = false;

/** The allowance starts afresh at midnight UTC. */
const nextMidnight = () => new Date().setUTCHours(24, 0, 0, 0);

const prepareBackup = () => {
  // Visitors who only look around are spared the download, unless a backup is all there is.
  if (used >= 1 || (asked && used >= RUNNING_LOW)) startModels();
};

onChatUsed((share) => {
  // No figure at all means the server has no chat model.
  used = share ?? 1;
  if (used >= 1) closedUntil = share === null ? Infinity : nextMidnight();
  prepareBackup();
});

export const hostedReady = () => Date.now() >= closedUntil;

/** Call when a visitor asks something: from then on, a backup is worth having once the allowance runs low. */
export function noteAsked() {
  asked = true;
  prepareBackup();
}

/** Null if the model can't be reached. "bad" is this question's trouble only. */
async function post(body: object, timeout: number, startWithin?: number): Promise<Response | "bad" | null> {
  try {
    const res = await postChat(body, timeout, startWithin);
    if (res.ok) return res;
    if (res.status === 400) return "bad";
  } catch {
    // offline, or too slow
  }
  return null;
}

/** The plan as the model wrote it, or null. The answer can do without one, so a failure here is let go. */
export async function planHosted(question: string, history: Exchange[]): Promise<string | null> {
  const res = await post({ task: "plan", question, history }, PLAN_TIMEOUT_MS);
  return res instanceof Response ? res.text().catch(() => null) : null;
}

const REFUSED = /^\W*NOT_ON_FILE/;
const GAP = /\s*\[GAP\]\.?/g;
const CITED = /\s*\[(\d[\d,\s]*)\]/g;
const CITATIONS = /\s*\[\d[\d,\s]*\](?:\s*[,;]?\s*(?:and|&)?\s*\[\d[\d,\s]*\])*/g; // with what joins them, as in "[1], [2]"
const UNFINISHED = /\s*(?:(?<=\])\s*[,;]?\s*(?:an?d?|&)?\s*)?(?:\[[^\]]*)?$/; // citations still being written

/** Yields the verdict each time there is more of it. Yields nothing if the model can't be reached. */
export async function* askHosted(question: string, found: Retrieved, plan: Plan | null): AsyncGenerator<Verdict> {
  const passages: Passage[] = found.passages.filter((p) => p.id).slice(0, CONTEXT);
  if (!passages.length) return;
  const body = {
    task: "answer",
    question,
    parts: plan?.parts.map(({ ask, type }) => ({ ask, type })) ?? [],
    ids: passages.map((p) => p.id),
    weak: !found.sure || passages[0].score < CLEAR_MATCH,
  };

  const read = (raw: string, done: boolean): Verdict => ({
    answerable: !REFUSED.test(raw),
    sources: [...new Set([...raw.matchAll(CITED)].flatMap(([, ids]) => ids.match(/\d+/g) ?? []))].flatMap((id) => passages[Number(id) - 1] ?? []),
    text: (done ? raw : raw.replace(UNFINISHED, "")).replace(GAP, "").replace(CITATIONS, "").replace(/\*\*/g, ""),
    done,
    gap: raw.includes("[GAP]"),
  });
  // A spent allowance closes it, and then there is no point in trying again.
  for (let tries = 0; tries < TRIES && hostedReady(); tries++) {
    const res = await post(body, ANSWER_TIMEOUT_MS, START_MS);
    if (res === "bad") return;
    if (!res?.body) continue;
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let raw = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        raw += value;
        // The first word could still turn out to be a refusal.
        if (raw.trim().length > 11) yield read(raw, false);
      }
    } catch {
      // Cut off partway: what has been said stands.
    } finally {
      void reader.cancel().catch(() => {});
    }
    if (raw.trim()) {
      yield read(raw, true);
      return;
    }
  }
  if (hostedReady()) closedUntil = Date.now() + RETRY_AFTER_MS;
}
