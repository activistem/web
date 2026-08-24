-- ============================================================
-- Activistem! Database Schema  (idempotent — safe to re-run)
-- Run in: Supabase Dashboard > SQL Editor > New query
-- ============================================================

-- ────────────────────────────────────────────────────────────
-- 1. TABLES
-- ────────────────────────────────────────────────────────────

-- profiles
create table if not exists profiles (
  id              uuid        primary key references auth.users on delete cascade,
  username        text        unique,
  full_name       text,
  role            text,
  location        text,
  bio             text,
  avatar_color    text        not null default '#7C5BF5',
  tags            text[]      not null default '{}',
  followers_count int         not null default 0,
  projects_count  int         not null default 0,
  created_at      timestamptz not null default now()
);

-- posts
create table if not exists posts (
  id             uuid        primary key default gen_random_uuid(),
  user_id        uuid        not null references profiles(id) on delete cascade,
  content        text        not null check (char_length(content) <= 500),
  hashtags       text[]      not null default '{}',
  likes_count    int         not null default 0,
  comments_count int         not null default 0,
  shares_count   int         not null default 0,
  post_type      text        not null default 'post' check (post_type in ('post', 'record')),
  activity_title text        check (char_length(activity_title) <= 80),
  created_at     timestamptz not null default now()
);
-- 既存DBへのカラム追加（再実行時は無視される）
alter table posts add column if not exists post_type text not null default 'post' check (post_type in ('post', 'record'));
alter table posts add column if not exists activity_title text check (char_length(activity_title) <= 80);

-- post_likes
create table if not exists post_likes (
  id      uuid primary key default gen_random_uuid(),
  post_id uuid not null references posts(id)    on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  unique(post_id, user_id)
);

-- connections (follow)
create table if not exists connections (
  id           uuid        primary key default gen_random_uuid(),
  follower_id  uuid        not null references profiles(id) on delete cascade,
  following_id uuid        not null references profiles(id) on delete cascade,
  created_at   timestamptz not null default now(),
  unique(follower_id, following_id),
  check (follower_id <> following_id)
);

-- projects
create table if not exists projects (
  id             uuid        primary key default gen_random_uuid(),
  owner_id       uuid        not null references profiles(id) on delete cascade,
  title          text        not null check (char_length(title) <= 100),
  description    text,
  category       text,
  category_color text        not null default '#7C5BF5',
  progress       int         not null default 0 check (progress between 0 and 100),
  deadline       text,
  members_count  int         not null default 1,
  created_at     timestamptz not null default now()
);

-- project_members
create table if not exists project_members (
  id         uuid        primary key default gen_random_uuid(),
  project_id uuid        not null references projects(id)  on delete cascade,
  user_id    uuid        not null references profiles(id)  on delete cascade,
  joined_at  timestamptz not null default now(),
  unique(project_id, user_id)
);

-- chat_sessions
create table if not exists chat_sessions (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references profiles(id) on delete cascade,
  title      text        not null default '新しい会話',
  created_at timestamptz not null default now()
);

-- chat_messages
create table if not exists chat_messages (
  id         uuid        primary key default gen_random_uuid(),
  session_id uuid        not null references chat_sessions(id) on delete cascade,
  user_id    uuid        not null references profiles(id) on delete cascade,
  role       text        not null check (role in ('user', 'model')),
  content    text        not null,
  created_at timestamptz not null default now()
);

-- notes
create table if not exists notes (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references profiles(id) on delete cascade,
  date       date        not null,
  content    text        not null default '',
  created_at timestamptz not null default now()
);

-- DM
create table if not exists dm_conversations (
  id              uuid        primary key default gen_random_uuid(),
  participant_a   uuid        not null references profiles(id) on delete cascade,
  participant_b   uuid        not null references profiles(id) on delete cascade,
  last_message    text,
  last_message_at timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  constraint dm_participants_ordered check (participant_a < participant_b),
  unique(participant_a, participant_b)
);

create table if not exists dm_messages (
  id              uuid        primary key default gen_random_uuid(),
  conversation_id uuid        not null references dm_conversations(id) on delete cascade,
  sender_id       uuid        not null references profiles(id) on delete cascade,
  content         text        not null,
  created_at      timestamptz not null default now(),
  read_at         timestamptz
);

create index if not exists idx_dm_conv_a    on dm_conversations(participant_a);
create index if not exists idx_dm_conv_b    on dm_conversations(participant_b);
create index if not exists idx_dm_msgs_conv on dm_messages(conversation_id, created_at);

-- グループチャット
create table if not exists group_chats (
  id              uuid        primary key default gen_random_uuid(),
  name            text        not null,
  description     text,
  created_by      uuid        not null references profiles(id) on delete cascade,
  last_message    text,
  last_message_at timestamptz not null default now(),
  created_at      timestamptz not null default now()
);

create table if not exists group_members (
  group_id   uuid not null references group_chats(id) on delete cascade,
  user_id    uuid not null references profiles(id) on delete cascade,
  joined_at  timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table if not exists group_messages (
  id         uuid        primary key default gen_random_uuid(),
  group_id   uuid        not null references group_chats(id) on delete cascade,
  sender_id  uuid        not null references profiles(id) on delete cascade,
  content    text        not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_group_members_user on group_members(user_id);
create index if not exists idx_group_messages     on group_messages(group_id, created_at);

alter table group_chats    enable row level security;
alter table group_members  enable row level security;
alter table group_messages enable row level security;

create policy "gc_select" on group_chats for select
  using (exists (select 1 from group_members m where m.group_id = id and m.user_id = auth.uid()));
create policy "gc_insert" on group_chats for insert
  with check (auth.uid() = created_by);
create policy "gc_update" on group_chats for update
  using (auth.uid() = created_by);

create policy "gm_select" on group_members for select
  using (exists (select 1 from group_members m where m.group_id = group_id and m.user_id = auth.uid()));
create policy "gm_insert" on group_members for insert
  with check (auth.uid() = user_id or exists (
    select 1 from group_chats g where g.id = group_id and g.created_by = auth.uid()
  ));
create policy "gm_delete" on group_members for delete
  using (auth.uid() = user_id);

create policy "gmsg_select" on group_messages for select
  using (exists (select 1 from group_members m where m.group_id = group_id and m.user_id = auth.uid()));
create policy "gmsg_insert" on group_messages for insert
  with check (
    auth.uid() = sender_id and
    exists (select 1 from group_members m where m.group_id = group_id and m.user_id = auth.uid())
  );

grant select, insert, update on group_chats    to authenticated;
grant select, insert, delete  on group_members  to authenticated;
grant select, insert          on group_messages to authenticated;

-- posts.image_url (後方互換) / image_urls (複数画像)
alter table posts add column if not exists image_url  text;
alter table posts add column if not exists image_urls text[] not null default '{}';

-- profiles.avatar_url / links (プロフィール画像・複数リンク)
alter table profiles add column if not exists avatar_url text;
alter table profiles add column if not exists website_url text;
alter table profiles add column if not exists links text[] not null default '{}';

-- ────────────────────────────────────────────────────────────
-- 1-b. STORAGE  (post-images / avatars bucket)
-- ────────────────────────────────────────────────────────────

insert into storage.buckets (id, name, public)
values ('post-images', 'post-images', true)
on conflict (id) do nothing;

-- Storage RLS — 既存ポリシーを一旦削除してから再作成
do $$ declare r record; begin
  for r in select policyname from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
    and policyname like 'post_images_%'
  loop
    execute format('drop policy if exists %I on storage.objects', r.policyname);
  end loop;
end $$;

create policy "post_images_select" on storage.objects
  for select using (bucket_id = 'post-images');

create policy "post_images_insert" on storage.objects
  for insert with check (
    bucket_id = 'post-images'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy "post_images_delete" on storage.objects
  for delete using (
    bucket_id = 'post-images'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- avatars バケット
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

do $$ declare r record; begin
  for r in select policyname from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
    and policyname like 'avatars_%'
  loop
    execute format('drop policy if exists %I on storage.objects', r.policyname);
  end loop;
end $$;

create policy "avatars_select" on storage.objects
  for select using (bucket_id = 'avatars');

create policy "avatars_insert" on storage.objects
  for insert with check (
    bucket_id = 'avatars'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy "avatars_update" on storage.objects
  for update using (
    bucket_id = 'avatars'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy "avatars_delete" on storage.objects
  for delete using (
    bucket_id = 'avatars'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- ────────────────────────────────────────────────────────────
-- 2. INDEXES
-- ────────────────────────────────────────────────────────────

create index if not exists idx_chat_sessions_user_id  on chat_sessions(user_id);
create index if not exists idx_chat_sessions_created  on chat_sessions(created_at desc);
create index if not exists idx_chat_messages_session  on chat_messages(session_id);
create index if not exists idx_notes_user_id         on notes(user_id);
create index if not exists idx_notes_date            on notes(date desc);
create index if not exists idx_posts_user_id        on posts(user_id);
create index if not exists idx_posts_created_at     on posts(created_at desc);
create index if not exists idx_post_likes_post_id   on post_likes(post_id);
create index if not exists idx_post_likes_user_id   on post_likes(user_id);
create index if not exists idx_connections_follower  on connections(follower_id);
create index if not exists idx_connections_following on connections(following_id);
create index if not exists idx_projects_created_at  on projects(created_at desc);
create index if not exists idx_project_members_user on project_members(user_id);

-- ────────────────────────────────────────────────────────────
-- 3. ROW-LEVEL SECURITY
-- ────────────────────────────────────────────────────────────

alter table profiles        enable row level security;
alter table posts           enable row level security;
alter table post_likes      enable row level security;
alter table connections     enable row level security;
alter table projects        enable row level security;
alter table project_members enable row level security;
alter table chat_sessions   enable row level security;
alter table chat_messages   enable row level security;
alter table notes           enable row level security;

-- Drop existing policies before recreating (idempotent)
do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies
    where schemaname = 'public'
    and tablename in ('profiles','posts','post_likes','connections','projects','project_members','chat_sessions','chat_messages','notes')
  loop
    execute format('drop policy if exists %I on %I', r.policyname, r.tablename);
  end loop;
end $$;

-- profiles
create policy "profiles_select"  on profiles for select  using (true);
create policy "profiles_insert"  on profiles for insert  with check (auth.uid() = id);
create policy "profiles_update"  on profiles for update  using (auth.uid() = id);

-- posts
create policy "posts_select"     on posts for select  using (true);
create policy "posts_insert"     on posts for insert  with check (auth.uid() = user_id);
create policy "posts_delete"     on posts for delete  using (auth.uid() = user_id);

-- post_likes
create policy "likes_select"     on post_likes for select  using (true);
create policy "likes_insert"     on post_likes for insert  with check (auth.uid() = user_id);
create policy "likes_delete"     on post_likes for delete  using (auth.uid() = user_id);

-- connections
create policy "conn_select"      on connections for select  using (true);
create policy "conn_insert"      on connections for insert  with check (auth.uid() = follower_id);
create policy "conn_delete"      on connections for delete  using (auth.uid() = follower_id);

-- projects
create policy "proj_select"      on projects for select  using (true);
create policy "proj_insert"      on projects for insert  with check (auth.uid() = owner_id);
create policy "proj_update"      on projects for update  using (auth.uid() = owner_id);
create policy "proj_delete"      on projects for delete  using (auth.uid() = owner_id);

-- project_members
create policy "pm_select"        on project_members for select  using (true);
create policy "pm_insert"        on project_members for insert  with check (auth.uid() = user_id);
create policy "pm_delete"        on project_members for delete  using (auth.uid() = user_id);

-- chat_sessions
create policy "chat_sess_select" on chat_sessions for select  using (auth.uid() = user_id);
create policy "chat_sess_insert" on chat_sessions for insert  with check (auth.uid() = user_id);
create policy "chat_sess_update" on chat_sessions for update  using (auth.uid() = user_id);
create policy "chat_sess_delete" on chat_sessions for delete  using (auth.uid() = user_id);

-- chat_messages
create policy "chat_msg_select"  on chat_messages for select  using (auth.uid() = user_id);
create policy "chat_msg_insert"  on chat_messages for insert  with check (auth.uid() = user_id);
create policy "chat_msg_delete"  on chat_messages for delete  using (auth.uid() = user_id);

-- ────────────────────────────────────────────────────────────
-- 3-b. TABLE GRANTS  (authenticated role)
-- ────────────────────────────────────────────────────────────
grant select, insert, update, delete on chat_sessions to authenticated;
grant select, insert, update, delete on chat_messages to authenticated;
grant select, insert, update, delete on notes         to authenticated;

-- notes
create policy "notes_select"     on notes for select  using (auth.uid() = user_id);
create policy "notes_insert"     on notes for insert  with check (auth.uid() = user_id);
create policy "notes_delete"     on notes for delete  using (auth.uid() = user_id);

-- dm_conversations / dm_messages
alter table dm_conversations enable row level security;
alter table dm_messages      enable row level security;

create policy "dm_conv_select" on dm_conversations for select
  using (auth.uid() = participant_a or auth.uid() = participant_b);
create policy "dm_conv_insert" on dm_conversations for insert
  with check (auth.uid() = participant_a or auth.uid() = participant_b);
create policy "dm_conv_update" on dm_conversations for update
  using (auth.uid() = participant_a or auth.uid() = participant_b);

create policy "dm_msg_select" on dm_messages for select
  using (exists (
    select 1 from dm_conversations c where c.id = conversation_id
      and (c.participant_a = auth.uid() or c.participant_b = auth.uid())
  ));
create policy "dm_msg_insert" on dm_messages for insert
  with check (
    auth.uid() = sender_id
    and exists (
      select 1 from dm_conversations c where c.id = conversation_id
        and (c.participant_a = auth.uid() or c.participant_b = auth.uid())
    )
  );

grant select, insert, update on dm_conversations to authenticated;
grant select, insert         on dm_messages      to authenticated;

-- ────────────────────────────────────────────────────────────
-- 4. TRIGGERS  (auto-maintain count columns)
-- ────────────────────────────────────────────────────────────

-- 4-a. Auto-create profile on signup
create or replace function handle_new_user()
returns trigger language plpgsql security definer as $$
begin
  insert into public.profiles (id, full_name, username, role, avatar_color)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    coalesce(new.raw_user_meta_data->>'username',  new.id::text),
    coalesce(new.raw_user_meta_data->>'role',       'メンバー'),
    coalesce(new.raw_user_meta_data->>'avatar_color', '#7C5BF5')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure handle_new_user();

-- 4-b. post_likes → posts.likes_count
create or replace function sync_likes_count()
returns trigger language plpgsql security definer as $$
begin
  if tg_op = 'INSERT' then
    update posts set likes_count = likes_count + 1 where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update posts set likes_count = greatest(likes_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_likes_count on post_likes;
create trigger trg_likes_count
  after insert or delete on post_likes
  for each row execute procedure sync_likes_count();

-- 4-c. connections → profiles.followers_count
create or replace function sync_followers_count()
returns trigger language plpgsql security definer as $$
begin
  if tg_op = 'INSERT' then
    update profiles set followers_count = followers_count + 1 where id = new.following_id;
  elsif tg_op = 'DELETE' then
    update profiles set followers_count = greatest(followers_count - 1, 0) where id = old.following_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_followers_count on connections;
create trigger trg_followers_count
  after insert or delete on connections
  for each row execute procedure sync_followers_count();

-- 4-d. project_members → projects.members_count
create or replace function sync_members_count()
returns trigger language plpgsql security definer as $$
begin
  if tg_op = 'INSERT' then
    update projects set members_count = members_count + 1 where id = new.project_id;
  elsif tg_op = 'DELETE' then
    update projects set members_count = greatest(members_count - 1, 0) where id = old.project_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_members_count on project_members;
create trigger trg_members_count
  after insert or delete on project_members
  for each row execute procedure sync_members_count();

-- ────────────────────────────────────────────────────────────
-- Done!  All tables, indexes, RLS policies, and triggers set.
-- ────────────────────────────────────────────────────────────
