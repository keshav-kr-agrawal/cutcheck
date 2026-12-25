import type { Metadata } from "next";
import { asc, eq, inArray } from "drizzle-orm";
import { ActionForm, SelectField, TextField } from "@/components/form";
import { Empty, Page } from "@/components/ui";
import { addBrandClaim, removeBrandClaim, saveBrand } from "@/lib/actions/campaign";
import { can, requireUser } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { CATEGORIES } from "@/lib/format";

export const metadata: Metadata = { title: "Brands" };

export default async function Brands() {
  const user = await requireUser();
  const brands = await db.select().from(schema.brand).where(eq(schema.brand.teamId, user.teamId)).orderBy(asc(schema.brand.name));
  const claims = brands.length ? await db.select().from(schema.brandClaim).where(inArray(schema.brandClaim.brandId, brands.map((b) => b.id))).orderBy(asc(schema.brandClaim.createdAt)) : [];
  const manage = can.manage(user);
  const approve = manage || can.rule(user);
  return (
    <Page title="Brands" lead="Claims approved here are added to every brief for the brand when it is confirmed.">
      {!brands.length && <Empty>A brand is added with its first campaign.</Empty>}
      <div className="space-y-8">
        {brands.map((b) => {
          const own = claims.filter((c) => c.brandId === b.id);
          return (
            <section key={b.id} className="panel grid gap-8 p-6 md:grid-cols-[minmax(0,1fr)_16rem]">
              <div>
                <h2>{b.name}</h2>
                <h3 className="mt-4 text-soft">Approved claims</h3>
                <ul className="mt-2 divide-y divide-line">
                  {own.map((c) => (
                    <li key={c.id} className="flex items-start gap-3 py-2">
                      <div className="flex-1">{c.text}{c.source && <div className="hint">{c.source}</div>}</div>
                      {approve && <form action={removeBrandClaim.bind(null, b.id, c.id)}><button className="btn btn-quiet" aria-label={`Withdraw: ${c.text}`}>Withdraw</button></form>}
                    </li>
                  ))}
                  {!own.length && <li className="py-2 text-soft">None yet.</li>}
                </ul>
                {approve && (
                  <ActionForm action={addBrandClaim.bind(null, b.id)} submit="Approve this claim" reset quiet className="mt-4 space-y-3">
                    <TextField label="Wording" name="text" required maxLength={500} />
                    <TextField label="What backs it up (optional)" name="source" maxLength={300} placeholder="Study or document" />
                  </ActionForm>
                )}
              </div>
              {manage ? (
                <ActionForm action={saveBrand.bind(null, b.id)} submit="Save" quiet>
                  <SelectField label="Category" name="category" options={CATEGORIES} defaultValue={b.category} hint="Health and finance have extra disclosure rules." />
                  <TextField label="Keep videos for, days" name="retentionDays" type="number" min={1} max={365} defaultValue={b.retentionDays} hint="Then the file and its frames are deleted. Findings and decisions stay." />
                </ActionForm>
              ) : (
                <p className="text-soft">Videos are deleted after {b.retentionDays} days.</p>
              )}
            </section>
          );
        })}
      </div>
    </Page>
  );
}
