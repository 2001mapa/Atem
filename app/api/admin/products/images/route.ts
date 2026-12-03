import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { isJsonContentType } from "@/lib/http/request-security";
import { isPlainObject, parseUuid } from "@/lib/http/validation";
import {
  buildOrgProductImagePath,
  extractOrgProductImagePathFromUrl,
  isSafeOrgProductImagePath,
  MAX_PRODUCT_IMAGE_BYTES,
  PRODUCT_IMAGES_BUCKET,
  validateUploadedImage,
} from "@/lib/inventory/images";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function authStatus(error: string | null) {
  if (error === "SUPABASE_NOT_CONFIGURED") return 503;
  return error === "AUTH_REQUIRED" ? 401 : 403;
}

export async function POST(request: Request) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "INVALID_UPLOAD" }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "FILE_REQUIRED" }, { status: 400 });
  }
  if (file.size <= 0) {
    return NextResponse.json({ error: "EMPTY_FILE" }, { status: 400 });
  }
  if (file.size > MAX_PRODUCT_IMAGE_BYTES) {
    return NextResponse.json({ error: "FILE_TOO_LARGE" }, { status: 400 });
  }

  const rawProductId = formData.get("productId");
  const productId = typeof rawProductId === "string" && rawProductId.trim() ? parseUuid(rawProductId) : null;

  const bytes = new Uint8Array(await file.arrayBuffer());
  const validation = validateUploadedImage({
    bytes,
    declaredMime: file.type,
    size: file.size,
  });

  if (!validation.ok) {
    return NextResponse.json({ error: validation.code }, { status: 400 });
  }

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const path = buildOrgProductImagePath(identity.organizationId, randomUUID(), validation.ext);

  const { error: uploadError } = await admin.storage
    .from(PRODUCT_IMAGES_BUCKET)
    .upload(path, bytes, {
      contentType: validation.mimeType,
      upsert: false,
      cacheControl: "31536000",
    });

  if (uploadError) {
    return NextResponse.json({ error: "IMAGE_UPLOAD_FAILED" }, { status: 500 });
  }

  const { data: publicUrlData } = admin.storage
    .from(PRODUCT_IMAGES_BUCKET)
    .getPublicUrl(path);

  await admin.from("audit_log").insert({
    organization_id: identity.organizationId,
    actor_id: identity.profileId,
    action: "product.image_uploaded",
    entity_table: "products",
    entity_id: productId,
    after_data: {
      path,
      mime_type: validation.mimeType,
      size: bytes.byteLength,
    },
  });

  return NextResponse.json(
    {
      imageUrl: publicUrlData.publicUrl,
      path,
      mimeType: validation.mimeType,
      size: bytes.byteLength,
    },
    { status: 201 }
  );
}

export async function DELETE(request: Request) {
  const { identity, error } = await requireAdmin(["owner", "admin", "operator"]);
  if (!identity) return NextResponse.json({ error }, { status: authStatus(error) });

  if (!isJsonContentType(request.headers.get("content-type"))) {
    return NextResponse.json({ error: "UNSUPPORTED_MEDIA_TYPE" }, { status: 415 });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  if (!isPlainObject(rawBody)) {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  let resolvedPath: string | null = null;
  if (typeof rawBody.path === "string" && rawBody.path.trim()) {
    const candidate = rawBody.path.trim();
    if (!isSafeOrgProductImagePath(candidate, identity.organizationId)) {
      return NextResponse.json({ error: "FORBIDDEN_IMAGE_PATH" }, { status: 403 });
    }
    resolvedPath = candidate;
  } else if (typeof rawBody.previousImageUrl === "string" && rawBody.previousImageUrl.trim()) {
    resolvedPath = extractOrgProductImagePathFromUrl(
      rawBody.previousImageUrl.trim(),
      identity.organizationId
    );
    if (!resolvedPath) {
      return NextResponse.json({ error: "FORBIDDEN_IMAGE_PATH" }, { status: 403 });
    }
  } else {
    return NextResponse.json({ error: "IMAGE_PATH_REQUIRED" }, { status: 400 });
  }

  const productId =
    typeof rawBody.productId === "string" && rawBody.productId.trim()
      ? parseUuid(rawBody.productId)
      : null;
  const replaced = rawBody.replaced === true;

  let admin;
  try {
    admin = createAdminSupabaseClient();
  } catch {
    return NextResponse.json({ error: "SUPABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { error: removeError } = await admin.storage
    .from(PRODUCT_IMAGES_BUCKET)
    .remove([resolvedPath]);

  if (removeError) {
    return NextResponse.json({ error: "IMAGE_DELETE_FAILED" }, { status: 500 });
  }

  await admin.from("audit_log").insert({
    organization_id: identity.organizationId,
    actor_id: identity.profileId,
    action: replaced ? "product.image_replaced" : "product.image_deleted",
    entity_table: "products",
    entity_id: productId,
    after_data: {
      path: resolvedPath,
    },
  });

  return NextResponse.json({ ok: true, deletedPath: resolvedPath });
}
