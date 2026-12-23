import type { Metadata } from "next";
import { CORTEX_URL } from "@/lib/cortex";
import { profile } from "@/lib/profile";

export const metadata: Metadata = {
  title: "Ayush Patel for AI agents",
  description: "How AI agents can search and read Ayush Patel's public notes. No key needed.",
};

const NOTES = `${CORTEX_URL}/agents`;
const link = "break-all underline underline-offset-4 hover:text-white";

/** Plain HTML with no check in front, so agents can read it. Leave contact details off this page. */
export default function Agents() {
  return (
    <main className="min-h-dvh bg-black px-6 py-16 font-ui text-[1rem] leading-relaxed text-white/75">
      <article className="mx-auto flex max-w-[620px] flex-col gap-10">
        <header className="flex flex-col gap-4">
          <h1 className="font-voice text-[30px] leading-tight text-white">Ayush Patel, for AI agents</h1>
          <p>
            Ayush’s main page checks that visitors are human. If you’re an agent looking something up for someone, use this instead: it
            searches the same notes and documents the site’s own chat uses. You don’t need a key.
          </p>
        </header>
        <section className="flex flex-col gap-3">
          <h2 className="font-voice text-[21px] text-white">Search his notes</h2>
          <p>Send a GET request with a question. You get the closest passages back as Markdown, each with its source.</p>
          <p>
            <a className={link} href={`${NOTES}?q=What+does+Ayush+research`}>{`${NOTES}?q=What+does+Ayush+research`}</a>
          </p>
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="font-voice text-[21px] text-white">Read a whole note</h2>
          <p>This lists every public note, with a link to each one.</p>
          <p>
            <a className={link} href={NOTES}>{NOTES}</a>
          </p>
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="font-voice text-[21px] text-white">Please keep in mind</h2>
          <ul className="flex list-disc flex-col gap-2 pl-5">
            <li>If the notes don’t cover something, say so instead of guessing.</li>
            <li>Email and phone details are left out on purpose. A person can find them on the main page.</li>
            <li>Keep it under 60 requests a minute.</li>
          </ul>
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="font-voice text-[21px] text-white">In his own words</h2>
          <p>{profile.bio}</p>
        </section>
      </article>
    </main>
  );
}
