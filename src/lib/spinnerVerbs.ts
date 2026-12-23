let verbs = ["Thinking"]; // until the list has loaded

/** Loads the words shown while an answer is on its way, from public/spinner-verbs.csv. */
export async function loadSpinnerVerbs(): Promise<void> {
  try {
    const res = await fetch("/spinner-verbs.csv");
    if (!res.ok) return;
    const [, ...rows] = (await res.text()).split(/\r?\n/); // the first row is the column name
    const words = rows.map((row) => row.trim()).filter(Boolean);
    if (words.length) verbs = words;
  } catch {
    // Keep the default.
  }
}

/** A few different verbs, picked at random. */
export function randomVerbs(count: number): string[] {
  const pool = [...verbs];
  return Array.from({ length: Math.min(count, pool.length) }, () => {
    const [verb] = pool.splice(Math.floor(Math.random() * pool.length), 1);
    return `${verb}…`;
  });
}
