import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedJsonRequest, isJsonContentType } from "./request-security.ts";

test("accepts application/json", () => {
  assert.equal(isJsonContentType("application/json"), true);
});

test("accepts application/json with charset parameter", () => {
  assert.equal(isJsonContentType("application/json; charset=utf-8"), true);
  assert.equal(isJsonContentType("application/json; charset=UTF-8"), true);
});

test("accepts reasonable case variations of application/json", () => {
  assert.equal(isJsonContentType("Application/JSON"), true);
  assert.equal(isJsonContentType("APPLICATION/JSON; Charset=utf-8"), true);
});

test("rejects text/plain", () => {
  assert.equal(isJsonContentType("text/plain"), false);
  assert.equal(isJsonContentType("text/plain; charset=utf-8"), false);
});

test("rejects missing or empty Content-Type", () => {
  assert.equal(isJsonContentType(null), false);
  assert.equal(isJsonContentType(undefined), false);
  assert.equal(isJsonContentType(""), false);
  assert.equal(isJsonContentType("   "), false);
});

test("rejects multipart/form-data and application/x-www-form-urlencoded", () => {
  assert.equal(isJsonContentType("multipart/form-data; boundary=----abc"), false);
  assert.equal(isJsonContentType("application/x-www-form-urlencoded"), false);
});

test("submit endpoint allows empty body without Content-Type", () => {
  assert.equal(isAllowedJsonRequest(null, { allowEmptyBody: true, hasBody: false }), true);
  assert.equal(isAllowedJsonRequest("text/plain", { allowEmptyBody: true, hasBody: false }), true);
});

test("submit endpoint rejects non-JSON Content-Type when body is present", () => {
  assert.equal(isAllowedJsonRequest(null, { allowEmptyBody: true, hasBody: true }), false);
  assert.equal(isAllowedJsonRequest("text/plain", { allowEmptyBody: true, hasBody: true }), false);
  assert.equal(
    isAllowedJsonRequest("application/json; charset=utf-8", { allowEmptyBody: true, hasBody: true }),
    true
  );
});
