import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, gt, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { db, schema } from "./db";
import { env } from "./env";

const { appUser, magicLink, session, team } = schema;
const COOKIE = "cutcheck_session";
const SESSION_DAYS = 30;
const LINKS_PER_QUARTER_HOUR = 5;

export type Role = (typeof schema.role.enumValues)[number];
export type User = { id: string; teamId: string; name: string; email: string; role: Role; team: string };

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");

/** A one-time sign-in link, or null when nobody has that address. */
export async function createMagicLink(email: string): Promise<string | null> {
  const [user] = await db
    .select({ id: appUser.id })
    .from(appUser)
    .where(and(eq(appUser.email, email.trim().toLowerCase()), isNull(appUser.disabledAt)));
  if (!user) return null;
  const [recent] = await db
    .select({ n: count() })
    .from(magicLink)
    .where(and(eq(magicLink.userId, user.id), gt(magicLink.createdAt, new Date(Date.now() - 15 * 60_000))));
  if (recent!.n >= LINKS_PER_QUARTER_HOUR) return null; // someone else may be typing this address in
  const token = newToken();
  await db.insert(magicLink).values({
    tokenHash: hashToken(token),
    userId: user.id,
    expiresAt: new Date(Date.now() + 15 * 60_000),
  });
  return `${env.appUrl}/auth/${token}`;
}

/** Uses up a link and returns its user. The update is the check, so a link cannot be used twice. */
export async function redeemMagicLink(token: string): Promise<string | null> {
  const [used] = await db
    .update(magicLink)
    .set({ usedAt: new Date() })
    .where(
      and(eq(magicLink.tokenHash, hashToken(token)), isNull(magicLink.usedAt), gt(magicLink.expiresAt, new Date())),
    )
    .returning({ userId: magicLink.userId });
  return used?.userId ?? null;
}

export async function startSession(userId: string) {
  const token = newToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.insert(session).values({ tokenHash: hashToken(token), userId, expiresAt });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.appUrl.startsWith("https://"),
    path: "/",
    expires: expiresAt,
  });
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await db.delete(session).where(eq(session.tokenHash, hashToken(token)));
  jar.delete(COOKIE);
}

export const currentUser = cache(async (): Promise<User | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const [user] = await db
    .select({
      id: appUser.id,
      teamId: appUser.teamId,
      name: appUser.name,
      email: appUser.email,
      role: appUser.role,
      team: team.name,
    })
    .from(session)
    .innerJoin(appUser, eq(appUser.id, session.userId))
    .innerJoin(team, eq(team.id, appUser.teamId))
    .where(and(eq(session.tokenHash, hashToken(token)), gt(session.expiresAt, new Date()), isNull(appUser.disabledAt)));
  return user ?? null;
});

export const can = {
  manage: (u: User) => u.role === "manager" || u.role === "admin",
  rule: (u: User) => u.role === "legal" || u.role === "admin",
  administer: (u: User) => u.role === "admin",
};

/** The signed-in user, or a redirect to sign in. A role that may not be here sees a 404. Every page and action starts here. */
export async function requireUser(allowed?: (u: User) => boolean): Promise<User> {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (allowed && !allowed(user)) notFound();
  return user;
}
