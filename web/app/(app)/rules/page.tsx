import type { Metadata } from "next";
import { desc, eq, isNull, or } from "drizzle-orm";
import { RuleEditor } from "@/components/rule-editor";
import { Mark, Page, Section, Tag } from "@/components/ui";
import { resolveTask } from "@/lib/actions/admin";
import { can, requireUser } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { day, when } from "@/lib/format";

const { reviewTask, ruleRegistryEntry } = schema;
type Entry = typeof ruleRegistryEntry.$inferSelect;
export const metadata: Metadata = { title: "Rules" };

const BASIS: Record<string, string> = { source_text: "In the source's words", interpretation: "Cutcheck's reading of the source", product: "Cutcheck's own check", team: "Changed by your team" };
const GROUPS: [string, string, (r: Entry) => boolean][] = [
  ["India", "From ASCI's Guidelines for Influencer Advertising in Digital Media.", (r) => r.jurisdiction === "IN"],
  ["United States", "From the FTC's endorsement guides, 16 CFR Part 255, and its advice for influencers.", (r) => r.jurisdiction === "US"],
  ["Every campaign", "Claims and live prices, compared with the brief and the brand's page.", (r) => r.jurisdiction === null],
];

export default async function Rules() {
  const user = await requireUser();
  const admin = can.administer(user);
  const [all, tasks] = await Promise.all([
    db.select().from(ruleRegistryEntry).where(or(isNull(ruleRegistryEntry.teamId), eq(ruleRegistryEntry.teamId, user.teamId))).orderBy(desc(ruleRegistryEntry.version)),
    db.select().from(reviewTask).where(isNull(reviewTask.resolvedAt)).orderBy(desc(reviewTask.createdAt)),
  ]);
  // The same choice the worker makes: a team's own version of a rule wins over the built-in one.
  const codes = [...new Set(all.map((r) => r.code))];
  const live = codes.map((code) => {
    const versions = all.filter((r) => r.code === code);
    return { now: versions.find((r) => r.teamId) ?? versions[0]!, versions };
  });
  return (
    <Page title="Rules" lead="What runs on every cut, and where each rule comes from. A change is always a new version, so an old finding still shows the rule it was made under.">
      {tasks.map((t) => (
        <div key={t.id} className="mb-6 flex flex-wrap items-center gap-3 rounded-md bg-look-wash px-4 py-3">
          <div className="min-w-60 flex-1">
            <strong>{t.title}</strong> <span className="hint">{when(t.createdAt)}</span>
            {typeof t.detail.url === "string" && <div><a className="link break-all" href={t.detail.url} target="_blank" rel="noreferrer">{t.detail.url}</a></div>}
          </div>
          {admin && <form action={resolveTask.bind(null, t.id)}><button className="btn">I have checked the rules</button></form>}
        </div>
      ))}
      {GROUPS.map(([name, lead, test]) => (
        <Section key={name} title={name} lead={lead}>
          <ul className="panel divide-y divide-line">
            {live.filter((x) => test(x.now)).map(({ now: r, versions }) => (
              <li key={r.code} className="px-5 py-4">
                <div className="flex items-start gap-3">
                  <Mark severity={r.severity} measured={r.checkType === "deterministic"} className="mt-1.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><h3>{r.title}</h3>{!r.enabled && <Tag tone="look">Off</Tag>}{r.teamId && <Tag>Your version</Tag>}</div>
                    <p className="mt-1 max-w-prose text-soft">{r.body}</p>
                    <p className="hint mt-1.5">
                      {r.checkType === "deterministic" ? "Measured" : "Judgment"}. {BASIS[r.basis]}.{" "}
                      {r.sourceUrl && <a className="link" href={r.sourceUrl} target="_blank" rel="noreferrer">Source</a>}{r.sourceCheckedOn && `, read ${day(r.sourceCheckedOn)}`}{r.sourceUrl && ". "}
                      <span className="font-mono text-xs break-all">{r.code} v{r.version}</span>
                    </p>
                    {versions.length > 1 && (
                      <details className="hint mt-1">
                        <summary>{versions.length} versions</summary>
                        <ul className="mt-1">{versions.map((v) => <li key={v.id}>Version {v.version}, {v.teamId ? "your team" : "built in"}, {when(v.createdAt)}: {v.title}{!v.enabled && " (off)"}</li>)}</ul>
                      </details>
                    )}
                    {admin && (
                      <details className="mt-2">
                        <summary className="text-sm font-medium text-link">Change this rule</summary>
                        <RuleEditor key={r.id} rule={{ id: r.id, title: r.title, body: r.body, severity: r.severity, enabled: r.enabled, params: r.params }} />
                      </details>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ))}
    </Page>
  );
}
