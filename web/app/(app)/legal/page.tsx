import type { Metadata } from "next";
import { and, asc, eq } from "drizzle-orm";
import Link from "next/link";
import { FindingCard } from "@/components/finding-card";
import { Empty, Page } from "@/components/ui";
import { teamCut } from "@/lib/access";
import { can, requireUser } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { when } from "@/lib/format";
import { loadReview } from "@/lib/review";

export const metadata: Metadata = { title: "Legal" };

/** Only what a reviewer has passed on, and only the parts that are about claims or are blocking. */
export default async function Legal() {
  const user = await requireUser(can.rule);
  const asked = await db
    .selectDistinct({ id: schema.cut.id, at: schema.cut.submittedAt })
    .from(schema.cutVerdict)
    .innerJoin(schema.cut, eq(schema.cut.id, schema.cutVerdict.cutId))
    .innerJoin(schema.campaign, eq(schema.campaign.id, schema.cut.campaignId))
    .where(and(eq(schema.campaign.teamId, user.teamId), eq(schema.cutVerdict.kind, "needs_legal")))
    .orderBy(asc(schema.cut.submittedAt))
    .limit(200);
  const reviews = (await Promise.all(asked.map(async ({ id }) => loadReview(await teamCut(user, id))))).filter((r) => r.verdict?.kind === "needs_legal");
  return (
    <Page title="Legal" lead="Cuts a reviewer has passed to you, with the wording in question. A ruling here becomes a rule for every later cut in the campaign.">
      {!reviews.length && <Empty>Nothing is waiting for you.</Empty>}
      <div className="space-y-10">
        {reviews.map((r) => {
          const claims = r.findings.filter((f) => f.key.startsWith("CLAIM_") || (f.severity === "blocker" && f.state === "open"));
          return (
            <section key={r.cut.id}>
              <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2><Link href={`/cuts/${r.cut.id}`} className="hover:underline">{r.creator.name}, version {r.cut.version}</Link></h2>
                  <p className="text-soft">{r.campaign.name}, {r.brand.name}. Passed on by {r.verdict!.by}, {when(r.verdict!.createdAt)}.{r.verdict!.note && <span className="text-ink"> “{r.verdict!.note}”</span>}</p>
                </div>
                <Link href={`/cuts/${r.cut.id}`} className="btn">Watch the cut and decide</Link>
              </div>
              <div className="grid items-start gap-3 md:grid-cols-2">
                {claims.map((f) => <FindingCard key={f.id} finding={f} rights={{ decide: false, exclude: false, rule: true }} />)}
                {!claims.length && <p className="text-soft">No claim was flagged on this cut. The reviewer's note says why it is here.</p>}
              </div>
            </section>
          );
        })}
      </div>
    </Page>
  );
}
