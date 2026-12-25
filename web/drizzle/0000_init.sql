CREATE TYPE "public"."check_type" AS ENUM('deterministic', 'judgment');--> statement-breakpoint
CREATE TYPE "public"."deliverable" AS ENUM('video_with_caption', 'video_without_caption', 'story_frames');--> statement-breakpoint
CREATE TYPE "public"."disclosure_obligation" AS ENUM('required', 'not_required', 'unclear');--> statement-breakpoint
CREATE TYPE "public"."finding_state" AS ENUM('open', 'accepted', 'overridden', 'not_applicable');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('queued', 'running', 'done', 'failed');--> statement-breakpoint
CREATE TYPE "public"."platform" AS ENUM('instagram_reel', 'instagram_story', 'youtube_video', 'youtube_short', 'tiktok', 'x');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('reviewer', 'manager', 'legal', 'admin');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('queued', 'running', 'done', 'partial', 'failed');--> statement-breakpoint
CREATE TYPE "public"."severity" AS ENUM('blocker', 'fix', 'note');--> statement-breakpoint
CREATE TYPE "public"."verdict_kind" AS ENUM('cleared_by_review', 'changes_requested', 'needs_legal');--> statement-breakpoint
CREATE TABLE "app_user" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"role" "role" DEFAULT 'reviewer' NOT NULL,
	"disabled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"team_id" uuid,
	"user_id" uuid,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brand" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" text DEFAULT 'general' NOT NULL,
	"retention_days" integer DEFAULT 30 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brand_team_name" UNIQUE("team_id","name")
);
--> statement-breakpoint
CREATE TABLE "brand_claim" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"text" text NOT NULL,
	"variants" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brand_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"label" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brand_link_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "brief_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brief_version_id" uuid NOT NULL,
	"rule_key" text NOT NULL,
	"kind" text NOT NULL,
	"check_type" "check_type" NOT NULL,
	"severity" "severity" NOT NULL,
	"title" text NOT NULL,
	"param" jsonb NOT NULL,
	"confirmed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brief_rule_key" UNIQUE("brief_version_id","rule_key")
);
--> statement-breakpoint
CREATE TABLE "brief_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"source_kind" text NOT NULL,
	"source_text" text DEFAULT '' NOT NULL,
	"source_name" text,
	"source_key" text,
	"extracted" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"extraction" text DEFAULT 'none' NOT NULL,
	"extraction_error" text,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brief_version_number" UNIQUE("campaign_id","version")
);
--> statement-breakpoint
CREATE TABLE "campaign" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"brand_id" uuid NOT NULL,
	"name" text NOT NULL,
	"platform" "platform" NOT NULL,
	"deliverable" "deliverable" NOT NULL,
	"jurisdictions" text[] DEFAULT '{IN}'::text[] NOT NULL,
	"disclosure" "disclosure_obligation" DEFAULT 'required' NOT NULL,
	"starts_on" date,
	"ends_on" date,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_creator" (
	"campaign_id" uuid NOT NULL,
	"creator_id" uuid NOT NULL,
	"due_on" date,
	CONSTRAINT "campaign_creator_campaign_id_creator_id_pk" PRIMARY KEY("campaign_id","creator_id")
);
--> statement-breakpoint
CREATE TABLE "campaign_rule_exclusion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"rule_key" text NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lifted_at" timestamp with time zone,
	"lifted_by" uuid
);
--> statement-breakpoint
CREATE TABLE "creator" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"language" text DEFAULT 'en' NOT NULL,
	"is_virtual" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creator_handle" (
	"creator_id" uuid NOT NULL,
	"network" text NOT NULL,
	"handle" text NOT NULL,
	CONSTRAINT "creator_handle_creator_id_network_pk" PRIMARY KEY("creator_id","network")
);
--> statement-breakpoint
CREATE TABLE "cut" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"creator_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"previous_cut_id" uuid,
	"file_name" text NOT NULL,
	"storage_key" text,
	"source_url" text,
	"content_hash" text,
	"size_bytes" bigint,
	"duration_s" double precision,
	"width" integer,
	"height" integer,
	"fps" double precision,
	"caption" text DEFAULT '' NOT NULL,
	"caption_revision" integer DEFAULT 1 NOT NULL,
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"file_deleted_at" timestamp with time zone,
	"file_deleted_reason" text,
	CONSTRAINT "cut_hash_per_campaign" UNIQUE("campaign_id","content_hash"),
	CONSTRAINT "cut_version_per_creator" UNIQUE("campaign_id","creator_id","version")
);
--> statement-breakpoint
CREATE TABLE "cut_verdict" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cut_id" uuid NOT NULL,
	"review_run_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "verdict_kind" NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cut_id" uuid NOT NULL,
	"verdict_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"target" text NOT NULL,
	"payload" jsonb NOT NULL,
	"external_id" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "one_message_per_verdict" UNIQUE("verdict_id","channel")
);
--> statement-breakpoint
CREATE TABLE "finding" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"review_run_id" uuid NOT NULL,
	"rule_entry_id" uuid,
	"brief_rule_id" uuid,
	"rule_key" text NOT NULL,
	"severity" "severity" NOT NULL,
	"check_type" "check_type" NOT NULL,
	"origin" text NOT NULL,
	"title" text NOT NULL,
	"start_s" double precision,
	"end_s" double precision,
	"text_source" text,
	"text_start" integer,
	"text_end" integer,
	"observation" text NOT NULL,
	"why" text NOT NULL,
	"fix" text NOT NULL,
	"computation" jsonb,
	"confidence" double precision,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"observed_key" text DEFAULT '' NOT NULL,
	"previous_finding_id" uuid,
	"change" text DEFAULT 'first' NOT NULL,
	"state" "finding_state" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exactly_one_rule" CHECK (num_nonnulls("finding"."rule_entry_id", "finding"."brief_rule_id") = 1),
	CONSTRAINT "deterministic_is_computed" CHECK ("finding"."check_type" = 'judgment' or ("finding"."origin" = 'code' and "finding"."computation" is not null and "finding"."confidence" is null))
);
--> statement-breakpoint
CREATE TABLE "finding_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"finding_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"action" "finding_state" NOT NULL,
	"reason" text,
	"carried_from" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "frame_sample" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cut_id" uuid NOT NULL,
	"label" text NOT NULL,
	"ts" double precision NOT NULL,
	"reason" text NOT NULL,
	"storage_key" text NOT NULL,
	CONSTRAINT "frame_label" UNIQUE("cut_id","label")
);
--> statement-breakpoint
CREATE TABLE "job" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "magic_link" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "policy_snapshot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid,
	"kind" text NOT NULL,
	"url" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"content_hash" text,
	"extracted" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"tavily_operation" text NOT NULL,
	"status" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cut_id" uuid NOT NULL,
	"brief_version_id" uuid NOT NULL,
	"previous_run_id" uuid,
	"caption_snapshot" text DEFAULT '' NOT NULL,
	"caption_revision" integer DEFAULT 1 NOT NULL,
	"model_id" text,
	"prompt_version" text,
	"rule_versions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "run_status" DEFAULT 'queued' NOT NULL,
	"step" text,
	"checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"observations" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"diff" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"usage" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"cost_usd" double precision,
	"error" text,
	"requested_by" uuid,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_task" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rule_registry_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid,
	"code" text NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"evaluator" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"applies_when" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"jurisdiction" text,
	"check_type" "check_type" NOT NULL,
	"severity" "severity" NOT NULL,
	"basis" text NOT NULL,
	"source_url" text,
	"source_quote" text,
	"source_checked_on" date,
	"enabled" boolean DEFAULT true NOT NULL,
	"effective_from" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rule_code_version" UNIQUE NULLS NOT DISTINCT("team_id","code","version")
);
--> statement-breakpoint
CREATE TABLE "rule_suggestion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"rule_key" text NOT NULL,
	"rule_title" text NOT NULL,
	"reason" text NOT NULL,
	"override_count" integer NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suggestion_once" UNIQUE("campaign_id","rule_key","reason")
);
--> statement-breakpoint
CREATE TABLE "session" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slack_channel" text,
	"sheet_id" text,
	"sheet_tab" text,
	"linear_team_id" text,
	"composio_session_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transcript_segment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cut_id" uuid NOT NULL,
	"idx" integer NOT NULL,
	"start_s" double precision,
	"end_s" double precision,
	"text" text NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "segment_idx" UNIQUE("cut_id","idx")
);
--> statement-breakpoint
ALTER TABLE "app_user" ADD CONSTRAINT "app_user_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand" ADD CONSTRAINT "brand_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_claim" ADD CONSTRAINT "brand_claim_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_claim" ADD CONSTRAINT "brand_claim_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_link" ADD CONSTRAINT "brand_link_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_link" ADD CONSTRAINT "brand_link_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_rule" ADD CONSTRAINT "brief_rule_brief_version_id_brief_version_id_fk" FOREIGN KEY ("brief_version_id") REFERENCES "public"."brief_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_rule" ADD CONSTRAINT "brief_rule_confirmed_by_app_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_version" ADD CONSTRAINT "brief_version_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_version" ADD CONSTRAINT "brief_version_confirmed_by_app_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_version" ADD CONSTRAINT "brief_version_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_creator" ADD CONSTRAINT "campaign_creator_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_creator" ADD CONSTRAINT "campaign_creator_creator_id_creator_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."creator"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_rule_exclusion" ADD CONSTRAINT "campaign_rule_exclusion_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_rule_exclusion" ADD CONSTRAINT "campaign_rule_exclusion_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_rule_exclusion" ADD CONSTRAINT "campaign_rule_exclusion_lifted_by_app_user_id_fk" FOREIGN KEY ("lifted_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator" ADD CONSTRAINT "creator_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_handle" ADD CONSTRAINT "creator_handle_creator_id_creator_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."creator"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cut" ADD CONSTRAINT "cut_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cut" ADD CONSTRAINT "cut_creator_id_creator_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."creator"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cut" ADD CONSTRAINT "cut_submitted_by_app_user_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cut_verdict" ADD CONSTRAINT "cut_verdict_cut_id_cut_id_fk" FOREIGN KEY ("cut_id") REFERENCES "public"."cut"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cut_verdict" ADD CONSTRAINT "cut_verdict_review_run_id_review_run_id_fk" FOREIGN KEY ("review_run_id") REFERENCES "public"."review_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cut_verdict" ADD CONSTRAINT "cut_verdict_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery" ADD CONSTRAINT "delivery_cut_id_cut_id_fk" FOREIGN KEY ("cut_id") REFERENCES "public"."cut"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery" ADD CONSTRAINT "delivery_verdict_id_cut_verdict_id_fk" FOREIGN KEY ("verdict_id") REFERENCES "public"."cut_verdict"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery" ADD CONSTRAINT "delivery_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finding" ADD CONSTRAINT "finding_review_run_id_review_run_id_fk" FOREIGN KEY ("review_run_id") REFERENCES "public"."review_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finding" ADD CONSTRAINT "finding_rule_entry_id_rule_registry_entry_id_fk" FOREIGN KEY ("rule_entry_id") REFERENCES "public"."rule_registry_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finding" ADD CONSTRAINT "finding_brief_rule_id_brief_rule_id_fk" FOREIGN KEY ("brief_rule_id") REFERENCES "public"."brief_rule"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finding_decision" ADD CONSTRAINT "finding_decision_finding_id_finding_id_fk" FOREIGN KEY ("finding_id") REFERENCES "public"."finding"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finding_decision" ADD CONSTRAINT "finding_decision_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "frame_sample" ADD CONSTRAINT "frame_sample_cut_id_cut_id_fk" FOREIGN KEY ("cut_id") REFERENCES "public"."cut"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "magic_link" ADD CONSTRAINT "magic_link_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_snapshot" ADD CONSTRAINT "policy_snapshot_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_run" ADD CONSTRAINT "review_run_cut_id_cut_id_fk" FOREIGN KEY ("cut_id") REFERENCES "public"."cut"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_run" ADD CONSTRAINT "review_run_brief_version_id_brief_version_id_fk" FOREIGN KEY ("brief_version_id") REFERENCES "public"."brief_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_run" ADD CONSTRAINT "review_run_requested_by_app_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_task" ADD CONSTRAINT "review_task_resolved_by_app_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_registry_entry" ADD CONSTRAINT "rule_registry_entry_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_registry_entry" ADD CONSTRAINT "rule_registry_entry_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_suggestion" ADD CONSTRAINT "rule_suggestion_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_suggestion" ADD CONSTRAINT "rule_suggestion_decided_by_app_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transcript_segment" ADD CONSTRAINT "transcript_segment_cut_id_cut_id_fk" FOREIGN KEY ("cut_id") REFERENCES "public"."cut"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_team" ON "audit_log" USING btree ("team_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "one_live_exclusion" ON "campaign_rule_exclusion" USING btree ("campaign_id","rule_key") WHERE lifted_at is null;--> statement-breakpoint
CREATE INDEX "verdict_cut" ON "cut_verdict" USING btree ("cut_id","created_at");--> statement-breakpoint
CREATE INDEX "finding_run" ON "finding" USING btree ("review_run_id");--> statement-breakpoint
CREATE INDEX "decision_finding" ON "finding_decision" USING btree ("finding_id","created_at");--> statement-breakpoint
CREATE INDEX "frame_cut_ts" ON "frame_sample" USING btree ("cut_id","ts");--> statement-breakpoint
CREATE INDEX "job_queue" ON "job" USING btree ("status","run_after");--> statement-breakpoint
CREATE INDEX "snapshot_url" ON "policy_snapshot" USING btree ("url","fetched_at");--> statement-breakpoint
CREATE INDEX "run_cut" ON "review_run" USING btree ("cut_id","created_at");