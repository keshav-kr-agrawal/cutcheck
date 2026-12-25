import type { NextRequest } from "next/server";
import { maySeeCut } from "@/lib/viewer";
import { worker } from "@/lib/worker";

export async function GET(request: NextRequest, { params }: { params: Promise<{ cutId: string }> }) {
  const { cutId } = await params;
  if (!(await maySeeCut(cutId, request.nextUrl.searchParams.get("v")))) return new Response("Not found", { status: 404 });
  const answer = await worker(`/record/${cutId}`).catch(() => null);
  if (!answer?.ok) return new Response("The record could not be made right now. Try again in a minute.", { status: answer?.status === 404 ? 404 : 502 });
  return new Response(answer.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="cutcheck-record-${cutId.slice(0, 8)}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
