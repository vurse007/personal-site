import type { Metadata } from "next";
import ForAgents from "@/components/ForAgents";
import Gate from "@/components/Gate";
import { AGENTS_URL } from "@/lib/cortex";

export const metadata: Metadata = {
  // The same content for machines.
  alternates: { canonical: "/", types: { "text/html": "/agents", "text/markdown": AGENTS_URL, "text/plain": "/llms.txt" } },
};

export default function Home() {
  return (
    <main className="flex-1 bg-black">
      <ForAgents />
      <Gate />
    </main>
  );
}
