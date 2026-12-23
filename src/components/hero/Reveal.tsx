"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { onEntered } from "@/lib/entrance";

const LAST_LEAD_MS = 600; // the last element sets off this long before the sweep ends, to land with it
const QUICK_STEP_MS = 100; // between elements when there is no sweep to follow

/** Makes an element inside <Reveal> slide in on its turn, counted from 0. */
export const revealed = (order: number) => ({ className: "reveal", style: { "--order": order } as CSSProperties });

/** Holds back the `revealed` elements inside it until the fluorescence starts sweeping in, then brings them in one by one, `count` in all, the last as the sweep ends. */
export default function Reveal({ children, count, className }: { children: ReactNode; count: number; className?: string }) {
  const [step, setStep] = useState<number | null>(null); // ms between elements, once they may come in
  useEffect(
    () => onEntered((sweep) => setStep(sweep ? Math.max(0, sweep - LAST_LEAD_MS) / (count - 1) : QUICK_STEP_MS)),
    [count],
  );

  return (
    <div className={className} data-in={step !== null || undefined} style={{ "--step": `${step ?? 0}ms` } as CSSProperties}>
      {children}
    </div>
  );
}
