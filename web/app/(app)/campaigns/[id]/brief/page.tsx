import type { Metadata } from "next";
import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { BriefEditor } from "@/components/brief-editor";
import { ActionForm, Refresh } from "@/components/form";
import { Page } from "@/components/ui";
import type { BriefRuleKind } from "@/db/schema";
import { teamCampaign } from "@/lib/access";
import { discardDraft, editBrief, startBrief } from "@/lib/actions/brief";
import { can, requireUser } from "@/lib/auth";
import { KINDS } from "@/lib/brief";
import { db, schema } from "@/lib/db";
import { when } from "@/lib/format";

const { appUser, briefRule, briefVersion } = schema;
export const metadata: Metadata = { title: "Brief" };
const HOW: Record<string, string> = { pasted: "Pasted", uploaded: "Uploaded", form: "Filled in by hand", edited: "Edited", ruling: "Legal ruling added" };

export default async function Brief({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ new?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const { campaign } = await teamCampaign(user, id);
  const versions = await db
    .select({ v: briefVersion, by: appUser.name })
    .from(briefVersion)
    .leftJoin(appUser, eq(appUser.id, briefVersion.confirmedBy))
    .where(eq(briefVersion.campaignId, id))
    .orderBy(desc(briefVersion.version));
  const draft = versions[0] && !versions[0].v.confirmedAt ? versions[0].v : null;
  const live = versions.find((x) => x.v.confirmedAt) ?? null;
  const rules = live ? await db.select().from(briefRule).where(eq(briefRule.briefVersionId, live.v.id)).orderBy(briefRule.createdAt, briefRule.ruleKey) : [];
  const manage = can.manage(user);
  const starting = manage && !draft && (!live || (await searchParams).new === "1");
  const source = (draft ?? live?.v)?.sourceText;

  return (
    <Page
      title={draft ? "Confirm the brief" : "Brief"}
      lead={
        <>
          <Link href={`/campaigns/${id}`} className="link">{campaign.name}</Link>
          {draft ? ". Keep what the brand really asks for and drop the rest. Only what you keep is checked." : live && `. Version ${live.v.version}, confirmed by ${live.by ?? "someone"} on ${when(live.v.confirmedAt!)}.`}
        </>
      }
      actions={
        manage && !draft && live && !starting && (
          <>
            <form action={editBrief.bind(null, id)}><button className="btn btn-main">Change the brief</button></form>
            <Link href="?new=1" className="btn">Start from a new document</Link>
          </>
        )
      }
    >
      {starting && (
        <div className="grid gap-8 md:grid-cols-2">
          <div className="panel p-6">
            <ActionForm action={startBrief.bind(null, id)} submit="Read the brief">
              <div>
                <label className="label" htmlFor="text">Paste the brief</label>
                <textarea id="text" name="text" rows={12} className="input" />
              </div>
              <div>
                <label className="label" htmlFor="file">Or upload it</label>
                <input id="file" name="file" type="file" accept=".pdf,.docx,.txt,.md" className="block w-full" />
                <p className="hint mt-1">PDF, DOCX or text, up to 10 MB.</p>
              </div>
            </ActionForm>
          </div>
          <div className="py-2">
            <h2>What happens next</h2>
            <p className="mt-2 max-w-prose text-soft">Cutcheck proposes a list of requirements with the words each one came from. You keep, change or drop each one. Nothing is checked until you confirm it.</p>
            <ActionForm action={startBrief.bind(null, id)} submit="Fill it in by hand" quiet className="mt-5"><input type="hidden" name="blank" value="1" /></ActionForm>
          </div>
        </div>
      )}

      {draft && (
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div>
            {draft.extraction === "queued" ? (
              <div className="panel px-5 py-8"><Refresh /><p role="status">Reading the brief. This usually takes less than a minute.</p></div>
            ) : (
              <>
                {draft.extraction === "failed" && (
                  <p role="alert" className="mb-4 rounded-md bg-stop-wash px-4 py-3">The brief could not be read: {draft.extractionError} You can fill it in below, or discard this and try again.</p>
                )}
                {manage ? (
                  <BriefEditor key={draft.id + draft.extraction} campaignId={id} versionId={draft.id} initial={draft.extracted} hasSource={Boolean(draft.sourceText)} />
                ) : (
                  <p className="panel px-5 py-8 text-soft">A campaign manager has to confirm this brief.</p>
                )}
              </>
            )}
            {manage && <form action={discardDraft.bind(null, id, draft.id)} className="mt-2"><button className="btn btn-quiet">Discard this draft</button></form>}
          </div>
          {source && <Source text={source} name={draft.sourceName} />}
        </div>
      )}

      {!draft && !starting && live && (
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="panel divide-y divide-line">
            {(Object.keys(KINDS) as BriefRuleKind[]).filter((k) => rules.some((r) => r.kind === k)).map((kind) => (
              <div key={kind} className="grid gap-1 px-4 py-3 sm:grid-cols-[11rem_1fr]">
                <h2 className="text-base text-soft">{KINDS[kind]}</h2>
                <ul className="space-y-1">{rules.filter((r) => r.kind === kind).map((r) => <li key={r.id}>{r.title}{r.param.brand === true && <span className="hint"> (from the brand)</span>}</li>)}</ul>
              </div>
            ))}
            {!rules.length && <p className="px-4 py-6 text-soft">This brief has no requirements of its own. Only the disclosure and claim rules run.</p>}
          </div>
          <div className="space-y-6">
            {source && <Source text={source} name={live.v.sourceName} />}
            {versions.length > 1 && (
              <div>
                <h2>Versions</h2>
                <ul className="mt-2 space-y-1.5">
                  {versions.map(({ v, by }) => <li key={v.id}>Version {v.version} <span className="hint">{HOW[v.sourceKind]}{by && `, ${by}`}{v.confirmedAt && `, ${when(v.confirmedAt)}`}</span></li>)}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
      {!draft && !starting && !live && <p className="text-soft">A campaign manager has to add the brief.</p>}
    </Page>
  );
}

function Source({ text, name }: { text: string; name: string | null }) {
  return (
    <aside className="panel max-h-[70vh] overflow-y-auto p-5 lg:sticky lg:top-4">
      <h2>{name ?? "The brief as sent"}</h2>
      <p className="mt-2 text-sm whitespace-pre-wrap">{text}</p>
    </aside>
  );
}
