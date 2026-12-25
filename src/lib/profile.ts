export type ProfileLink = { icon: "linkedin" | "github" | "mail"; label: string; href: string };

/**
 * Icons below the bio. `href` is a full https:// address. The email has none
 * here on purpose: bots read this file too, so it comes from the server, and
 * only for visitors who passed the check (see `ownEmail`).
 */
const links: ProfileLink[] = [
  { icon: "linkedin", label: "LinkedIn", href: "https://www.linkedin.com/in/ayushppatel007/" },
  { icon: "github", label: "GitHub", href: "https://github.com/vurse007" },
  { icon: "mail", label: "Email", href: "" },
];

/** Where the site lives. Change it here if it moves to its own domain. */
export const SITE_URL = "https://ayushpatel.pages.dev";

/**
 * Copy for the hero. The bio is taken verbatim from the layout sketch.
 */
export const profile = {
  name: "Ayush Patel",
  bio: "I’m a high school senior working where biology meets code. I’m fascinated by what disease looks like up close — the patterns hidden in tissue, genes, and data — and by building technology that brings them into view. Higher resolution for healthcare, one cell at a time.",
  /** The bio in brief, for search results and link previews. */
  tagline: "High school senior working where biology meets code. Higher resolution for healthcare, one cell at a time.",
  links,
  /** Conversation starters. `phone` replaces `text` where the tissue sits above instead of on the left. */
  prompts: [
    { text: "Give me the 30-second version" },
    { text: "What am I looking at on the left?", phone: "What’s the image at the top?" },
    { text: "Tell me about your research" },
    { text: "What do you do for fun?" },
    { text: "Tell me about your projects" },
  ],
} as const;

export type Prompt = { text: string; phone?: string };
