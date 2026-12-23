import type { Model } from "./modelTiers";
import { terms } from "./retrieval";

/**
 * Works out what a visitor is asking before anything is looked up. The model
 * already loaded for answering writes a plan, and each later step acts on it:
 * what is searched for, what the passages have to contain, and how the answer
 * is told. The plan is a guide, never a source: nothing in it is shown as fact.
 */
export const ANSWER_TYPES = ["fact", "story", "list", "explanation", "comparison", "opinion", "yes/no"] as const;
export type AnswerType = (typeof ANSWER_TYPES)[number];
const SCOPES = ["ayush", "private", "chat", "other"] as const;

export type Part = {
  /** What is asked, as a phrase: "who is on the team". */
  ask: string;
  type: AnswerType;
  /** Words the notes would use. */
  search: string;
  /** What a passage has to say to answer it. */
  needs: string;
};

export type Plan = {
  /** The whole question, understandable without the conversation. */
  question: string;
  /** What it is about, by name. */
  subject: string;
  parts: Part[];
  scope: (typeof SCOPES)[number];
  /** A question to ask back, when it can't be told what is meant. Usually empty. */
  unclear: string;
};

/** An earlier question and what was answered. */
export type Exchange = { question: string; answer: string };

const PLAN_TOKENS = 230;
const PLAN_MS = 12000; // a plan that takes longer isn't worth waiting for
const MAX_PARTS = 3;
const REMEMBERED = 240; // characters of an earlier answer; it only has to show what "it" is
const MAX_ASK_BACK = 90; // characters

const INSTRUCTIONS = `You plan how to look up a visitor's question on Ayush Patel's personal website. Never answer it. Reply with one JSON object:
"question": the full question, understandable on its own. Replace "he" with Ayush, and "it" or "that" with what the conversation was about. Leave out what was asked earlier.
"subject": the main thing it asks about, by name.
"parts": the separate things asked, one to three; empty only for "chat" and "other". Each has "ask", "type" (fact, story, list, explanation, comparison, opinion or yes/no), "search" (words the notes would use) and "needs" (what a note must say to answer it).
"scope": "ayush" for him, his work, studies, projects, tastes and any name or term you don't know; "private" for family, dating, health, religion or politics; "chat" for small talk such as "how's it going"; "other" for general knowledge or tasks.
"unclear": usually "". If it points at something the conversation never named, a short question to ask back.`;

/** Made-up questions, so that no example hands the model an answer about the real ones. */
const EXAMPLES: [conversation: string, question: string, plan: Plan][] = [
  [
    "",
    "can you tell me more about the other one",
    { question: "Can you tell me more about the other one?", subject: "", parts: [], scope: "ayush", unclear: "Which one do you mean?" },
  ],
  ["", "whats the capital of france", { question: "What is the capital of France?", subject: "France", parts: [], scope: "other", unclear: "" }],
  [
    "",
    "whats MRTQ and whos on it",
    {
      question: "What is MRTQ, and who is on it?",
      subject: "MRTQ",
      parts: [
        { ask: "what MRTQ is", type: "explanation", search: "MRTQ stands for", needs: "what it is or does" },
        { ask: "who is on MRTQ", type: "list", search: "MRTQ team members people", needs: "team size or names" },
      ],
      scope: "ayush",
      unclear: "",
    },
  ],
  [
    "",
    "does he like chess or tennis more",
    {
      question: "Does Ayush like chess or tennis more?",
      subject: "chess and tennis",
      parts: [{ ask: "which one he likes more", type: "comparison", search: "chess tennis hobby favorite", needs: "how he feels about either" }],
      scope: "ayush",
      unclear: "",
    },
  ],
  [
    "Visitor: what does he do in robotics\nSite: He programs the drivetrain.",
    "did it win anything",
    {
      question: "Did Ayush's robotics team win anything?",
      subject: "robotics",
      parts: [{ ask: "whether the robotics team won anything", type: "yes/no", search: "robotics award won finalist championship", needs: "an award or result" }],
      scope: "ayush",
      unclear: "",
    },
  ],
];

const OPENING = '{"question":"';

const turn = (conversation: string, question: string) =>
  `<|im_start|>user\n${conversation && `Conversation:\n${conversation}\n\n`}Question: ${question}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n`;

/** What a visitor types can't be allowed to close its own turn. */
const inert = (text: string) => text.replace(/<\|[^|]*\|>|<\/?think>/g, " ");

const FIXED = `<|im_start|>system\n${INSTRUCTIONS}<|im_end|>\n${EXAMPLES.map(([conversation, question, plan]) => `${turn(conversation, question)}${JSON.stringify(plan)}<|im_end|>\n`).join("")}`;

const recap = (history: Exchange[]) =>
  history.map(({ question, answer }) => `Visitor: ${question}\nSite: ${answer.slice(0, REMEMBERED) || "(no answer yet)"}`).join("\n");

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Reads the model's JSON, keeping only what fits the plan's shape. Null when there is no usable question in it. */
export function readPlan(raw: string, question: string, history: Exchange[] = []): Plan | null {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw.slice(0, raw.lastIndexOf("}") + 1));
  } catch {
    return null;
  }
  const rewritten = text(data.question);
  // It may fill in what the conversation was about, but not turn the question into another one.
  const heard = new Set(terms(`${question} ${recap(history)}`));
  const said = terms(rewritten);
  if (!rewritten || said.filter((t) => heard.has(t)).length * 2 < said.length) return null;

  const parts = (Array.isArray(data.parts) ? data.parts : []).slice(0, MAX_PARTS).flatMap((part): Part[] => {
    const ask = text(part?.ask);
    const type = ANSWER_TYPES.find((t) => t === part?.type) ?? "fact";
    return ask ? [{ ask, type, search: text(part.search), needs: text(part.needs) }] : [];
  });
  // Small models carry on asking what was asked before. That has been answered.
  const now = terms(question);
  const before = terms(history.map((e) => e.question).join(" "));
  const stale = (ask: string) => {
    const about = terms(ask);
    return about.some((t) => before.includes(t)) && !about.some((t) => now.includes(t));
  };
  const subject = text(data.subject);
  const fresh = parts.length > 1 ? parts.filter(({ ask }) => !stale(ask)) : parts;
  const back = text(data.unclear);
  return {
    question: fresh.length && fresh.length < parts.length ? `${question.replace(/\?*$/, "")} (${subject})?` : rewritten,
    subject,
    parts: fresh.length ? fresh : parts,
    scope: SCOPES.find((s) => s === data.scope) ?? "ayush",
    // It also uses this field for remarks. Only a question it had no plan for is one to ask back.
    unclear: !parts.length && back.endsWith("?") && back.length <= MAX_ASK_BACK ? back : "",
  };
}

/** Plans a question. Null if the model can't, or takes too long: the question is then looked up as it was typed. */
export async function planFor(model: Model, question: string, history: Exchange[]): Promise<Plan | null> {
  let raw = OPENING;
  const timer = window.setTimeout(() => model.stop(), PLAN_MS);
  const prompt = `${FIXED}${turn(inert(recap(history)), inert(question))}${OPENING}`;
  const ok = await model.complete(prompt, (piece) => (raw += piece), PLAN_TOKENS);
  window.clearTimeout(timer);
  return ok ? readPlan(raw, question, history) : null;
}

const JOINS = /\b(and|or|vs|versus|but|also|then|than|compared?)\b|[,;&/]|\?.*\w/i;
const POINTS = /\b(it|its|that|this|they|them|their|those|these|one|ones|other|another|else|more|same|there|former|latter|second|third)\b/i;
const SIMPLE_WORDS = 9;

/** Whether a question names nothing: "what about the other one?" */
export const pointsOnly = (question: string) => terms(question).every((t) => POINTS.test(t));

/** Whether a question asks one thing, in so few words that planning would only repeat it. */
export const isSimple = (question: string) =>
  question.trim().split(/\s+/).length <= SIMPLE_WORDS && !JOINS.test(question) && !POINTS.test(question);

/** How to tell each type of answer, and how many sentences it is worth. */
const TELLING: Record<AnswerType, [how: string, sentences: number]> = {
  fact: ["state the fact directly", 2],
  "yes/no": ["say yes or no first, then what shows it", 3],
  list: ["name each one, with a detail about it", 5],
  opinion: ["give his own view, as he put it", 4],
  comparison: ["take each side in turn, then say how they compare", 5],
  story: ["tell it in order: what led to it, what he did, what came of it", 6],
  explanation: ["say what it is first, then how it works and what he did", 6],
};

export const mostSentences = ({ parts }: Plan) =>
  parts.length ? parts.reduce((sum, { type }) => sum + TELLING[type][1], 0) : TELLING.explanation[1];

/** The plan as instructions for writing the answer. */
export const telling = ({ parts }: Plan) => parts.map(({ ask, type }) => `${ask}: ${TELLING[type][0]}`).join("; ");
