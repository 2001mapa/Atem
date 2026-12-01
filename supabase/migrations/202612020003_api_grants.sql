-- Permisos explícitos para PostgREST y los clientes de servidor.
-- RLS sigue protegiendo a los usuarios authenticated; service_role la omite
-- deliberadamente y solo se utiliza dentro del backend de Next.js.

grant usage on schema public to authenticated, service_role;

-- El cliente autenticado solo necesita consultar su perfil para que
-- requireAdmin() resuelva organización y rol. El resto pasa por APIs servidoras.
grant select on table public.profiles to authenticated;

-- Las rutas de servidor usan la clave secreta para operaciones administrativas,
-- canje de invitaciones, catálogo privado y movimientos transaccionales.
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;

-- Conserva los permisos para tablas y secuencias creadas por migraciones futuras.
alter default privileges for role postgres in schema public
  grant all privileges on tables to service_role;

alter default privileges for role postgres in schema public
  grant all privileges on sequences to service_role;

