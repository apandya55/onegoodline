import { config } from "@/lib/config";
import { normalize, type Vec } from "@/lib/vector";

/**
 * Embedding provider interface. The local provider runs MiniLM on the CPU with
 * no network after the first model download. The OpenAI-compatible provider
 * requests 384-dimension vectors so the schema never changes; switching
 * providers requires `npm run reembed` because the two spaces are not comparable.
 */
export interface EmbeddingProvider {
  readonly id: string;
  readonly dims: number;
  embed(texts: string[]): Promise<Vec[]>;
}

type FeatureExtractor = (
  texts: string[],
  options: { pooling: "mean"; normalize: boolean },
) => Promise<{ data: Float32Array; dims: number[] }>;

class LocalProvider implements EmbeddingProvider {
  readonly id = `local:${config.embeddings.localModel}:q8`;
  readonly dims = config.embeddings.dims;
  private extractor: Promise<FeatureExtractor> | null = null;
  // onnxruntime sessions are not re-entrant; serialise calls through a chain.
  private chain: Promise<unknown> = Promise.resolve();

  private load(): Promise<FeatureExtractor> {
    if (!this.extractor) {
      this.extractor = (async () => {
        const { pipeline, env } = await import("@huggingface/transformers");
        env.cacheDir = config.embeddings.modelCacheDir;
        env.allowRemoteModels = !config.embeddings.offline;
        const pipe = await pipeline("feature-extraction", config.embeddings.localModel, { dtype: "q8" });
        return pipe as unknown as FeatureExtractor;
      })();
      this.extractor.catch(() => {
        this.extractor = null;
      });
    }
    return this.extractor;
  }

  embed(texts: string[]): Promise<Vec[]> {
    const run = this.chain.then(async () => {
      if (texts.length === 0) return [];
      const extractor = await this.load();
      const out: Vec[] = [];
      const batch = config.embeddings.batch;
      for (let i = 0; i < texts.length; i += batch) {
        const slice = texts.slice(i, i + batch).map((t) => t.slice(0, 4000));
        const tensor = await extractor(slice, { pooling: "mean", normalize: true });
        const dims = tensor.dims[tensor.dims.length - 1];
        for (let k = 0; k < slice.length; k++) {
          out.push(normalize(Float32Array.from(tensor.data.subarray(k * dims, (k + 1) * dims))));
        }
      }
      return out;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
}

class OpenAIProvider implements EmbeddingProvider {
  readonly id = `openai:${config.embeddings.openaiModel}:${config.embeddings.dims}`;
  readonly dims = config.embeddings.dims;

  async embed(texts: string[]): Promise<Vec[]> {
    if (!config.embeddings.openaiKey) throw new Error("EMBEDDINGS_PROVIDER=openai needs OPENAI_API_KEY");
    const out: Vec[] = [];
    for (let i = 0; i < texts.length; i += 64) {
      const res = await fetch(`${config.embeddings.openaiBaseUrl}/embeddings`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${config.embeddings.openaiKey}` },
        body: JSON.stringify({
          model: config.embeddings.openaiModel,
          input: texts.slice(i, i + 64).map((t) => t.slice(0, 8000)),
          dimensions: this.dims,
        }),
      });
      if (!res.ok) throw new Error(`Embedding API ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const json = (await res.json()) as { data: { embedding: number[]; index: number }[] };
      for (const row of json.data.sort((a, b) => a.index - b.index)) out.push(normalize(Float32Array.from(row.embedding)));
    }
    return out;
  }
}

/**
 * One provider per process, kept on globalThis so dev hot reloads and concurrent route
 * workers share a single ONNX session instead of each loading the model.
 */
const globalForEmbeddings = globalThis as unknown as {
  __appEmbedder?: EmbeddingProvider;
  __appEmbedderStatus?: { state: "cold" | "loading" | "ready" | "error"; loadMs?: number; error?: string };
};

export function embedderStatus() {
  return { provider: getEmbedder().id, ...(globalForEmbeddings.__appEmbedderStatus ?? { state: "cold" as const }) };
}

/** Load the model now (server boot) so the first reader's note doesn't wait for it. */
export async function warmEmbedder(): Promise<void> {
  const current = globalForEmbeddings.__appEmbedderStatus?.state;
  if (current === "ready" || current === "loading") return;
  globalForEmbeddings.__appEmbedderStatus = { state: "loading" };
  const t0 = performance.now();
  try {
    await getEmbedder().embed(["warm-up"]);
    globalForEmbeddings.__appEmbedderStatus = { state: "ready", loadMs: Math.round(performance.now() - t0) };
  } catch (err) {
    globalForEmbeddings.__appEmbedderStatus = { state: "error", error: err instanceof Error ? err.message : String(err) };
  }
}

export function getEmbedder(): EmbeddingProvider {
  if (!globalForEmbeddings.__appEmbedder) {
    globalForEmbeddings.__appEmbedder =
      config.embeddings.provider === "openai" ? new OpenAIProvider() : new LocalProvider();
  }
  return globalForEmbeddings.__appEmbedder;
}

export async function embedOne(text: string): Promise<Vec> {
  const [v] = await getEmbedder().embed([text]);
  if (globalForEmbeddings.__appEmbedderStatus?.state !== "ready") globalForEmbeddings.__appEmbedderStatus = { state: "ready" };
  return v;
}
