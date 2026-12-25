-- Rules the schema must enforce regardless of whether the web app or the worker is writing.

create or replace function cutcheck_forbid_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append only (% refused)', tg_table_name, tg_op using errcode = 'restrict_violation';
end $$;
--> statement-breakpoint
create trigger finding_decision_append_only before update or delete on finding_decision
  for each row execute function cutcheck_forbid_change();
--> statement-breakpoint
create trigger audit_log_append_only before update or delete on audit_log
  for each row execute function cutcheck_forbid_change();
--> statement-breakpoint
create trigger rule_registry_entry_immutable before update or delete on rule_registry_entry
  for each row execute function cutcheck_forbid_change();
--> statement-breakpoint
create trigger brief_rule_immutable before update or delete on brief_rule
  for each row execute function cutcheck_forbid_change();
--> statement-breakpoint
create trigger cut_verdict_append_only before update or delete on cut_verdict
  for each row execute function cutcheck_forbid_change();
--> statement-breakpoint

-- A confirmed brief is frozen. An edit is a new version.
create or replace function cutcheck_brief_frozen() returns trigger language plpgsql as $$
begin
  if old.confirmed_at is not null then
    raise exception 'brief version % is confirmed and cannot change', old.version using errcode = 'restrict_violation';
  end if;
  return coalesce(new, old);
end $$;
--> statement-breakpoint
create trigger brief_version_frozen before update or delete on brief_version
  for each row execute function cutcheck_brief_frozen();
--> statement-breakpoint

-- A judgment rule can never yield a finding presented as measured. The reverse is
-- allowed: a measurement too close to call is handed to a human as a judgment.
create or replace function cutcheck_finding_check_type() returns trigger language plpgsql as $$
declare rule_type check_type;
begin
  if new.rule_entry_id is not null then
    select check_type into rule_type from rule_registry_entry where id = new.rule_entry_id;
  else
    select check_type into rule_type from brief_rule where id = new.brief_rule_id;
  end if;
  if new.check_type = 'deterministic' and rule_type = 'judgment' then
    raise exception 'rule % is a judgment rule and cannot produce a deterministic finding', new.rule_key
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger finding_check_type before insert on finding
  for each row execute function cutcheck_finding_check_type();
--> statement-breakpoint

-- Findings are the record: only the mirrored state may change, and only through a decision.
create or replace function cutcheck_finding_frozen() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'findings are the record and cannot be deleted' using errcode = 'restrict_violation';
  end if;
  if (to_jsonb(new) - 'state') is distinct from (to_jsonb(old) - 'state') then
    raise exception 'findings are the record and cannot be edited' using errcode = 'restrict_violation';
  end if;
  if pg_trigger_depth() < 2 then
    raise exception 'finding.state changes only by inserting a finding_decision' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger finding_frozen before update or delete on finding
  for each row execute function cutcheck_finding_frozen();
--> statement-breakpoint
create or replace function cutcheck_mirror_decision() returns trigger language plpgsql as $$
begin
  update finding set state = new.action where id = new.finding_id;
  return new;
end $$;
--> statement-breakpoint
create trigger finding_decision_mirror after insert on finding_decision
  for each row execute function cutcheck_mirror_decision();
