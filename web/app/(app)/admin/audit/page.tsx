import type { Metadata } from "next";
import { and, desc, eq, lt } from "drizzle-orm";
import Link from "next/link";
import { Page } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { db, schema } from "@/lib/db";

export const metadata: Metadata = { title: "Audit log" };
const PAGE = 100;
const at = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export default async function Audit({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  const user = await requireUser(can.administer);
  const before = Number((await searchParams).before) || null;
  const { auditLog, appUser } = schema;
  const rows = await db
    .select({ a: auditLog, by: appUser.name })
    .from(auditLog)
    .leftJoin(appUser, eq(appUser.id, auditLog.userId))
    .where(and(eq(auditLog.teamId, user.teamId), before ? lt(auditLog.id, before) : undefined))
    .orderBy(desc(auditLog.id))
    .limit(PAGE);
  const link: Record<string, string> = { cut: "/cuts/", campaign: "/campaigns/" };
  return (
    <Page title="Audit log" lead="Every review, decision and outbound message. Entries cannot be changed or removed.">
      <div className="panel overflow-x-auto">
        <table className="table">
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
          <tbody>
            {rows.map(({ a, by }) => (
              <tr key={a.id}>
                <td className="whitespace-nowrap">{at.format(a.createdAt)}</td>
                <td className="whitespace-nowrap">{by ?? <span className="text-soft">Cutcheck</span>}</td>
                <td className="font-mono text-sm">{link[a.entity] && a.entityId ? <Link className="link" href={link[a.entity] + a.entityId}>{a.action}</Link> : a.action}</td>
                <td className="font-mono text-xs break-all text-soft">{Object.entries(a.detail).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="px-4 py-6 text-soft">Nothing here{before ? " before that" : " yet"}.</p>}
      </div>
      {rows.length === PAGE && <Link href={`?before=${rows.at(-1)!.a.id}`} className="btn mt-4">Older entries</Link>}
    </Page>
  );
}
