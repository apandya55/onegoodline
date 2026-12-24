// Downloads the embedding model into MODEL_CACHE_DIR, so the server image starts without a network fetch.
import { env, pipeline } from "@huggingface/transformers";

env.cacheDir = process.env.MODEL_CACHE_DIR ?? ".cache/models";
const embed = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", { dtype: "q8" });
const { dims } = await embed(["ready"], { pooling: "mean", normalize: true });
if (dims.at(-1) !== 384) throw new Error(`unexpected dimensions: ${dims}`);
console.log("embedding model ready");
