import test from "node:test";
import assert from "node:assert/strict";
import {
  isPlainObject,
  parseOptionalEmail,
  parseOptionalString,
  parseRequiredString,
  parseUuid,
} from "./validation.ts";

test("isPlainObject accepts plain objects and rejects arrays, null, and primitives", () => {
  assert.equal(isPlainObject({ token: "abc" }), true);
  assert.equal(isPlainObject({}), true);
  assert.equal(isPlainObject(null), false);
  assert.equal(isPlainObject([]), false);
  assert.equal(isPlainObject("string"), false);
  assert.equal(isPlainObject(123), false);
  assert.equal(isPlainObject(true), false);
});

test("parseRequiredString rejects non-strings (numbers, objects, arrays) without throwing", () => {
  assert.deepEqual(parseRequiredString(123, { min: 2, max: 120 }), { ok: false, reason: "type" });
  assert.deepEqual(parseRequiredString({ a: 1 }, { min: 2, max: 120 }), { ok: false, reason: "type" });
  assert.deepEqual(parseRequiredString(["abc"], { min: 2, max: 120 }), { ok: false, reason: "type" });
  assert.deepEqual(parseRequiredString(null, { min: 2, max: 120 }), { ok: false, reason: "type" });
  assert.deepEqual(parseRequiredString(undefined, { min: 2, max: 120 }), { ok: false, reason: "type" });
});

test("parseRequiredString trims and enforces min/max lengths", () => {
  assert.deepEqual(parseRequiredString("  ATEM Joyería  ", { min: 2, max: 120 }), {
    ok: true,
    value: "ATEM Joyería",
  });
  assert.deepEqual(parseRequiredString("a", { min: 2, max: 120 }), {
    ok: false,
    reason: "length",
  });
  assert.deepEqual(parseRequiredString("a".repeat(121), { min: 2, max: 120 }), {
    ok: false,
    reason: "length",
  });
});

test("parseOptionalString allows undefined/null/empty and rejects non-strings or oversized values", () => {
  assert.deepEqual(parseOptionalString(undefined, { max: 30 }), { ok: true, value: null });
  assert.deepEqual(parseOptionalString(null, { max: 30 }), { ok: true, value: null });
  assert.deepEqual(parseOptionalString("   ", { max: 30 }), { ok: true, value: null });
  assert.deepEqual(parseOptionalString(" 3001234567 ", { max: 30 }), {
    ok: true,
    value: "3001234567",
  });
  assert.deepEqual(parseOptionalString(3001234567, { max: 30 }), { ok: false, reason: "type" });
  assert.deepEqual(parseOptionalString("1".repeat(31), { max: 30 }), {
    ok: false,
    reason: "length",
  });
});

test("parseOptionalEmail normalizes valid emails and rejects non-strings or malformed addresses", () => {
  assert.deepEqual(parseOptionalEmail("  Cliente@ATEM.co  "), {
    ok: true,
    value: "cliente@atem.co",
  });
  assert.deepEqual(parseOptionalEmail(""), { ok: true, value: null });
  assert.deepEqual(parseOptionalEmail(456), { ok: false, reason: "type" });
  assert.deepEqual(parseOptionalEmail("no-es-correo"), { ok: false, reason: "format" });
});

test("parseUuid validates UUID strings and rejects non-strings or malformed values", () => {
  assert.equal(
    parseUuid("00000000-0000-4000-8000-000000000001"),
    "00000000-0000-4000-8000-000000000001"
  );
  assert.equal(parseUuid(12345), null);
  assert.equal(parseUuid("not-a-uuid"), null);
  assert.equal(parseUuid(null), null);
});
