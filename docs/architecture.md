# Arquitectura funcional de ATEM

## Decisión de infraestructura

La primera versión funcional usará **Supabase**:

- PostgreSQL como fuente de verdad.
- Supabase Auth para administradores y, cuando sea necesario, clientes.
- Row Level Security para separar los datos de cada tienda.
- Storage para fotografías de productos.
- Next.js en Vercel como aplicación y capa de servidor.

La estructura incluye `organization_id` desde el comienzo para permitir que ATEM se replique a otras tiendas sin mezclar información.

## Reglas que no se deben romper

1. El canal de un cliente (`retail` o `wholesale`) lo define ATEM, no el navegador del cliente.
2. Los enlaces de invitación almacenan solamente el hash del token. El token original existe únicamente en el enlace enviado.
3. El servidor resuelve la invitación y crea una sesión de portal con el canal fijado. El catálogo nunca confía en un parámetro `?role=` enviado por el cliente.
4. Los pedidos guardan copias históricas del nombre, SKU, precio y costo. Cambiar un producto mañana no modifica la utilidad de una venta anterior.
5. Un pedido pendiente puede reservar existencias; solo una confirmación convierte la reserva en salida real.
6. Cancelar o vencer un pedido libera la reserva.
7. Caja y utilidad son métricas diferentes:
   - **Caja disponible**: saldo real de efectivo y cuentas de dinero.
   - **Utilidad neta**: ventas netas menos costo de mercancía y gastos operativos.
   - **Cartera**: ventas confirmadas todavía no cobradas.
   - **Capital en inventario**: costo de las unidades disponibles.
8. Todo ingreso, egreso, transferencia o ajuste debe dejar un movimiento financiero trazable.
9. No se borran movimientos financieros ni de inventario confirmados; se corrigen mediante reversos.

## Separación de accesos

ATEM separa estrictamente tres planos de acceso con mecanismos de sesión independientes:

1. **Público (sin sesión)**
   - `/` — página institucional de marca ATEM Oro Laminado (sin productos, precios, métricas ni módulos administrativos).
   - `/invitacion/[token]` — activación de invitaciones privadas enviadas por ATEM.
2. **Cliente privado (cookie de portal `atem_portal_session`)**
   - `/catalogo` — catálogo privado y carrito con reserva temporal de inventario.
   - Autenticado exclusivamente mediante cookie `httpOnly` respaldada por `customer_portal_sessions` (HMAC-SHA256) y `getPortalSession()`.
   - Nunca usa Supabase Auth administrativo ni permite cambiar de canal (`retail` / `wholesale`).
   - Sin sesión válida redirige a `/`.
3. **Administración protegida (Supabase Auth + tabla `profiles`)**
   - `/admin/login` — acceso administrativo (sin registro público).
   - `/admin` → redirige a `/admin/inteligencia`.
   - `/admin/inteligencia`, `/admin/clientes`, `/admin/inventario`, `/admin/proveedores`.
   - Protegido en doble capa: `middleware.ts` (matcher limitado a `/admin/:path*` y `/api/admin/:path*` con `getUser()`) y `app/admin/(panel)/layout.tsx` (`force-dynamic` + `requireAdmin()`).
   - Todas las rutas `/admin/*` publican `robots: noindex, nofollow`.

Una sesión de cliente (`/catalogo`) nunca concede acceso administrativo, y una sesión administrativa (`/admin/*`) nunca concede acceso automático al catálogo privado del cliente.

## Flujo de invitación

1. El administrador crea una invitación y elige `retail` o `wholesale`.
2. El backend genera un token aleatorio, guarda su HMAC-SHA256 (con `INVITATION_TOKEN_SECRET`) y devuelve el enlace una sola vez.
3. Al abrirlo, el backend valida estado, vencimiento y cantidad de usos.
4. Se crea o vincula el cliente y se genera una sesión de portal.
5. La sesión conserva el canal autorizado. La interfaz no presenta un selector de rol.
6. Revocar una invitación mediante `revoke_customer_invitation` invalida nuevos usos y corta atómicamente todas las sesiones activas asociadas.

## Aprovisionamiento inicial y rotación de secretos

### Aprovisionamiento del propietario (`bootstrap_owner`)

Dado que el UUID de la organización de demostración aparece en `supabase/seed.sql`, `bootstrap_owner(p_organization_id, p_user_id)` está restringida exclusivamente a `service_role` (revocada para `public`, `anon` y `authenticated`).

Procedimiento para asignar el primer `owner`:

1. Crear el usuario administrador en Supabase Auth y copiar su `id` (UUID).
2. Ejecutar las migraciones `202612020001_initial_schema.sql` y `202612020002_invitation_rpcs.sql`.
3. Desde el SQL Editor de Supabase o un script de servidor autenticado con `service_role`, ejecutar:

```sql
select * from public.bootstrap_owner(
  '<ORGANIZATION_UUID>'::uuid,
  '<AUTH_USER_UUID>'::uuid
);
```

La función valida que el usuario exista en `auth.users`, bloquea la organización con `FOR UPDATE`, verifica que la organización no tenga perfiles previos ni el usuario tenga ya un perfil, e inserta el rol `owner` fijo (nunca parametrizable).

### Rotación de `INVITATION_TOKEN_SECRET`

`INVITATION_TOKEN_SECRET` se utiliza como clave HMAC-SHA256 para calcular los hashes almacenados de invitaciones y sesiones de portal.

**Advertencia operativa:** cambiar `INVITATION_TOKEN_SECRET` invalida de inmediato:

- Todas las invitaciones pendientes (`customer_invitations`).
- Todas las sesiones activas del portal (`customer_portal_sessions`).

Antes de rotar este secreto en producción, planifica el reenvío de invitaciones activas a los clientes.

## Flujo de pedido

```text
borrador (draft)
  -> pendiente de confirmación (pending_confirmation)
  -> confirmado (confirmed)
  -> preparando (preparing)
  -> listo/entregado (ready / delivered)

pendiente de confirmación -> cancelado o vencido (cancelled / expired)
```

### Reservas de inventario y ciclo de vida del carrito privado

1. **Carrito `draft` por sesión**: cada sesión activa de `customer_portal_sessions` mantiene como máximo un pedido `draft` (garantizado por índice único parcial `orders_one_draft_per_portal_session_uidx`).
2. **Reserva vs. descuento de inventario**:
   - **Reservar (`reserved`)**: al agregar o modificar cantidades en `/catalogo`, `upsert_cart_item` bloquea `inventory_balances` con `FOR UPDATE`, valida `disponible = (on_hand - reserved) + reserva_actual_del_pedido` e incrementa únicamente `reserved` por la diferencia. Esto evita que dos clientes compren simultáneamente las mismas unidades sin modificar todavía las existencias físicas (`on_hand`).
   - **Descontar (`on_hand`)**: `on_hand` **no** se descuenta al crear el carrito ni al enviarlo. En una fase posterior, la operación administrativa de confirmación de venta (`confirm_order`) convertirá las reservas activas a `converted`, descontará `on_hand` y `reserved`, y registrará la salida en `inventory_movements`.
3. **Política de vencimiento (20 min → 24 h)**:
   - Mientras el pedido está en `draft`, las reservas tienen una vigencia de **20 minutos** (renovada en cada actualización del carrito).
   - Al enviar el pedido (`submit_portal_order`), el servidor revalida stock, reservas activas y precios por canal, cambia `orders.status` de `draft` a `pending_confirmation`, extiende las reservas activas a **24 horas** mientras ATEM confirma el pedido y registra el evento en `audit_log`.
   - `release_expired_inventory_reservations` es idempotente y libera automáticamente cualquier reserva vencida (`status = 'expired'`, restando de `reserved` con piso `0`, limpiando ítems vencidos de borradores y expirando pedidos `pending_confirmation` sin reservas activas).
4. **Aplicación manual de la migración 005**:
   - Ejecutar `supabase/migrations/202612020005_orders_and_reservations.sql` manualmente en el SQL Editor de Supabase (o mediante `supabase db push` / CLI cuando se apruebe) después de las migraciones `001`–`004`.

- El catálogo web y el administrador pueden crear pedidos.
- Los pedidos creados desde WhatsApp usan `source = 'whatsapp'`.
- Los pagos pueden ser parciales y dirigirse a efectivo, Nequi, Bancolombia, Bold u otra cuenta.
- El saldo pendiente se deriva de `total - pagos aplicados`.

## Modelo financiero

El sistema no pretende reemplazar contabilidad legal ni DIAN. Sí debe explicar cada cifra del negocio.

### Métricas derivadas

- Ventas netas: pedidos confirmados menos descuentos, devoluciones y reversos.
- Costo de mercancía vendida: suma de `unit_cost_snapshot * quantity`.
- Utilidad bruta: ventas netas menos costo de mercancía vendida.
- Gastos operativos: egresos clasificados como operativos.
- Utilidad neta: utilidad bruta menos gastos operativos.
- Caja disponible: suma de saldos de cuentas activas.
- Cartera: total confirmado menos pagos aplicados.
- Cuentas por pagar: compras a crédito menos abonos a proveedores.
- Capital en inventario: existencia disponible multiplicada por costo promedio.

Nunca se presentará “dinero libre” sin mostrar el desglose que lo produce.

## Orden de implementación

1. Crear proyecto de Supabase y ejecutar la migración inicial.
2. Configurar variables de entorno y cliente de servidor.
3. Implementar autenticación administrativa.
4. Construir clientes e invitaciones.
5. Resolver enlaces de invitación y catálogo por canal.
6. Implementar pedidos, reservas y confirmación.
7. Conectar inventario.
8. Registrar pagos, gastos, cuentas y conciliaciones.
9. Conectar métricas reales.
10. Añadir proveedores, costeo de pulseras y cotizador.

## Permisos de API

Después del esquema y las funciones RPC se debe ejecutar `202612020003_api_grants.sql` y la migración de endurecimiento `202612020007_harden_privileges.sql`.
La migración concede acceso completo únicamente a `service_role`, que permanece en el
backend, y limita al rol `authenticated` a consultar `profiles` para resolver su rol y
organización. No se conceden permisos directos de tablas a `PUBLIC` ni a `anon`.

## Protección CSRF y validación de `Origin`

- Las cookies de sesión actuales (`atem_portal_session` y las cookies SSR de Supabase) utilizan `SameSite=Lax`, lo que impide su envío automático en solicitudes `POST` cross-site en navegadores modernos.
- Los endpoints JSON mutables exigen además `Content-Type: application/json` (respondiendo HTTP `415` ante `text/plain`, `multipart/form-data`, `application/x-www-form-urlencoded` o cabecera ausente; `POST /api/portal/cart/submit` permite body vacío y exige JSON si incluye payload).
- La validación explícita de la cabecera `Origin` queda pendiente hasta definir la lista definitiva de dominios de producción y preview (Vercel / dominio propio).
- Debe implementarse antes de habilitar cualquier integración cross-origin.
- Nunca debe confiarse ciegamente en `X-Forwarded-Host` para construir la lista de orígenes permitidos.
- Esta validación de `Origin` se registra como defensa adicional en profundidad pendiente, no como corrección de un bypass confirmado.

