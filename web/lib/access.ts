import "server-only";
import { and, eq, gt, isNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import { hashToken, type User } from "./auth";
import { db, schema } from "./db";

const { brand, brandLink, campaign, creator, cut } = schema;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isId = (id: string) => UUID.test(id);

/** A campaign of the user's own team, or a 404. Another team's id looks the same as a wrong one. */
export async function teamCampaign(user: User, id: string) {
  if (!isId(id)) notFound();
  const [row] = await db
    .select({ campaign, brand })
    .from(campaign)
    .innerJoin(brand, eq(brand.id, campaign.brandId))
    .where(and(eq(campaign.id, id), eq(campaign.teamId, user.teamId)));
  return row ?? notFound();
}

export async function teamCut(user: User, id: string) {
  if (!isId(id)) notFound();
  const [row] = await db
    .select({ cut, campaign, brand, creator })
    .from(cut)
    .innerJoin(campaign, eq(campaign.id, cut.campaignId))
    .innerJoin(brand, eq(brand.id, campaign.brandId))
    .innerJoin(creator, eq(creator.id, cut.creatorId))
    .where(and(eq(cut.id, id), eq(campaign.teamId, user.teamId)));
  return row ?? notFound();
}

/** The campaign a brand link opens, or null when it is wrong, expired or revoked. */
export async function campaignForBrandLink(token: string) {
  const [row] = await db
    .select({ campaign, brand, link: brandLink })
    .from(brandLink)
    .innerJoin(campaign, eq(campaign.id, brandLink.campaignId))
    .innerJoin(brand, eq(brand.id, campaign.brandId))
    .where(
      and(eq(brandLink.tokenHash, hashToken(token)), isNull(brandLink.revokedAt), gt(brandLink.expiresAt, new Date())),
    );
  return row ?? null;
}
