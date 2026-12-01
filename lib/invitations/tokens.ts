import "server-only";
import { createHash, randomBytes } from "node:crypto";

export function createInvitationToken() {
  return randomBytes(32).toString("base64url");
}

export function hashInvitationToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function invitationUrl(token: string) {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const baseUrl = configured ?? (vercelHost ? `https://${vercelHost}` : "http://localhost:3000");
  return new URL(`/invitacion/${token}`, baseUrl).toString();
}
