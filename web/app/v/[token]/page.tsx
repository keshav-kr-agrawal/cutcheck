import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Empty, Logo, Page, Tag } from "@/components/ui";
import { campaignForBrandLink } from "@/lib/access";
import { campaignRows } from "@/lib/campaign-state";
import { PLATFORMS, when } from "@/lib/format";

export const metadata: Metadata = { title: "Campaign review", referrer: "no-referrer" };

export default async function BrandView({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await campaignForBrandLink(token);
  if (!link) notFound();
  const rows = await campaignRows(link.campaign.id);
  const decided = (kind: string) => ["cleared_by_review", "changes_requested", "needs_legal"].includes(kind);
  return (
    <>
      <header className="border-b border-line bg-surface px-5 py-3"><Logo /></header>
      <Page title={link.campaign.name} lead={`${link.brand.name}, ${PLATFORMS[link.campaign.platform]}. What was checked on each cut, what was found and what the reviewer decided.`}>
        {!rows.length ? <Empty>No creators have been added yet.</Empty> : (
          <div className="panel overflow-x-auto">
            <table className="table">
              <thead><tr><th>Creator</th><th>Cut</th><th>Verdict</th><th>Decided</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.creator.id}>
                    <td className="font-semibold">{r.creator.name}</td>
                    <td>{!r.cut ? <span className="text-soft">None yet</span> : decided(r.state.kind) ? <Link className="link" href={`/v/${token}/${r.cut.id}`}>Version {r.cut.version}</Link> : `Version ${r.cut.version}`}</td>
                    <td>{decided(r.state.kind) ? <Tag tone={r.state.tone}>{r.state.label}</Tag> : r.cut ? <span className="text-soft">In review</span> : ""}</td>
                    <td className="whitespace-nowrap">{decided(r.state.kind) && r.since ? when(r.since) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Page>
    </>
  );
}
