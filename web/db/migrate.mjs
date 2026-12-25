// Applies the SQL migrations, then loads rules/registry.json. Safe to run on every deploy.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

// Drizzle replaces its client's JSON serialisers, so the seed below uses a client of its own.
const migrator = postgres(url, { max: 1, onnotice: () => {} });
await migrate(drizzle(migrator), { migrationsFolder: here("../drizzle") });
await migrator.end();
const sql = postgres(url, { max: 1 });

const registryPath = process.env.RULE_REGISTRY ?? here("../../rules/registry.json");
const { rules } = JSON.parse(await readFile(registryPath, "utf8"));
let added = 0;
for (const r of rules) {
  // A version that already exists is never rewritten: findings point at it.
  const rows = await sql`
    insert into rule_registry_entry
      (code, version, title, body, evaluator, params, applies_when, jurisdiction, check_type, severity,
       basis, source_url, source_quote, source_checked_on, enabled)
    values
      (${r.code}, ${r.version}, ${r.title}, ${r.body}, ${r.evaluator}, ${sql.json(r.params ?? {})},
       ${sql.json(r.applies_when ?? {})}, ${r.jurisdiction ?? null}, ${r.check_type}, ${r.severity}, ${r.basis},
       ${r.source_url ?? null}, ${r.source_quote ?? null}, ${r.source_checked_on ?? null}, ${r.enabled ?? true})
    on conflict on constraint rule_code_version do nothing
    returning id`;
  added += rows.length;
}
console.log(`Database is up to date. ${added} rule version(s) added, ${rules.length} in the registry file.`);
await sql.end();
