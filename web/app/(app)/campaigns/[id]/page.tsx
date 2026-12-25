import type { Metadata } from "next";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { AddCut } from "@/components/add-cut";
import { ActionForm, Refresh, SelectField, TextField } from "@/components/form";
import { Page, Section, Tag } from "@/components/ui";
import { teamCampaign } from "@/lib/access";
import { addCreator, createBrandLink, decideSuggestion, liftExclusion, revokeBrandLink } from "@/lib/actions/campaign";
import { can, requireUser } from "@/lib/auth";
import { campaignRows } from "@/lib/campaign-state";
import { db, schema } from "@/lib/db";
import { day, DELIVERABLES, LANGUAGES, PLATFORMS, plural, when } from "@/lib/format";
import { confirmedBrief } from "@/lib/reviews";

const { appUser, brandLink, briefVersion, campaignRuleExclusion, ruleSuggestion } = schema;
const MARKETS: Record<string, string> = { IN: "India", US: "United States" };
type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { campaign } = await teamCampaign(await requireUser(), (await params).id);
  return { title: campaign.name };
}

export default async function Campaign({ params }: Props) {
  const user = await requireUser();
  const { id } = await params;
  const { campaign, brand } = await teamCampaign(user, id);
  const [rows, brief, [draft], exclusions, suggestions, links] = await Promise.all([
    campaignRows(id),
    confirmedBrief(id),
    db.select().from(briefVersion).where(and(eq(briefVersion.campaignId, id), isNull(briefVersion.confirmedAt))).orderBy(desc(briefVersion.version)).limit(1),
    db
      .select({ x: campaignRuleExclusion, by: appUser.name })
      .from(campaignRuleExclusion)
      .innerJoin(appUser, eq(appUser.id, campaignRuleExclusion.createdBy))
      .where(and(eq(campaignRuleExclusion.campaignId, id), isNull(campaignRuleExclusion.liftedAt))),
    db.select().from(ruleSuggestion).where(and(eq(ruleSuggestion.campaignId, id), eq(ruleSuggestion.status, "open"))),
    db.select().from(brandLink).where(and(eq(brandLink.campaignId, id), isNull(brandLink.revokedAt))).orderBy(asc(brandLink.createdAt)),
  ]);
  const rank = { failed: 0, deciding: 1, needs_legal: 2, reviewing: 3, changes_requested: 4, none: 5, cleared_by_review: 6 };
  rows.sort((a, b) => Number(b.late) - Number(a.late) || rank[a.state.kind] - rank[b.state.kind] || a.creator.name.localeCompare(b.creator.name));
  const cleared = rows.filter((r) => r.state.kind === "cleared_by_review").length;
  const busy = rows.some((r) => r.state.kind === "reviewing");
  const manage = can.manage(user);

  return (
    <Page
      title={campaign.name}
      lead={`${brand.name}. ${PLATFORMS[campaign.platform]}, ${DELIVERABLES[campaign.deliverable].toLowerCase()}, for ${campaign.jurisdictions.map((j) => MARKETS[j]).join(" and ")}.`}
      actions={<Link href={`/campaigns/${id}/brief`} className="btn">{brief ? `Brief, version ${brief.version}` : "Add the brief"}</Link>}
    >
      {busy && <Refresh />}
      {!brief && (
        <p className="mb-6 rounded-md bg-look-wash px-4 py-3">
          {draft ? "The brief is waiting to be confirmed." : "This campaign has no brief yet."} Cuts can be reviewed once it is confirmed.{" "}
          <Link href={`/campaigns/${id}/brief`} className="link">{draft ? "Confirm it" : "Add it"}</Link>
        </p>
      )}
      {suggestions.map((s) => (
        <div key={s.id} className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md bg-look-wash px-4 py-3">
          <p className="min-w-60 flex-1">
            <strong>{s.ruleTitle}</strong> has been overridden on {plural(s.overrideCount, "cut")} for the same reason: “{s.reason}”. Should it stop running for this campaign?
          </p>
          {manage && (
            <div className="flex gap-2">
              <form action={decideSuggestion.bind(null, id, s.id, true)}><button className="btn">Switch it off</button></form>
              <form action={decideSuggestion.bind(null, id, s.id, false)}><button className="btn btn-quiet">Keep it</button></form>
            </div>
          )}
        </div>
      ))}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0">
          <h2>{rows.length ? `${cleared} of ${plural(rows.length, "creator")} cleared` : "Creators"}</h2>
          <div className="panel mt-3 overflow-x-auto">
            {rows.length ? (
              <table className="table">
                <thead><tr><th>Creator</th><th>Latest cut</th><th>Status</th><th>Due</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.creator.id}>
                      <td>
                        <div className="font-semibold">{r.creator.name}</div>
                        {r.handle && <div className="hint">@{r.handle}</div>}
                      </td>
                      <td className="whitespace-nowrap">
                        {r.cut ? <Link className="link" href={`/cuts/${r.cut.id}`}>Version {r.cut.version}</Link> : <span className="text-soft">None yet</span>}
                        {r.since && <div className="hint">{when(r.since)}</div>}
                      </td>
                      <td>
                        <Tag tone={r.state.tone}>{r.state.label}</Tag>
                        {r.state.kind === "deciding" && (r.open.blocker + r.open.fix > 0) && (
                          <div className="hint mt-0.5">{[r.open.blocker && plural(r.open.blocker, "blocker"), r.open.fix && plural(r.open.fix, "fix", "fixes")].filter(Boolean).join(", ")}</div>
                        )}
                        {r.state.kind === "changes_requested" && <div className="hint mt-0.5">Waiting for a new cut</div>}
                      </td>
                      <td className="whitespace-nowrap">
                        {r.dueOn ? <span className={r.late ? "font-medium text-stop" : ""}>{day(r.dueOn)}{r.late && ", late"}</span> : <span className="text-soft">Not set</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="px-4 py-6 text-soft">Add the first creator below, then drop in their cut.</p>
            )}
          </div>

          <details className="panel mt-4 p-4" open={!rows.length}>
            <summary className="font-medium">Add a creator</summary>
            <ActionForm action={addCreator.bind(null, id)} submit="Add creator" reset className="mt-4 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Name" name="name" required />
                <TextField label="Handle (optional)" name="handle" placeholder="@name" />
                <TextField label="Email (optional)" name="email" type="email" hint="For the message with the fixes." />
                <SelectField label="Language they work in" name="language" options={LANGUAGES} />
                <TextField label="Cut due (optional)" name="dueOn" type="date" />
              </div>
              <label className="flex items-center gap-2"><input type="checkbox" name="isVirtual" className="size-4 accent-ink" /> This is a virtual or computer-generated influencer</label>
            </ActionForm>
          </details>

          {exclusions.length > 0 && (
            <div className="mt-10">
              <Section title="Rules switched off for this campaign">
                <ul className="panel divide-y divide-line">
                  {exclusions.map(({ x, by }) => (
                    <li key={x.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <code className="font-mono text-sm break-all">{x.ruleKey}</code>
                        <div className="hint">“{x.reason}” {by}, {day(x.createdAt)}</div>
                      </div>
                      {manage && <form action={liftExclusion.bind(null, id, x.id)}><button className="btn">Switch on again</button></form>}
                    </li>
                  ))}
                </ul>
              </Section>
            </div>
          )}

          {manage && (
            <div className="mt-10">
              <Section title="Show the brand" lead="A read-only link to the verdicts and the evidence. Cuts you have not decided on yet are not shown. It works for 90 days.">
                {links.length > 0 && (
                  <ul className="panel mb-4 divide-y divide-line">
                    {links.map((l) => (
                      <li key={l.id} className="flex items-center gap-3 px-4 py-2.5">
                        <div className="flex-1">{l.label} <span className="hint">until {day(l.expiresAt)}</span></div>
                        <form action={revokeBrandLink.bind(null, id, l.id)}><button className="btn btn-stop">Close this link</button></form>
                      </li>
                    ))}
                  </ul>
                )}
                <ActionForm action={createBrandLink.bind(null, id)} submit="Make a link" quiet className="space-y-3">
                  <TextField label="Who it is for" name="label" placeholder="Acme marketing team" required maxLength={80} hint="The link is shown once, so copy it when it appears." />
                </ActionForm>
              </Section>
            </div>
          )}
        </div>

        <aside className="min-w-0">
          <div className="panel p-5">
            <h2 className="mb-4">Add a cut</h2>
            {!brief ? (
              <p className="text-soft">Confirm the brief first.</p>
            ) : !rows.length ? (
              <p className="text-soft">Add a creator first.</p>
            ) : (
              <AddCut
                campaignId={id}
                takesCaption={campaign.deliverable !== "video_without_caption"}
                creators={rows.map((r) => ({ id: r.creator.id, name: r.creator.name, next: (r.cut?.version ?? 0) + 1 })).sort((a, b) => a.name.localeCompare(b.name))}
              />
            )}
          </div>
        </aside>
      </div>
    </Page>
  );
}
