import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function POST() {
  try {
    const supabase = await createServerSupabaseClient();
    await supabase.auth.signOut();
  } catch {
    // Si Supabase no está configurado, responde limpiamente sin filtrar errores internos.
  }

  return NextResponse.json({ ok: true });
}
