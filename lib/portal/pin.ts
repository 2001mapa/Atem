export const PORTAL_PIN_LENGTH = 6;

export function isValidPortalPin(value: unknown): value is string {
  return typeof value === "string" && /^\d{6}$/.test(value);
}

export function normalizePortalPhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let digits = value.replace(/\D/g, "");
  if (digits.length === 10 && digits.startsWith("3")) digits = `57${digits}`;
  return /^\d{10,15}$/.test(digits) ? digits : null;
}
