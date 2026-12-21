import { fetchNote, noteBlocks, search, type Hit, type Source } from "./cortex";

/* ─────────────────────────── Words ─────────────────────────── */

const STOPWORDS = new Set(
  `a an and any are as at be been being but by can could did do does doing done for from get give go goes going had has have
  he her him his how i if in into is it its just know let like made make me more much my now of on or our out over please
  provide say she should show so some something tell than that the their them then there these they thing things this those
  to up us was we were what whats when where which while who whom whose why will with would you your yours yourself
  ayush patel hi hey hello about also really kind describe explain walk through many work works working use used
  involve involved learn talk share current currently ever`.split(/\s+/),
);

/** Light stemming: enough to line up plurals, -ing and -ed. */
function stem(word: string): string {
  let w = word.replace(/our(ite|s|ed|ing)?$/, "or$1");
  if (w.length > 4) w = w.replace(/ies$/, "y").replace(/(ing|ed|es|s)$/, "");
  return w.length > 3 ? w.replace(/e$/, "") : w;
}

export function words(text: string): string[] {
  return (
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/['’]s\b|['’]/g, "")
      .match(/[a-z0-9]+/g) ?? []
  );
}

/** Stemmed content words, without filler. */
export const terms = (text: string) => words(text).filter((w) => !STOPWORDS.has(w)).map(stem);

/* ──────────────────────── Query expansion ──────────────────────── */

/**
 * Related search words, keyed by the words that trigger them. These only
 * steer the search and matching; they are never shown or used as facts.
 */
const RELATED: [triggers: string, related: string][] = [
  ["firefly", "sarcopenia wearable sleeve muscle loss device"],
  ["sarcopenia muscle sleeve wearable device ems", "firefly sarcopenia wearable sleeve muscle"],
  ["emres ucla stress cognitive", "ucla stress lab emres study stress cognitive"],
  ["uci irvine lawson xenium astrocyte astrocytes transcriptomics cancer metastasis ysfp", "uci lawson lab research astrocytes breast cancer brain metastasis"],
  ["research researched researching science scientific study studies lab", "research lab study"],
  ["fun hobby hobbies free leisure relax outside pastime", "photography hobby fun"],
  ["photo photos photography camera pictures shoot", "photography hobby gear shoots landscapes night"],
  ["camera cameras gear", "gear shoots canon iphone"],
  ["caregiver caregivers caring nonprofit charity founder founded", "caring for caregivers nonprofit co-founded volunteers"],
  ["volunteer volunteering service community hospital outreach", "volunteering service hospital outreach"],
  ["robot robots robotics vex", "vex robotics worlds autonomous drivetrain"],
  ["cartwise app apps congressional", "cartwise app congressional app challenge"],
  ["award awards win won prize prizes achievement achievements accomplishment accomplishments recognition honors", "awards winner won finalist place qualifier"],
  ["code coding programming software computer cs", "app computer science cs computational"],
  ["live lives location based city home", "irvine california live"],
  ["school grade education study student class college university", "high school senior beckman class college"],
  ["doctor physician medicine medical career future plans plan", "plans degree research medical physician"],
  ["teach teaches teaching taught instructor", "taught instructor teaching"],
  ["language languages speak speaks", "languages english spanish"],
  ["interest interests interested passionate passion passions", "interests interested biology health"],
  ["projects project build built building engineering", "device app project built engineering"],
  ["team teammates teammate", "team teammates"],
];
const relatedByStem = new Map<string, string[]>();
for (const [triggers, related] of RELATED) {
  for (const t of triggers.split(" ")) {
    const key = stem(t);
    relatedByStem.set(key, [...(relatedByStem.get(key) ?? []), ...related.split(" ")]);
  }
}

/** Questions that span several notes, where one note should not fill the answer. */
const RESUME = /\b(resume|résumé|cv|curriculum vitae|background|experience|qualifications)\b/i;
const RESUME_QUERIES = [
  "high school senior class",
  "uci lawson lab research fellowship",
  "awards winner finalist",
  "wearable device team",
  "nonprofit co-founded volunteers",
];
const ABOUT_QUERY = "high school senior interests biology health computer science";
const FOLLOW_UP = /\b(it|its|that|this|they|them|those|these|more|there|else)\b/i;

/* ─────────────────────────── Passages ─────────────────────────── */

export type Passage = { text: string; source: Source; bullet: boolean; lead: boolean; score: number };
type Indexed = Passage & { own: string[]; all: Set<string> };

export type Retrieved = {
  kind: "covered" | "none";
  mode: "topic" | "resume" | "about";
  passages: Passage[]; // best first
};

async function passagesOf(hit: Hit): Promise<Indexed[]> {
  const source: Source = { title: hit.title, path: hit.path };
  const titleTerms = terms(hit.title);
  const make = (text: string, bullet: boolean, lead: boolean, heading: string): Indexed => {
    const own = [...terms(text), ...terms(heading)];
    return { text, source, bullet, lead, score: 0, own, all: new Set([...own, ...titleTerms]) };
  };
  try {
    const blocks = noteBlocks((await fetchNote(hit.path)).content);
    const out: Indexed[] = [];
    let heading = "";
    for (const b of blocks) {
      if (b.kind === "heading") heading = b.text;
      else out.push(make(b.text, b.kind === "bullet", !heading, heading));
    }
    return out;
  } catch {
    // The note could not be read; its search excerpt still can. Drop the cut-off last sentence.
    const text = hit.excerpt.replace(/^(.+?) \1/, "$1").replace(/([.!?])\s[^.!?]*$/, "$1");
    return [make(text, false, true, "")];
  }
}

const K1 = 1.2;
const B = 0.6;

function bm25(docs: Indexed[], weights: Map<string, number>): number[] {
  const avg = docs.reduce((n, d) => n + d.own.length, 0) / (docs.length || 1);
  const idf = new Map<string, number>();
  for (const t of weights.keys()) {
    const df = docs.filter((d) => d.all.has(t)).length;
    idf.set(t, Math.log(1 + (docs.length - df + 0.5) / (df + 0.5)));
  }
  return docs.map((d) => {
    let score = 0;
    for (const [t, weight] of weights) {
      if (!d.all.has(t)) continue;
      const tf = d.own.filter((w) => w === t).length || 0.6; // in the title only
      score += (weight * idf.get(t)! * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * d.own.length) / avg));
    }
    return score;
  });
}

/* ─────────────────────────── Retrieve ─────────────────────────── */

const MIN_COVERAGE = 0.6; // share of the question's words one passage must account for

let hybridReady = false;

/**
 * Opens the connection and wakes the search service. Once this lands, answers
 * move from one search over the closest notes to several searches, fused and reranked.
 */
export async function warmRetrieval(): Promise<void> {
  try {
    const hits = await search(ABOUT_QUERY);
    await Promise.allSettled(hits.map((h) => fetchNote(h.path)));
    hybridReady = true;
  } catch {
    // Stay on the single-search path.
  }
}

/** Reciprocal rank fusion, keeping each note's best vector score. */
function fuse(lists: Hit[][]): { hit: Hit; rank: number }[] {
  const byPath = new Map<string, { hit: Hit; rank: number }>();
  for (const list of lists) {
    list.forEach((hit, i) => {
      const seen = byPath.get(hit.path);
      byPath.set(hit.path, {
        hit: seen && seen.hit.score > hit.score ? seen.hit : hit,
        rank: (seen?.rank ?? 0) + 1 / (10 + i),
      });
    });
  }
  return [...byPath.values()].sort((a, b) => b.rank - a.rank);
}

export async function retrieve(question: string, previous?: string): Promise<Retrieved> {
  let asked = [...new Set(terms(question))];
  // "How many people are on it?" only makes sense next to the question before it.
  if (previous && (FOLLOW_UP.test(question) || !asked.length)) {
    asked = [...new Set([...asked, ...terms(previous)])];
  }
  const mode = RESUME.test(question) ? "resume" : asked.length ? "topic" : "about";

  const related = [...new Set(asked.flatMap((t) => relatedByStem.get(t) ?? []))];
  const plain = mode === "about" ? ABOUT_QUERY : previous && FOLLOW_UP.test(question) ? `${previous} ${question}` : question;
  const expanded = mode === "about" ? ABOUT_QUERY : `${question} ${related.join(" ")}`.trim();

  let queries = [expanded];
  if (mode === "resume") queries = RESUME_QUERIES;
  else if (hybridReady) queries = [...new Set([expanded, plain, related.join(" ")])].filter(Boolean);

  const settled = await Promise.allSettled(queries.map(search));
  const lists = settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (!lists.length) throw new Error("Search unavailable");

  const fused = fuse(lists).slice(0, 8);
  const docs = (await Promise.all(fused.map((f) => passagesOf(f.hit)))).flat();
  if (!docs.length) return { kind: "none", mode, passages: [] };

  if (mode === "resume") {
    // The best line for each area, each from a different note.
    const lines: Indexed[] = [];
    for (const query of RESUME_QUERIES) {
      const scores = bm25(docs, new Map(terms(query).map((t) => [t, 1])));
      const free = docs
        .map((d, i) => ({ d, score: scores[i] + (d.lead ? 3 : 0) }))
        .filter(({ d, score }) => score > 3.5 && !lines.some((l) => l.source.path === d.source.path))
        .sort((a, b) => b.score - a.score);
      if (free.length) lines.push(free[0].d);
    }
    return { kind: lines.length ? "covered" : "none", mode, passages: lines };
  }

  const weights = new Map<string, number>();
  const boost = mode === "about" ? ABOUT_QUERY : related.join(" ");
  for (const t of terms(boost)) weights.set(t, 0.35);
  if (mode === "topic") for (const t of asked) weights.set(t, 1);

  const lexical = bm25(docs, weights);
  const maxLexical = Math.max(...lexical, 1e-6);
  const maxRank = fused[0].rank;
  const rankOf = new Map(fused.map((f) => [f.hit.path, f.rank / maxRank]));

  const coverage = (d: Indexed) =>
    asked.filter((t) => d.all.has(t) || (relatedByStem.get(t) ?? []).some((r) => d.all.has(stem(r)))).length /
    (asked.length || 1);

  // Rerank: exact words, how much of the question is covered, note rank, and a nudge for opening lines.
  docs.forEach((d, i) => {
    d.score =
      0.5 * (lexical[i] / maxLexical) +
      0.3 * (mode === "topic" ? coverage(d) : 0) +
      0.2 * (rankOf.get(d.source.path) ?? 0) +
      (d.lead ? 0.12 : 0);
  });
  docs.sort((a, b) => b.score - a.score);

  const covered = mode !== "topic" || docs.some((d) => coverage(d) >= MIN_COVERAGE);
  return {
    kind: covered ? "covered" : "none",
    mode,
    passages: docs.map(({ text, source, bullet, lead, score }) => ({ text, source, bullet, lead, score })),
  };
}

/* ─────────────────────────── Answers ─────────────────────────── */

const MAX_EXTRACTS = 3;

/** An answer made only of sentences lifted from the notes. */
export function extract({ mode, passages }: Retrieved): Passage[] {
  if (mode === "resume") return passages; // already one line per area
  const best = passages[0];
  const picked = passages.filter((p) => p.score >= best.score * 0.72).slice(0, MAX_EXTRACTS);
  // Read in note order: opening line first, then details.
  const order = [...new Set(picked.map((p) => p.source.path))];
  return picked.sort(
    (a, b) => order.indexOf(a.source.path) - order.indexOf(b.source.path) || Number(b.lead) - Number(a.lead),
  );
}

const MIN_SUPPORT = 0.8;

/**
 * Finds the passage that backs a sentence the model wrote and returns its
 * note, or null when none does. One passage has to carry the whole sentence:
 * matching against a full note lets a model splice unrelated lines into a
 * false claim. Citations come from here, never from the model.
 */
export function supportFor(sentence: string, passages: Passage[]): Source | null {
  const claim = [...new Set(terms(sentence))];
  if (!claim.length) return null;
  const numbers = sentence.match(/\d+/g) ?? [];
  let best: { source: Source; share: number } | null = null;
  for (const { source, text } of passages) {
    const digits = new Set(text.match(/\d+/g) ?? []);
    if (numbers.some((n) => !digits.has(n))) continue;
    const known = new Set(terms(`${source.title} ${text}`));
    const share = claim.filter((t) => known.has(t)).length / claim.length;
    if (share >= MIN_SUPPORT && (!best || share > best.share)) best = { source, share };
  }
  return best?.source ?? null;
}
