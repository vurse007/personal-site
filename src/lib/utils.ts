/** Joins class names, skipping empty ones. */
export const cn = (...classes: (string | false | null | undefined)[]) => classes.filter(Boolean).join(" ");

/** With the curly apostrophes used everywhere else on the page. */
export const curly = (text: string) => text.replace(/'/g, "’");
