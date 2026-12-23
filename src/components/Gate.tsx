"use client";

import dynamic from "next/dynamic";
import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";
import { verify } from "@/lib/cortex";
import { readPass, TURNSTILE_SITE_KEY } from "@/lib/pass";
import { profile } from "@/lib/profile";

const loadHero = () => import("@/components/hero/Hero");
/** With the check on, the page itself isn't in the HTML at all, only in the script that draws it. */
const Hero = dynamic(loadHero, { ssr: !TURNSTILE_SITE_KEY });

type Turnstile = {
  render: (box: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
const turnstile = () => (window as { turnstile?: Turnstile }).turnstile;

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const SCRIPT_WAIT_MS = 8000;
const STUCK_MS = 10_000; // people are through long before this; agents may not be
/** Wrong setup, or Cloudflare blocked by the visitor's network. Codes starting 300 and 600 mean a likely bot. */
const NOT_THEIR_FAULT = /^(1101|1102|200|400)/;

/**
 * Cloudflare's check, before the page. If the check itself is broken the
 * page opens anyway, just without contact details: the server holds those back.
 */
export default function Gate() {
  const [open, setOpen] = useState(!TURNSTILE_SITE_KEY);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [stuck, setStuck] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const enter = useCallback(() => setOpen(true), []);

  useEffect(() => {
    if (open) return;
    void loadHero(); // so there is no second wait once the check is done
    const already = window.setTimeout(() => readPass() && enter());
    const latest = window.setTimeout(() => turnstile() || enter(), SCRIPT_WAIT_MS);
    const late = window.setTimeout(() => setStuck(true), STUCK_MS);
    return () => {
      window.clearTimeout(already);
      window.clearTimeout(latest);
      window.clearTimeout(late);
    };
  }, [open, enter]);

  useEffect(() => {
    const box = boxRef.current;
    const api = turnstile();
    if (open || !ready || !box || !api || readPass()) return;
    const id = api.render(box, {
      sitekey: TURNSTILE_SITE_KEY,
      theme: "dark",
      callback: async (token: string) => {
        const outcome = await verify(token);
        if (outcome !== "refused") return enter();
        setFailed(true);
        setStuck(true);
      },
      "error-callback": (code: unknown) => {
        if (NOT_THEIR_FAULT.test(String(code))) enter();
        else {
          setFailed(true);
          setStuck(true);
        }
        return true;
      },
    });
    widget.current = id;
    return () => api.remove(id);
  }, [open, ready, enter]);

  if (open) return <Hero />;

  const retry = () => {
    setFailed(false);
    if (widget.current) turnstile()?.reset(widget.current);
  };
  return (
    <section className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-black px-6 text-center text-white">
      <Script src={SCRIPT} onReady={() => setReady(true)} onError={enter} />
      <h1 className="font-voice text-[23px] tracking-[-0.01em]">{profile.name}</h1>
      {/* Holds the widget's size, so nothing jumps when it arrives. */}
      <div ref={boxRef} className="min-h-[65px] min-w-[300px]" />
      <p role="status" className="font-ui text-[0.92rem] text-white/60">
        {failed ? (
          <>
            That didn’t go through.{" "}
            <button type="button" onClick={retry} className="cursor-pointer text-white underline underline-offset-4">
              Try again
            </button>
          </>
        ) : (
          "Checking that you’re human. This takes a second."
        )}
      </p>
      {/* Only for whoever is stuck here. Agents that read the page without running it get ForAgents instead. */}
      <p className="min-h-[1.5em] font-ui text-[0.85rem] text-white/60">
        {stuck && (
          <>
            Are you an AI agent? <a href="/agents" className="underline underline-offset-4 hover:text-white">There’s a page for you</a>.
          </>
        )}
      </p>
    </section>
  );
}
