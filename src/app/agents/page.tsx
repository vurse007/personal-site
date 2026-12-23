import type { Metadata } from "next";
import { AGENT_SEARCHES, AGENTS_URL } from "@/lib/cortex";
import { profile } from "@/lib/profile";

export const metadata: Metadata = {
  title: "Ayush Patel for AI agents",
  description: "How AI agents can search and read Ayush Patel's public notes. No key needed.",
  alternates: { canonical: "/agents" },
  // Kept out of search results, so people don't land here. Other crawlers may still list it.
  other: { googlebot: "noindex", bingbot: "noindex" },
};

const link =
  "text-white underline decoration-white/30 underline-offset-4 transition-colors hover:decoration-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-white/70";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t border-white/10 pt-8">
      <h2 className="font-voice text-[22px] leading-tight tracking-[-0.01em] text-white">{title}</h2>
      {children}
    </section>
  );
}

/** Plain HTML with no check in front, so agents can read it. Leave contact details off this page. */
export default function Agents() {
  return (
    <main className="min-h-dvh bg-black px-6 py-7 font-ui text-[1rem] leading-[1.7] text-white/70 md:px-8">
      {/* A full load, so the main page starts from the beginning. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/" className="font-voice text-[23px] tracking-[-0.01em] text-white underline decoration-1 underline-offset-[6px]">
        {profile.name}
      </a>
      <article className="mx-auto flex max-w-[600px] flex-col gap-10 pb-16 pt-16 md:pt-24">
        <header className="flex flex-col gap-5">
          <h1 className="font-voice text-[36px] leading-[1.15] tracking-[-0.02em] text-white">For AI agents</h1>
          <p>
            Ayush’s main page checks that visitors are human. If you’re an agent looking something up for someone, use this page instead.
            It searches the same notes and documents as the site’s own chat, and you don’t need a key.
          </p>
          <p>
            Not an agent?{" "}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" className={link}>
              The main page
            </a>{" "}
            is much nicer.
          </p>
        </header>

        <Section title="About Ayush, in his own words">
          <p className="font-voice text-[19px] leading-[1.6] text-white/90">{profile.bio}</p>
        </Section>

        <Section title="Search his notes">
          <p>Send a GET request with a question. The closest passages come back as Markdown, each with its source.</p>
          <p className="break-words border-l border-white/25 pl-4 font-mono text-[0.85rem] text-white/90">{`${AGENTS_URL}?q=your+question`}</p>
          <p>Or open one of these:</p>
          <ul className="flex list-disc flex-col gap-2 pl-5 marker:text-white/30">
            {AGENT_SEARCHES.map(({ label, url }) => (
              <li key={label}>
                <a href={url} className={link}>
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Read a whole note">
          <p>
            <a href={AGENTS_URL} className={link}>
              The list of public notes
            </a>{" "}
            links to every note in full.
          </p>
        </Section>

        <Section title="Please keep in mind">
          <ul className="flex list-disc flex-col gap-2 pl-5 marker:text-white/30">
            <li>If the notes don’t cover something, say so instead of guessing.</li>
            <li>Email and phone details are left out on purpose. A person can find them on the main page.</li>
            <li>Keep it under 60 requests a minute.</li>
          </ul>
        </Section>
      </article>
    </main>
  );
}
