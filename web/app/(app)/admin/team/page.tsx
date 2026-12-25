import type { Metadata } from "next";
import { asc, eq } from "drizzle-orm";
import { ActionForm, SelectField, TextField } from "@/components/form";
import { Page, Tag } from "@/components/ui";
import { addUser, changeUser } from "@/lib/actions/admin";
import { can, requireUser } from "@/lib/auth";
import { db, schema } from "@/lib/db";

export const metadata: Metadata = { title: "People" };
const ROLES = { reviewer: "Reviewer", manager: "Campaign manager", legal: "Legal", admin: "Admin" };

export default async function Team() {
  const user = await requireUser(can.administer);
  const people = await db.select().from(schema.appUser).where(eq(schema.appUser.teamId, user.teamId)).orderBy(asc(schema.appUser.name));
  return (
    <Page title={user.team} lead="Brands and creators do not need an account. Brands get a link from the campaign page.">
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <ul className="panel divide-y divide-line">
          {people.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-48 flex-1"><div className="font-semibold">{p.name} {p.disabledAt && <Tag>No access</Tag>}</div><div className="hint break-all">{p.email}</div></div>
              <ActionForm action={changeUser.bind(null, p.id)} submit="Save" quiet className="flex flex-wrap items-center gap-2">
                <select name="role" aria-label={`Role of ${p.name}`} className="input w-auto" defaultValue={p.disabledAt ? "off" : p.role}>
                  {Object.entries({ ...ROLES, off: "No access" }).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </ActionForm>
            </li>
          ))}
        </ul>
        <div className="panel p-5">
          <h2 className="mb-4">Add someone</h2>
          <ActionForm action={addUser} submit="Add" reset>
            <TextField label="Name" name="name" required />
            <TextField label="Work email" name="email" type="email" required />
            <SelectField label="Role" name="role" options={ROLES} />
          </ActionForm>
        </div>
      </div>
    </Page>
  );
}
