import type { Metadata } from "next";
import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { Empty, Page, Tag } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { campaignRows } from "@/lib/campaign-state";
import { db, schema } from "@/lib/db";
import { day, PLATFORMS, plural } from "@/lib/format";

export const metadata: Metadata = { title: "Campaigns" };

export default async function Campaigns() {
  const user = await requireUser();
  const list = await db
    .select({ campaign: schema.campaign, brand: schema.brand.name })
    .from(schema.campaign)
    .innerJoin(schema.brand, eq(schema.brand.id, schema.campaign.brandId))
    .where(eq(schema.campaign.teamId, user.teamId))
    .orderBy(desc(schema.campaign.createdAt))
    .limit(100);
  const rows = await Promise.all(list.map(async (c) => ({ ...c, rows: await campaignRows(c.campaign.id) })));
  const create = can.manage(user) && <Link href="/campaigns/new" className="btn btn-main">New campaign</Link>;
  return (
    <Page title="Campaigns" actions={create}>
      {!rows.length ? (
        <Empty>
          <p className="text-ink">No campaigns yet.</p>
          <p className="mt-1">{create ? "Start one with the brand's brief, then add the cuts as they come in." : "Ask a campaign manager to start one."}</p>
        </Empty>
      ) : (
        <div className="panel overflow-x-auto">
          <table className="table">
            <thead><tr><th>Campaign</th><th>Cleared</th><th>Waiting for</th><th>Ends</th></tr></thead>
            <tbody>
              {rows.map(({ campaign, brand, rows: people }) => {
                const by = (who: string) => people.filter((p) => p.cut && p.state.waitingFor === who).length;
                const noCut = people.filter((p) => !p.cut).length;
                const late = people.filter((p) => p.late).length;
                return (
                  <tr key={campaign.id}>
                    <td>
                      <Link href={`/campaigns/${campaign.id}`} className="font-semibold hover:underline">{campaign.name}</Link>
                      <div className="hint">{brand}, {PLATFORMS[campaign.platform]}</div>
                    </td>
                    <td className="whitespace-nowrap">{people.filter((p) => p.state.kind === "cleared_by_review").length} of {people.length}</td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        {by("reviewer") > 0 && <Tag tone="look">{plural(by("reviewer"), "cut")} to decide</Tag>}
                        {by("legal") > 0 && <Tag tone="look">{by("legal")} with legal</Tag>}
                        {by("creator") > 0 && <Tag>{plural(by("creator"), "creator")} fixing</Tag>}
                        {noCut > 0 && <Tag>{noCut} with no cut yet</Tag>}
                        {late > 0 && <Tag tone="stop">{late} late</Tag>}
                      </div>
                    </td>
                    <td className="whitespace-nowrap">{campaign.endsOn ? day(campaign.endsOn) : <span className="text-soft">Not set</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}
