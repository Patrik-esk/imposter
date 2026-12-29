-- Beginnen: der Reihe nach alle einmal, in zufälliger Folge. Wer beginnt, ist ohnehin öffentlich.
-- Imposter: stärkerer Ausgleich, und wer es eben war, hat eine deutlich kleinere Chance.
-- Beides wird unabhängig ausgelost, sonst verriete die beginnende Person etwas über den Imposter.
alter table imposter.players add column starts int not null default 0,
  add column was_imposter boolean not null default false;

create or replace function imposter.init_times() returns trigger language plpgsql set search_path = '' as $$
begin
  select coalesce(min(times), 0), coalesce(min(starts), 0) into new.times, new.starts
    from imposter.players where code = new.code;
  return new;
end $$;

create or replace function imposter.pick_starter() returns trigger language plpgsql set search_path = '' as $$
declare ids uuid[];
begin
  if new.phase = 'roles' and new.round <> old.round then
    new.starter := (select id from imposter.players where code = new.code and in_round
      order by (id is not distinct from new.last_starter), starts, random() limit 1);
    -- Gewichtetes Ziehen ohne Zurücklegen, gleiche Gewichte wie pickImposters in game.js
    select array_agg(id) into ids from (
      select id from (select id, was_imposter, times - min(times) over () as extra
        from imposter.players where code = new.code and in_round) p
      order by -ln(1 - random()) * power(6::float8, least(extra, 50)) * case when was_imposter then 3 else 1 end
      limit new.imposter_count) x;
    update imposter.players set is_imposter = (id = any(ids)) where code = new.code and in_round;
  elsif new.phase = 'talk' then
    if new.starter is not null then new.last_starter := new.starter; end if;
    -- Gezählt wird erst, wenn die Runde wirklich beginnt.
    if old.phase = 'roles' then
      update imposter.players set times = times + is_imposter::int, was_imposter = is_imposter,
        starts = starts + (id is not distinct from new.starter)::int
        where code = new.code and in_round;
    end if;
  end if;
  return new;
end $$;
