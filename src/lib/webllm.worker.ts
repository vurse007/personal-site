import { createEngine, type MLCEngine } from "./webllm";
import type { ModelReply, ModelRequest } from "./modelTiers";

/** Runs one model off the main thread, so loading never stutters the page. */
let engine: MLCEngine | null = null;

const reply = (message: ModelReply) => self.postMessage(message);

self.onmessage = async ({ data }: MessageEvent<ModelRequest>) => {
  try {
    if (data.type === "load") {
      engine = await createEngine(data.modelId);
      reply({ type: "ready" });
    } else if (data.type === "stop") {
      await engine?.interruptGenerate();
    } else if (engine) {
      const chunks = await engine.chat.completions.create({
        messages: data.messages,
        stream: true,
        temperature: 0.2,
        max_tokens: 180,
        extra_body: { enable_thinking: false },
      });
      for await (const chunk of chunks) {
        const text = chunk.choices[0]?.delta?.content;
        if (text) reply({ type: "text", text });
      }
      reply({ type: "done" });
    }
  } catch (e) {
    reply({ type: "error", message: String(e) });
  }
};
