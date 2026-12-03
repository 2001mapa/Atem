export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type StringParseResult =
  | { ok: true; value: string }
  | { ok: false; reason: "type" | "length" };

export function parseRequiredString(
  value: unknown,
  options: { min?: number; max?: number } = {}
): StringParseResult {
  if (typeof value !== "string") {
    return { ok: false, reason: "type" };
  }
  const trimmed = value.trim();
  const min = options.min ?? 1;
  const max = options.max ?? 500;
  if (trimmed.length < min || trimmed.length > max) {
    return { ok: false, reason: "length" };
  }
  return { ok: true, value: trimmed };
}

export type OptionalStringParseResult =
  | { ok: true; value: string | null }
  | { ok: false; reason: "type" | "length" };

export function parseOptionalString(
  value: unknown,
  options: { max?: number } = {}
): OptionalStringParseResult {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false, reason: "type" };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  const max = options.max ?? 500;
  if (trimmed.length > max) {
    return { ok: false, reason: "length" };
  }
  return { ok: true, value: trimmed };
}

export type OptionalEmailParseResult =
  | { ok: true; value: string | null }
  | { ok: false; reason: "type" | "format" };

export function parseOptionalEmail(
  value: unknown,
  max = 160
): OptionalEmailParseResult {
  const parsed = parseOptionalString(value, { max });
  if (!parsed.ok) {
    return { ok: false, reason: parsed.reason === "type" ? "type" : "format" };
  }
  if (parsed.value === null) {
    return { ok: true, value: null };
  }
  const lower = parsed.value.toLowerCase();
  if (!EMAIL_REGEX.test(lower)) {
    return { ok: false, reason: "format" };
  }
  return { ok: true, value: lower };
}

export function parseUuid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return UUID_REGEX.test(trimmed) ? trimmed : null;
}
