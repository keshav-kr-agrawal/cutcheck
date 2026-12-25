import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/db/schema";
import { env } from "./env";

const holder = globalThis as unknown as { cutcheckDb?: ReturnType<typeof connect> };
function connect() {
  return drizzle(postgres(env.databaseUrl, { max: 10 }), { schema });
}

/** Connected on first use, so a build needs no database. */
export const db = new Proxy({} as ReturnType<typeof connect>, {
  get: (_, key) => Reflect.get((holder.cutcheckDb ??= connect()), key),
});
export type Db = ReturnType<typeof connect>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export { schema };

export async function audit(
  on: Db | Tx,
  who: { teamId: string; id: string },
  action: string,
  entity: string,
  entityId: string,
  detail: Record<string, unknown> = {},
) {
  await on.insert(schema.auditLog).values({ teamId: who.teamId, userId: who.id, action, entity, entityId, detail });
}
