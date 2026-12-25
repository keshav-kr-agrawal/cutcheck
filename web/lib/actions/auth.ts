"use server";
import { and, eq, isNull } from "drizzle-orm";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createMagicLink, endSession, redeemMagicLink, startSession } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { env } from "@/lib/env";
import { parse, type FormState } from "@/lib/form";
import { sendSignInLink } from "@/lib/mail";

export async function requestLink(_: FormState, form: FormData): Promise<FormState> {
  const { data, error } = parse(z.object({ email: z.email("Enter your work email.") }), form);
  if (error) return { error };
  const link = await createMagicLink(data!.email);
  if (link) {
    try {
      await sendSignInLink(data!.email, link);
    } catch (e) {
      console.error("sign-in mail failed", e);
      return { error: "The email could not be sent. Try again in a minute." };
    }
  }
  // The same answer either way, so the form cannot be used to find out who has an account.
  return { ok: "If that address has an account, a sign-in link is on its way. It works for 15 minutes." };
}

export async function redeem(token: string) {
  const userId = await redeemMagicLink(token);
  if (!userId) redirect("/login?link=used");
  await startSession(userId);
  redirect("/");
}

export async function openDemo(as: "manager" | "legal") {
  if (!env.demoMode()) redirect("/login");
  const [user] = await db
    .select({ id: schema.appUser.id })
    .from(schema.appUser)
    .where(and(eq(schema.appUser.email, as === "legal" ? "legal@cutcheck.example" : "demo@cutcheck.example"), isNull(schema.appUser.disabledAt)));
  if (!user) redirect("/login?link=no-demo");
  await startSession(user.id);
  redirect("/");
}

export async function signOut() {
  await endSession();
  redirect("/login");
}
