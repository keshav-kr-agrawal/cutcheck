import type { Metadata } from "next";
import { asc, desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Empty, Logo, Page, Tag } from "@/components/ui";
import { campaignForBrandLink } from "@/lib/access";
import { latestByCut, stateOf } from "@/lib/campaign-state";
import { db, schema } from "@/lib/db";
import { PLATFORMS, when } from "@/lib/format";

export const metadata: Metadata = { title: "Campaign review", referrer: "no-referrer" };

export default async function BrandView({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await campaignForBrandLink(token);
  if (!link) notFound();
  const cuts = await db
    .select({ id: schema.cut.id, version: schema.cut.version, creator: schema.creator.name })
    .from(schema.cut)
    .innerJoin(schema.creator, eq(schema.creator.id, schema.cut.creatorId))
    .where(eq(schema.cut.campaignId, link.campaign.id))
    .orderBy(asc(schema.creator.name), desc(schema.cut.version));
  const latest = await latestByCut(cuts.map((c) => c.id));
  return (
    <>
      <header className="border-b border-line bg-surface px-5 py-3"><Logo /></header>
      <Page title={link.campaign.name} lead={`${link.brand.name}, ${PLATFORMS[link.campaign.platform]}. What was checked on each cut, what was found and what the reviewer decided.`}>
        {!cuts.length ? <Empty>No cuts have come in yet.</Empty> : (
          <div className="panel overflow-x-auto">
            <table className="table">
              <thead><tr><th>Creator</th><th>Cut</th><th>Verdict</th><th>Decided</th></tr></thead>
              <tbody>
                {cuts.map((c) => {
                  const verdict = latest.get(c.id)?.verdict;
                  const state = stateOf(latest.get(c.id));
                  return (
                    <tr key={c.id}>
                      <td className="font-semibold">{c.creator}</td>
                      <td>{verdict ? <Link className="link" href={`/v/${token}/${c.id}`}>Version {c.version}</Link> : `Version ${c.version}`}</td>
                      <td>{verdict ? <Tag tone={state.tone}>{state.label}</Tag> : <span className="text-soft">In review</span>}</td>
                      <td className="whitespace-nowrap">{verdict && when(verdict.createdAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Page>
    </>
  );
}
