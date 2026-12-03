import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const SQL_PATH = path.join(
  process.cwd(),
  "supabase",
  "migrations",
  "202612030016_reset_demo_business_data.sql"
);
const RAW_SQL = fs.readFileSync(SQL_PATH, "utf8");
const SQL_NO_COMMENTS = RAW_SQL.replace(/--.*$/gm, "");

test("1. Migration 016 contains no TRUNCATE, no DROP, and does not mutate storage.objects", () => {
  assert.equal(/\btruncate\b/i.test(SQL_NO_COMMENTS), false);
  assert.equal(/\bdrop\s+(table|function|index|type|constraint|schema|policy|trigger)\b/i.test(SQL_NO_COMMENTS), false);
  assert.equal(/storage\.objects/i.test(SQL_NO_COMMENTS), false);
});

test("2. Migration 016 validates exact audited UUID and SKU sets (not just counts)", () => {
  for (const requiredId of [
    "b468f3df-be35-4b4f-887a-f1586b6e939f",
    "ae18d84f-ea81-43e2-902e-cbcd1e1c8f9a",
    "556567ac-969f-4686-b84c-0074e73737ce",
    "54976fb7-0fe5-43c8-ae53-facd0241dd27",
    "8c5045aa-e6f7-42d0-aae6-d7685a591c12",
    "dca063a5-d34e-4c77-aafa-b9afcc746fdc",
    "e668b10f-ab97-483d-be0d-77a7a42fe221",
    "928ce5b2-cf6a-4177-9d5f-dee1763407d5",
    "74e633c9-e04a-4534-81dc-fa6954e6c30e",
    "42484ba9-6409-4970-93da-67d14251185d:ARR-0241",
    "e973972e-5118-42c0-ab56-5fcd136c4d96:BAL-0400",
    "f54d2b62-531f-46b2-8a03-9a133c6be380:CAD-0148",
    "295abdbe-f634-4935-9dc1-36428a56a1ca:TOP-0184",
    "fa35a0cc-6f1f-4193-8272-7d03e03c6516:ANI-001",
    "a67e7034-f612-499b-8684-08a23aa54245",
    "42ee444e-229b-4742-8314-b9f3412dbe01",
    "84f7c741-78e1-4c45-8f03-ba82522646ed",
    "57ffcc6b-dc32-4164-8f5e-43fe234b3192",
    "108b32ce-e54a-439b-94b8-b32787e9253c",
    "09a4b90a-ae8d-474e-84b7-0073a9c6bf7b",
    "cc99a57a-f853-4bcd-a24b-b84f75a52739",
    "9f4ae058-4792-4dc9-bff2-f9e8436f33c9",
  ]) {
    assert.ok(SQL_NO_COMMENTS.includes(requiredId), `Missing exact audited ID/SKU: ${requiredId}`);
  }
});

test("3. Migration 016 runs in a single transaction, scopes every DELETE, and deletes expenses before purchases/suppliers", () => {
  assert.ok(/\bbegin;/i.test(SQL_NO_COMMENTS));
  assert.ok(/\bcommit;/i.test(SQL_NO_COMMENTS));

  const deleteStatements = SQL_NO_COMMENTS.match(/delete\s+from[\s\S]*?;/gi) ?? [];
  assert.ok(deleteStatements.length >= 17, `Expected >= 17 DELETE statements, got ${deleteStatements.length}`);
  for (const stmt of deleteStatements) {
    assert.ok(/\bwhere\b/i.test(stmt), `Found DELETE without WHERE: ${stmt}`);
    assert.ok(
      stmt.includes("v_org_id") || stmt.includes("v_order_ids") || stmt.includes("v_product_ids"),
      `Found DELETE not scoped by org or captured IDs: ${stmt}`
    );
  }

  const idxExpenses = SQL_NO_COMMENTS.indexOf("delete from public.expenses");
  const idxPurchases = SQL_NO_COMMENTS.indexOf("delete from public.purchases");
  const idxSuppliers = SQL_NO_COMMENTS.indexOf("delete from public.suppliers");
  assert.ok(idxExpenses > 0 && idxPurchases > idxExpenses && idxSuppliers > idxExpenses);
});

test("4. Migration 016 never deletes organizations, profiles, auth.users, financial_accounts, or categories", () => {
  for (const protectedTable of [
    "public.organizations",
    "public.profiles",
    "auth.users",
    "public.financial_accounts",
    "public.categories",
  ]) {
    const forbiddenDelete = new RegExp(`delete\\s+from\\s+${protectedTable.replace(".", "\\.")}`, "i");
    assert.equal(forbiddenDelete.test(SQL_NO_COMMENTS), false, `Must not delete ${protectedTable}`);
  }
});

test("5. Migration 016 verifies postconditions directly against captured ID arrays and resets sequence safely", () => {
  assert.ok(SQL_NO_COMMENTS.includes("PRECONDITION_FAILED"));
  assert.ok(SQL_NO_COMMENTS.includes("POSTCONDITION_FAILED"));
  assert.ok(SQL_NO_COMMENTS.includes("from public.order_items where order_id = any(v_order_ids)"));
  assert.ok(SQL_NO_COMMENTS.includes("from public.product_price_tiers where product_id = any(v_product_ids)"));
  assert.ok(SQL_NO_COMMENTS.includes("from public.financial_movements where source_id = any(v_payment_ids)"));
  assert.ok(SQL_NO_COMMENTS.includes("pg_get_serial_sequence('public.orders', 'order_number')"));
  assert.ok(SQL_NO_COMMENTS.includes("if v_seq_name is null"));
  assert.ok(SQL_NO_COMMENTS.includes("setval(v_seq_name, 1, false)"));
});
