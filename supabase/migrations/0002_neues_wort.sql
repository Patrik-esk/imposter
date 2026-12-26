-- Neues Wort während der Runde: Der Server merkt sich die übrigen Vorschläge und kann jederzeit neu austeilen.
alter table imposter.rooms add column pool jsonb not null default '[]';

create function public.imposter_round(p_action text, p_code text, p_token uuid, p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r imposter.rooms; me imposter.players; v jsonb; pick jsonb; n int;
begin
  select * into r from imposter.rooms where code = p_code for update;
  select * into me from imposter.players where token = p_token and code = p_code;
  if me.id is null then return '{"error":"Du bist nicht mehr in diesem Raum.","gone":true}'; end if;

  if p_action = 'start' then
    v := public.imposter_call('start', p_code, p_token, p_data);
    if (v->>'round')::int > r.round then
      update imposter.rooms set pool = p_data->'words' where code = p_code;
    end if;
    return v;
  end if;

  if p_action <> 'skip' or not me.in_round or r.phase not in ('roles','talk')
    or (p_data->>'round')::int is distinct from r.round then
    return imposter.view(p_code, me.id);
  end if;

  select coalesce(jsonb_agg(e), '[]') into r.pool from jsonb_array_elements(r.pool) e where e->>'w' <> r.word;
  select e into pick from jsonb_array_elements(r.pool) e
    where coalesce(e->>'w','') <> '' order by random() limit 1;
  if pick is null then
    return '{"error":"Es gibt keine weiteren Wörter. Die Leitung kann die Runde abbrechen und Kategorien ergänzen."}';
  end if;

  perform imposter.to_lobby(p_code, me.name || ' wollte ein neues Wort. Die Rollen sind neu verteilt.');
  update imposter.players set in_round = true where code = p_code;
  get diagnostics n = row_count;
  r.imposter_count := greatest(1, least(r.imposter_count, (n - 1) / 2));
  update imposter.players set is_imposter = true where id in (
    select id from imposter.players where code = p_code order by random() limit r.imposter_count);
  -- Das übersprungene Wort ist nicht mehr geheim. Die Leitung merkt es sich als gespielt.
  update imposter.rooms set phase = 'roles', round = round + 1, pool = r.pool, imposter_count = r.imposter_count,
    settings = settings || jsonb_build_object('skipped', r.word),
    word = left(pick->>'w', 60), hint = left(pick->>'h', 60),
    category = left(pick->>'c', 60), ref = left(pick->>'r', 60),
    starter = (select id from imposter.players where code = p_code order by random() limit 1)
    where code = p_code;
  return imposter.view(p_code, me.id);
end $$;

revoke all on function public.imposter_round from public;
grant execute on function public.imposter_round to anon, authenticated;
