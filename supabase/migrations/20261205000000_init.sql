-- Miayu 本番版の初期テーブル
-- 方針：画面のデータ（募集・投稿・予約・お客さん）は1人1つのJSONで保存し、
-- SNSのトークンや自動投稿の予約など、サーバーが扱うものだけを別テーブルにする。

-- 1. 画面のデータ（本人だけが読み書きできる）
create table if not exists public.app_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.app_state enable row level security;
create policy "app_state own select" on public.app_state for select using (auth.uid() = user_id);
create policy "app_state own insert" on public.app_state for insert with check (auth.uid() = user_id);
create policy "app_state own update" on public.app_state for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 2. SNSの連携情報（トークンはサーバーだけが読む。画面からは読めない）
create table if not exists public.sns_accounts (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('threads')),
  ext_user_id text not null,
  username text,
  access_token text not null,
  token_expires_at timestamptz,
  token_refreshed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (user_id, provider)
);
alter table public.sns_accounts enable row level security;
-- ポリシーを作らない＝ログインユーザーからは一切読めない（service role だけが使う）

-- 3. 連携の途中で使う一時的な値（CSRF対策）
create table if not exists public.oauth_states (
  state text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  created_at timestamptz not null default now()
);
alter table public.oauth_states enable row level security;

-- 4. 自動投稿の予約（本人は自分の行を作成・確認・取り消しできる。投稿の実行はサーバー）
create table if not exists public.post_queue (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('threads')),
  text text not null default '',
  topic text,
  image_urls text[] not null default '{}',
  scheduled_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled','publishing','published','failed','canceled')),
  attempts int not null default 0,
  result_id text,
  permalink text,
  error text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists post_queue_due on public.post_queue (status, scheduled_at);
alter table public.post_queue enable row level security;
create policy "queue own select" on public.post_queue for select using (auth.uid() = user_id);
create policy "queue own insert" on public.post_queue for insert with check (auth.uid() = user_id and status = 'scheduled');
-- 本人が変えられるのは「まだ投稿していない予約」だけ
create policy "queue own update" on public.post_queue for update
  using (auth.uid() = user_id and status in ('scheduled','failed','canceled'))
  with check (auth.uid() = user_id and status in ('scheduled','canceled'));
create policy "queue own delete" on public.post_queue for delete using (auth.uid() = user_id and status <> 'publishing');

-- 5. AI（Muse）のAPIキー（サーバーだけが読む）
create table if not exists public.user_secrets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  muse_api_key text,
  muse_model text,
  updated_at timestamptz not null default now()
);
alter table public.user_secrets enable row level security;

-- 6. 写真の置き場所（Threadsは公開URLの画像しか投稿できないため public バケット）
insert into storage.buckets (id, name, public)
values ('media', 'media', true)
on conflict (id) do nothing;
create policy "media own upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "media own delete" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
