import type { NextRequest } from "next/server";
import { env } from "@/lib/env";
import { serveLocal } from "@/lib/storage";
import { maySeeCut } from "@/lib/viewer";

/** Private files in development. When deployed, pages hand out short-lived signed URLs instead. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ key: string[] }> }) {
  const { key } = await params;
  const [root, cutId, ...rest] = key;
  const known = root === "cuts" && cutId && /^(source|frames\/[FR]\d{4,}\.jpg)$/.test(rest.join("/"));
  if (env.storageDriver() !== "local" || !known || !(await maySeeCut(cutId, request.nextUrl.searchParams.get("v")))) {
    return new Response("Not found", { status: 404 });
  }
  return serveLocal(key.join("/"), request.headers.get("range"), rest[0] === "source" ? "video/mp4" : "image/jpeg");
}
