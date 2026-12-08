-- 新しいSupabaseプロジェクトはテーブルの権限が自動で付かないため、明示的に付ける
-- サーバー（service_role）は全テーブルを操作できる
grant usage on schema public to service_role, authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;
-- ログイン中のユーザーは、行ごとのルール（RLS）の範囲で自分のデータだけ扱える
grant select, insert, update on public.app_state to authenticated;
grant select, insert, update, delete on public.post_queue to authenticated;
