import type { Metadata } from "next";
import { and, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AllChecks, BriefChecklist, CaptionText, playerProps } from "@/components/cut-parts";
import { ReviewScreen } from "@/components/review-screen";
import { Logo } from "@/components/ui";
import { campaignForBrandLink, isId } from "@/lib/access";
import { db, schema } from "@/lib/db";
import { VERDICTS, when } from "@/lib/format";
import { loadReview } from "@/lib/review";

export const metadata: Metadata = { title: "Cut review", referrer: "no-referrer" };

export default async function BrandCut({ params }: { params: Promise<{ token: string; cutId: string }> }) {
  const { token, cutId } = await params;
  const link = await campaignForBrandLink(token);
  if (!link || !isId(cutId)) notFound();
  const [row] = await db
    .select({ cut: schema.cut, creator: schema.creator })
    .from(schema.cut)
    .innerJoin(schema.creator, eq(schema.creator.id, schema.cut.creatorId))
    .where(and(eq(schema.cut.id, cutId), eq(schema.cut.campaignId, link.campaign.id)));
  if (!row) notFound();
  const r = await loadReview({ ...row, campaign: link.campaign, brand: link.brand }, token);
  if (!r.verdict) notFound();
  return (
    <>
      <header className="border-b border-line bg-surface px-5 py-3"><Logo /></header>
      <main className="mx-auto w-full max-w-[96rem] px-5 pt-5 pb-20">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div><p><Link className="link" href={`/v/${token}`}>{link.campaign.name}</Link></p><h1>{r.creator.name}, version {r.cut.version}</h1></div>
          <a className="btn" href={r.recordUrl} target="_blank" rel="noreferrer">Record (PDF)</a>
        </div>
        <p className="panel mb-5 px-5 py-4 text-lg"><strong>{VERDICTS[r.verdict.kind]}</strong> by {r.verdict.by}, {when(r.verdict.createdAt)}.{r.verdict.note && <span className="text-soft"> “{r.verdict.note}”</span>}</p>
        <ReviewScreen
          {...playerProps(r)}
          rights={{ decide: false, exclude: false, rule: false }}
          empty="Nothing was found that breaks a rule or the brief."
          side={<BriefChecklist r={r} />}
          under={<div className="space-y-4"><section className="panel p-4"><h2 className="mb-2">Caption</h2><CaptionText r={r} /></section><AllChecks r={r} /></div>}
        />
      </main>
    </>
  );
}
