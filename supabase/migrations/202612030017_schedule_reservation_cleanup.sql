-- ============================================================================
-- Migración 017: Programación automática de liberación de reservas en Supabase
-- ============================================================================
--
-- PROPÓSITO
-- Programa la ejecución periódica de:
--   public.release_expired_inventory_reservations(null)
-- mediante Supabase Cron (extensión pg_cron), cada 15 minutos, de forma
-- completamente autónoma en base de datos (sin depender de Vercel Cron,
-- servicios externos, URLs, claves ni CRON_SECRET).
--
-- La ruta HTTP POST /api/cron/release-reservations permanece intacta como
-- respaldo operativo manual/externo.
--
-- SEGURIDAD Y ROL DE EJECUCIÓN
-- - En Supabase, los jobs de pg_cron se ejecutan bajo el rol propietario de
--   la base de datos (`postgres`).
-- - Aunque `public.release_expired_inventory_reservations(uuid)` tiene
--   `REVOKE ALL` para `public`, `anon` y `authenticated` (y `GRANT EXECUTE`
--   únicamente para `service_role`), el rol `postgres` es propietario/superrol
--   y puede invocarla directamente sin abrir permisos a clientes.
-- - La función es `SECURITY DEFINER` con `SET search_path = public`, es
--   idempotente, usa `FOR UPDATE SKIP LOCKED`, no depende de ningún actor
--   humano ni de JWT, libera borradores vencidos, expira pedidos
--   `pending_confirmation` vencidos y PROTEGE cualquier pedido
--   `pending_confirmation` que ya tenga al menos un pago `valid`.
--
-- ZONA HORARIA
-- - `pg_cron` en Supabase evalúa el calendario en UTC (`cron.timezone = GMT`).
-- - Al usar frecuencia relativa cada 15 minutos (`*/15 * * * *`), la ejecución
--   es independiente de la zona horaria comercial y compara `expires_at <= now()`
--   en `timestamptz`.
--
-- OPERACIÓN Y MONITOREO (ejecutar manualmente en SQL Editor cuando se requiera)
--
-- 1. Verificar que el job esté activo y único:
--    SELECT jobid, jobname, schedule, command, active, username, database
--    FROM cron.job
--    WHERE jobname = 'atem-release-expired-reservations';
--
-- 2. Consultar historial reciente de ejecuciones:
--    SELECT d.runid, d.jobid, j.jobname, d.status, d.return_message,
--           d.start_time, d.end_time
--    FROM cron.job_run_details AS d
--    JOIN cron.job AS j ON j.jobid = d.jobid
--    WHERE j.jobname = 'atem-release-expired-reservations'
--    ORDER BY d.start_time DESC
--    LIMIT 20;
--
-- 3. Pausar o desprogramar únicamente este job (sin afectar otros jobs):
--    SELECT cron.unschedule(jobid)
--    FROM cron.job
--    WHERE jobname = 'atem-release-expired-reservations';
--
-- 4. Ejecución manual controlada para una prueba futura:
--    SELECT public.release_expired_inventory_reservations(null);
--
-- IMPORTANTE: Esta migración NO ejecuta la función ni modifica tablas
-- comerciales; únicamente habilita pg_cron y registra el job programado.
-- ============================================================================

create extension if not exists pg_cron with schema extensions;

do $$
declare
  v_job record;
begin
  -- Desprograma exclusivamente jobs previos con el mismo nombre estable
  -- para garantizar idempotencia y evitar duplicados si se re-ejecuta.
  for v_job in
    select jobid
    from cron.job
    where jobname = 'atem-release-expired-reservations'
  loop
    perform cron.unschedule(v_job.jobid);
  end loop;

  -- Registra exactamente un job activo cada 15 minutos.
  perform cron.schedule(
    'atem-release-expired-reservations',
    '*/15 * * * *',
    $cron$select public.release_expired_inventory_reservations(null);$cron$
  );
end;
$$;
