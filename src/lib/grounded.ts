import type { Model } from "./modelTiers";
import type { Passage } from "./retrieval";

/**
 * Asks the grounded model a question in the format it was trained on. It
 * reasons over numbered passages, rules on whether they hold an answer, and
 * gives one as JSON: {"status", "sources", "answer", "full_answer"}.
 */
const THINK_TOKENS = 120; // answers were no better with 300, and took half as long again
const PLANNED_THINK_TOKENS = 70; // with a plan, what is asked has already been thought through
const ANSWER_TOKENS = 260;
const OPENING = '\n</think>\n\n{"status":"';

export type Verdict = {
  answerable: boolean;
  /** The passages it says it used. */
  sources: Passage[];
  /** The answer so far; it grows as the model writes. */
  text: string;
  done: boolean;
  /** Whether it says part of the question went unanswered. Left out by models that can't say. */
  gap?: boolean;
};

const source = ({ source: { title }, heading, text }: Passage) => `${[title, heading].filter(Boolean).join(" — ")}: ${text}`;

function prompt(question: string, passages: Passage[]): string {
  const sources = passages.map((p, i) => `<|source_start|><|source_id|>${i + 1} ${source(p)}<|source_end|>\n`).join("");
  return `<|im_start|>user\n<|query_start|>${question}<|query_end|>\n${sources}<|im_end|>\n<|im_start|>assistant\n<think>`;
}

/** A string field of JSON that may still be being written. */
function field(json: string, name: string): string | null {
  const match = new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`).exec(json);
  if (!match) return null;
  try {
    return JSON.parse(`"${match[1]}"`);
  } catch {
    return null; // cut off inside an escape
  }
}

function read(json: string, passages: Passage[], done: boolean): Verdict | null {
  const status = /"status"\s*:\s*"(UN)?ANSWERABLE"/.exec(json);
  if (!status) return null;
  const ids = /"sources"\s*:\s*\[([\d,\s]*)\]/.exec(json)?.[1].match(/\d+/g) ?? [];
  return {
    answerable: !status[1],
    sources: ids.flatMap((id) => passages[Number(id) - 1] ?? []),
    // It sometimes leaves out the full answer when the short one says it all.
    text: field(json, "full_answer") ?? (done ? (field(json, "answer") ?? "") : ""),
    done,
  };
}

/**
 * Yields the verdict each time there is more of it. Yields nothing if the model
 * fails. It was trained on one prompt format and does worse with instructions
 * added, so a plan is given to it as the start of its own reasoning.
 */
export async function* askGrounded(model: Model, question: string, passages: Passage[], plan = ""): AsyncGenerator<Verdict> {
  const start = prompt(question, passages) + (plan && `\nThe answer should cover ${plan}. Let me check what the sources say about that.\n`);
  const thinkTokens = plan ? PLANNED_THINK_TOKENS : THINK_TOKENS;
  let raw = "";
  let running = true;
  let wake = () => {};
  const listen = (text: string) => {
    raw += text;
    wake();
  };
  const write = async () => {
    let ok = await model.complete(start, listen, thinkTokens + ANSWER_TOKENS);
    // Stopped mid-thought: have it answer from what it had worked out.
    if (ok && !raw.includes("</think>")) {
      raw = raw.replace(/(?<=[.!?:\n])[^.!?\n]*$/, "") + OPENING;
      ok = await model.complete(start + raw, listen, ANSWER_TOKENS);
    }
    return ok;
  };
  const writing = write().finally(() => {
    running = false;
    wake();
  });

  let thinking = true;
  let pieces = 0;
  try {
    while (running) {
      await new Promise<void>((resolve) => (wake = resolve));
      if (thinking) {
        thinking = !raw.includes("</think>");
        if (thinking && ++pieces === thinkTokens) model.stop();
        continue;
      }
      const verdict = read(raw.slice(raw.lastIndexOf("</think>")), passages, false);
      if (verdict) yield verdict;
      if (verdict && !verdict.answerable) return;
    }
    if (!(await writing)) return;
    const verdict = read(raw.slice(raw.lastIndexOf("</think>")), passages, true);
    if (verdict) yield verdict;
  } finally {
    if (running) model.stop();
  }
}

const SMALL_TOKENS = 700; // its analysis and answer together
const SMALL_ANSWER_TOKENS = 120;
const SMALL_ANALYSIS_TOKENS = 450; // past this it is asked to make up its mind
const SPAN_WORDS = 5; // a shorter answer is only a name or a number

/** The sentence of a passage that an answer was lifted from. */
const sentenceWith = (answer: string, passages: Passage[]) =>
  passages.flatMap((p) => p.text.split(/(?<=[.!?])\s+/).map((text) => ({ text, p }))).find(({ text }) => text.toLowerCase().includes(answer.toLowerCase()));

/**
 * The same for the 0.6B, which marks each step of its reply with tags instead
 * of writing JSON, and answers in as few words as it can. A bare name or
 * number is shown as the sentence it came from.
 */
export async function* askGroundedSmall(model: Model, question: string, passages: Passage[]): AsyncGenerator<Verdict> {
  const start = `${prompt(question, passages)}\n\n</think>\n\n<|query_analysis_start|>\n`;
  let raw = "";
  let pieces = 0;
  const listen = (text: string) => {
    raw += text;
    if (++pieces === SMALL_ANALYSIS_TOKENS && !raw.includes("<|status_start|>")) model.stop();
  };
  if (!(await model.complete(start, listen, SMALL_TOKENS))) return;
  if (!raw.includes("<|answer_start|>")) {
    raw += raw.includes("<|status_start|>") ? "" : "\n<|status_start|>";
    if (!(await model.complete(start + raw, (text) => (raw += text), SMALL_ANSWER_TOKENS))) return;
  }
  const status = /<\|status_start\|>\s*(UN)?ANSWERABLE/.exec(raw);
  if (!status) return;
  const answer = (/<\|answer_start\|>([\s\S]*?)(?:<\||$)/.exec(raw)?.[1] ?? "").trim();
  const answerable = !status[1] && !!answer && !/^not enough information/i.test(answer);
  const reasoning = raw.slice(raw.lastIndexOf("<|reasoning_start|>"), status.index);
  const cited = [...new Set([...reasoning.matchAll(/<\|source_id\|>\s*(\d+)/g)].map(([, id]) => Number(id)))].flatMap((id) => passages[id - 1] ?? []);
  const from = cited.length ? cited : passages;
  const whole = answer.split(/\s+/).length < SPAN_WORDS ? sentenceWith(answer.replace(/[.!?]+$/, ""), from) : undefined;
  const text = whole?.text ?? answer;
  yield { answerable, sources: whole ? [whole.p] : from, text: /[.!?]$/.test(text) ? text : `${text}.`, done: true };
}
