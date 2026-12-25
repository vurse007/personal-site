import { keepPass, readPass } from "./pass";

/**
 * Live, read-only access to the public notes. Everything here runs in the
 * browser; nothing is snapshotted at build time.
 *
 * This key is public by design: it is scoped to notes marked
 * `sensitivity: public` and can only read. Never put any other key here.
 */
export const CORTEX_URL = process.env.NEXT_PUBLIC_CORTEX_URL ?? "https://cortex-api.ayushppatel.workers.dev";
const CORTEX_READ_KEY = "iDrf42_rTpYxMH255scBEYYSEfj7Fj42LS1DcuW0jRs";

/** Public notes in Markdown for AI agents: no key, no contact details. */
export const AGENTS_URL = `${CORTEX_URL}/agents`;
/** Ready-made searches, as many agents can only open links they are shown. */
export const AGENT_SEARCHES = [
  ["His research", "What does Ayush research"],
  ["His projects", "What projects has Ayush built"],
  ["His awards", "What awards has Ayush won"],
  ["What he does for fun", "What does Ayush do for fun"],
].map(([label, question]) => ({ label, url: `${AGENTS_URL}?q=${question.replaceAll(" ", "+")}` }));

/** Contact details come only with a pass (see lib/pass.ts). */
function headers(): Record<string, string> {
  const pass = readPass();
  return { "X-Cortex-Key": CORTEX_READ_KEY, ...(pass && { "X-Cortex-Pass": pass }) };
}

const TOP_K = 8;
const TIMEOUT_MS = 8000;
const FILE_TIMEOUT_MS = 45000;
/** Where Cortex keeps files. Notes link to them by bare file name. */
const FILE_FOLDER = "00 Connectome/Attachments/";

export type Source = { title: string; path: string };

/** Somewhere to go next: a file, a folder of photos (or one photo), or a web page. Always copied from Cortex; `path` is never displayed. */
export type Tag = { kind: "file" | "photos" | "page"; label: string; path: string };

/** One line, bullet or paragraph of a note or file. `text` is Markdown. */
type Found = Source & {
  id?: string;
  type: "note" | "file";
  heading: string;
  text: string;
  bullet: boolean;
  lead: boolean;
  near: number | null;
  score: number | null;
};

async function request(route: string, params: Record<string, string>, timeout = TIMEOUT_MS): Promise<Response> {
  const res = await fetch(`${CORTEX_URL}/${route}?${new URLSearchParams(params)}`, {
    headers: headers(),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(`Cortex ${route}: ${res.status}`);
  return res;
}

async function get<T>(route: string, params: Record<string, string>): Promise<T> {
  return (await request(route, params)).json() as Promise<T>;
}

/** Trades a passed check for a pass. "unavailable" is the server's trouble, not the visitor's. */
export async function verify(token: string): Promise<"passed" | "refused" | "unavailable"> {
  try {
    const res = await fetch(`${CORTEX_URL}/verify`, {
      method: "POST",
      headers: { "X-Cortex-Key": CORTEX_READ_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 403) return "refused";
    if (!res.ok) return "unavailable";
    keepPass(((await res.json()) as { pass: string }).pass);
    return "passed";
  } catch {
    return "unavailable";
  }
}

type Results = { results: Found[]; links: Record<string, string>; asked: string[]; known: string[]; chat?: { used: number } };

let reportUsed: (share: number | null) => void = () => {};

/** Hears how much of the chat's daily allowance is gone, 0 to 1, or null if the server has no chat model. */
export const onChatUsed = (listener: typeof reportUsed) => {
  reportUsed = listener;
};

/** Asks the server's chat model. The caller checks the status. */
export async function postChat(body: object, timeout: number, startWithin = timeout): Promise<Response> {
  const slow = new AbortController();
  const timer = window.setTimeout(() => slow.abort(), startWithin);
  const res = await fetch(`${CORTEX_URL}/chat`, {
    method: "POST",
    headers: { ...headers(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.any([AbortSignal.timeout(timeout), slow.signal]),
  }).finally(() => window.clearTimeout(timer));
  const share = res.headers.get("X-Chat-Used");
  if (share !== null) reportUsed(Number(share));
  return res;
}

/**
 * The passages that best answer a question, best first, searched for on the
 * server. `also` are related words that widen the search. `links` holds, by
 * path, the lines of a note that link somewhere; `unknown` lists the
 * question's words that no public note or file contains.
 */
export async function findPassages(
  question: string,
  also: string[] = [],
): Promise<{ found: Found[]; links: Record<string, string>; unknown: string[] }> {
  const query = { q: question, also: also.join(" "), topK: String(TOP_K) };
  const data = await get<Results>("passages", query);
  reportUsed(data.chat?.used ?? null);
  return { found: data.results, links: data.links, unknown: data.asked.filter((w) => !data.known.includes(w)) };
}

/** A public note's Markdown, without the properties at its top. */
export async function readNote(path: string): Promise<string> {
  const { content } = await get<{ content: string }>("note", { path });
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
}

export const warm = (question: string): Promise<void> => findPassages(question).then(() => {}, () => {});

const files = new Map<string, Promise<ArrayBuffer>>();

/** The bytes of a public PDF, which is also what a Word file is served as. Kept in memory for this page view only. */
export function fetchFile(path: string): Promise<ArrayBuffer> {
  let file = files.get(path);
  if (!file) {
    file = request("file", { path }, FILE_TIMEOUT_MS).then((res) => {
      if (!res.headers.get("content-type")?.includes("pdf")) throw new Error("Not a PDF");
      return res.arrayBuffer();
    });
    file.catch(() => files.delete(path));
    files.set(path, file);
  }
  return file;
}

export type Photo = { name: string; width: number; height: number; thumb: string; full: string };

/** The photos in a public folder, or the one at a path. The addresses need no key. */
export async function fetchPhotos(path: string): Promise<Photo[]> {
  const { photos } = await get<{ photos: Photo[] }>("photos", { path });
  return photos.map((photo) => ({ ...photo, name: caption(photo.name) }));
}

/** What a photo's file name says about it: nothing, if a camera chose it. A number in front only sets the order. */
export function caption(name: string): string {
  const words = name.replace(/[_-]+/g, " ").replace(/^(\d+[\s.)]+)+(?=\S*[a-z])/i, "").replace(/\s+/g, " ").trim();
  const given = words.replace(/\b(img|dsc[nf]?|pxl|mvimg|photo|image|screenshot|edited|copy|e?\d+|[0-9a-f]{4,})\b|\b(img|dsc[nf]?|p)\s?e?\d+\b|[^a-z]/gi, "");
  return given.length < 3 ? "" : words;
}

const FILE_LINK = /\[\[([^\]|/]+\.(?:pdf|docx))(?:\|([^\]]*))?\]\](?:\s+—\s+([^.\n]+))?/gi;
const PHOTO_LINK = /!?\[\[(?:00 Connectome\/Attachments\/)?([^\]|]+\/|[^\]|/]+\.(?:jpe?g|png|webp|heic|heif|avif|tiff?))(?:\|([^\]]*))?\]\]/gi;
const PAGE_LINK = /\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/gi;
const tidy = (label: string) =>
  label.replace(/\s*\((PDF|Word|DOCX)\)\s*$/i, "").replace(/\bAyush Patel\b/i, "").replace(/\s+/g, " ").trim();

/** Files seen in notes so far, by path, so a file found by search gets the name its note gives it. */
const labels = new Map<string, string>();

export const fileTag = (path: string): Tag => ({
  kind: "file",
  label: labels.get(path) ?? tidy(path.replace(/^.*\/|\.(pdf|docx)$/gi, "").replace(/[-_]+/g, " ")),
  path,
});

/** The files, photos and web pages linked from a note (or one line of it), named the way the note names them. */
export function linksIn(text: string): Tag[] {
  const found: Tag[] = [...text.matchAll(FILE_LINK)].map(([, file, alias, description]) => {
    const path = FILE_FOLDER + file;
    if (alias ?? description) labels.set(path, tidy(alias ?? description));
    return fileTag(path);
  });
  for (const [, name, alias] of text.matchAll(PHOTO_LINK)) {
    const own = alias && !/^\d+(x\d+)?$/.test(alias) ? alias : ""; // Obsidian puts an embed's width there
    found.push({ kind: "photos", label: tidy(own) || caption(name.replace(/^.*\/(?=.)|\/$|\.\w+$/g, "")) || "Photo", path: FILE_FOLDER + name });
  }
  for (const [, label, path] of text.matchAll(PAGE_LINK)) found.push({ kind: "page", label: tidy(label), path });
  return found;
}

/** A line of Markdown as it reads: links by their names, no markup. */
export function plain(raw: string): string {
  const linked = linksIn(raw);
  return raw
    .replace(FILE_LINK, (_, __, alias?: string, description?: string) => {
      const { label } = linked.shift()!;
      return alias && description ? `${label} — ${description}` : label;
    })
    .replace(PHOTO_LINK, () => linked.shift()!.label)
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(PAGE_LINK, "$1")
    .replace(/\*\*|`/g, "");
}
