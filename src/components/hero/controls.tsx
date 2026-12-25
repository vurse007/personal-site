/** Buttons in the chat and the viewer: outlined and round, like the suggested questions. */
export const control =
  "flex h-10 pointer-coarse:h-11 shrink-0 items-center justify-center rounded-full border border-white/20 text-white/70 transition-colors hover:border-white/50 hover:text-white focus-visible:border-white/70 focus-visible:text-white focus-visible:outline-none aria-disabled:pointer-events-none aria-disabled:opacity-30";

/** One that holds a single icon. */
export const roundControl = `${control} aspect-square`;

const GLYPHS = {
  left: "M19 12H5m6-6-6 6 6 6",
  right: "M5 12h14m-6-6 6 6-6 6",
  download: "M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19.5h14",
  close: "M6.5 6.5l11 11m0-11-11 11",
};

export function Glyph({ name }: { name: keyof typeof GLYPHS }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className="size-[1.125rem]"
    >
      <path d={GLYPHS[name]} />
    </svg>
  );
}
