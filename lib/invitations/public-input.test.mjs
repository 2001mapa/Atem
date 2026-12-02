import assert from "node:assert/strict";
import test from "node:test";
import { extractInvitationToken } from "./public-input.ts";

const VALID_32 = "a".repeat(32);
const VALID_43 = "AbCdEf0123456789_-AbCdEf0123456789_-AbCdEf0";
const VALID_128 = "z".repeat(128);
const TOO_SHORT_31 = "a".repeat(31);
const TOO_LONG_129 = "a".repeat(129);

test("accepts valid 32-char and 128-char direct tokens", () => {
  assert.deepEqual(extractInvitationToken(VALID_32), { token: VALID_32, error: null });
  assert.deepEqual(extractInvitationToken(VALID_128), { token: VALID_128, error: null });
});

test("rejects tokens shorter than 32 chars", () => {
  const res = extractInvitationToken(TOO_SHORT_31);
  assert.equal(res.token, null);
  assert.ok(res.error);
});

test("rejects tokens longer than 128 chars", () => {
  const res = extractInvitationToken(TOO_LONG_129);
  assert.equal(res.token, null);
  assert.ok(res.error);
});

test("rejects WhatsApp phone numbers with specific message", () => {
  const res = extractInvitationToken("300 456 7890");
  assert.equal(res.token, null);
  assert.match(res.error ?? "", /WhatsApp/i);
});

test("accepts valid relative /invitacion/[token] path", () => {
  assert.deepEqual(extractInvitationToken(`/invitacion/${VALID_43}`), {
    token: VALID_43,
    error: null,
  });
});

test("accepts valid full URL with exact /invitacion/[token] pathname (ignoring query/hash)", () => {
  assert.deepEqual(extractInvitationToken(`https://atem.vercel.app/invitacion/${VALID_43}`), {
    token: VALID_43,
    error: null,
  });
  assert.deepEqual(
    extractInvitationToken(`https://atem.vercel.app/invitacion/${VALID_43}?utm=wa#top`),
    { token: VALID_43, error: null }
  );
});

test("rejects path with extra slash segments", () => {
  assert.equal(extractInvitationToken(`/invitacion/${VALID_32}/extra`).token, null);
  assert.equal(
    extractInvitationToken(`https://atem.vercel.app/invitacion/${VALID_32}/extra`).token,
    null
  );
});

test("rejects backslashes in tokens or URLs", () => {
  assert.equal(extractInvitationToken(`\\invitacion\\${VALID_32}`).token, null);
  assert.equal(extractInvitationToken(`${VALID_32}\\`).token, null);
});

test("rejects URLs that are not /invitacion/[token]", () => {
  assert.equal(extractInvitationToken(`https://atem.vercel.app/admin/${VALID_32}`).token, null);
  assert.equal(extractInvitationToken(`https://atem.vercel.app/catalogo`).token, null);
  assert.equal(extractInvitationToken(`https://atem.vercel.app/invitacion/demo123`).token, null);
});
