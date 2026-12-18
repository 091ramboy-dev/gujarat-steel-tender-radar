export const liveDDL = String.raw`
alter table accounts add column if not exists totp bytea, add column if not exists last_counter bigint not null default 0, add column if not exists recovery text[] not null default '{}';
alter table sessions add column if not exists started timestamptz not null default now(), add column if not exists last_seen timestamptz not null default now(), add column if not exists device text not null default 'Browser', add column if not exists id uuid default gen_random_uuid() not null, add column if not exists pending_seed bytea, add column if not exists pending_until timestamptz;
create unique index if not exists device_id on sessions(id);
create index if not exists devices_by_user on sessions(email);
create index if not exists audit_user on audit(actor,id desc);
alter table leads add column if not exists version int not null default 1;
create table if not exists alert_reads(email text references accounts(email) on delete cascade, event text, seen timestamptz default now(), primary key(email,event));
create table if not exists hook_receipts(source text, digest text, received timestamptz default now(), primary key(source,digest));
create table if not exists saved_views(id uuid primary key default gen_random_uuid(),email text references accounts on delete cascade, created timestamptz default now(),content bytea not null);
create index if not exists personal_views on saved_views(email);
create table if not exists source_checks(
 source text references sources, at timestamptz not null, state text not null,
 entries integer, message text not null, primary key(source,at)
);
create index if not exists checks_at on source_checks(at);
-- Preserve only known observations. Never synthesize checks for earlier intervals.
insert into source_checks(source,at,state,entries,message)
 select id,checked,state,case when state='ok' then jsonb_array_length(snapshot) end,message
 from sources where checked is not null and state in ('ok','failed') and checked>now()-interval '30 days'
 on conflict do nothing;
create or replace function record_source_check() returns trigger language plpgsql as $fn$
begin
 if NEW.checked is not null and NEW.checked is distinct from OLD.checked and NEW.state in ('ok','failed') then
  insert into source_checks values(NEW.id,NEW.checked,NEW.state,case when NEW.state='ok' then jsonb_array_length(NEW.snapshot) end,NEW.message)
    on conflict do nothing;
 end if;
 return NEW;
end $fn$;
create or replace trigger record_check after update of checked on sources for each row execute function record_source_check();
create or replace function radar_signal() returns trigger language plpgsql as $fn$
declare scope text := TG_ARGV[0];
begin
 if TG_TABLE_NAME='leads' then
    if TG_OP='UPDATE' then NEW.version=OLD.version+1; end if;
    if NEW.record->>'private'='true' then scope='staff'; end if;
 elsif TG_TABLE_NAME='sessions' then
    scope='end:'||OLD.id::text;
 elsif TG_TABLE_NAME='notes' then
    update leads set version=version+1 where id=NEW.lead;
    return NEW;
 end if;
 perform pg_notify('radar_live',scope);
 if TG_OP='DELETE' then return OLD; end if;
 return NEW;
end $fn$;
create or replace trigger lead_changes before insert or update on leads for each row execute function radar_signal('public');
create or replace trigger note_changes after insert on notes for each row execute function radar_signal('staff');
create or replace trigger source_changes after update on sources for each statement execute function radar_signal('public');
create or replace trigger settings_changes after update of config on settings for each statement execute function radar_signal('public');
create or replace trigger report_changes after insert on reports for each statement execute function radar_signal('staff');
create or replace trigger delivery_changes after insert or update on mail for each row execute function radar_signal('admin');
create or replace trigger access_changes after delete on sessions for each row execute function radar_signal('end');
create or replace trigger team_changes after insert or update of disabled,role,name on accounts for each statement execute function radar_signal('staff');
`
