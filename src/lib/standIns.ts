const GLYPHS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const WIDTH_TOLERANCE = 0.18; // a stand-in glyph may differ in width by this share…
const MIN_STAND_INS = 5; // …loosened until at least this many glyphs qualify

export const pick = <T,>(from: ArrayLike<T>) => from[(Math.random() * from.length) | 0];

/** Returns, for a letter, the glyphs about as wide as it in `el`'s font, so text keeps its width while it churns. */
export function standInsFor(el: Element) {
  const cs = getComputedStyle(el);
  const ctx = document.createElement("canvas").getContext("2d");
  const widths = new Map<string, number>();
  if (ctx) {
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    for (const g of GLYPHS) widths.set(g, ctx.measureText(g).width);
  }
  const known = new Map<string, string[]>();
  const find = (ch: string) => {
    if (!/[a-z]/i.test(ch)) return [ch]; // punctuation stays as it is
    const w = widths.get(ch);
    // Unmeasured: same-case glyphs are the closest cheap match.
    if (w === undefined) return [...(ch === ch.toUpperCase() ? GLYPHS.slice(26) : GLYPHS.slice(0, 26))];
    let picks: string[] = [];
    for (let tol = WIDTH_TOLERANCE; picks.length < MIN_STAND_INS && tol <= 1; tol *= 1.6) {
      picks = [...GLYPHS].filter((g) => Math.abs((widths.get(g) ?? 0) - w) <= w * tol);
    }
    return picks.length ? picks : [...GLYPHS];
  };
  return (ch: string) => {
    let picks = known.get(ch);
    if (!picks) known.set(ch, (picks = find(ch)));
    return picks;
  };
}
