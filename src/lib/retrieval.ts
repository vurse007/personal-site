import type { Part, Plan } from "./intent";
import { fileTag, findPassages, linksIn, plain, warm, type Tag } from "./cortex";

/* ─────────────────────────── Words ─────────────────────────── */

const STOPWORDS = new Set(
  `a an and any are as at be been being but by can could did do does doing done for from get give go goes take took taken going had has have
  he her him his how i if in into is it its just know let like made make me more much my now of on or our out over please
  provide say she should show so some something tell than that the their them then there these they thing things this those
  to up us was we were what whats when where which while who whom whose why will with would you your yours yourself
  ayush patel hi hey hello about also really kind describe explain walk through many work works worked working use used
  involve involved learn talk share current currently ever see view open read send download
  like likes liked enjoy enjoys love loves prefer prefers favorite favourite usually often main mainly thing stuff
  someone person detail details example examples briefly quickly good great best
  stand stands mean means meaning meant define defined definition acronym abbreviation abbreviated
  better abt bout u ur pls plz im ive hes`.split(/\s+/),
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
  ["club clubs", "computer science club olympiad"],
  ["olympiad scioly", "science olympiad"],
  ["ibb biobattle battle", "international biology battle"],
  ["cartwise app apps", "cartwise app congressional app challenge"],
  ["award awards win won prize prizes achievement achievements accomplishment accomplishments recognition honors", "awards winner won finalist place qualifier"],
  ["code coding programming software computer cs", "app computer science cs computational programming python java"],
  ["live lives location based city home", "irvine california live"],
  ["school grade education study student class college university", "high school senior beckman class college"],
  ["doctor physician medicine medical career future plans plan", "plans degree research medical physician"],
  ["teach teaches teaching taught instructor", "taught instructor teaching"],
  ["language languages speak speaks", "languages english spanish python"],
  ["interest interests interested passionate passion passions", "interests interested biology health"],
  ["important impressive significant proud proudest top biggest matters activities activity extracurricular extracurriculars", "main activities most important"],
  ["projects project build built building engineering", "device app project built engineering"],
  ["sat act", "sat"],
  ["score scores scored test tests", "sat psat"],
  ["gpa grades grade marks average", "gpa unweighted weighted"],
  ["contact reach touch email phone call number", "contact email phone number"],
  ["team teammates teammate", "team teammates"],
  ["start started begin began beginning origin origins inspired inspiration inspire idea", "started idea grew began"],
  ["publish published publication publications paper papers author", "co-authored report manuscript publication peer-reviewed"],
  ["mice mouse", "mouse mice"],
  ["smart intelligent academic academics", "gpa sat psat national merit scholar"],
  ["religion religious faith church temple", "chinmaya mission"],
];
const relatedByStem = new Map<string, string[]>();
for (const [triggers, related] of RELATED) {
  for (const t of triggers.split(" ")) {
    const key = stem(t);
    relatedByStem.set(key, [...(relatedByStem.get(key) ?? []), ...related.split(" ")]);
  }
}

const ABOUT_QUERY = "What are his main interests and roles?";
const FOLLOW_UP = /\b(it|its|that|this|they|them|those|these|more|there|else)\b/i;

/* ─────────────────────────── Passages ─────────────────────────── */

/**
 * `unit` is what a claim may draw on as a whole: one note, or one entry in a
 * file. `links` are the files and pages worth opening next.
 */
export type Passage = {
  /** What the server knows it by. */
  id?: string;
  text: string;
  heading: string;
  source: { title: string; path: string };
  unit: string;
  links: Tag[];
  bullet: boolean;
  lead: boolean;
  /** How well it answers the question, 0 to 1, by the server's reranker. */
  score: number;
};

export type Retrieved = {
  /** Whether the best passage can stand as the answer by itself. If not, only a checked answer will do. */
  sure: boolean;
  /** Whether it turns on words found nowhere, and nothing comes close in meaning either. */
  foreign: boolean;
  mode: "topic" | "about";
  /** Whether the question only makes sense next to the one before it. */
  followsUp: boolean;
  passages: Passage[]; // best first
};

/** One letter added, dropped or changed. */
export function oneTypoApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = a.length < b.length ? [b, a] : [a, b];
  return x.slice(i + 1) === y.slice(x.length === y.length ? i + 1 : i);
}

const MIN_ROOT = 5; // letters two words must share to count as forms of each other

/** The same word, or two forms of it. */
const related = (a: string, b: string) =>
  a === b || (Math.min(a.length, b.length) >= MIN_ROOT && (a.startsWith(b) || b.startsWith(a)));

/** Whether a passage has any of the question's own words in it. */
export function touches(question: string, { text, heading, source }: Passage): boolean {
  const said = terms(`${source.title} ${heading} ${text}`);
  return terms(question).some((t) => said.some((w) => related(t, w)));
}

/** Words that carry a question along without being what it is about. */
const PASSING = new Set("want wants wanted work works worked working like likes make makes made use uses used get gets find found show shows reduce ever good much many plan plans call called know knows think become take takes".split(" ").map(stem));

/**
 * Whether a sentence only talks about the question's subject because the
 * question did: "the car he drives is…", from passages that mention no car.
 */
export function echoes(sentence: string, question: string, passages: Passage[]): boolean {
  const asked = terms(question).filter((t) => !PASSING.has(t));
  const known = passages.flatMap((p) => terms(`${p.source.title} ${p.heading} ${describe(p.text)}`));
  return terms(sentence).some(
    (t) =>
      asked.some((a) => related(a, t)) &&
      ![t, ...(relatedByStem.get(t) ?? []).map(stem)].some((word) => known.some((k) => related(k, word))),
  );
}

/** A line as claims are checked against it: its own words, plus what an address or number in it is. */
function describe(text: string): string {
  const extra = [];
  if (/\bP?SAT\b/.test(text)) extra.push("test score");
  if (/\S@\S+\.\S/.test(text)) extra.push("contact email");
  if (/\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}/.test(text)) extra.push("contact phone number");
  return [text.replace(/\bsat\b/g, ""), ...extra].join(" "); // "sat" the verb is not the test
}

export const isResume = (path: string) => /resume/i.test(path);

/** The resume, if a public note links one. */
export async function resumeTag(): Promise<Tag | null> {
  const { passages } = await retrieve("Where can I find his resume?");
  return passages.flatMap((p) => p.links).find((l) => l.kind === "file" && isResume(l.path)) ?? null;
}

/** His email address, from the resume. The server leaves it out for anyone who hasn't passed the check. */
export async function ownEmail(): Promise<string | null> {
  const { found } = await findPassages("What is his email address?");
  for (const { path, text } of found) {
    const email = isResume(path) && /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(text);
    if (email) return email[0];
  }
  return null;
}

/** Opens the connection and wakes the search service. */
export const warmRetrieval = (): Promise<void> => warm(ABOUT_QUERY);

/* ─────────────────────────── Retrieve ─────────────────────────── */

const SURELY = 0.15; // reranker score from which the best passage counts as an answer…
const SURELY_NEAR = 0.66; // …or closeness in meaning, for the plain questions the reranker undervalues
const FAR = 0.6; // closeness in meaning below which a passage is about something else

/**
 * Finds the passages that bear on a question. All of the searching happens on
 * the server, over however many notes there are; only the best few come back.
 */
export async function retrieve(input: string, previous?: string): Promise<Retrieved> {
  const question = input.replace(/\be-?mail address\b/gi, "email");
  let asked = [...new Set(terms(question))];
  // "How many people are on it?" only makes sense next to the question before it.
  const followsUp = !!previous && (FOLLOW_UP.test(question) || !asked.length);
  if (followsUp) asked = [...new Set([...asked, ...terms(previous)])];
  const mode = asked.length ? "topic" : "about";

  const plainly = mode === "about" ? ABOUT_QUERY : followsUp ? `${previous} ${question}` : question;
  const also = [...new Set(asked.flatMap((t) => relatedByStem.get(t) ?? []))];
  const { found, links, unknown } = await findPassages(plainly, also);

  const passages = found.flatMap((p): Passage[] => {
    const isFile = p.type === "file";
    const own = linksIn(p.text);
    const text = plain(p.text);
    // A line that only names a link is somewhere to go, not something to say.
    if (own.some((l) => text.startsWith(l.label))) return [];
    const near = linksIn(links[p.path] ?? ""); // for a file, this also learns what its note calls it
    const tag = isFile ? fileTag(p.path) : null;
    return [
      {
        id: p.id,
        text,
        heading: p.heading,
        source: { title: tag?.label ?? p.title, path: p.path },
        unit: isFile ? `${p.path}#${p.heading}` : p.path,
        links: tag ? [tag] : own.length ? own : near,
        bullet: p.bullet,
        lead: p.lead,
        score: p.score ?? p.near ?? 0,
      },
    ];
  });

  const score = Math.max(0, ...found.map((p) => p.score ?? 0));
  const near = Math.max(0, ...found.map((p) => p.near ?? 0));
  const unheard = unknown.filter((w) => !relatedByStem.has(stem(w)) && !STOPWORDS.has(w)).length;
  return {
    mode,
    followsUp,
    sure: passages.length > 0 && (mode === "about" || score >= SURELY || near >= SURELY_NEAR),
    foreign: score < SURELY && near < FAR && unheard > 0 && unheard * 2 >= asked.length,
    passages,
  };
}

const PER_PART = 3; // passages each part of a question is sure to bring
const ON_SUBJECT = 2; // places a passage on the question's subject moves up

/**
 * Looks up a planned question: as it was typed, so that a bad plan can't hide
 * the right passage, and once for each part. A part whose best passage falls
 * short is searched for again in the notes' own words. `missing` are the parts
 * that still turned up nothing.
 */
export async function retrievePlanned(typed: Promise<Retrieved>, plan: Plan): Promise<Retrieved & { missing: Part[] }> {
  const [first, ...parts] = await Promise.all([
    typed,
    retrieve(plan.question),
    ...(plan.parts.length > 1
      ? plan.parts.map(async ({ ask, search, needs }) => {
          const found = await retrieve(`${plan.subject}: ${ask}`);
          return found.sure ? found : better(found, await retrieve(`${search} ${needs}`));
        })
      : []),
  ]);
  const [single] = plan.parts;
  if (plan.parts.length === 1 && !first.sure && !parts[0].sure) parts.push(await retrieve(`${single.search} ${single.needs}`));

  const subject = terms(plan.subject);
  const lists = [...(plan.parts.length > 1 ? parts.slice(1) : parts), ...(plan.parts.length > 1 ? [parts[0]] : []), first].map(({ passages }) =>
    passages
      .map((p, i) => {
        const about = terms(`${p.source.title} ${p.heading} ${p.text}`);
        return { p, place: i - (subject.length && subject.every((t) => about.some((w) => related(t, w))) ? ON_SUBJECT : 0) };
      })
      .sort((a, b) => a.place - b.place)
      .map(({ p }) => p),
  );
  // One from each search in turn, so that no part of the question crowds out another.
  const passages: Passage[] = [];
  for (let i = 0; i < Math.max(PER_PART, ...lists.map((l) => l.length)); i++) {
    for (const list of lists) {
      if (list[i] && !passages.some((p) => p.text === list[i].text)) passages.push(list[i]);
    }
  }
  const all = [first, ...parts];
  return {
    mode: first.mode,
    followsUp: false, // the plan's question stands on its own
    sure: all.some((f) => f.sure && f.mode === "topic") || first.sure,
    foreign: all.every((f) => f.foreign),
    passages,
    missing: plan.parts.length > 1 ? plan.parts.filter((_, i) => !parts[i + 1].sure) : [],
  };
}

const better = (a: Retrieved, b: Retrieved) => (b.sure || (b.passages[0]?.score ?? 0) > (a.passages[0]?.score ?? 0) ? b : a);

/* ─────────────────────────── Answers ─────────────────────────── */

const MAX_EXTRACTS = 3;
const EXTRACT_CUTOFF = 0.3; // share of the best passage's score the rest need
const MIN_EXTRACT_WORDS = 4; // content words; less than that is a title
const REPEAT = 0.6; // share of the shorter text's words already said that makes it a repeat

/** True when `text` mostly says again what one of `said` already does. */
export function repeats(text: string, said: string[]): boolean {
  const a = new Set(terms(text));
  return said.some((other) => {
    const b = new Set(terms(other));
    const shared = [...a].filter((t) => b.has(t)).length;
    return shared / (Math.min(a.size, b.size) || 1) >= REPEAT;
  });
}

/** An answer made only of lines lifted from the notes, for when no model is there to write one. */
export function extract({ passages }: Retrieved): Passage[] {
  const picked: Passage[] = [];
  for (const p of passages) {
    if (picked.length === MAX_EXTRACTS) break;
    const fits = !picked.length || (p.score >= passages[0].score * EXTRACT_CUTOFF && terms(p.text).length >= MIN_EXTRACT_WORDS);
    if (fits && !repeats(p.text, picked.map((q) => q.text))) picked.push(p);
  }
  return picked;
}

const MIN_SUPPORT = 0.7;
const MIN_DEFINED = 0.5; // for the one line that says what something is

/** Roles and achievements. Each is too much to claim on the strength of the words around it. */
const CLAIMS = [
  /\b(co-?)?(leads?|led|leading|leaders?|heads?|headed|directs?|directed|directors?|runs|ran|manages?|managed|captains?)\b/i,
  /\b(co-?)?(found(ed|er|ers|ing)?|started|created|creator|invent(ed|or))\b/i,
  /\b(vice-?)?(co-?)?(presid(ent|ents|es|ed)|chair(s|ed)?)\b/i,
  /\b(wins?|won|winners?|winning|champions?|awards?|awarded|first place|finalists?|semifinalists?)\b/i,
  /\b(establish(ed|es)?|launch(ed|es)?|originat(ed|es))\b/i,
  /\b(publish(ed|es)?|publications?|patent(s|ed)?)\b/i,
  /\b(prov(ed|es|en)|cur(es|ed)|discover(ed|s|y)|validated|approved)\b/i,
];

/** Verdicts and comparisons. A question asks for them; only the notes can give them. */
const VERDICTS = [
  /\b(effective(ly)?|success(ful|fully)?|works (well|as intended)|impressive|exceptional(ly)?|outstanding)\b/i,
  /\bequally\b/i,
  /\b(prefers?|preferred|favou?rs?|favou?rites?|more (into|interested|focused))\b/i,
];

const squash = (token: string) => token.toLowerCase().replace(/['’]s$|[^\p{L}\p{N}]/gu, "");
const tokens = (text: string) => text.split(/[\s\-–—/]+/);

/** Names, acronyms and numbers in a sentence: anything a model could get badly wrong. */
const specifics = (sentence: string) =>
  tokens(sentence)
    .filter((t, i) => /\d/.test(t) || (i > 0 && /\p{Lu}/u.test(t)))
    .map(squash)
    .filter((t) => t && !["ayush", "patel", "he", "his"].includes(t));

const NUMBERS = ["two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** Numbers written as words, as digits: a "three-person team" is as checkable as "3 people". */
const counts = (text: string) =>
  tokens(text).flatMap((t) => {
    const i = NUMBERS.indexOf(squash(t));
    return i < 0 ? [] : [String(i + 2)];
  });

/** "X is a Y": what something is. Only a line about X can say so, not a note that lists X and a Y. */
const DEFINES = /^([\w’'()-]+ ){1,6}(is|was) (an?|the) /i;

/** "SSEP stands for …". */
const SPELLS_OUT = /\b([A-Z]{2,})\b\)?,? (?:stands for|is short for|is an acronym for|means)(?: the)? ([^.,;()]+)/;

/** Whether the words an acronym is said to stand for start with its letters. */
function spellsRight(sentence: string): boolean {
  const [, acronym, words] = SPELLS_OUT.exec(sentence) ?? [];
  if (!acronym) return true;
  const initials = [...words.matchAll(/\b\p{L}/gu)].map(([letter]) => letter.toUpperCase()).join("");
  return initials.startsWith(acronym);
}

/** Ways to open a sentence that say nothing about its subject. */
const OPENERS =
  /^(although|though|while|after|before|during|since|because|when|once|instead|however|today|currently|beyond|outside|alongside|both|one|two|three|another|each|all|its|with|\w+ing|additionally|finally|originally|initially|recently|specifically|notably|personally|ultimately|eventually|particularly|similarly|previously|only)$/i;

/** The word a sentence opens with, when that may be a name: it is capitalized either way. */
const opening = (sentence: string) => {
  const [first = ""] = words(sentence);
  return OPENERS.test(first) ? [] : terms(first);
};

/**
 * Finds the passage that backs a sentence the model wrote, or null when none
 * does. One note, or one entry in a file, has to carry the whole sentence, names and numbers
 * included, and a sentence about something with its own note has to be backed
 * by that note or by lines that name the same thing, and a role or an
 * achievement has to be there in as many words, so unrelated lines can't be spliced into a false claim.
 * Links come from here, never from the model.
 */
export function supportFor(sentence: string, passages: Passage[]): Passage | null {
  const claim = [...new Set(terms(sentence))];
  if (!claim.length || !spellsRight(sentence)) return null;
  const exact = specifics(sentence);

  const notes = [...Map.groupBy(passages, (p) => p.unit).values()].map((group) => {
    const title = terms(group[0].source.title);
    const isSubject = title.length > 0 && title.every((t) => claim.includes(t));
    // What other notes and files say about the same subject counts too.
    const about = (p: Passage) => {
      const said = terms(`${p.heading} ${p.text}`);
      return title.every((t) => said.includes(t));
    };
    if (isSubject) group = [...group, ...passages.filter((p) => !group.includes(p) && about(p))];
    const text = [group[0].source.title, ...group.map((p) => `${p.heading} ${describe(p.text)}`)].join(" ");
    return { group, text, isSubject };
  });
  const subjects = notes.filter((n) => n.isSubject);

  const share = (known: Set<string>) => claim.filter((t) => known.has(t)).length / claim.length;
  let best: { passage: Passage; share: number } | null = null;
  for (const { group, text } of subjects.length ? subjects : notes) {
    const said = new Set(tokens(text).map(squash));
    if (!exact.every((t) => said.has(t))) continue;
    if (CLAIMS.some((claimed) => claimed.test(sentence) && !claimed.test(text))) continue;
    const known = new Set(terms(text));
    if (!opening(sentence).every((t) => known.has(t))) continue; // the right facts about the wrong thing
    if (DEFINES.test(sentence)) {
      const saysSo = (p: Passage) => {
        const line = new Set(terms(`${p.source.title} ${p.heading} ${describe(p.text)}`));
        return opening(sentence).every((t) => line.has(t)) && share(line) >= MIN_DEFINED;
      };
      if (!group.some(saysSo)) continue;
    }
    const support = share(known);
    if (support < MIN_SUPPORT || (best && support <= best.share)) continue;
    const [passage] = group.toSorted((a, b) => share(new Set(terms(describe(b.text)))) - share(new Set(terms(describe(a.text)))));
    best = { passage, share: support };
  }
  return best?.passage ?? null;
}

/**
 * Whether nothing in a sentence goes beyond what it is based on: every name
 * and number is there or in the question, and so is any role or achievement.
 * For a model that sticks to its sources, that leaves only slips to catch.
 */
export function holdsUp(sentence: string, question: string, passages: Passage[]): boolean {
  const text = [question, ...passages.map((p) => `${p.source.title} ${p.heading} ${describe(p.text)}`)].join(" ");
  const known = new Set([...tokens(text).map(squash), ...counts(text)]);
  return (
    spellsRight(sentence) &&
    [...specifics(sentence), ...counts(sentence)].every((t) => known.has(t)) &&
    CLAIMS.every((claim) => !claim.test(sentence) || claim.test(text)) &&
    VERDICTS.every((verdict) => !verdict.test(sentence) || passages.some((p) => verdict.test(p.text)))
  );
}

const SAME_POINT = 0.55;

/** The line a sentence is evidently based on, when the sentence itself claims more than the line does. */
export function basisFor(sentence: string, passages: Passage[]): Passage | null {
  const claim = [...new Set(terms(sentence))];
  let best: { passage: Passage; share: number } | null = null;
  for (const passage of passages) {
    const line = new Set(terms(`${passage.heading} ${passage.text}`));
    const share = claim.filter((t) => line.has(t)).length / (claim.length || 1);
    if (share >= SAME_POINT && share > (best?.share ?? 0)) best = { passage, share };
  }
  return best?.passage ?? null;
}

/** What an acronym in the question stands for, where a passage spells it out: "Simulated Stress Exposure Program (SSEP)". */
export function spelledOut(question: string, passages: Passage[]): { text: string; passage: Passage } | null {
  const asked = terms(question);
  if (asked.length !== 1) return null; // something else is being asked about it
  for (const passage of passages) {
    for (const [, before, acronym] of passage.text.matchAll(/([^.;()]+)\(([A-Z]{3,})\)/g)) {
      if (acronym.toLowerCase() !== words(question).find((w) => stem(w) === asked[0])) continue;
      const name = before.trim().split(/\s+/).slice(-acronym.length);
      if (name.map((w) => w[0].toUpperCase()).join("") === acronym) return { text: `${acronym} stands for ${name.join(" ")}.`, passage };
    }
  }
  return null;
}
