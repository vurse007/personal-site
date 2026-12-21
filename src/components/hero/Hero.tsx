import { profile } from "@/lib/profile";
import AskPanel from "./AskPanel";
import ChatBoot from "./ChatBoot";
import ScrambleName from "./ScrambleName";
import TissueVeil from "./TissueVeil";

export default function Hero() {
  return (
    <section className="grid min-h-dvh bg-black font-serif text-white md:h-dvh md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      {/* First child, so its effect runs before the veil starts the intro. */}
      <ChatBoot />

      {/* Left: name + tissue veil */}
      <div className="relative h-[64svh] min-h-[420px] md:h-auto">
        <TissueVeil />
        <header className="pointer-events-none absolute left-6 top-6 z-10 md:left-8 md:top-7">
          <ScrambleName
            text={profile.name}
            className="font-voice text-[23px] tracking-[-0.01em]"
          />
        </header>
      </div>

      {/* Right: bio, prompts, ask bar */}
      <div className="relative flex flex-col gap-14 border-t border-white/10 px-6 pb-28 pt-14 sm:px-10 sm:pt-[4.5rem] md:border-l md:border-t-0 md:px-14 md:pb-14">
        <p
          className="hero-reveal max-w-[480px] font-voice text-[22px] leading-[1.6] text-white/90"
          style={{ ["--i" as string]: 0 }}
        >
          {profile.bio}
        </p>
        <div className="mt-auto">
          <AskPanel prompts={profile.prompts} />
        </div>
      </div>
    </section>
  );
}
