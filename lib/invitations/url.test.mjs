import test from "node:test";
import assert from "node:assert/strict";
import { buildInvitationUrl } from "./url.ts";

const SAMPLE_TOKEN = "abcdefghijklmnopqrstuvwxyz123456";

test("production without NEXT_PUBLIC_SITE_URL or VERCEL_PROJECT_PRODUCTION_URL throws SITE_URL_NOT_CONFIGURED", () => {
  assert.throws(
    () =>
      buildInvitationUrl(SAMPLE_TOKEN, {
        nodeEnv: "production",
      }),
    /SITE_URL_NOT_CONFIGURED/
  );
});

test("development without configured URL falls back to http://localhost:3000", () => {
  const url = buildInvitationUrl(SAMPLE_TOKEN, {
    nodeEnv: "development",
  });
  assert.equal(url, `http://localhost:3000/invitacion/${SAMPLE_TOKEN}`);
});

test("NEXT_PUBLIC_SITE_URL has highest priority over Vercel URL and requestOrigin", () => {
  const url = buildInvitationUrl(SAMPLE_TOKEN, {
    configuredSiteUrl: "https://atem.com.co/ignored-path",
    vercelProductionHost: "atem.vercel.app",
    requestOrigin: "https://spoofed.example.com",
    nodeEnv: "production",
  });
  assert.equal(url, `https://atem.com.co/invitacion/${SAMPLE_TOKEN}`);
});

test("VERCEL_PROJECT_PRODUCTION_URL works when NEXT_PUBLIC_SITE_URL is absent", () => {
  const url = buildInvitationUrl(SAMPLE_TOKEN, {
    vercelProductionHost: "atem-shop.vercel.app",
    requestOrigin: "https://spoofed.example.com",
    nodeEnv: "production",
  });
  assert.equal(url, `https://atem-shop.vercel.app/invitacion/${SAMPLE_TOKEN}`);
});

test("external requestOrigin cannot control production when no site URL is configured", () => {
  assert.throws(
    () =>
      buildInvitationUrl(SAMPLE_TOKEN, {
        requestOrigin: "https://evil.example.com",
        nodeEnv: "production",
      }),
    /SITE_URL_NOT_CONFIGURED/
  );
});

test("development allows requestOrigin when no configured site URL is set", () => {
  const url = buildInvitationUrl(SAMPLE_TOKEN, {
    requestOrigin: "http://localhost:3001",
    nodeEnv: "development",
  });
  assert.equal(url, `http://localhost:3001/invitacion/${SAMPLE_TOKEN}`);
});

test("protocols other than http/https are rejected", () => {
  assert.throws(
    () =>
      buildInvitationUrl(SAMPLE_TOKEN, {
        configuredSiteUrl: "javascript:alert(1)",
        requestOrigin: "ftp://example.com",
        nodeEnv: "production",
      }),
    /SITE_URL_NOT_CONFIGURED/
  );

  const devUrl = buildInvitationUrl(SAMPLE_TOKEN, {
    configuredSiteUrl: "javascript:alert(1)",
    requestOrigin: "http://localhost:3001",
    nodeEnv: "development",
  });
  assert.equal(devUrl, `http://localhost:3001/invitacion/${SAMPLE_TOKEN}`);
});
