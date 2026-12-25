/**
 * The Cutcheck data model. Drizzle owns the schema; the Python worker reads and
 * writes the same tables. Invariants that must hold no matter which of the two
 * is writing live in drizzle/0001_invariants.sql as constraints and triggers.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at("created_at").notNull().defaultNow();

export const role = pgEnum("role", ["reviewer", "manager", "legal", "admin"]);
export const platform = pgEnum("platform", [
  "instagram_reel",
  "instagram_story",
  "youtube_video",
  "youtube_short",
  "tiktok",
  "x",
]);
export const deliverable = pgEnum("deliverable", ["video_with_caption", "video_without_caption", "story_frames"]);
export const disclosureObligation = pgEnum("disclosure_obligation", ["required", "not_required", "unclear"]);
export const checkType = pgEnum("check_type", ["deterministic", "judgment"]);
export const severity = pgEnum("severity", ["blocker", "fix", "note"]);
export const findingState = pgEnum("finding_state", ["open", "accepted", "overridden", "not_applicable"]);
export const runStatus = pgEnum("run_status", ["queued", "running", "done", "partial", "failed"]);
export const jobStatus = pgEnum("job_status", ["queued", "running", "done", "failed"]);
export const verdictKind = pgEnum("verdict_kind", ["cleared_by_review", "changes_requested", "needs_legal"]);

export const team = pgTable("team", {
  id: id(),
  name: text("name").notNull(),
  slackChannel: text("slack_channel"),
  sheetId: text("sheet_id"),
  sheetTab: text("sheet_tab"),
  linearTeamId: text("linear_team_id"),
  composioSessionId: text("composio_session_id"),
  createdAt: createdAt(),
});

export const appUser = pgTable("app_user", {
  id: id(),
  teamId: uuid("team_id").notNull().references(() => team.id),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: role("role").notNull().default("reviewer"),
  disabledAt: at("disabled_at"),
  createdAt: createdAt(),
});

/** Magic links and sessions store only a SHA-256 of the token. */
export const magicLink = pgTable("magic_link", {
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => appUser.id, { onDelete: "cascade" }),
  expiresAt: at("expires_at").notNull(),
  usedAt: at("used_at"),
  createdAt: createdAt(),
});

export const session = pgTable("session", {
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => appUser.id, { onDelete: "cascade" }),
  expiresAt: at("expires_at").notNull(),
  createdAt: createdAt(),
});

export const brand = pgTable("brand", {
  id: id(),
  teamId: uuid("team_id").notNull().references(() => team.id),
  name: text("name").notNull(),
  category: text("category").notNull().default("general"), // general | health_nutrition | bfsi
  retentionDays: integer("retention_days").notNull().default(30),
  createdAt: createdAt(),
}, (t) => [unique("brand_team_name").on(t.teamId, t.name)]);

/** Brand level approved claims, inherited by every campaign brief. */
export const brandClaim = pgTable("brand_claim", {
  id: id(),
  brandId: uuid("brand_id").notNull().references(() => brand.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  variants: jsonb("variants").$type<string[]>().notNull().default([]),
  source: text("source"),
  createdBy: uuid("created_by").references(() => appUser.id),
  createdAt: createdAt(),
});

export const campaign = pgTable("campaign", {
  id: id(),
  teamId: uuid("team_id").notNull().references(() => team.id),
  brandId: uuid("brand_id").notNull().references(() => brand.id),
  name: text("name").notNull(),
  platform: platform("platform").notNull(),
  deliverable: deliverable("deliverable").notNull(),
  jurisdictions: text("jurisdictions").array().notNull().default(sql`'{IN}'::text[]`),
  disclosure: disclosureObligation("disclosure").notNull().default("required"),
  startsOn: date("starts_on"),
  endsOn: date("ends_on"),
  createdBy: uuid("created_by").references(() => appUser.id),
  createdAt: createdAt(),
});

export type BriefField = {
  key: string;
  kind: BriefRuleKind;
  param: Record<string, unknown>;
  quote?: string | null;
  status: "proposed" | "confirmed" | "rejected";
};
export type BriefRuleKind =
  | "required_mention"
  | "forbidden_term"
  | "required_visual"
  | "claim"
  | "price"
  | "offer"
  | "duration"
  | "onscreen_label"
  | "platform_tag"
  | "custom";

export const briefVersion = pgTable("brief_version", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaign.id),
  version: integer("version").notNull(),
  sourceKind: text("source_kind").notNull(), // pasted | uploaded | form | edited | ruling
  sourceText: text("source_text").notNull().default(""),
  sourceName: text("source_name"),
  sourceKey: text("source_key"),
  extracted: jsonb("extracted").$type<BriefField[]>().notNull().default([]),
  extraction: text("extraction").notNull().default("none"), // none | queued | done | failed
  extractionError: text("extraction_error"),
  confirmedAt: at("confirmed_at"),
  confirmedBy: uuid("confirmed_by").references(() => appUser.id),
  createdBy: uuid("created_by").references(() => appUser.id),
  createdAt: createdAt(),
}, (t) => [unique("brief_version_number").on(t.campaignId, t.version)]);

export const briefRule = pgTable("brief_rule", {
  id: id(),
  briefVersionId: uuid("brief_version_id").notNull().references(() => briefVersion.id),
  /** Stable across versions, so findings on v1 and v2 of a brief can be matched. */
  ruleKey: text("rule_key").notNull(),
  kind: text("kind").$type<BriefRuleKind>().notNull(),
  checkType: checkType("check_type").notNull(),
  severity: severity("severity").notNull(),
  title: text("title").notNull(),
  param: jsonb("param").$type<Record<string, unknown>>().notNull(),
  confirmedBy: uuid("confirmed_by").references(() => appUser.id),
  createdAt: createdAt(),
}, (t) => [unique("brief_rule_key").on(t.briefVersionId, t.ruleKey)]);

/**
 * Global rules. Rows are immutable: an edit is a new version. team_id null is
 * the built-in registry; a team's own version of a code wins over it.
 */
export const ruleRegistryEntry = pgTable("rule_registry_entry", {
  id: id(),
  teamId: uuid("team_id").references(() => team.id),
  code: text("code").notNull(),
  version: integer("version").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  evaluator: text("evaluator").notNull(),
  params: jsonb("params").$type<Record<string, unknown>>().notNull().default({}),
  appliesWhen: jsonb("applies_when").$type<Record<string, unknown>>().notNull().default({}),
  jurisdiction: text("jurisdiction"), // IN | US | null for every campaign
  checkType: checkType("check_type").notNull(),
  severity: severity("severity").notNull(),
  basis: text("basis").notNull(), // source_text | interpretation | product
  sourceUrl: text("source_url"),
  sourceQuote: text("source_quote"),
  sourceCheckedOn: date("source_checked_on"),
  enabled: boolean("enabled").notNull().default(true),
  effectiveFrom: at("effective_from").notNull().defaultNow(),
  createdBy: uuid("created_by").references(() => appUser.id),
  createdAt: createdAt(),
}, (t) => [unique("rule_code_version").on(t.teamId, t.code, t.version).nullsNotDistinct()]);

export const campaignRuleExclusion = pgTable("campaign_rule_exclusion", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaign.id),
  ruleKey: text("rule_key").notNull(),
  reason: text("reason").notNull(),
  createdBy: uuid("created_by").notNull().references(() => appUser.id),
  createdAt: createdAt(),
  liftedAt: at("lifted_at"),
  liftedBy: uuid("lifted_by").references(() => appUser.id),
}, (t) => [uniqueIndex("one_live_exclusion").on(t.campaignId, t.ruleKey).where(sql`lifted_at is null`)]);

export const ruleSuggestion = pgTable("rule_suggestion", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaign.id),
  ruleKey: text("rule_key").notNull(),
  ruleTitle: text("rule_title").notNull(),
  reason: text("reason").notNull(),
  overrideCount: integer("override_count").notNull(),
  status: text("status").notNull().default("open"), // open | applied | dismissed
  decidedBy: uuid("decided_by").references(() => appUser.id),
  decidedAt: at("decided_at"),
  createdAt: createdAt(),
}, (t) => [unique("suggestion_once").on(t.campaignId, t.ruleKey, t.reason)]);

export const creator = pgTable("creator", {
  id: id(),
  teamId: uuid("team_id").notNull().references(() => team.id),
  name: text("name").notNull(),
  email: text("email"),
  language: text("language").notNull().default("en"),
  isVirtual: boolean("is_virtual").notNull().default(false),
  createdAt: createdAt(),
});

export const creatorHandle = pgTable("creator_handle", {
  creatorId: uuid("creator_id").notNull().references(() => creator.id, { onDelete: "cascade" }),
  network: text("network").notNull(), // instagram | youtube | tiktok | x
  handle: text("handle").notNull(), // normalised: lower case, no @
}, (t) => [primaryKey({ columns: [t.creatorId, t.network] })]);

export const campaignCreator = pgTable("campaign_creator", {
  campaignId: uuid("campaign_id").notNull().references(() => campaign.id),
  creatorId: uuid("creator_id").notNull().references(() => creator.id),
  dueOn: date("due_on"),
}, (t) => [primaryKey({ columns: [t.campaignId, t.creatorId] })]);

export const cut = pgTable("cut", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaign.id),
  creatorId: uuid("creator_id").notNull().references(() => creator.id),
  version: integer("version").notNull(),
  previousCutId: uuid("previous_cut_id"),
  fileName: text("file_name").notNull(),
  storageKey: text("storage_key"),
  sourceUrl: text("source_url"),
  contentHash: text("content_hash"),
  sizeBytes: bigint("size_bytes", { mode: "number" }),
  durationS: doublePrecision("duration_s"),
  width: integer("width"),
  height: integer("height"),
  fps: doublePrecision("fps"),
  caption: text("caption").notNull().default(""),
  /** The same file with a corrected caption is a new caption revision, not a new cut. */
  captionRevision: integer("caption_revision").notNull().default(1),
  submittedBy: uuid("submitted_by").references(() => appUser.id),
  submittedAt: at("submitted_at").notNull().defaultNow(),
  fileDeletedAt: at("file_deleted_at"),
  fileDeletedReason: text("file_deleted_reason"),
}, (t) => [
  unique("cut_hash_per_campaign").on(t.campaignId, t.contentHash),
  unique("cut_version_per_creator").on(t.campaignId, t.creatorId, t.version),
]);

export const frameSample = pgTable("frame_sample", {
  id: id(),
  cutId: uuid("cut_id").notNull().references(() => cut.id, { onDelete: "cascade" }),
  label: text("label").notNull(), // F0001: the only name the model is given
  ts: doublePrecision("ts").notNull(),
  reason: text("reason").notNull(), // base | head | tail | scene | refine
  storageKey: text("storage_key").notNull(),
}, (t) => [unique("frame_label").on(t.cutId, t.label), index("frame_cut_ts").on(t.cutId, t.ts)]);

export const transcriptSegment = pgTable("transcript_segment", {
  id: id(),
  cutId: uuid("cut_id").notNull().references(() => cut.id, { onDelete: "cascade" }),
  idx: integer("idx").notNull(),
  startS: doublePrecision("start_s"),
  endS: doublePrecision("end_s"),
  text: text("text").notNull(),
  source: text("source").notNull(), // caption_file | self_hosted_asr | creator_supplied
}, (t) => [unique("segment_idx").on(t.cutId, t.idx)]);

export type CheckOutcome = {
  key: string;
  title: string;
  ruleEntryId?: string;
  ruleVersion?: number;
  briefRuleId?: string;
  checkType: "deterministic" | "judgment";
  outcome: "passed" | "failed" | "needs_human" | "not_checked" | "not_applicable";
  note: string;
  computation?: Record<string, unknown>;
};

export const reviewRun = pgTable("review_run", {
  id: id(),
  cutId: uuid("cut_id").notNull().references(() => cut.id),
  briefVersionId: uuid("brief_version_id").notNull().references(() => briefVersion.id),
  previousRunId: uuid("previous_run_id"),
  captionSnapshot: text("caption_snapshot").notNull().default(""),
  captionRevision: integer("caption_revision").notNull().default(1),
  modelId: text("model_id"),
  promptVersion: text("prompt_version"),
  ruleVersions: jsonb("rule_versions").$type<Record<string, string>>().notNull().default({}),
  status: runStatus("status").notNull().default("queued"),
  step: text("step"),
  checks: jsonb("checks").$type<CheckOutcome[]>().notNull().default([]),
  observations: jsonb("observations").$type<Record<string, unknown>>().notNull().default({}),
  diff: jsonb("diff").$type<Record<string, unknown>>().notNull().default({}),
  usage: jsonb("usage").$type<Record<string, number>>().notNull().default({}),
  costUsd: doublePrecision("cost_usd"),
  error: text("error"),
  requestedBy: uuid("requested_by").references(() => appUser.id),
  startedAt: at("started_at"),
  finishedAt: at("finished_at"),
  createdAt: createdAt(),
}, (t) => [index("run_cut").on(t.cutId, t.createdAt)]);

export type EvidenceFrame = { frameId: string; label: string; ts: number; box?: number[]; text?: string };

export const finding = pgTable("finding", {
  id: id(),
  reviewRunId: uuid("review_run_id").notNull().references(() => reviewRun.id),
  ruleEntryId: uuid("rule_entry_id").references(() => ruleRegistryEntry.id),
  briefRuleId: uuid("brief_rule_id").references(() => briefRule.id),
  ruleKey: text("rule_key").notNull(),
  severity: severity("severity").notNull(),
  checkType: checkType("check_type").notNull(),
  origin: text("origin").notNull(), // code | model
  title: text("title").notNull(),
  startS: doublePrecision("start_s"),
  endS: doublePrecision("end_s"),
  textSource: text("text_source"), // caption | speech | screen
  textStart: integer("text_start"),
  textEnd: integer("text_end"),
  observation: text("observation").notNull(),
  why: text("why").notNull(),
  fix: text("fix").notNull(),
  computation: jsonb("computation").$type<Record<string, unknown>>(),
  confidence: doublePrecision("confidence"),
  evidence: jsonb("evidence").$type<EvidenceFrame[]>().notNull().default([]),
  observedKey: text("observed_key").notNull().default(""),
  previousFindingId: uuid("previous_finding_id"),
  change: text("change").notNull().default("first"), // first | new | still_there | came_back
  state: findingState("state").notNull().default("open"),
  createdAt: createdAt(),
}, (t) => [
  index("finding_run").on(t.reviewRunId),
  check("exactly_one_rule", sql`num_nonnulls(${t.ruleEntryId}, ${t.briefRuleId}) = 1`),
  check("deterministic_is_computed", sql`${t.checkType} = 'judgment' or (${t.origin} = 'code' and ${t.computation} is not null and ${t.confidence} is null)`),
]);

/** Append only. The latest row wins; a trigger mirrors it onto finding.state. */
export const findingDecision = pgTable("finding_decision", {
  id: id(),
  findingId: uuid("finding_id").notNull().references(() => finding.id),
  userId: uuid("user_id").notNull().references(() => appUser.id),
  action: findingState("action").notNull(),
  reason: text("reason"),
  carriedFrom: uuid("carried_from"),
  createdAt: createdAt(),
}, (t) => [index("decision_finding").on(t.findingId, t.createdAt)]);

export const cutVerdict = pgTable("cut_verdict", {
  id: id(),
  cutId: uuid("cut_id").notNull().references(() => cut.id),
  reviewRunId: uuid("review_run_id").notNull().references(() => reviewRun.id),
  userId: uuid("user_id").notNull().references(() => appUser.id),
  kind: verdictKind("kind").notNull(),
  note: text("note"),
  createdAt: createdAt(),
}, (t) => [index("verdict_cut").on(t.cutId, t.createdAt)]);

export const policySnapshot = pgTable("policy_snapshot", {
  id: id(),
  teamId: uuid("team_id").references(() => team.id),
  kind: text("kind").notNull(), // price | policy | claim_source
  url: text("url").notNull(),
  fetchedAt: at("fetched_at").notNull().defaultNow(),
  contentHash: text("content_hash"),
  extracted: jsonb("extracted").$type<Record<string, unknown>>().notNull().default({}),
  tavilyOperation: text("tavily_operation").notNull(),
  status: text("status").notNull(), // ok | not_found | fetch_failed
}, (t) => [index("snapshot_url").on(t.url, t.fetchedAt)]);

export const reviewTask = pgTable("review_task", {
  id: id(),
  kind: text("kind").notNull(), // policy_changed
  title: text("title").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
  resolvedAt: at("resolved_at"),
  resolvedBy: uuid("resolved_by").references(() => appUser.id),
  createdAt: createdAt(),
});

export const delivery = pgTable("delivery", {
  id: id(),
  cutId: uuid("cut_id").notNull().references(() => cut.id),
  verdictId: uuid("verdict_id").notNull().references(() => cutVerdict.id),
  channel: text("channel").notNull(), // slack | sheet | gmail | linear
  target: text("target").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  externalId: text("external_id"),
  status: text("status").notNull().default("queued"), // queued | sent | drafted | failed
  error: text("error"),
  createdBy: uuid("created_by").references(() => appUser.id),
  createdAt: createdAt(),
  finishedAt: at("finished_at"),
}, (t) => [unique("one_message_per_verdict").on(t.verdictId, t.channel)]);

/** Brand side access: a signed link to the verdicts and evidence, read only. */
export const brandLink = pgTable("brand_link", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaign.id),
  tokenHash: text("token_hash").notNull().unique(),
  label: text("label").notNull(),
  expiresAt: at("expires_at").notNull(),
  revokedAt: at("revoked_at"),
  createdBy: uuid("created_by").references(() => appUser.id),
  createdAt: createdAt(),
});

export const auditLog = pgTable("audit_log", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  teamId: uuid("team_id"),
  userId: uuid("user_id"),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entity_id"),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
}, (t) => [index("audit_team").on(t.teamId, t.id)]);

export const job = pgTable("job", {
  id: id(),
  kind: text("kind").notNull(), // extract_brief | review | deliver | policy_snapshots | retention
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  status: jobStatus("status").notNull().default("queued"),
  attempts: integer("attempts").notNull().default(0),
  runAfter: at("run_after").notNull().defaultNow(),
  lockedAt: at("locked_at"),
  error: text("error"),
  createdAt: createdAt(),
  finishedAt: at("finished_at"),
}, (t) => [index("job_queue").on(t.status, t.runAfter)]);
