import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { ActionForm, TextField } from "@/components/form";
import { Page, Tag } from "@/components/ui";
import { connect, saveChannels } from "@/lib/actions/admin";
import { can, requireUser } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { SHEET_HEADER } from "@/lib/message";
import { workerJson } from "@/lib/worker";

export const metadata: Metadata = { title: "Connected tools" };
const CHANNELS = [
  ["slack", "Slack", "Posts one message per verdict."],
  ["sheet", "Google Sheets", "Adds one row per verdict to the campaign sheet."],
  ["gmail", "Gmail", "Saves a draft to the creator. It never sends."],
  ["linear", "Linear", "Creates an issue when changes are requested. Optional."],
] as const;

export default async function Integrations() {
  const user = await requireUser(can.administer);
  const [team] = await db.select().from(schema.team).where(eq(schema.team.id, user.teamId));
  const status = await workerJson<{ configured: boolean; connected: Record<string, boolean>; message?: string }>(`/integrations/${user.teamId}`).catch((e: Error) => ({ configured: false, connected: {} as Record<string, boolean>, message: e.message }));
  return (
    <Page title="Connected tools" lead="Composio holds the sign-ins. Cutcheck never sees a password or a token, and can only do the four things below.">
      {!status.configured && <p role="status" className="mb-6 rounded-md bg-look-wash px-4 py-3">{status.message}</p>}
      <ul className="panel divide-y divide-line">
        {CHANNELS.map(([key, name, what]) => (
          <li key={key} className="flex flex-wrap items-center gap-4 px-5 py-4">
            <div className="min-w-56 flex-1"><h3>{name}</h3><p className="hint">{what}</p></div>
            {status.connected[key] ? <Tag tone="clear">Connected</Tag> : status.configured && <ActionForm action={connect.bind(null, key)} submit="Connect" quiet className="" />}
          </li>
        ))}
      </ul>
      <div className="panel mt-8 max-w-2xl p-6">
        <h2 className="mb-4">Where things go</h2>
        <ActionForm action={saveChannels} submit="Save">
          <TextField label="Slack channel" name="slackChannel" defaultValue={team!.slackChannel ?? ""} placeholder="campaign-reviews" hint="Can be changed on each verdict." />
          <TextField label="Campaign sheet" name="sheet" defaultValue={team!.sheetId ?? ""} placeholder="Paste the link to the Google Sheet" hint={`Columns, in this order: ${SHEET_HEADER.join(", ")}.`} />
          <TextField label="Tab name in the sheet" name="sheetTab" defaultValue={team!.sheetTab ?? ""} placeholder="Sheet1" />
          <TextField label="Linear team ID (optional)" name="linearTeamId" defaultValue={team!.linearTeamId ?? ""} />
        </ActionForm>
      </div>
    </Page>
  );
}
