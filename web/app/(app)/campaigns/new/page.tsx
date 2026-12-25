import type { Metadata } from "next";
import { asc, eq } from "drizzle-orm";
import { ActionForm, SelectField, TextField } from "@/components/form";
import { Page } from "@/components/ui";
import { createCampaign } from "@/lib/actions/campaign";
import { can, requireUser } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { CATEGORIES, DELIVERABLES, PLATFORMS } from "@/lib/format";

export const metadata: Metadata = { title: "New campaign" };

export default async function NewCampaign() {
  const user = await requireUser(can.manage);
  const brands = await db.select().from(schema.brand).where(eq(schema.brand.teamId, user.teamId)).orderBy(asc(schema.brand.name));
  return (
    <Page title="New campaign" lead="Next you add the brief, then the cuts.">
      <div className="panel max-w-2xl p-6">
        <ActionForm action={createCampaign} submit="Create and add the brief" className="space-y-5">
          <TextField label="Campaign name" name="name" required maxLength={200} placeholder="December drop" />
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField label="Brand" name="brand" required list="brands" autoComplete="off" placeholder="Acme Glow" />
            <SelectField label="Brand category" name="category" options={CATEGORIES} hint="Used for a brand you have not added before." />
          </div>
          <datalist id="brands">{brands.map((b) => <option key={b.id} value={b.name} />)}</datalist>
          <div className="grid gap-5 sm:grid-cols-2">
            <SelectField label="Platform" name="platform" options={PLATFORMS} />
            <SelectField label="What the creator delivers" name="deliverable" options={DELIVERABLES} />
          </div>
          <fieldset>
            <legend className="label">Where the audience is</legend>
            <div className="flex flex-wrap gap-5">
              <label className="flex items-center gap-2"><input type="checkbox" name="jurisdictions[]" value="IN" defaultChecked className="size-4 accent-ink" /> India (ASCI)</label>
              <label className="flex items-center gap-2"><input type="checkbox" name="jurisdictions[]" value="US" className="size-4 accent-ink" /> United States (FTC)</label>
            </div>
          </fieldset>
          <SelectField
            label="Does the creator have to disclose the partnership?"
            name="disclosure"
            options={{ required: "Yes, they are paid or received something", not_required: "No, there is no material connection", unclear: "Not sure yet" }}
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField label="Starts (optional)" name="startsOn" type="date" />
            <TextField label="Ends (optional)" name="endsOn" type="date" />
          </div>
        </ActionForm>
      </div>
    </Page>
  );
}
