/** Whether the tissue sits above the text instead of beside it. The same rule as the `stacked` variant in globals.css. */
export const isStacked = () => !window.matchMedia("(min-width: 56rem), (min-width: 48rem) and (orientation: landscape)").matches;
