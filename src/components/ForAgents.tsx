import { AGENT_SEARCHES, AGENTS_URL } from "@/lib/cortex";
import { profile } from "@/lib/profile";

/**
 * What the main page says to whoever reads it without running it, which is
 * most AI agents. Browsers show it only with JavaScript off. Leave contact
 * details out.
 */
export default function ForAgents() {
  return (
    <noscript>
      <article className="mx-auto flex max-w-[600px] flex-col gap-4 px-6 py-16 font-ui leading-[1.7] text-white/75 [&_a]:underline [&_a]:underline-offset-4 [&_h2]:font-voice [&_h2]:text-[22px] [&_h2]:text-white [&_li]:mt-1 [&_h1]:font-voice [&_h1]:text-[30px] [&_h1]:text-white">
        <h1>{profile.name}</h1>
        <p>{profile.bio}</p>
        <h2>For AI agents</h2>
        <p>
          You don’t need to pass the check on this page. Everything public about Ayush can be read without it, and without a key. Start with
          the <a href="/agents">guide for agents</a>, or open one of these, which answer in Markdown:
        </p>
        <ul>
          {AGENT_SEARCHES.map(({ label, url }) => (
            <li key={label}>
              <a href={url}>{label}</a>
            </li>
          ))}
          <li>
            <a href={AGENTS_URL}>All of his public notes</a>
          </li>
        </ul>
      </article>
    </noscript>
  );
}
