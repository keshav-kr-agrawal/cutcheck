import "server-only";
import { eq } from "drizzle-orm";
import { campaignForBrandLink, isId } from "./access";
import { currentUser } from "./auth";
import { latestByCut } from "./campaign-state";
import { db, schema } from "./db";

/** Whether whoever is asking may see this cut: its own team, or a brand link once there is a verdict on it. */
export async function maySeeCut(cutId: string, linkToken: string | null): Promise<boolean> {
  if (!isId(cutId)) return false;
  const [row] = await db
    .select({ teamId: schema.campaign.teamId, campaignId: schema.campaign.id })
    .from(schema.cut)
    .innerJoin(schema.campaign, eq(schema.campaign.id, schema.cut.campaignId))
    .where(eq(schema.cut.id, cutId));
  if (!row) return false;
  if (linkToken) {
    const link = await campaignForBrandLink(linkToken);
    return link?.campaign.id === row.campaignId && Boolean((await latestByCut([cutId])).get(cutId)?.verdict);
  }
  return (await currentUser())?.teamId === row.teamId;
}
