-- Die Imposter-Rolle gleichmässiger verteilen: Jedes Mal mehr als die seltenste Person senkt die Chance
-- auf einen Viertel. Ausgeschlossen ist niemand, sonst liesse sich der Imposter abzählen.
alter table imposter.players add column times int not null default 0;

-- Wer später dazukommt, startet beim tiefsten Stand und wird nicht zum Dauer-Imposter.
create function imposter.init_times() returns trigger language plpgsql set search_path = '' as $$
begin
  new.times := coalesce((select min(times) from imposter.players where code = new.code), 0);
  return new;
end $$;
revoke all on function imposter.init_times from public;
create trigger init_times before insert on imposter.players
  for each row execute function imposter.init_times();

-- Teilt bei jeder neuen Runde die Rollen und die beginnende Person zu. Diese Auswahl ist massgebend
-- und ersetzt die vorläufige aus imposter_call und imposter_round.
create or replace function imposter.pick_starter() returns trigger language plpgsql set search_path = '' as $$
declare ids uuid[];
begin
  if new.phase = 'roles' and new.round <> old.round then
    new.starter := (select id from imposter.players where code = new.code and in_round
      order by (id is not distinct from new.last_starter), random() limit 1);
    -- Gewichtetes Ziehen ohne Zurücklegen
    select array_agg(id) into ids from (
      select id from (select id, times - min(times) over () as extra
        from imposter.players where code = new.code and in_round) p
      order by -ln(1 - random()) * power(4::float8, least(extra, 50)) limit new.imposter_count) x;
    update imposter.players set is_imposter = (id = any(ids)) where code = new.code and in_round;
  elsif new.phase = 'talk' then
    if new.starter is not null then new.last_starter := new.starter; end if;
    -- Gezählt wird erst, wenn die Runde wirklich beginnt.
    if old.phase = 'roles' then
      update imposter.players set times = times + 1 where code = new.code and in_round and is_imposter;
    end if;
  end if;
  return new;
end $$;
