import "server-only";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "./env";

const KEY = /^[A-Za-z0-9][A-Za-z0-9_\-./]*$/;

export function localPath(key: string) {
  if (!KEY.test(key) || key.includes("..")) throw new Error("bad storage key");
  return path.join(/* turbopackIgnore: true */ path.resolve(env.storageDir()), key);
}

let client: S3Client | undefined;
function s3() {
  const { endpoint, region } = env.s3();
  // Left on, the SDK signs the checksum of an empty body into every upload link, and the real file then does not match it.
  const checksums = { requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" } as const;
  return (client ??= new S3Client({ endpoint, region, forcePathStyle: Boolean(endpoint), ...checksums }));
}

/** Where a browser can read a private file: a short-lived signed URL, or our own checked route in development. */
export async function readUrl(key: string, viewerToken?: string) {
  if (env.storageDriver() === "s3") {
    return getSignedUrl(s3(), new GetObjectCommand({ Bucket: env.s3().bucket, Key: key }), { expiresIn: 3600 });
  }
  return `/api/media/${key}${viewerToken ? `?v=${encodeURIComponent(viewerToken)}` : ""}`;
}

/** Where a browser can put an upload, without it passing through a serverless function. */
export async function writeUrl(key: string, bytes: number, type: string) {
  if (env.storageDriver() === "s3") {
    const command = new PutObjectCommand({ Bucket: env.s3().bucket, Key: key, ContentLength: bytes, ContentType: type });
    return getSignedUrl(s3(), command, { expiresIn: 3600, signableHeaders: new Set(["content-length", "content-type"]) });
  }
  return `/api/upload?key=${encodeURIComponent(key)}`;
}

export async function putBytes(key: string, data: Uint8Array, type: string) {
  if (env.storageDriver() === "s3") {
    await s3().send(new PutObjectCommand({ Bucket: env.s3().bucket, Key: key, Body: data, ContentType: type }));
    return;
  }
  await putStream(key, Readable.from([data]), data.byteLength);
}

export async function putStream(key: string, body: Readable, limit: number) {
  const target = localPath(key);
  await mkdir(path.dirname(target), { recursive: true });
  let size = 0;
  const guard = new Transform({
    transform(chunk, _, done) {
      size += chunk.length;
      done(size > limit ? new Error("too large") : null, chunk);
    },
  });
  try {
    await pipeline(body, guard, createWriteStream(target));
  } catch (error) {
    await rm(target, { force: true });
    throw error;
  }
}

/** Serve a local file with byte ranges, which a video element needs in order to seek. */
export async function serveLocal(key: string, range: string | null, type: string) {
  const file = localPath(key);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return new Response("Not found", { status: 404 });
  const base = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600" };
  const match = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (match && (match[1] || match[2])) {
    const start = match[1] ? Number(match[1]) : Math.max(info.size - Number(match[2]), 0);
    const end = match[1] && match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${info.size}` } });
    return new Response(Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream, {
      status: 206,
      headers: { ...base, "Content-Length": String(end - start + 1), "Content-Range": `bytes ${start}-${end}/${info.size}` },
    });
  }
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
    headers: { ...base, "Content-Length": String(info.size) },
  });
}
