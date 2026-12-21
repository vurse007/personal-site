"use client";

import dynamic from "next/dynamic";

const WebLLMTest = dynamic(() => import("./WebLLMTest"), {
  ssr: false,
  loading: () => <p className="p-8 text-neutral-400">Loading…</p>,
});

export default function TestPage() {
  return <WebLLMTest />;
}
