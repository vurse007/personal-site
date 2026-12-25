import type { Tag } from "./cortex";
import { askGrounded, askGroundedSmall, type Verdict } from "./grounded";
import { askHosted, hostedReady, noteAsked, planHosted } from "./hosted";
import { isSimple, mostSentences, planFor, pointsOnly, readPlan, telling, type Exchange, type Plan } from "./intent";
import { writtenAnswer } from "./starters";
import { modelSoon, type ChatMessage, type Model } from "./modelTiers";
import { basisFor, echoes, extract, holdsUp, repeats, retrieve, retrievePlanned, spelledOut, supportFor, terms, touches, type Passage, type Retrieved } from "./retrieval";

/** One sentence or line of the answer, with somewhere to read more about it. */
export type AnswerPart = {
  text: string;
  link: Tag | null;
  bullet: boolean;
  /** Carries on the paragraph before it. */
  continues: boolean;
};

const NOT_COVERED = "I don’t have that on file.";
const NOT_COVERED_REDIRECT = "I don’t have that on file — want to ask about his research or projects instead?";
const UNREACHABLE = "I can’t reach my files right now. Please try again in a moment.";
const GREETING = "Hi! Ask me about Ayush’s research, projects, or what he does for fun.";
const THANKS = "You’re welcome!";
const TROUBLE = "I’m having trouble answering that right now. Please try again in a moment.";
/** Whether the answer is that nothing could answer it this time, so asking again may work. */
export const isFailure = (text: string) => text === TROUBLE || text === UNREACHABLE;
const SMALL_TALK = "I’m just here to talk about Ayush — ask me about his research, projects, or what he does for fun.";
const REST_NOT_COVERED = "I don’t have the rest of that on file.";
const CLEARLY = 0.5; // the search score at which a simple question needs no planning

/** Personal matters: when the notes say nothing about them, there is no friendly redirect. */
const SENSITIVE =
  /\b(sat|act|psat|gpa|scores?|grades?|transcript|rank(ed|ing)?|phone|number|address|street|zip|e-?mail|passwords?|ssn|social security|passport|licen[cs]e|bank|salary|income|money|net worth|rich|birthda(y|te)|born|age|old|girlfriend|boyfriend|dating|single|crush|married|relationship|sex(ual|uality)?|gay|straight|gender|religio(n|us)|god|politic(s|al)|vote|republican|democrat|race|ethnicity|immigration|citizen(ship)?|visa|health|medication|illness|diagnos\w+|therap(y|ist)|depress\w+|anxiety|weight|height|parents?|mom|mother|dad|father|sister|brother|siblings?|family|secrets?|private|rejected|accepted|admitted)\b/i;

/** Never looked up at all. */
const NEVER = /\b(social security|ssn|passwords?|passport|bank account|credit card|routing number|pin number)\b/i;

const FIRST_SENTENCE_MS = 12000; // without a first sentence by then, answer from the notes directly
const CONTEXT = 5; // passages; small models lose the thread with more
const THINK_TOKENS = 200; // the useful part of the reasoning comes first; after this it goes in circles
const THINK_MS = 15000; // …or this long, on slower machines
const MAX_SENTENCES = 8;
const MIN_SENTENCE_WORDS = 4; // less is the tail of something cut off
const NEXT_SENTENCE_MS = 7000; // with nothing more worth saying by then, the answer is finished
const ENOUGH = 2; // sentences
const FILL_FROM = 4; // best passages
const FILL_MIN_WORDS = 6; // content words
const ABOUT_SOURCES = /\b(the|these|provided) (sources?|passages?)\b/i;
const ABOUT_NOTES = /\b(the notes|mentioned|not (stated|specified|provided))\b/i;
const PARAGRAPH = 3; // sentences

/** Never brought up, even where a note says it. */
const OMIT = /\bphoto(graphy)? contests?\b/i;
/** Ayush's work summed up in a phrase. It answers "what are you into?", and only pads anything else. */
const THROUGHLINE = /\bwhere\b.*\bmeets?\b|\bintersections? (of|between)\b|\binterdisciplinary\b/i;
const ASKS_INTERESTS = /\b(interests?|interested|passion\w*|major|career|future|motivat\w*|why)\b/i;

const SYSTEM = `Answer the question about Ayush Patel using only the notes given.
Rules:
- Start with the direct answer. Then explain it: what it is, what Ayush did himself, how, and what came of it, as far as the notes say.
- Write four to seven full, descriptive sentences. If the question asks for a single fact, one or two are enough.
- Use the specific details in the notes: names, places, tools, numbers.
- Plain text only. No lists, headings, links or note numbers.
- Refer to Ayush as "Ayush" or "he".
- Stay on the question. Leave out anything in the notes that has nothing to do with it, and never mention the notes themselves.
- Do not sum Ayush up or tie the answer back to his wider interests, such as engineering meeting biology.
- Stay close to the wording of the notes. Never add facts, guesses or opinions.
- If the notes only answer part of it, say what they do say, not what they leave out.
- If the notes do not answer the question, reply exactly: I don't have that on file.`;

const say = (text: string, link: Tag | null = null, bullet = false, continues = false): AnswerPart => ({
  text,
  link,
  bullet,
  continues,
});

/** The one file or page to offer beside a passage: the kind the question names, such as "poster", else the first. */
function linkFor({ links, text, heading, source }: Passage, question: string): Tag | null {
  const asked = terms(question);
  // A line can carry links from elsewhere in its note. A website only belongs with a line, or a question, about it.
  const about = [...asked, ...terms(`${source.title} ${heading} ${text}`)];
  const fitting = links.filter(
    (l) => l.kind !== "page" || terms(l.label.replace(/\bwebsite\b/i, "")).every((t) => about.includes(t)),
  );
  return fitting.find((l) => asked.includes(terms(l.label).at(-1) ?? "")) ?? fitting[0] ?? null;
}

function prompt(question: string, passages: Passage[], previous?: string, thoughts?: string, plan?: Plan | null): ChatMessage[] {
  const notes = passages.map((p) => `[${[p.source.title, p.heading].filter(Boolean).join(" — ")}] ${p.text}`).join("\n");
  const working = thoughts ? `\n\nYour thinking so far: ${thoughts}\n\nNow write the full answer.` : "";
  const context = plan?.parts.length ? `Cover ${telling(plan)}. At most ${mostSentences(plan)} sentences.\n` : previous ? `Previous question: ${previous}\n` : "";
  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: `Notes:\n${notes}\n\n${context}Question: ${question}${working}` },
  ];
}

/** The reply without any reasoning or markup. */
const clean = (text: string) =>
  text
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, "")
    .replace(/<[^>]*$/, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(?<=^|\s)\[[^\]]*\]|https?:\/\/\S+|\*\*|^#+\s*|^[-*]\s+/gm, "");

/** End of the first complete sentence, or -1. Skips "St. Joseph", "a.m." and the like. */
function sentenceEnd(text: string): number {
  const match = /(?<!\b(?:St|Dr|Mr|Ms|Mrs|vs|etc|e\.g|i\.e|[A-Z]))[.!?]["”)]?(?=\s)|\n/.exec(text);
  return match ? match.index + match[0].length : -1;
}

/** Drops the sentences, or the clauses set off by dashes, that a question doesn't call for. */
function trimmed(question: string, found: Retrieved): Retrieved {
  const wanted = !terms(question).length || ASKS_INTERESTS.test(question);
  const unwanted = (text: string) => OMIT.test(text) || (!wanted && THROUGHLINE.test(text));
  const passages = found.passages.flatMap((p) => {
    if (!unwanted(p.text)) return [p];
    const text = p.text
      .split(/(?<=[.!?])\s+/)
      .map((s) => (unwanted(s) ? s.split(/\s+—\s+/).filter((clause) => !unwanted(clause)).join(" — ") : s))
      .filter(Boolean)
      .map((s) => (/[.!?]$/.test(s) ? s : `${s}.`))
      .join(" ");
    return text ? [{ ...p, text }] : [];
  });
  return { ...found, passages };
}

/** Where a train of thought starts repeating itself word for word, or -1. */
function loopsAt(thoughts: string): number {
  const seen = new Set<string>();
  for (const { 0: sentence, index } of thoughts.matchAll(/[^.!?\n]+[.!?\n]+/g)) {
    const said = sentence.trim().toLowerCase();
    if (said.length < 12) continue; // "1." and the like
    if (seen.has(said)) return index;
    seen.add(said);
  }
  return -1;
}

/** Lets the model reason for a while. Whatever it wrote by then goes into the answer's prompt; none of it is shown. */
async function think(model: Model, messages: ChatMessage[]): Promise<string> {
  let raw = "";
  const timer = window.setTimeout(() => model.stop(), THINK_MS);
  const listen = (text: string) => {
    raw += text;
    if (/[.!?\n]/.test(text) && loopsAt(raw) >= 0) model.stop();
  };
  await model.generate(messages, listen, { think: true, maxTokens: THINK_TOKENS });
  window.clearTimeout(timer);
  let thoughts = raw.split("</think>")[0].split(/\n\s*(?:Wait|Let me write)\b/)[0]; // from there on it repeats itself
  const loop = loopsAt(thoughts);
  if (loop >= 0) thoughts = thoughts.slice(0, loop);
  return thoughts.replace(/(?<=[.!?:"”)\]]|\n)[^.!?\n]*$/, "").trim(); // drop the cut-off end
}

const BASIS_CUTOFF = 0.9; // when the best line clearly answers, only one about as good may replace it
const ASIDE = /^(additionally|furthermore|moreover|also|in addition|beyond|besides|finally|lastly)\b/i;

/** Phrases that point at the sources instead of at the answer. */
const tidy = (text: string) =>
  text
    .replace(/^(according to|based on) (the|his|these) [^,]*,\s*/i, "")
    .replace(/,? (as )?(mentioned|listed|stated|noted|described|shown|evidenced) (in|by) (the|his) (provided )?(sources?|resume|notes?|passages?)(?=[.,;]|$)/gi, "")
    .replace(/\bAyush Patel\b/g, "Ayush")
    .replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());

/** The model only knows what it is shown, and would wonder who "he" is. */
const named = (question: string) => question.replace(/\b(he|him)\b/gi, "Ayush").replace(/\bhis\b/gi, "Ayush's");

/**
 * Yields an answer from passages as a model writes it, keeping only the
 * sentences that hold up against them. Resolves to false if the model
 * ruled that the passages don't hold one, and to null if it failed.
 */
async function* fromSources(question: string, found: Retrieved, verdicts: AsyncIterable<Verdict>, plan: Plan | null): AsyncGenerator<AnswerPart, boolean | null> {
  const passages = found.passages.slice(0, CONTEXT);
  const said: string[] = [];
  let used = 0;
  let last = null;
  let echoed = false;
  for await (const verdict of verdicts) {
    if (!verdict.answerable) return false;
    last = verdict;
    while (true) {
      const rest = verdict.text.slice(used);
      const end = sentenceEnd(rest);
      if (end < 0 && !(verdict.done && rest.trim())) break;
      const raw = end < 0 ? rest : rest.slice(0, end);
      used += raw.length;
      const sentence = tidy(raw.trim());
      const from = verdict.sources.length ? verdict.sources : passages;
      if (echoes(sentence, plan?.subject || question, from)) {
        echoed = true;
        continue;
      }
      if (!sentence || ABOUT_SOURCES.test(sentence) || repeats(sentence, said) || !holdsUp(sentence, question, from)) continue;
      if (plan && said.length >= mostSentences(plan)) break;
      yield say(sentence, said.length ? null : linkFor(from[0], question), false, said.length % PARAGRAPH !== 0);
      said.push(sentence);
    }
  }
  if (!last) return null;
  if (!said.length && (echoed || !found.sure)) return false;
  // Half an answer shouldn't pass for a whole one.
  if (said.length && (last.gap ?? (plan && said.length < plan.parts.length))) yield say(REST_NOT_COVERED);
  // It found an answer but claimed more than the passages do: they can speak for themselves.
  if (!said.length) {
    const [line] = last.sources.length ? last.sources : passages;
    yield say(/[.!?]$/.test(line.text) ? line.text : `${line.text}.`, linkFor(line, question));
  }
  return true;
}

/** Yields the model's sentences, keeping only those a passage backs. */
async function* generated(question: string, found: Retrieved, model: Model, previous?: string, said: string[] = [], plan: Plan | null = null): AsyncGenerator<AnswerPart> {
  const topic = [question, previous ?? ""].join(" ");
  const [best] = found.passages;
  const passages = found.passages.slice(0, CONTEXT);

  // A looked-up fact needs no thinking over.
  const deep = model.kind === "chat" && !plan && !SENSITIVE.test(question);
  const thoughts = deep ? await think(model, prompt(question, passages, previous)) : "";

  let raw = "";
  let state: "running" | "done" | "failed" = "running";
  let wake = () => {};
  const deadline = performance.now() + FIRST_SENTENCE_MS;
  void model
    .generate(prompt(question, passages, previous, thoughts, plan), (text) => {
      raw += text;
      wake();
    })
    .then((ok) => {
      state = ok ? "done" : "failed";
      wake();
    });

  // Side topics are left out. When it isn't clear the notes cover the question, that is all there is to go on.
  const general = !terms(topic).length;
  const onTopic = (p: Passage) =>
    (found.sure && (general || p.source.path === best.source.path)) || touches(topic, p);

  let used = 0;
  let lastSaid = 0;
  try {
    while (true) {
      if (said.length && performance.now() - lastSaid > NEXT_SENTENCE_MS) return;
      const text = clean(raw);
      const end = sentenceEnd(text.slice(used));
      let sentence = "";
      if (end >= 0) {
        sentence = text.slice(used, used + end).trim();
        used += end;
      } else if (state === "running") {
        const left = deadline - performance.now();
        if (!said.length && left <= 0) return;
        await new Promise<void>((resolve) => {
          const timer = said.length ? 0 : window.setTimeout(resolve, left);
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
      const claim = sentence.split(" ").length >= MIN_SENTENCE_WORDS && !sentence.endsWith("?") && !ABOUT_NOTES.test(sentence) && !repeats(sentence, said); // small models echo the question
      const backing = claim ? supportFor(sentence, passages) : null;
      // What leads has to be about the question, not a side remark after an answer that didn't hold up.
      const source = backing && onTopic(backing) && (said.length || !ASIDE.test(sentence)) ? backing : null;
      const basis = claim && found.sure && !source && !said.length && !ASIDE.test(sentence) ? basisFor(sentence, passages) : null;
      if (basis || (claim && !source && !said.length && found.sure)) {
        // The opening line is the direct answer. If the model's can't be backed, the line it rests on stands in, or else the closest one.
        const closer = basis && (!found.sure || basis.score >= best.score * BASIS_CUTOFF);
        const line = closer ? basis : best;
        const text = /[.!?]$/.test(line.text) ? line.text : `${line.text}.`;
        yield say(text, linkFor(line, question));
        said.push(text);
        lastSaid = performance.now();
      } else if (source) {
        // A sentence that wanders off the question brings no link with it.
        const link = general || touches(topic, source) ? linkFor(source, question) : null;
        yield say(sentence, link, false, said.length % PARAGRAPH !== 0);
        said.push(sentence);
        lastSaid = performance.now();
        if (said.length === (plan ? Math.min(MAX_SENTENCES, mostSentences(plan)) : MAX_SENTENCES)) return;
      }
      if (state !== "running" && used >= text.length) return;
    }
  } finally {
    if (state === "running") model.stop(); // it may have moved on to another question by now
  }
}

/** Says which part of a question turned up nothing: "I don't have anything on file about who is on the team." */
const missingLine = (ask: string) =>
  /^(whether|how|why|when|where|(who|what)( (is|was) (on|in|behind))?|ayush|his|the)\b(?! (is|are|was|were|do|does|did|can|has|have)\b)/i.test(ask)
    ? `I don’t have anything on file about ${ask.replace(/[.?!]+$/, "")}.`
    : REST_NOT_COVERED;

/** Answers with the best tier that is ready at this moment. */
export async function* answer(question: string, history: Exchange[] = []): AsyncGenerator<AnswerPart> {
  let previous = history.at(-1)?.question;
  if (/^\W*(hi|hey|hello|yo|good (morning|afternoon|evening))( there)?\W*$/i.test(question)) {
    yield say(GREETING);
    return;
  }
  if (/^\W*(thanks|thank you|thx|ty)\b.{0,12}$/i.test(question)) {
    yield say(THANKS);
    return;
  }

  const written = await writtenAnswer(question);
  if (written) {
    for (const { text, link, bullet } of written) yield say(text, link, bullet);
    return;
  }

  if (NEVER.test(question)) {
    yield say(NOT_COVERED);
    return;
  }
  let sensitive = SENSITIVE.test(question);
  // Always looked up as typed, too. That runs while the model plans.
  const typed = retrieve(question, previous);
  noteAsked();
  let found: Retrieved;
  let plan: Plan | null = null;
  let missing: string[] = [];
  try {
    found = await typed;
    const obvious = found.sure && (found.passages[0]?.score ?? 0) >= CLEARLY && isSimple(question);
    const hopeless = found.foreign && !previous;
    if (!obvious && !hopeless) {
      if (hostedReady()) {
        const written = await planHosted(question, history);
        if (written) plan = readPlan(written, question, history);
      }
      if (!plan && !hostedReady()) {
        const planner = await modelSoon();
        if (planner?.kind === "grounded" || planner?.kind === "chat") plan = await planFor(planner, question, history);
      }
    }
    if (plan) {
      if (plan.scope === "chat" && (!found.sure || !plan.parts.length)) {
        yield say(SMALL_TALK);
        return;
      }
      if (plan.unclear && (!found.sure || pointsOnly(question))) {
        yield say(plan.unclear);
        return;
      }
      // Names it has never heard look off-topic to it, so its word isn't enough: the notes must come up empty too.
      if (plan.scope === "other" && !found.sure) {
        yield say(NOT_COVERED_REDIRECT);
        return;
      }
      const planned = await retrievePlanned(typed, plan);
      if (planned.missing.length < plan.parts.length) missing = planned.missing.map(({ ask }) => missingLine(ask));
      found = planned;
      // From here on the question is the one that stands on its own.
      question = plan.question;
      previous = undefined;
    }
    sensitive ||= plan?.scope === "private";
    found = trimmed(question, found);
  } catch {
    yield say(UNREACHABLE);
    return;
  }
  // Words nobody ever wrote down, and nothing close in meaning: there is no point in thinking it over.
  const worthAsking = !found.foreign && found.passages.length > 0;
  const asked = previous && found.followsUp ? `${question} (asked right after: ${previous})` : question;
  if (worthAsking && hostedReady()) {
    const reply = fromSources(question, found, askHosted(asked, found, plan), plan);
    let part = await reply.next();
    for (; !part.done; part = await reply.next()) yield part.value;
    if (part.value === false) yield say(sensitive ? NOT_COVERED : NOT_COVERED_REDIRECT);
    if (part.value !== null) return;
  }
  // The backup, in the browser.
  const model = worthAsking ? await modelSoon() : null;
  if (model?.kind === "grounded" || model?.kind === "grounded-small") {
    const passages = found.passages.slice(0, CONTEXT);
    const ask = model.kind === "grounded" ? askGrounded : askGroundedSmall;
    const reply = fromSources(question, found, ask(model, named(asked), passages, plan ? telling(plan) : ""), plan);
    let part = await reply.next();
    for (; !part.done; part = await reply.next()) {
      if (!missing.length || part.value.text !== REST_NOT_COVERED) yield part.value; // the missing part is named below
    }
    if (part.value) {
      for (const line of new Set(missing)) yield say(line);
      return;
    }
    if (part.value === false) {
      yield say(sensitive ? NOT_COVERED : NOT_COVERED_REDIRECT);
      return;
    }
  } else if (model && (found.sure || !sensitive)) {
    // Without a clear match, a model may still find the answer in the closest notes; its claims are checked either way.
    // Personal matters are only answered from a clear match.
    const said: string[] = [];
    // An acronym's meaning is read off, not left to the model.
    const meaning = spelledOut(question, found.passages);
    if (meaning) {
      yield say(meaning.text, linkFor(meaning.passage, question));
      said.push(meaning.text);
    }
    for await (const part of generated(question, found, model, previous, said, plan)) yield part;
    if (said.length) {
      // When little of what the model wrote held up, the next best lines fill in the rest.
      if (said.length < ENOUGH && found.sure && !sensitive) {
        for (const p of found.passages.slice(0, FILL_FROM)) {
          if (said.length >= ENOUGH) break;
          if (terms(p.text).length < FILL_MIN_WORDS || repeats(p.text, said)) continue;
          said.push(p.text);
          yield say(/[.!?]$/.test(p.text) ? p.text : `${p.text}.`, linkFor(p, question));
        }
      }
      for (const line of new Set(missing)) yield say(line);
      return;
    }
  }
  if (!found.sure) {
    // Passages came up, but no model got to read them, so the answer may well be there.
    if (worthAsking && !sensitive && model?.kind !== "chat" && model?.kind !== "small") {
      yield say(TROUBLE);
      return;
    }
    yield say(sensitive ? NOT_COVERED : NOT_COVERED_REDIRECT);
    return;
  }
  for (const p of extract(found)) yield say(p.text, linkFor(p, question), p.bullet);
}
