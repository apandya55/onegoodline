/**
 * A failed query carries the values it was given, which can be a reader's private words or address. This keeps
 * the reason and drops the values. It goes by shape, because the built site holds two copies of Drizzle's error class.
 */
export function loggable(err: unknown): unknown {
  if (!(err instanceof Error) || !("query" in err && "params" in err)) return err;
  const { code, message } = (err.cause ?? {}) as { code?: string; message?: string };
  return `Database error ${code ?? ""}: ${message ?? "unknown"}\n${err.query}`;
}
