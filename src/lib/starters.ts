import { linksIn, plain, readNote, type Tag } from "./cortex";
import { oneTypoApart, terms } from "./retrieval";

/**
 * Written answers to the conversation starters, and to the same questions put
 * another way. The words are not here: they are in a note in Cortex, one
 * answer under each heading, so they can be changed without touching the site.
 * If the note can't be read, the question is answered like any other.
 */
const NOTE = "03 Memory/Long-Term/Brainstem/Website Answers.md";

type Line = { text: string; bullet: boolean; link: Tag | null };
type Written = { topics: Set<string>; lines: Line[] };

/** The note's answers, by their headings in lower case. */
export function readAnswers(note: string): Map<string, Written> {
  const answers = new Map<string, Written>();
  for (const section of note.split(/^## +/m).slice(1)) {
    const [heading, ...rows] = section.split(/\r?\n/).map((row) => row.trim());
    if (/^(links|ask me about)$/i.test(heading)) continue;
    const written: Written = { topics: new Set(), lines: [] };
    for (const row of rows.filter(Boolean)) {
      const [, label, value] = /^(asked about|link):\s*(.*)$/i.exec(row) ?? [];
      if (/^asked/i.test(label ?? "")) written.topics = new Set(terms(value));
      else if (label) {
        const last = written.lines.at(-1);
        if (last) last.link = linksIn(value)[0] ?? null;
      } else written.lines.push({ text: plain(row.replace(/^[-*]\s+/, "")), bullet: /^[-*]\s/.test(row), link: null });
    }
    if (written.lines.length) answers.set(heading.toLowerCase(), written);
  }
  return answers;
}

/** What the ask bar suggests asking about, from the note's list of that name. */
export function readHints(note: string): string[] {
  const [, list = ""] = /^## +ask me about\s*$([\s\S]*?)(?=^## |(?![\s\S]))/im.exec(note) ?? [];
  return [...list.matchAll(/^[-*]\s+(.+)$/gm)].map(([, name]) => plain(name.trim()));
}

type Note = { answers: Map<string, Written>; hints: string[] };
let loading: Promise<Note> | null = null;

/** Fetches the note once per page view. Called early, so a starter answers at once. */
export function loadAnswers(): Promise<Note> {
  loading ??= readNote(NOTE)
    .then((note) => ({ answers: readAnswers(note), hints: readHints(note) }))
    .catch(() => {
      loading = null; // try again with the next question
      return { answers: new Map(), hints: [] };
    });
  return loading;
}

const ABOUT_IMAGE =
  /\b(am i|are we|i[’']?m) looking at\b|\bon the (left|screen)\b|\b(this|that|the) (tissue )?(image|picture|heat ?map|animation|visual)\b/i;

/** "This" is the site itself, as in "How did you build this?" */
const ABOUT_SITE = /\bhow\b.*\b(?:(?:build|built|make|made|code|coded) this|(?:was|is) this (?:built|made|coded))\W*$/i;

export async function writtenAnswer(question: string): Promise<Line[] | null> {
  const { answers } = await loadAnswers();
  const under = (heading: string) => answers.get(heading)?.lines ?? null;
  if (ABOUT_IMAGE.test(question)) return under("the image");
  if (ABOUT_SITE.test(question)) return under("this site");
  if (/^\W*why\b/i.test(question)) return null; // reasons are in the notes, not in these overviews
  const asked = terms(question);
  if (!asked.length && /\b(made|make|making|working on|worked on)\b/i.test(question)) return under("projects");
  if (!asked.length) return /\b(who|about (ayush|him|you|yourself))\b/i.test(question) ? under("about") : null;
  const covers = ({ topics }: Written) =>
    asked.every((t) => topics.has(t) || (t.length > 4 && [...topics].some((known) => oneTypoApart(known, t))));
  return [...answers.values()].find(covers)?.lines ?? null;
}
