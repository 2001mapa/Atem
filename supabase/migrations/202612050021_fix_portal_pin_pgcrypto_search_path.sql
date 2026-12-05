-- Supabase instala pgcrypto en el esquema `extensions`. Las funciones de PIN
-- mantienen SECURITY DEFINER y agregan únicamente ese esquema confiable al
-- search_path para resolver crypt() y gen_salt(). No modifica datos.

begin;

alter function public.redeem_customer_invitation_with_pin(text, text, text, text, text)
  set search_path = public, extensions;

alter function public.authenticate_customer_portal_pin(uuid, text, text, text)
  set search_path = public, extensions;

commit;
