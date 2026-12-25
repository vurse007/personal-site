/**
 * Proof that the visitor passed Cloudflare's check. The page asks for it
 * before showing anything, and Cortex wants it before it serves an email
 * address or phone number, so skipping the page gets a bot nowhere.
 */

/** Public by design. Its secret half lives on the server only. Without one, there is no check. */
export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "0x4AAAAAAG9VjO0XdZzjMJro";

const STORED = "cortex-pass";
const MARGIN_MS = 60_000; // not worth using right before it runs out

let current: string | null = null;

const inDate = (pass: string | null) => !!pass && Number(pass.split(".")[0]) > Date.now() + MARGIN_MS;

/** The pass, if there is one that still counts. Kept for this browser, so another visit or tab doesn't mean another check, and the chat's daily limit can be counted by it. */
export function readPass(): string | null {
  if (!inDate(current)) {
    try {
      current = localStorage.getItem(STORED);
    } catch {
      // storage is off: it lasts as long as the page
    }
  }
  return inDate(current) ? current : null;
}

export function keepPass(pass: string) {
  current = pass;
  try {
    localStorage.setItem(STORED, pass);
  } catch {
    // as above
  }
}
