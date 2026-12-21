import {
  CreateMLCEngine,
  hasModelInCache,
  deleteModelAllInfoInCache,
  type InitProgressCallback,
  type MLCEngine,
} from "@mlc-ai/web-llm";

export type { InitProgressCallback, MLCEngine };

/** Browser-only. Never import this from server components. */
export async function createEngine(
  modelId: string,
  initProgressCallback?: InitProgressCallback,
): Promise<MLCEngine> {
  return CreateMLCEngine(modelId, { initProgressCallback });
}

export function isModelCached(modelId: string): Promise<boolean> {
  return hasModelInCache(modelId);
}

export function clearModelCache(modelId: string): Promise<void> {
  return deleteModelAllInfoInCache(modelId);
}
