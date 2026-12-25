/** Buttons in the chat and the viewer: outlined and round, like the suggested questions. */
export const control =
  "group flex h-10 shrink-0 items-center justify-center rounded-full border border-white/20 text-white/70 transition-colors hover:border-white/50 hover:text-white focus-visible:border-white/70 focus-visible:text-white focus-visible:outline-none disabled:pointer-events-none disabled:opacity-30";

/** The arrows lean the way they point when their button is hovered. */
const GLYPHS = {
  left: { path: "M19 12H5m6-6-6 6 6 6", lean: "motion-safe:group-hover:-translate-x-0.5" },
  right: { path: "M5 12h14m-6-6 6 6-6 6", lean: "motion-safe:group-hover:translate-x-0.5" },
  close: { path: "M6.5 6.5l11 11m0-11-11 11", lean: "" },
};

export function Glyph({ name }: { name: keyof typeof GLYPHS }) {
  const { path, lean } = GLYPHS[name];
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`size-[1.125rem] transition-transform duration-200 ease-out ${lean}`}
    >
      <path d={path} />
    </svg>
  );
}
