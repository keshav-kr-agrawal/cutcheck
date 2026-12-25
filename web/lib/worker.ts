import "server-only";
import { env } from "./env";

/** Calls one of the worker's internal endpoints. */
export async function worker(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  const token = env.internalToken();
  if (!token) throw new Error("INTERNAL_TOKEN is not set");
  return fetch(`${env.workerUrl()}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(120_000),
  });
}

export async function workerJson<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const answer = await worker(path, init).catch(() => null);
  if (!answer) throw new Error("The review worker is not running.");
  const body = await answer.json().catch(() => ({}));
  if (!answer.ok) throw new Error(typeof body.detail === "string" ? body.detail : "The review worker had a problem.");
  return body as T;
}
