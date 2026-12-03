# Verificación manual de seguridad SQL (Migraciones 006 y 007)

Esta guía documenta las comprobaciones manuales que debe ejecutar el propietario en el SQL Editor de Supabase **después** de aplicar:

1. `supabase/migrations/202612020006_harden_invitation_redemption.sql`
2. `supabase/migrations/202612020007_harden_privileges.sql`

> No ejecutes estas pruebas con datos productivos reales; utiliza registros de prueba en una transacción con `rollback` o clientes de prueba que luego puedas limpiar.

---

## 1. Matriz de verificación de `redeem_customer_invitation` (Migración 006)

| # | Escenario | Resultado esperado |
|---|---|---|
| 1 | Invitación con `recipient_phone` autorizado + visitante envía el **mismo teléfono** | Éxito (crea o vincula cliente autorizado y genera sesión) |
| 2 | Invitación con `recipient_phone` autorizado + visitante envía **otro teléfono** | Error `INVITATION_RECIPIENT_MISMATCH` (HTTP `403`) |
| 3 | Invitación con `recipient_email` autorizado + visitante envía el **mismo correo** | Éxito (crea o vincula cliente autorizado y genera sesión) |
| 4 | Invitación con `recipient_email` autorizado + visitante envía **otro correo** | Error `INVITATION_RECIPIENT_MISMATCH` (HTTP `403`) |
| 5 | Invitación con ambos contactos (`recipient_phone` y `recipient_email`) + visitante coincide con al menos uno | Éxito |
| 6 | Teléfono y correo enviados apuntan a **dos clientes diferentes** de la misma organización | Error `CUSTOMER_CONTACT_CONFLICT` (HTTP `409`) |
| 7 | Invitación asociada a un cliente con `active = false` | Error `CUSTOMER_INACTIVE` (HTTP `403`, nunca reactiva silenciosamente) |
| 8 | Invitación con `customer_id` inexistente en la organización | Error `INVITATION_CUSTOMER_NOT_FOUND` (HTTP `404`) |
| 9 | Cliente existente canjea invitación autorizada de **otro canal** (`retail` ↔ `wholesale`) | Revoca todas sus sesiones activas previas (`revoked_at = now()`), actualiza únicamente `customers.channel` y crea la nueva sesión |
| 10 | Invitación **sin** `recipient_phone` ni `recipient_email` + visitante envía contacto nuevo | Éxito (crea un cliente nuevo) |
| 11 | Invitación **sin** `recipient_phone` ni `recipient_email` + visitante envía contacto de un cliente existente | Error `CUSTOMER_CONTACT_CONFLICT` (HTTP `409`, no reutiliza silenciosamente el cliente) |
| 12 | Reutilizar una invitación ya canjeada (`use_count >= max_uses`) | Error `INVITATION_ALREADY_USED` (HTTP `409`) |
| 13 | Canjear una invitación vencida (`expires_at <= now()`) | Error `INVITATION_EXPIRED` (HTTP `410`) |
| 14 | Canjear una invitación revocada (`status = 'revoked'` o `revoked_at is not null`) | Error `INVITATION_REVOKED` (HTTP `410`) |

---

## 2. Verificación de privilegios en el esquema `public` (Migración 007)

### Consulta general por rol y tabla

```sql
select
  grantee,
  table_name,
  string_agg(privilege_type, ', ' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('PUBLIC', 'anon', 'authenticated')
group by grantee, table_name
order by grantee, table_name;
```

### Consulta específica sobre `public.profiles`

```sql
select
  grantee,
  privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name = 'profiles'
  and grantee in ('PUBLIC', 'anon', 'authenticated')
order by grantee, privilege_type;
```

### Resultado esperado

- **`PUBLIC`**: ninguna fila (cero privilegios sobre tablas y secuencias en `public`).
- **`anon`**: ninguna fila (cero privilegios sobre tablas y secuencias en `public`).
- **`authenticated`**: únicamente **`SELECT`** sobre **`public.profiles`** (ningún otro privilegio ni tabla).
