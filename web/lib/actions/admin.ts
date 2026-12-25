"use server";
import { and, count, eq, isNull, max, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { isId } from "@/lib/access";
import { can, requireUser } from "@/lib/auth";
import { audit, db, schema } from "@/lib/db";
import { env } from "@/lib/env";
import { optional, parse, text, type FormState } from "@/lib/form";
import { workerJson } from "@/lib/worker";

const { appUser, reviewTask, ruleRegistryEntry, session, team } = schema;

/** Translations map a label to a list of words. Every other mapping is word to label. */
const sameShape = (key: string, value: object) =>
  Object.values(value).every((v) => (key === "translations" ? Array.isArray(v) && v.every((w) => typeof w === "string") : typeof v === "string"));

/** An edit is always a new version, owned by the team. The version it came from is never touched. */
export async function saveRule(entryId: string, input: { title: string; body: string; severity: string; enabled: boolean; params: Record<string, unknown> }): Promise<FormState> {
  const user = await requireUser(can.administer);
  if (!isId(entryId)) return { error: "No such rule." };
  const parsed = z
    .object({
      title: text("Title"), body: text("The rule text", 2000), severity: z.enum(schema.severity.enumValues), enabled: z.boolean(),
      params: z.record(z.string(), z.unknown()),
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const [from] = await db
    .select()
    .from(ruleRegistryEntry)
    .where(and(eq(ruleRegistryEntry.id, entryId), or(isNull(ruleRegistryEntry.teamId), eq(ruleRegistryEntry.teamId, user.teamId))));
  if (!from) return { error: "No such rule." };
  // Settings keep the shape they had, so a typing slip cannot break the check that reads them.
  for (const [key, before] of Object.entries(from.params)) {
    const after = parsed.data.params[key];
    const name = key.replaceAll("_", " ");
    if (typeof before === "number" && (typeof after !== "number" || !Number.isFinite(after) || after < 0)) return { error: `${name} must be a number.` };
    if (Array.isArray(before) && (!Array.isArray(after) || (before.length > 0 && after.length === 0))) return { error: `${name} cannot be empty.` };
    if (before && typeof before === "object" && !Array.isArray(before) && (!after || typeof after !== "object" || Array.isArray(after) || !sameShape(key, after))) {
      return { error: `${name} could not be read.` };
    }
    if ((typeof before === "string" || typeof before === "boolean") && after !== before) return { error: `${name} cannot be changed here.` };
  }
  const version = await db.transaction(async (tx) => {
    const [top] = await tx
      .select({ n: max(ruleRegistryEntry.version) })
      .from(ruleRegistryEntry)
      .where(and(eq(ruleRegistryEntry.code, from.code), or(isNull(ruleRegistryEntry.teamId), eq(ruleRegistryEntry.teamId, user.teamId))));
    const next = (top?.n ?? 0) + 1;
    const { id: _id, createdAt: _at, effectiveFrom: _from, ...rest } = from;
    await tx.insert(ruleRegistryEntry).values({ ...rest, ...parsed.data, basis: "team", teamId: user.teamId, version: next, createdBy: user.id });
    await audit(tx, user, "rule.changed", "rule", from.code, { version: next, enabled: parsed.data.enabled });
    return next;
  });
  revalidatePath("/rules");
  return { ok: `Saved as version ${version}. Reviews from now on use it.` };
}

export async function resolveTask(id: string) {
  const user = await requireUser(can.administer);
  await db.update(reviewTask).set({ resolvedAt: new Date(), resolvedBy: user.id }).where(and(eq(reviewTask.id, id), isNull(reviewTask.resolvedAt)));
  await audit(db, user, "policy_task.resolved", "review_task", id);
  revalidatePath("/rules");
}

export async function addUser(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser(can.administer);
  const { data, error } = parse(z.object({ name: text("Name", 80), email: z.email("Enter an email address."), role: z.enum(schema.role.enumValues) }), form);
  if (error) return { error };
  const [made] = await db
    .insert(appUser)
    .values({ ...data!, email: data!.email.toLowerCase(), teamId: user.teamId })
    .onConflictDoNothing()
    .returning({ id: appUser.id });
  if (!made) return { error: "That address already has an account." };
  await audit(db, user, "user.added", "user", made.id, { role: data!.role });
  revalidatePath("/admin/team");
  return { ok: `${data!.name} can now sign in with ${data!.email}.` };
}

async function lastAdmin(teamId: string, userId: string) {
  const [others] = await db
    .select({ n: count() })
    .from(appUser)
    .where(and(eq(appUser.teamId, teamId), eq(appUser.role, "admin"), isNull(appUser.disabledAt)));
  const [self] = await db.select({ role: appUser.role }).from(appUser).where(eq(appUser.id, userId));
  return self?.role === "admin" && others!.n <= 1;
}

export async function changeUser(userId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser(can.administer);
  const { data, error } = parse(z.object({ role: z.enum([...schema.role.enumValues, "off"]) }), form);
  if (error) return { error };
  const mine = and(eq(appUser.id, userId), eq(appUser.teamId, user.teamId));
  if (data!.role !== "admin" && (await lastAdmin(user.teamId, userId))) return { error: "The team needs at least one admin." };
  if (data!.role === "off") {
    const [off] = await db.update(appUser).set({ disabledAt: new Date() }).where(mine).returning({ id: appUser.id });
    if (off) await db.delete(session).where(eq(session.userId, off.id));
  } else {
    await db.update(appUser).set({ role: data!.role, disabledAt: null }).where(mine);
  }
  await audit(db, user, "user.changed", "user", userId, { role: data!.role });
  revalidatePath("/admin/team");
  return { ok: "Saved." };
}

export async function saveChannels(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser(can.administer);
  const { data, error } = parse(z.object({ slackChannel: optional(80), sheet: optional(300), sheetTab: optional(100), linearTeamId: optional(80) }), form);
  if (error) return { error };
  const d = data!;
  const sheetId = d.sheet?.match(/\/d\/([\w-]+)/)?.[1] ?? d.sheet;
  await db
    .update(team)
    .set({ slackChannel: d.slackChannel?.replace(/^#/, "") ?? null, sheetId, sheetTab: d.sheetTab, linearTeamId: d.linearTeamId })
    .where(eq(team.id, user.teamId));
  await audit(db, user, "channels.changed", "team", user.teamId);
  revalidatePath("/admin/integrations");
  return { ok: "Saved." };
}

export async function connect(channel: string, _: FormState): Promise<FormState> {
  const user = await requireUser(can.administer);
  if (env.demoMode()) return { error: "Accounts cannot be connected on the public demo." };
  let url: string;
  try {
    ({ url } = await workerJson<{ url: string }>(`/integrations/${user.teamId}/${encodeURIComponent(channel)}`, { method: "POST" }));
  } catch (e) {
    return { error: e instanceof Error ? e.message : "The sign-in could not start." };
  }
  redirect(url);
}
