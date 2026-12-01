# ATEM — Demo comercial

Demo interactiva de catálogo dual, métricas de negocio y cuentas por pagar para ATEM Oro Laminado.

## Ejecutar

```bash
npm install
npm run dev
```

Abre `http://localhost:3000`.

## Recorrido sugerido

1. En **Catálogo**, cambia entre Detal y Mayorista, abre una ficha de producto, prueba las escalas del Balín Liso y completa un carrito.
2. En **Inteligencia**, muestra la tendencia de ventas, rentabilidad por canal, ganancia libre y capital inmovilizado.
3. En **Proveedores**, revisa cupo y movimientos, registra un abono de $500.000 y observa la actualización inmediata del saldo.

La interfaz entregada usa datos simulados mientras se conecta la primera versión funcional. El modelo PostgreSQL y la migración inicial viven en `supabase/`; las decisiones de dominio están documentadas en `docs/architecture.md`.

## Base de datos

La aplicación está preparada para Supabase (PostgreSQL, Auth y Storage).

1. Copia `.env.example` a `.env.local` y completa las credenciales.
2. Ejecuta `supabase/migrations/202612020001_initial_schema.sql` en un proyecto nuevo.
3. Ejecuta `supabase/seed.sql` para cargar ATEM, cuentas, categorías y productos de demostración.

No expongas `SUPABASE_SERVICE_ROLE_KEY` en componentes cliente ni la configures con el prefijo `NEXT_PUBLIC_`.

## Diseño

La interfaz fue auditada y refinada con la metodología **unslop**, creada por Damir Sokolovsky ([@heydamir](https://x.com/heydamir)) y distribuida bajo licencia CC BY 4.0: https://github.com/heydamir/unslop

Las fotografías de producto fueron generadas con OpenAI ImageGen para esta demo.
