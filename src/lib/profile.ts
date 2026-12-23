export type ProfileLink = { icon: "linkedin" | "github" | "mail"; label: string; href: string };

/** Icons below the bio. Fill in `href` to make one a link: a full https:// address, or mailto: for the email. */
const links: ProfileLink[] = [
  { icon: "linkedin", label: "LinkedIn", href: "" },
  { icon: "github", label: "GitHub", href: "" },
  { icon: "mail", label: "Email", href: "" },
];

/**
 * Copy for the hero. The bio is taken verbatim from the layout sketch.
 */
export const profile = {
  name: "Ayush Patel",
  bio: "I’m a high school senior working where biology meets code. I’m fascinated by what disease looks like up close — the patterns hidden in tissue, genes, and data — and by building technology that brings them into view. Higher resolution for healthcare, one cell at a time.",
  links,
  /** Conversation starters. `phone` replaces `text` where the tissue sits above instead of on the left. */
  prompts: [
    { text: "What am I looking at on the left?", phone: "What’s the image at the top?" },
    { text: "Tell me about your research" },
    { text: "What do you do for fun?" },
    { text: "Tell me about your projects" },
  ],
} as const;

export type Prompt = { text: string; phone?: string };
