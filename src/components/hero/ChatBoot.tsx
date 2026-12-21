"use client";

import { useEffect } from "react";
import { startModels } from "@/lib/modelTiers";
import { warmRetrieval } from "@/lib/retrieval";

/** Starts the chat's background loading on mount. Renders nothing. */
export default function ChatBoot() {
  useEffect(() => {
    startModels();
    void warmRetrieval();
  }, []);
  return null;
}
