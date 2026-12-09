-- Run in Supabase > SQL Editor. Safe to rerun after changes.

create table if not exists public.boards (
  code        text primary key,
  name        text not null,
  data        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     bigint not null default 0
);

alter table public.boards add column if not exists version bigint not null default 0;
alter table public.boards enable row level security;

-- Anyone with the code can read that board. Anyone can create one.
-- Codes are the only access control at this stage.
drop policy if exists "read boards by code" on public.boards;
create policy "read boards by code" on public.boards
  for select using (true);

drop policy if exists "create boards" on public.boards;
create policy "create boards" on public.boards
  for insert with check (true);

drop policy if exists "update boards" on public.boards;
create policy "update boards" on public.boards
  for update using (true) with check (true);

-- Enable the realtime UPDATE events used by the collaborative editor.
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'boards'
  ) then
    alter publication supabase_realtime add table public.boards;
  end if;
end;
$$;

create or replace function public.update_board_patch(p_code text, p_operations jsonb)
returns jsonb
language plpgsql
security invoker
as $$
declare
  current_data jsonb;
  operation jsonb;
  operation_type text;
  path jsonb;
  path_text text[];
  segment jsonb;
  component text;
  identity_key text;
  identity_value text;
  current_value jsonb;
  target jsonb;
  array_index bigint;
  step integer;
  path_missing boolean;
  result jsonb;
begin
  if jsonb_typeof(p_operations) is distinct from 'array' then
    raise exception 'Operations must be a JSON array.';
  end if;

  select b.data into current_data
  from public.boards as b
  where b.code = p_code
  for update;
  if not found then
    raise exception 'Board not found.';
  end if;

  for operation in
    select item.value from jsonb_array_elements(p_operations) as item(value)
  loop
    operation_type := operation->>'op';
    path := operation->'path';
    if jsonb_typeof(path) is distinct from 'array' then
      raise exception 'Each operation must have a path array.';
    end if;

    path_text := array[]::text[];
    current_value := current_data;
    path_missing := false;

    if jsonb_array_length(path) > 0 then
      for step in 0..(jsonb_array_length(path) - 1) loop
        segment := path->step;
        if jsonb_typeof(current_value) = 'object' then
          if jsonb_typeof(segment) is distinct from 'string' then
            raise exception 'Object paths must use string keys.';
          end if;
          component := segment #>> '{}';
          path_text := array_append(path_text, component);
          current_value := current_value->component;
        elsif jsonb_typeof(current_value) = 'array' then
          if jsonb_typeof(segment) = 'object' then
            identity_key := segment->>'key';
            identity_value := segment->>'value';
            select item.value, (item.ordinality - 1)::bigint
              into current_value, array_index
            from jsonb_array_elements(current_value) with ordinality as item(value, ordinality)
            where item.value->>identity_key = identity_value
            limit 1;
            if not found then
              path_missing := true;
              exit;
            end if;
            component := array_index::text;
          elsif jsonb_typeof(segment) = 'string' then
            component := segment #>> '{}';
            if component !~ '^(0|[1-9][0-9]*)$' then
              raise exception 'Array paths must use non-negative indexes or identity keys.';
            end if;
            current_value := current_value -> (component::integer);
          else
            raise exception 'Array paths must use indexes or identity keys.';
          end if;
          path_text := array_append(path_text, component);
        else
          path_missing := true;
          exit;
        end if;
      end loop;
    end if;

    if path_missing then
      continue;
    elsif operation_type = 'set' then
      if cardinality(path_text) = 0 then
        current_data := operation->'value';
      else
        current_data := jsonb_set(current_data, path_text, operation->'value', true);
      end if;
    elsif operation_type = 'remove' then
      if cardinality(path_text) > 0 then
        current_data := current_data #- path_text;
      end if;
    elsif operation_type = 'append' then
      target := current_data #> path_text;
      if jsonb_typeof(target) is distinct from 'array' then
        raise exception 'Append path must point to an array.';
      end if;
      current_data := jsonb_set(current_data, path_text, target || jsonb_build_array(operation->'value'), true);
    elsif operation_type = 'insert' then
      target := current_data #> path_text;
      if jsonb_typeof(target) is distinct from 'array' then
        raise exception 'Insert path must point to an array.';
      end if;
      current_data := jsonb_set(
        current_data,
        path_text,
        jsonb_insert(target, array[(operation->>'index')], operation->'value', false),
        true
      );
    else
      raise exception 'Unsupported patch operation: %', operation_type;
    end if;
  end loop;

  update public.boards as b
  set data = current_data,
      version = b.version + 1,
      updated_at = now()
  where b.code = p_code
  returning jsonb_build_object('data', b.data, 'version', b.version) into result;
  return result;
end;
$$;

grant select, insert, update on public.boards to anon, authenticated;
grant execute on function public.update_board_patch(text, jsonb) to anon, authenticated;
