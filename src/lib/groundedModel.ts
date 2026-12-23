/**
 * OCC-RAG-2B: Qwen3.5-2B retrained by OCC AI to answer only from the passages
 * it is given, and to say so when they don't hold the answer (Apache 2.0).
 * WebLLM doesn't list it, but it has the same shape as the Qwen3.5-2B that
 * WebLLM does, so it runs on that model's engine file.
 */
export const GROUNDED = "OCC-RAG-2B";
/** Where its converted weights are. If they can't be loaded, the backup is Qwen3.5-2B itself. */
export const GROUNDED_URL = process.env.NEXT_PUBLIC_GROUNDED_MODEL_URL ?? "https://huggingface.co/vurse007/OCC-RAG-2B-q4f16_1-MLC";

/** Its smaller sibling, for phones: Qwen3-0.6B retrained the same way (MIT). If it can't be loaded, the backup is Qwen3-0.6B itself. */
export const GROUNDED_SMALL = "OCC-RAG-0.6B";
export const GROUNDED_SMALL_URL = process.env.NEXT_PUBLIC_GROUNDED_SMALL_MODEL_URL ?? "https://huggingface.co/vurse007/OCC-RAG-0.6B-q4f16_1-MLC";
