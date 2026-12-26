-- Online-Räume für Imposter. Alles liegt im eigenen Schema «imposter», das nicht über die API
-- erreichbar ist. Einziger Zugang ist die Funktion public.imposter_call.
create schema if not exists imposter;
revoke all on schema imposter from public;

create table imposter.rooms (
  code text primary key,
  phase text not null default 'lobby'
    check (phase in ('lobby','roles','talk','vote','guess','judge','result')),
  round int not null default 0,
  settings jsonb not null default '{}',
  word text, hint text, category text, ref text,
  hint_mode text, imposter_count int,
  starter uuid, deadline timestamptz, seconds int,
  accused uuid[] not null default '{}',
  guess text, guess_ok boolean, winner text, notice text,
  created_at timestamptz not null default now(),
  active_at timestamptz not null default now()
);

create table imposter.players (
  id uuid primary key default gen_random_uuid(),
  token uuid not null unique default gen_random_uuid(),
  code text not null references imposter.rooms on delete cascade,
  name text not null,
  is_host boolean not null default false,
  in_round boolean not null default false,
  is_imposter boolean not null default false,
  ready boolean not null default false,
  votes uuid[],
  points int not null default 0,
  gain int not null default 0,
  joined_at timestamptz not null default clock_timestamp(),
  seen_at timestamptz not null default now()
);
create unique index players_name on imposter.players (code, lower(name));

alter table imposter.rooms enable row level security;
alter table imposter.players enable row level security;

create function imposter.norm(t text) returns text language sql immutable set search_path = '' as
$$ select lower(regexp_replace(coalesce(t,''), '[^[:alnum:]]', '', 'g')) $$;

-- Sicht einer Person auf den Raum. Geheimes nur, wenn die Phase es erlaubt.
create function imposter.view(p_code text, p_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'code', r.code, 'phase', r.phase, 'round', r.round, 'settings', r.settings,
    'now', extract(epoch from clock_timestamp()) * 1000,
    'deadline', extract(epoch from r.deadline) * 1000,
    'starter', r.starter, 'notice', r.notice, 'imposterCount', r.imposter_count,
    'me', jsonb_build_object('id', me.id, 'host', me.is_host, 'inRound', me.in_round,
      'ready', me.ready, 'voted', me.votes is not null, 'token', me.token,
      'imposter', case when r.phase <> 'lobby' and me.in_round then me.is_imposter end,
      'word', case when r.phase <> 'lobby' and me.in_round and not me.is_imposter then r.word end,
      'category', case when r.phase <> 'lobby' and me.in_round
        and (not me.is_imposter or r.hint_mode in ('kategorie','wort')) then r.category end,
      'hint', case when r.phase <> 'lobby' and me.is_imposter and r.hint_mode = 'wort' then r.hint end),
    'players', (select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'host', p.is_host, 'inRound', p.in_round, 'points', p.points,
        'away', p.seen_at < now() - interval '45 seconds',
        'ready', p.ready, 'voted', p.votes is not null,
        'accused', p.id = any(r.accused),
        'imposter', case when r.phase = 'result' or
          (r.phase in ('guess','judge') and p.id = any(r.accused)) then p.is_imposter end,
        'votes', case when r.phase in ('guess','judge','result') then to_jsonb(p.votes) end,
        'gain', case when r.phase = 'result' then p.gain end) order by p.joined_at)
      from imposter.players p where p.code = r.code),
    'result', case when r.phase in ('judge','result') then jsonb_build_object(
        'word', r.word, 'ref', r.ref, 'category', r.category,
        'guess', r.guess, 'guessOk', r.guess_ok, 'winner', r.winner) end)
  from imposter.rooms r join imposter.players me on me.id = p_id
  where r.code = p_code
$$;

create function imposter.to_lobby(p_code text, p_notice text) returns void
language sql set search_path = '' as $$
  update imposter.rooms set phase = 'lobby', word = null, hint = null, category = null, ref = null,
    deadline = null, starter = null, accused = '{}', guess = null, guess_ok = null, winner = null,
    notice = p_notice where code = p_code;
  update imposter.players set in_round = false, is_imposter = false, ready = false, votes = null, gain = 0
    where code = p_code;
$$;

create function imposter.finish(p_code text, p_ok boolean) returns void
language plpgsql set search_path = '' as $$
declare r imposter.rooms; caught_all boolean; w text;
begin
  select * into r from imposter.rooms where code = p_code;
  select bool_and(id = any(r.accused)) into caught_all
    from imposter.players where code = p_code and is_imposter;
  w := case when caught_all and not p_ok then 'gruppe' else 'imposter' end;
  update imposter.players p set gain = case
      when p.is_imposter and not p.id = any(r.accused) then 3
      when p.is_imposter then case when p_ok then 2 else 0 end
      else (select count(*) from imposter.players i
              where i.code = p_code and i.is_imposter and i.id = any(coalesce(p.votes,'{}')))
           + case when w = 'gruppe' then 1 else 0 end
    end where code = p_code and in_round;
  update imposter.players set points = points + gain where code = p_code and in_round;
  update imposter.rooms set phase = 'result', winner = w, guess_ok = p_ok, deadline = null where code = p_code;
end $$;

-- Prüft, ob die Phase weitergehen kann (alle bereit, Zeit um, alle abgestimmt).
create function imposter.advance(p_code text, p_force boolean) returns void
language plpgsql set search_path = '' as $$
declare r imposter.rooms;
begin
  select * into r from imposter.rooms where code = p_code for update;
  if r.phase = 'roles' and (p_force or not exists (
      select 1 from imposter.players where code = p_code and in_round and not ready)) then
    update imposter.rooms set phase = 'talk',
      deadline = case when seconds is not null then now() + make_interval(secs => seconds) end
      where code = p_code;
  elsif r.phase = 'talk' and (p_force or r.deadline <= now()) then
    update imposter.rooms set phase = 'vote', deadline = null where code = p_code;
  elsif r.phase = 'vote' and (p_force or not exists (
      select 1 from imposter.players where code = p_code and in_round and votes is null)) then
    -- Beschuldigt ist, wer samt Gleichstand unter den ersten N liegt. Gleichstand an der Grenze zählt nicht.
    with t as (
      select v.id, count(*) c from imposter.players p, unnest(p.votes) v(id)
      where p.code = p_code and p.in_round group by v.id)
    update imposter.rooms set accused = coalesce((select array_agg(a.id) from t a
        where (select count(*) from t b where b.c >= a.c) <= r.imposter_count), '{}')
      where code = p_code returning * into r;
    if exists (select 1 from imposter.players
        where code = p_code and is_imposter and id = any(r.accused)) then
      update imposter.rooms set phase = 'guess' where code = p_code;
    else
      perform imposter.finish(p_code, false);
    end if;
  end if;
end $$;

create function public.imposter_call(p_action text, p_code text default null,
  p_token uuid default null, p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r imposter.rooms; me imposter.players; nm text; c text; n int; k int; pick jsonb; ids uuid[]; tgt uuid;
begin
  if pg_column_size(p_data) > 20000 then return '{"error":"Zu viele Daten."}'; end if;

  if p_action in ('create','join') then
    nm := btrim(regexp_replace(coalesce(p_data->>'name',''), '\s+', ' ', 'g'));
    if char_length(nm) not between 1 and 20 then
      return '{"error":"Gib einen Namen mit höchstens 20 Zeichen ein."}'; end if;
    if p_action = 'create' then
      delete from imposter.rooms where active_at < now() - interval '24 hours';
      if (select count(*) from imposter.rooms) >= 500 then
        return '{"error":"Zurzeit sind zu viele Räume offen. Versuch es später nochmals."}'; end if;
      loop
        c := lpad(floor(random() * 1000000)::int::text, 6, '0');
        insert into imposter.rooms(code) values (c) on conflict do nothing;
        exit when found;
      end loop;
      insert into imposter.players(code, name, is_host) values (c, nm, true) returning * into me;
      return imposter.view(c, me.id);
    end if;
    select * into r from imposter.rooms where code = p_code for update;
    if not found then return '{"error":"Diesen Raum gibt es nicht. Prüf den Code."}'; end if;
    if (select count(*) from imposter.players where code = p_code) >= 20 then
      return '{"error":"Der Raum ist mit 20 Personen voll."}'; end if;
    if exists (select 1 from imposter.players where code = p_code and lower(name) = lower(nm)) then
      return '{"error":"Dieser Name ist im Raum schon vergeben."}'; end if;
    insert into imposter.players(code, name) values (p_code, nm) returning * into me;
    return imposter.view(p_code, me.id);
  end if;

  select * into me from imposter.players where token = p_token and code = p_code;
  if not found then return '{"error":"Du bist nicht mehr in diesem Raum.","gone":true}'; end if;

  if me.seen_at < now() - interval '10 seconds' then
    update imposter.players set seen_at = now() where id = me.id;
    update imposter.rooms set active_at = now() where code = p_code;
  end if;

  if p_action = 'state' then
    if exists (select 1 from imposter.rooms where code = p_code and phase = 'talk' and deadline <= now()) then
      perform imposter.advance(p_code, false);
    end if;
    return imposter.view(p_code, me.id);
  end if;

  -- Ab hier Änderungen: Raum sperren und eigene Zeile frisch lesen.
  select * into r from imposter.rooms where code = p_code for update;
  select * into me from imposter.players where token = p_token and code = p_code;
  if me.id is null then return '{"error":"Du bist nicht mehr in diesem Raum.","gone":true}'; end if;

  -- Verspätete Klicks aus einer früheren Phase werden still verworfen.
  if p_data ? 'phase' and (p_data->>'phase' <> r.phase or (p_data->>'round')::int <> r.round) then
    return imposter.view(p_code, me.id);
  end if;

  if p_action in ('leave','kick') then
    if p_action = 'kick' then
      if not me.is_host then return '{"error":"Das kann nur die Spielleitung."}'; end if;
      select id into tgt from imposter.players
        where code = p_code and id = (p_data->>'id')::uuid and id <> me.id;
      if tgt is null then return imposter.view(p_code, me.id); end if;
    else tgt := me.id; end if;
    select * into me from imposter.players where id = tgt;
    delete from imposter.players where id = tgt;
    if not exists (select 1 from imposter.players where code = p_code) then
      delete from imposter.rooms where code = p_code;
      return '{"left":true}';
    end if;
    if me.is_host then
      update imposter.players set is_host = true where id = (
        select id from imposter.players where code = p_code order by seen_at < now() - interval '45 seconds', joined_at limit 1);
    end if;
    if r.phase not in ('lobby','result') and me.in_round then
      if me.is_imposter or (select count(*) from imposter.players where code = p_code and in_round) < 3 then
        perform imposter.to_lobby(p_code, me.name || ' ist weg. Die Runde wurde abgebrochen.');
      else
        update imposter.players set votes = null where code = p_code and tgt = any(votes);
        if r.starter = tgt then
          update imposter.rooms set starter = (select id from imposter.players
            where code = p_code and in_round order by random() limit 1) where code = p_code;
        end if;
        if r.phase in ('roles','vote') then perform imposter.advance(p_code, false); end if;
      end if;
    end if;
    if p_action = 'leave' then return '{"left":true}'; end if;
    select * into me from imposter.players where token = p_token;

  elsif p_action = 'claim' then
    if exists (select 1 from imposter.players where code = p_code and is_host
        and seen_at < now() - interval '45 seconds') then
      update imposter.players set is_host = (id = me.id) where code = p_code;
    end if;

  elsif p_action = 'ready' and r.phase = 'roles' then
    update imposter.players set ready = true where id = me.id and in_round;
    perform imposter.advance(p_code, false);

  elsif p_action = 'vote' and r.phase = 'vote' and me.in_round then
    select array_agg(distinct p.id) into ids
      from jsonb_array_elements_text(p_data->'ids') v join imposter.players p on p.id = v::uuid
      where p.code = p_code and p.in_round and p.id <> me.id;
    if coalesce(array_length(ids, 1), 0) <> r.imposter_count then
      return jsonb_build_object('error', 'Wähle genau ' || r.imposter_count || ' aus.'); end if;
    update imposter.players set votes = ids where id = me.id;
    perform imposter.advance(p_code, false);

  elsif p_action = 'guess' and r.phase = 'guess' then
    if not (me.is_imposter and me.id = any(r.accused)) then
      return '{"error":"Nur enttarnte Imposter dürfen raten."}'; end if;
    update imposter.rooms set guess = left(btrim(p_data->>'text'), 60) where code = p_code returning * into r;
    if imposter.norm(r.guess) = '' then perform imposter.finish(p_code, false);
    elsif imposter.norm(r.guess) = imposter.norm(r.word) then perform imposter.finish(p_code, true);
    else update imposter.rooms set phase = 'judge' where code = p_code; end if;

  elsif p_action = 'judge' and r.phase = 'judge' then
    if me.is_imposter or not me.in_round then
      return '{"error":"Darüber entscheiden die anderen."}'; end if;
    perform imposter.finish(p_code, coalesce((p_data->>'ok')::boolean, false));

  elsif p_action in ('settings','start','force','abort') then
    if not me.is_host then return '{"error":"Das kann nur die Spielleitung."}'; end if;
    if p_action = 'settings' then
      if pg_column_size(p_data) > 4000 then return '{"error":"Zu viele Daten."}'; end if;
      update imposter.rooms set settings = p_data where code = p_code;
    elsif p_action = 'abort' then
      perform imposter.to_lobby(p_code, null);
    elsif p_action = 'force' then
      if r.phase = 'guess' then perform imposter.finish(p_code, false);
      else perform imposter.advance(p_code, true); end if;
    elsif r.phase in ('lobby','result') then
      select count(*) into n from imposter.players where code = p_code;
      if n < 3 then return '{"error":"Es braucht mindestens 3 Personen."}'; end if;
      k := greatest(1, least((p_data->>'imposters')::int, 3, (n - 1) / 2));
      -- Der Server zieht das Wort aus den Vorschlägen, damit auch die Spielleitung es nicht kennt.
      select v into pick from jsonb_array_elements(p_data->'words') v
        where coalesce(v->>'w','') <> '' order by random() limit 1;
      if pick is null then return '{"error":"Wähle mindestens eine Kategorie."}'; end if;
      perform imposter.to_lobby(p_code, null);
      update imposter.players set in_round = true where code = p_code;
      update imposter.players set is_imposter = true where id in (
        select id from imposter.players where code = p_code order by random() limit k);
      update imposter.rooms set phase = 'roles', round = round + 1, imposter_count = k,
        word = left(pick->>'w', 60), hint = left(pick->>'h', 60),
        category = left(pick->>'c', 60), ref = left(pick->>'r', 60),
        hint_mode = p_data->>'hint',
        seconds = case when p_data->>'seconds' is not null
          then greatest(30, least((p_data->>'seconds')::int, 1800)) end,
        starter = (select id from imposter.players where code = p_code order by random() limit 1)
        where code = p_code;
    end if;
  end if;
  return imposter.view(p_code, me.id);
end $$;

revoke all on all tables in schema imposter from public;
revoke all on all functions in schema imposter from public;
revoke all on function public.imposter_call from public;
grant execute on function public.imposter_call to anon, authenticated;
