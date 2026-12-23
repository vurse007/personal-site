import {
  CreateMLCEngine,
  prebuiltAppConfig,
  hasModelInCache,
  deleteModelAllInfoInCache,
  type InitProgressCallback,
  type MLCEngine,
} from "@mlc-ai/web-llm";
import { GROUNDED, GROUNDED_SMALL, GROUNDED_SMALL_URL, GROUNDED_URL } from "./groundedModel";

export type { InitProgressCallback, MLCEngine };

const GROUNDED_TWIN = "Qwen3.5-2B-q4f16_1-MLC";
const GROUNDED_SMALL_TWIN = "Qwen3-0.6B-q4f16_1-MLC";

/** Reasoning starts from here. Left to open by itself, a small model spends minutes restating its instructions. */
export const THINKING_OPENER =
  "I only need a few sentences to think this through, then I will answer. The question is really asking";

/**
 * Qwen3.5's own chat template, except that a reply opens inside a <think>
 * block. The small models skip reasoning otherwise, and WebLLM's
 * `enable_thinking` can only turn it off, which still works: that path
 * doesn't use `role_empty_sep`.
 */
const THINKING_TEMPLATE = {
  name: "qwen2",
  system_template: "<|im_start|>system\n{system_message}<|im_end|>\n",
  system_message: "You are a helpful assistant.",
  add_role_after_system_message: true,
  roles: { user: "<|im_start|>user", assistant: "<|im_start|>assistant", tool: "<|im_start|>user" },
  role_templates: { user: "{user_message}", assistant: "{assistant_message}", tool: "{tool_message}" },
  role_content_sep: "\n",
  role_empty_sep: `\n<think>\n${THINKING_OPENER}`,
  seps: ["<|im_end|>\n"],
  stop_str: ["<|endoftext|>", "<|im_end|>"],
  stop_token_ids: [151643, 151645],
};

/** Browser-only. Never import this from server components. */
export async function createEngine(
  modelId: string,
  initProgressCallback?: InitProgressCallback,
): Promise<MLCEngine> {
  const list = prebuiltAppConfig.model_list;
  const like = (twin: string, model_id: string, model: string) => ({ ...list.find((m) => m.model_id === twin)!, model, model_id });
  return CreateMLCEngine(
    modelId,
    {
      initProgressCallback,
      appConfig: { ...prebuiltAppConfig, model_list: [...list, like(GROUNDED_TWIN, GROUNDED, GROUNDED_URL), like(GROUNDED_SMALL_TWIN, GROUNDED_SMALL, GROUNDED_SMALL_URL)] },
    },
    modelId.startsWith("Qwen3.5") ? { conv_template: THINKING_TEMPLATE } : undefined,
  );
}

export function isModelCached(modelId: string): Promise<boolean> {
  return hasModelInCache(modelId);
}

export function clearModelCache(modelId: string): Promise<void> {
  return deleteModelAllInfoInCache(modelId);
}
