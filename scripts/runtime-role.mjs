import { transaction } from '../lib/db.mjs'

// Only the schema owner runs this module, on a dedicated PostgreSQL cluster.
export async function provisionRuntime(secret) {
  if (!/^[a-f0-9]{64}$/i.test(secret || ''))
    throw Error('Set RADAR_DB_PASSWORD to 32 fresh random bytes in hex')
  const url = new URL(process.env.DATABASE_URL)
  if ([url.password, process.env.RADAR_KEY, process.env.BACKUP_KEY].includes(secret))
    throw Error('Use independent runtime credentials')
  await transaction(async (q) => {
    // Bind the secret separately. Do not interpolate a password into logged queries.
    await q("select set_config('radar.provision', $1, true)", [secret])
    await q("set local password_encryption='scram-sha-256'")
    await q(`
   do $role$
   begin
    if exists(select from pg_roles where rolname='radar_runtime') then
      if not exists (select from pg_roles r where r.rolname='radar_runtime'
        and not (rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls)
        and shobj_description(r.oid,'pg_authid')='Aarti Radar managed role for '||current_database()
        and not exists (select from pg_auth_members where member=r.oid)) then
        raise exception 'Existing radar_runtime role is not managed by this installation';
      end if;
    else
      create role radar_runtime login nosuperuser nocreatedb nocreaterole noreplication nobypassrls noinherit;
      execute format('comment on role radar_runtime is %L','Aarti Radar managed role for '||current_database());
    end if;
    execute format('alter role radar_runtime password %L',current_setting('radar.provision'));
    execute format('grant connect on database %I to radar_runtime',current_database());
   end $role$;
   alter role radar_runtime set statement_timeout='30s';
   alter role radar_runtime set idle_in_transaction_session_timeout='30s';
   alter role radar_runtime set search_path=pg_catalog,public;
   grant usage on schema public to radar_runtime;
   grant select,insert on audit,notes,revisions,reports,identities,gmail_messages to radar_runtime;
   grant select,insert,update on leads,accounts,mail,public_files to radar_runtime;
   grant select,update on sources,settings to radar_runtime;
   grant select,insert,delete on alert_reads,saved_views,source_checks,hook_receipts to radar_runtime;
   grant select,insert,update,delete on sessions,attempts to radar_runtime;
   grant usage,select on sequence audit_id_seq,notes_id_seq,revisions_id_seq,mail_id_seq to radar_runtime;
   `)
  })
  url.username = 'radar_runtime'
  url.password = secret
  return url.href
}
