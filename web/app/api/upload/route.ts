import { Readable } from "node:stream";
import type { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { putStream } from "@/lib/storage";

/** Uploads in development. When deployed the browser puts the file straight into object storage. */
export async function PUT(request: NextRequest) {
  const user = await currentUser();
  if (!user) return new Response("Sign in first", { status: 401 });
  const key = request.nextUrl.searchParams.get("key") ?? "";
  if (env.storageDriver() !== "local" || !new RegExp(`^uploads/${user.teamId}/[0-9a-f-]{36}$`).test(key)) return new Response("Not allowed", { status: 403 });
  if (!request.body) return new Response("The file is empty", { status: 400 });
  try {
    await putStream(key, Readable.fromWeb(request.body as import("node:stream/web").ReadableStream), env.maxVideoBytes());
  } catch (e) {
    if (e instanceof Error && e.message === "too large") return new Response("The file is too large", { status: 413 });
    throw e;
  }
  return new Response(null, { status: 204 });
}
