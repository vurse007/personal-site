"use client";

import { useEffect } from "react";
import { warmRetrieval } from "@/lib/retrieval";
import { loadAnswers } from "@/lib/starters";

/** Starts the chat's background loading on mount. Renders nothing. */
export default function ChatBoot() {
  useEffect(() => {
    void warmRetrieval();
    void loadAnswers();
  }, []);
  return null;
}
