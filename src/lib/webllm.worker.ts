import { createEngine, THINKING_OPENER, type MLCEngine } from "./webllm";
import { meterDownloads } from "./downloadMeter";
import type { ModelReply, ModelRequest } from "./modelTiers";

/** Runs one model off the main thread, so loading never stutters the page. */
let engine: MLCEngine | null = null;

const reply = (message: ModelReply) => self.postMessage(message);

meterDownloads((msLeft) => reply({ type: "progress", msLeft }));

self.onmessage = async ({ data }: MessageEvent<ModelRequest>) => {
  try {
    if (data.type === "load") {
      engine = await createEngine(data.modelId);
      reply({ type: "ready" });
    } else if (data.type === "stop") {
      await engine?.interruptGenerate();
    } else if (!engine) {
      throw new Error("No model loaded");
    } else if (data.type === "complete") {
      const chunks = await engine.completions.create({ prompt: data.prompt, stream: true, temperature: 0, max_tokens: data.maxTokens });
      for await (const chunk of chunks) {
        const text = chunk.choices[0]?.text;
        if (text) reply({ type: "text", text });
      }
      reply({ type: "done" });
    } else {
      const chunks = await engine.chat.completions.create({
        messages: data.messages,
        stream: true,
        // What Qwen recommends for these models. Without the penalty they go round in circles.
        ...(data.think ? { temperature: 1, top_p: 0.95 } : { temperature: 0.7, top_p: 0.8 }),
        presence_penalty: 1.5,
        max_tokens: data.maxTokens ?? 400,
        extra_body: { enable_thinking: data.think ?? false },
      });
      if (data.think) reply({ type: "text", text: THINKING_OPENER });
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
