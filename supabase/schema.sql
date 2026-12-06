-- ============================================================================
-- Thai ALPR API SaaS — Supabase PostgreSQL Schema
-- Copy & paste this entire file into Supabase Dashboard -> SQL Editor -> Run
-- ============================================================================

-- 1. Packages table (pricing tiers)
create table if not exists public.packages (
  slug text primary key,
  name text not null,
  description text not null default '',
  price_thb integer not null default 0,
  quota_limit integer not null default 100,
  rate_limit_per_min integer not null default 10,
  allow_video boolean not null default false,
  features jsonb not null default '[]'::jsonb,
  sort_order integer not null default 0
);

insert into public.packages (slug, name, description, price_thb, quota_limit, rate_limit_per_min, allow_video, features, sort_order)
values
  ('free', 'Free', 'เริ่มต้นทดลองใช้งาน API ป้ายทะเบียนไทย', 0, 100, 10, false,
   '["100 requests / เดือน", "อ่านป้ายทะเบียน + จังหวัด 76 รหัส", "Image REST API", "Rate limit 10 req/นาที"]'::jsonb, 1),
  ('starter', 'Starter', 'เหมาะสำหรับโปรเจกต์ขนาดเล็กและร้านค้า', 199, 2000, 30, false,
   '["2,000 requests / เดือน", "อ่านป้ายทะเบียน + จังหวัด 76 รหัส", "Image REST API + Annotated Image", "Rate limit 30 req/นาที"]'::jsonb, 2),
  ('pro', 'Pro', 'สำหรับระบบลานจอดรถและแอปพลิเคชันจริง', 599, 10000, 60, true,
   '["10,000 requests / เดือน", "Image + Video + Real-time WebSocket API", "ByteTrack ติดตามป้ายข้ามเฟรม", "Rate limit 60 req/นาที"]'::jsonb, 3),
  ('business', 'Business', 'รองรับทราฟฟิกสูงและกล้องหลายตัวพร้อมกัน', 1490, 50000, 180, true,
   '["50,000 requests / เดือน", "Image + Video + Real-time WebSocket API", "Priority Queue & Support", "Rate limit 180 req/นาที"]'::jsonb, 4)
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  price_thb = excluded.price_thb,
  quota_limit = excluded.quota_limit,
  rate_limit_per_min = excluded.rate_limit_per_min,
  allow_video = excluded.allow_video,
  features = excluded.features,
  sort_order = excluded.sort_order;

-- 2. User profiles (auto-created on signup)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null default 'user' check (role in ('user', 'admin')),
  package_slug text not null default 'free' references public.packages(slug),
  quota_limit integer not null default 100,
  quota_used integer not null default 0,
  plan_expires_at timestamptz,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, role, package_slug, quota_limit, quota_used)
  values (new.id, coalesce(new.email, ''), 'user', 'free', 100, 0)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 3. API Keys (store only SHA-256 hash, never plaintext key!)
create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null default 'Default Key',
  key_prefix text not null,
  key_hash text not null unique,
  is_active boolean not null default true,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_api_keys_hash on public.api_keys(key_hash);
create index if not exists idx_api_keys_user on public.api_keys(user_id);

-- 4. PromptPay Slip Orders (user uploads slip -> admin approves)
create table if not exists public.slip_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  package_slug text not null references public.packages(slug),
  amount_thb integer not null,
  slip_url text not null,
  note text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  admin_note text not null default '',
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_slip_orders_user on public.slip_orders(user_id);
create index if not exists idx_slip_orders_status on public.slip_orders(status);

-- 5. Usage Logs
create table if not exists public.usage_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  api_key_id uuid references public.api_keys(id) on delete set null,
  endpoint text not null,
  plates_detected integer not null default 0,
  inference_ms double precision not null default 0,
  status_code integer not null default 200,
  created_at timestamptz not null default now()
);

create index if not exists idx_usage_logs_user_time on public.usage_logs(user_id, created_at desc);

-- 6. Detection History (persistent image scan records from Dashboard)
create table if not exists public.detection_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  filename text not null default '',
  plate_text text not null default '',
  province_th text not null default '',
  province_code text not null default '',
  char_conf double precision not null default 0,
  province_conf double precision not null default 0,
  plates_count integer not null default 0,
  charged integer not null default 0,
  inference_ms double precision not null default 0,
  detections jsonb not null default '[]'::jsonb,
  thumbnail_base64 text,
  created_at timestamptz not null default now()
);

create index if not exists idx_detection_history_user_time
  on public.detection_history(user_id, created_at desc);

-- ============================================================================
-- Helper & Atomic RPC Functions
-- ============================================================================

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- Admin approves a PromptPay slip order and atomically upgrades user's plan & quota
create or replace function public.approve_slip_order(p_order_id uuid, p_admin_note text default '')
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_order public.slip_orders%rowtype;
  v_pkg public.packages%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Permission denied: admin only';
  end if;

  select * into v_order from public.slip_orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if v_order.status <> 'pending' then
    raise exception 'Order already processed (status: %)', v_order.status;
  end if;

  select * into v_pkg from public.packages where slug = v_order.package_slug;

  update public.slip_orders
  set status = 'approved',
      admin_note = coalesce(p_admin_note, ''),
      reviewed_by = auth.uid(),
      reviewed_at = now()
  where id = p_order_id;

  update public.profiles
  set package_slug = v_pkg.slug,
      quota_limit = v_pkg.quota_limit,
      quota_used = 0,
      plan_expires_at = now() + interval '30 days'
  where id = v_order.user_id;
end;
$$;

-- Admin rejects a PromptPay slip order
create or replace function public.reject_slip_order(p_order_id uuid, p_admin_note text default '')
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Permission denied: admin only';
  end if;

  update public.slip_orders
  set status = 'rejected',
      admin_note = coalesce(p_admin_note, ''),
      reviewed_by = auth.uid(),
      reviewed_at = now()
  where id = p_order_id and status = 'pending';
end;
$$;

-- Admin directly grants/changes a user's package without requiring a slip order
create or replace function public.admin_grant_package(
  p_user_id uuid,
  p_package_slug text,
  p_days integer default 30,
  p_reset_usage boolean default true
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_pkg public.packages%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Permission denied: admin only';
  end if;

  select * into v_pkg from public.packages where slug = p_package_slug;
  if not found then
    raise exception 'Package not found: %', p_package_slug;
  end if;

  update public.profiles
  set package_slug = v_pkg.slug,
      quota_limit = v_pkg.quota_limit,
      quota_used = case when p_reset_usage then 0 else quota_used end,
      plan_expires_at = case
        when v_pkg.slug = 'free' then null
        else now() + make_interval(days => greatest(1, p_days))
      end
  where id = p_user_id;
end;
$$;

-- Service-role atomic quota increment called by FastAPI backend
create or replace function public.increment_quota(p_user_id uuid, p_amount integer default 1)
returns integer
language plpgsql
security definer set search_path = public
as $$
declare
  v_new_used integer;
begin
  update public.profiles
  set quota_used = quota_used + greatest(1, p_amount)
  where id = p_user_id
  returning quota_used into v_new_used;
  return coalesce(v_new_used, 0);
end;
$$;

-- ============================================================================
-- Row Level Security (RLS)
-- ============================================================================
alter table public.packages enable row level security;
alter table public.profiles enable row level security;
alter table public.api_keys enable row level security;
alter table public.slip_orders enable row level security;
alter table public.usage_logs enable row level security;
alter table public.detection_history enable row level security;

-- Packages: readable by everyone
drop policy if exists "packages_public_read" on public.packages;
create policy "packages_public_read" on public.packages for select using (true);

-- Profiles: users read own profile; admins read all
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin" on public.profiles
  for select using (auth.uid() = id or public.is_admin());

-- API keys: users manage their own keys
drop policy if exists "api_keys_own_all" on public.api_keys;
create policy "api_keys_own_all" on public.api_keys
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Slip orders: users read & create their own; admins read all
drop policy if exists "slip_orders_select_own_or_admin" on public.slip_orders;
create policy "slip_orders_select_own_or_admin" on public.slip_orders
  for select using (auth.uid() = user_id or public.is_admin());

drop policy if exists "slip_orders_insert_own" on public.slip_orders;
create policy "slip_orders_insert_own" on public.slip_orders
  for insert with check (auth.uid() = user_id);

-- Usage logs: users read their own; admins read all
drop policy if exists "usage_logs_select_own_or_admin" on public.usage_logs;
create policy "usage_logs_select_own_or_admin" on public.usage_logs
  for select using (auth.uid() = user_id or public.is_admin());

-- Detection history: users manage their own records; admins can read all
drop policy if exists "detection_history_own_all" on public.detection_history;
create policy "detection_history_own_all" on public.detection_history
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "detection_history_admin_select" on public.detection_history;
create policy "detection_history_admin_select" on public.detection_history
  for select using (public.is_admin());

-- ============================================================================
-- Storage bucket for PromptPay slips
-- ============================================================================
insert into storage.buckets (id, name, public)
values ('slips', 'slips', true)
on conflict (id) do nothing;

drop policy if exists "slips_upload_authenticated" on storage.objects;
create policy "slips_upload_authenticated" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'slips');

drop policy if exists "slips_public_read" on storage.objects;
create policy "slips_public_read" on storage.objects
  for select using (bucket_id = 'slips');

-- ============================================================================
-- TIP: After signing up your own admin account, promote yourself to admin:
--   update public.profiles set role = 'admin' where email = 'your@email.com';
-- ============================================================================
