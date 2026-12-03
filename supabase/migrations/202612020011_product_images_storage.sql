-- Migración 011: Bucket público de solo lectura "product-images" en Supabase Storage.
-- Lectura pública para mostrar fotografías en el catálogo privado de clientes.
-- Escritura, modificación y eliminación están bloqueadas para public, anon y authenticated:
-- todas las operaciones de escritura pasan exclusivamente por Route Handlers administrativos
-- con requireAdmin(["owner", "admin", "operator"]) y service_role en servidor.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-images',
  'product-images',
  true,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = true,
    file_size_limit = 8388608,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists product_images_public_read on storage.objects;
create policy product_images_public_read
  on storage.objects
  for select
  to public
  using (bucket_id = 'product-images');
