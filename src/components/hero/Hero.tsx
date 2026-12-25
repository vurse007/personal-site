import { profile } from "@/lib/profile";
import AskPanel from "./AskPanel";
import ChatBoot from "./ChatBoot";
import ProfileLinks from "./ProfileLinks";
import Reveal from "./Reveal";
import ScrambleBio from "./ScrambleBio";
import ScrambleName from "./ScrambleName";
import TissueVeil from "./TissueVeil";

/** What slides in during the sweep: the links and resume icons, the prompts, the ask bar. */
const arrivals = profile.links.length + 1 + profile.prompts.length + 1;

export default function Hero() {
  return (
    <section className="grid min-h-dvh bg-black font-serif text-white split:h-dvh split:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      {/* First child, so its effect runs before the veil starts the intro. */}
      <ChatBoot />

      {/* Left: name + tissue veil */}
      <div className="relative h-[44svh] min-h-[280px] split:h-auto">
        <TissueVeil />
        <header className="pointer-events-none absolute left-6 top-6 z-10 split:left-8 split:top-7">
          <h1>
            {/* A full load, not a client-side <Link>: from an open chat, home means the page as it first appears. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" className="pointer-events-auto -my-2 inline-block rounded-sm py-2 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-white/70">
              <ScrambleName text={profile.name} className="font-voice text-[1.4375rem] tracking-[-0.01em]" />
            </a>
          </h1>
        </header>
      </div>

      {/* Right: bio, prompts, ask bar */}
      <div className="group/bio relative flex flex-col gap-7 border-t border-white/10 px-6 pb-28 pt-8 sm:px-10 sm:pt-12 split:pt-[4.5rem] split:border-l split:border-t-0 split:px-14 split:pb-14">
        <div className="flex flex-col gap-4">
          <ScrambleBio text={profile.bio} className="max-w-[30rem] font-voice text-[1.25rem] leading-[1.55] sm:max-w-[36rem] sm:text-[1.375rem] sm:leading-[1.6] split:max-w-[30rem] text-white/90" />
          {/* Out of reach while the open chat covers it. */}
          <div className="font-ui group-has-[[aria-label=Chat]:not([inert])]/bio:invisible">
            <Reveal count={arrivals}>
              <ProfileLinks links={profile.links} />
            </Reveal>
          </div>
        </div>
        <Reveal count={arrivals} className="split:mt-auto">
          <AskPanel prompts={profile.prompts} />
        </Reveal>
      </div>
    </section>
  );
}
