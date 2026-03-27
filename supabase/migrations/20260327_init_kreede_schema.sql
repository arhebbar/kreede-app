-- Core schema for KREEDE auction state
create extension if not exists pgcrypto;

create table if not exists public.teams (
  id text primary key,
  name text not null,
  owner_name text null,
  created_at timestamptz not null default now()
);

create table if not exists public.sports (
  id uuid primary key default gen_random_uuid(),
  name text not null unique
);

create table if not exists public.sport_levels (
  id uuid primary key default gen_random_uuid(),
  sport_id uuid not null references public.sports(id) on delete cascade,
  level_key text not null,
  level_label text not null,
  min_requirement int not null default 0,
  max_per_team int not null default 0,
  league_total int not null default 0,
  created_at timestamptz not null default now(),
  unique (sport_id, level_key)
);

create table if not exists public.players (
  id text primary key,
  name text not null,
  dob date null,
  membership_no text null,
  photo_path text null,
  photo_url text null,
  status text not null default 'unsold' check (status in ('sold','unsold')),
  buy_price numeric(14,2) null,
  team_id text null references public.teams(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.player_sport_levels (
  id uuid primary key default gen_random_uuid(),
  player_id text not null references public.players(id) on delete cascade,
  sport_level_id uuid not null references public.sport_levels(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (player_id, sport_level_id)
);

create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  player_id text not null references public.players(id) on delete cascade,
  team_id text not null references public.teams(id) on delete restrict,
  amount numeric(14,2) not null,
  sold_at timestamptz not null default now()
);

create table if not exists public.import_runs (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'running' check (status in ('running','completed','failed')),
  source text not null default 'setup-upload',
  rows_processed int not null default 0,
  error_text text null,
  started_at timestamptz not null default now(),
  finished_at timestamptz null
);

create index if not exists idx_players_team_id on public.players(team_id);
create index if not exists idx_players_status on public.players(status);
create index if not exists idx_player_sport_levels_player on public.player_sport_levels(player_id);
create index if not exists idx_sales_player on public.sales(player_id);
create index if not exists idx_sales_team on public.sales(team_id);

create or replace function public.set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_players_updated_at on public.players;
create trigger trg_players_updated_at
before update on public.players
for each row execute function public.set_updated_at();

alter table public.teams enable row level security;
alter table public.sports enable row level security;
alter table public.sport_levels enable row level security;
alter table public.players enable row level security;
alter table public.player_sport_levels enable row level security;
alter table public.sales enable row level security;
alter table public.import_runs enable row level security;

-- Read policies (public dashboard/app reads)
drop policy if exists teams_read_all on public.teams;
create policy teams_read_all on public.teams for select using (true);

drop policy if exists sports_read_all on public.sports;
create policy sports_read_all on public.sports for select using (true);

drop policy if exists sport_levels_read_all on public.sport_levels;
create policy sport_levels_read_all on public.sport_levels for select using (true);

drop policy if exists players_read_all on public.players;
create policy players_read_all on public.players for select using (true);

drop policy if exists player_sport_levels_read_all on public.player_sport_levels;
create policy player_sport_levels_read_all on public.player_sport_levels for select using (true);

drop policy if exists sales_read_all on public.sales;
create policy sales_read_all on public.sales for select using (true);

drop policy if exists import_runs_read_all on public.import_runs;
create policy import_runs_read_all on public.import_runs for select using (true);

-- Storage bucket for mirrored player photos (public URLs cached in players.photo_url)
insert into storage.buckets (id, name, public)
values ('player-photos', 'player-photos', true)
on conflict (id) do update set public = excluded.public;

drop policy if exists player_photos_public_read on storage.objects;
create policy player_photos_public_read
on storage.objects for select
using (bucket_id = 'player-photos');
