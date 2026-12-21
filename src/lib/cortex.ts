/**
 * Live, read-only access to the public notes. Everything here runs in the
 * browser; nothing is snapshotted at build time.
 *
 * This key is public by design: it is scoped to notes marked
 * `sensitivity: public` and can only read. Never put any other key here.
 */
const CORTEX_URL = "https://cortex-api.ayushppatel.workers.dev";
const CORTEX_READ_KEY = "iDrf42_rTpYxMH255scBEYYSEfj7Fj42LS1DcuW0jRs";

const TOP_K = 8;
const TIMEOUT_MS = 8000;

/** What a citation is rendered from. Always copied from Cortex metadata. */
export type Source = { title: string; path: string };

export type Hit = Source & { excerpt: string; score: number; sensitivity: string };
export type Note = Source & { content: string; sensitivity: string };

async function get<T>(route: string, params: Record<string, string>): Promise<T> {
  const res = await fetch(`${CORTEX_URL}/${route}?${new URLSearchParams(params)}`, {
    headers: { "X-Cortex-Key": CORTEX_READ_KEY },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Cortex ${route}: ${res.status}`);
  return res.json() as Promise<T>;
}

export async function search(query: string): Promise<Hit[]> {
  const data = await get<{ results: Hit[] }>("search", { q: query, topK: String(TOP_K) });
  // The key already enforces this; a second check costs nothing.
  return data.results.filter((hit) => hit.sensitivity === "public");
}

const notes = new Map<string, Promise<Note>>();

/** The full note behind a hit. Kept in memory for this page view only. */
export function fetchNote(path: string): Promise<Note> {
  let note = notes.get(path);
  if (!note) {
    note = get<Note>("note", { path }).then((n) => {
      if (n.sensitivity !== "public") throw new Error("Not a public note");
      return n;
    });
    note.catch(() => notes.delete(path));
    notes.set(path, note);
  }
  return note;
}

export type Block = { kind: "heading" | "text" | "bullet"; text: string };

/** Splits a note into readable blocks, without frontmatter, title or the Links list. */
export function noteBlocks(content: string): Block[] {
  const blocks: Block[] = [];
  let skipping = false;
  let joinable = false; // consecutive text lines belong to one paragraph
  for (const raw of content.replace(/^---\n[\s\S]*?\n---\n/, "").split("\n")) {
    const line = raw
      .trim()
      .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
      .replace(/\*\*|`/g, "");
    const heading = /^(#+)\s+(.*)$/.exec(line);
    if (heading) {
      skipping = heading[2].toLowerCase() === "links";
      joinable = false;
      if (!skipping && heading[1].length > 1) blocks.push({ kind: "heading", text: heading[2] });
      continue;
    }
    if (skipping || !line) {
      joinable = false;
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      blocks.push({ kind: "bullet", text: bullet[1] });
      joinable = false;
    } else if (joinable) {
      blocks[blocks.length - 1].text += ` ${line}`;
    } else {
      blocks.push({ kind: "text", text: line });
      joinable = true;
    }
  }
  return blocks;
}
