import type { Source } from "./cortex";
import { readyModel, type ChatMessage } from "./modelTiers";
import { extract, retrieve, supportFor, type Passage, type Retrieved } from "./retrieval";

/** One sentence or line of an answer, with the note that backs it. */
export type Segment = { text: string; source?: Source; bullet?: boolean };

const NOT_COVERED = "I don’t have that in my notes.";
const UNREACHABLE = "I can’t reach my notes right now. Please try again in a moment.";
const RESUME_INTRO = "I don’t have a resume file in my notes, but here are the highlights.";
const GREETING = "Hi! Ask me about Ayush’s research, projects, or what he does for fun.";
const THANKS = "You’re welcome!";

const FIRST_SENTENCE_MS = 7000; // after this, answer from the notes directly
const MAX_SENTENCES = 3;
const CONTEXT_PASSAGES = 6;
const CONTEXT_CUTOFF = 0.65; // share of the best passage's score; weaker ones only mislead a small model

const SYSTEM = `Answer the question about Ayush Patel using only the notes given.
Rules:
- Two or three short, complete sentences in plain text. No lists, headings, links or note numbers.
- Refer to Ayush as "Ayush" or "he".
- Stay close to the wording of the notes. Never add facts, guesses or opinions.
- If the notes do not answer the question, reply exactly: I don't have that in my notes.`;

function prompt(question: string, passages: Passage[], previous?: string): ChatMessage[] {
  const notes = passages.map((p) => `[${p.source.title}] ${p.text}`).join("\n");
  const context = previous ? `Previous question: ${previous}\n` : "";
  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: `Notes:\n${notes}\n\n${context}Question: ${question}` },
  ];
}

const clean = (text: string) =>
  text
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[[^\]]*\]|https?:\/\/\S+|\*\*|^#+\s*|^[-*]\s+/gm, "");

/** End of the first complete sentence, or -1. Skips "St. Joseph", "a.m." and the like. */
function sentenceEnd(text: string): number {
  const match = /(?<!\b(?:St|Dr|Mr|Ms|Mrs|vs|etc|e\.g|i\.e|[A-Z]))[.!?]["”)]?(?=\s)|\n/.exec(text);
  return match ? match.index + match[0].length : -1;
}

/** Yields the model's sentences, keeping only those a note backs. */
async function* generated(question: string, found: Retrieved, previous?: string): AsyncGenerator<Segment> {
  const model = readyModel();
  if (!model) return;
  const passages = found.passages
    .filter((p) => p.score >= found.passages[0].score * CONTEXT_CUTOFF)
    .slice(0, CONTEXT_PASSAGES);

  let raw = "";
  let state: "running" | "done" | "failed" = "running";
  let wake = () => {};
  void model
    .generate(prompt(question, passages, previous), (text) => {
      raw += text;
      wake();
    })
    .then((ok) => {
      state = ok ? "done" : "failed";
      wake();
    });

  const deadline = performance.now() + FIRST_SENTENCE_MS;
  const said = new Set<string>();
  let used = 0;
  try {
    while (true) {
      const text = clean(raw);
      const end = sentenceEnd(text.slice(used));
      let sentence = "";
      if (end >= 0) {
        sentence = text.slice(used, used + end).trim();
        used += end;
      } else if (state === "running") {
        const left = deadline - performance.now();
        if (!said.size && left <= 0) return;
        await new Promise<void>((resolve) => {
          const timer = said.size ? 0 : window.setTimeout(resolve, left);
          wake = () => {
            window.clearTimeout(timer);
            resolve();
          };
        });
        continue;
      } else {
        // A reply cut off by the length limit ends mid-sentence: leave that part out.
        const rest = text.slice(used).trim();
        if (state === "done" && /[.!?]["”)]?$/.test(rest)) sentence = rest;
        used = text.length;
      }
      const claim = sentence && !sentence.endsWith("?") && !said.has(sentence); // small models echo the question
      const source = claim ? supportFor(sentence, passages) : null;
      if (source) {
        said.add(sentence);
        yield { text: sentence, source };
        if (said.size === MAX_SENTENCES) return;
      }
      if (state !== "running" && used >= text.length) return;
    }
  } finally {
    model.stop();
  }
}

/** Answers with the best tier that is ready at this moment. */
export async function* answer(question: string, previous?: string): AsyncGenerator<Segment> {
  if (/^\W*(hi|hey|hello|yo|good (morning|afternoon|evening))( there)?\W*$/i.test(question)) {
    yield { text: GREETING };
    return;
  }
  if (/^\W*(thanks|thank you|thx|ty)\b.{0,12}$/i.test(question)) {
    yield { text: THANKS };
    return;
  }

  let found: Retrieved;
  try {
    found = await retrieve(question, previous);
  } catch {
    yield { text: UNREACHABLE };
    return;
  }
  if (found.kind === "none") {
    yield { text: NOT_COVERED };
    return;
  }

  if (found.mode === "resume") {
    yield { text: RESUME_INTRO };
  } else {
    let any = false;
    for await (const segment of generated(question, found, previous)) {
      any = true;
      yield segment;
    }
    if (any) return;
  }
  for (const p of extract(found)) {
    yield { text: p.text, source: p.source, bullet: p.bullet || found.mode === "resume" };
  }
}
