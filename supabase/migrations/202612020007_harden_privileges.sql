-- Migración 007: Endurecimiento idempotente de privilegios en el esquema public.
-- Resultado obligatorio tras ejecutarla:
-- - PUBLIC: cero privilegios sobre tablas y secuencias en public.
-- - anon: cero privilegios sobre tablas y secuencias en public.
-- - authenticated: únicamente SELECT sobre public.profiles (requerido por requireAdmin()).
-- - service_role: conserva todos los privilegios necesarios sobre tablas y secuencias en public.
-- - No altera postgres, authenticator, supabase_auth_admin, supabase_storage_admin ni otros roles internos.

revoke all privileges on all tables in schema public from public, anon, authenticated;
revoke all privileges on all sequences in schema public from public, anon, authenticated;

-- Evita que tablas o secuencias futuras hereden privilegios innecesarios para PUBLIC, anon o authenticated.
alter default privileges for role postgres in schema public
  revoke all on tables from public, anon, authenticated;

alter default privileges for role postgres in schema public
  revoke all on sequences from public, anon, authenticated;

grant usage on schema public to authenticated, service_role;
grant select on table public.profiles to authenticated;

grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;

alter default privileges for role postgres in schema public
  grant all on tables to service_role;

alter default privileges for role postgres in schema public
  grant all on sequences to service_role;

-- Fija search_path en la función de trigger para cumplir con el Security Advisor de Supabase.
alter function public.set_updated_at() set search_path = public;
