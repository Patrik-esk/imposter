-- Dieselbe Person beginnt nie zwei Diskussionen nacheinander.
alter table imposter.rooms add column last_starter uuid;

create function imposter.pick_starter() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.phase = 'roles' and new.round <> old.round then
    new.starter := (select id from imposter.players where code = new.code and in_round
      order by (id is not distinct from new.last_starter), random() limit 1);
  elsif new.phase = 'talk' and new.starter is not null then
    new.last_starter := new.starter;
  end if;
  return new;
end $$;
revoke all on function imposter.pick_starter from public;
create trigger pick_starter before update on imposter.rooms
  for each row execute function imposter.pick_starter();
