import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { buildInvitationUrl } from "./url";

function tokenSecret() {
  const secret = process.env.INVITATION_TOKEN_SECRET;
  if (!secret || secret.trim().length < 16) {
    throw new Error("Falta la variable de entorno INVITATION_TOKEN_SECRET (mínimo 16 caracteres)");
  }
  return secret;
}

export function createInvitationToken() {
  return randomBytes(32).toString("base64url");
}

export function hashInvitationToken(token: string) {
  return createHmac("sha256", tokenSecret()).update(token, "utf8").digest("hex");
}

export function isValidTokenFormat(token: string) {
  return /^[A-Za-z0-9_-]{32,128}$/.test(token);
}

export function invitationUrl(token: string, requestOrigin?: string) {
  return buildInvitationUrl(token, {
    configuredSiteUrl: process.env.NEXT_PUBLIC_SITE_URL,
    vercelProductionHost: process.env.VERCEL_PROJECT_PRODUCTION_URL,
    requestOrigin,
    nodeEnv: process.env.NODE_ENV,
  });
}
