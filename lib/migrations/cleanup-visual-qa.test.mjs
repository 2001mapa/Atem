import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const SCRIPT_PATH = path.join(
  process.cwd(),
  "supabase",
  "scripts",
  "cleanup_visual_qa.sql"
);

function getExecSql() {
  assert.equal(fs.existsSync(SCRIPT_PATH), true, "cleanup_visual_qa.sql must exist");
  return fs.readFileSync(SCRIPT_PATH, "utf8").replace(/--.*$/gm, "");
}

test("1. cleanup_visual_qa.sql is an operational script (outside migrations), transactional, with no TRUNCATE/DROP/CASCADE/Storage writes", () => {
  const execSql = getExecSql();

  assert.ok(/\bbegin;/i.test(execSql), "Must start with BEGIN;");
  assert.ok(/\bcommit;/i.test(execSql), "Must end with COMMIT;");
  assert.equal(/\btruncate\b/i.test(execSql), false, "Must not use TRUNCATE");
  assert.equal(/\bdrop\b/i.test(execSql), false, "Must not use DROP");
  assert.equal(/\bcascade\b/i.test(execSql), false, "Must not use CASCADE");
  assert.equal(/storage\.objects/i.test(execSql), false, "Must not modify storage.objects");

  const migrations = fs.readdirSync(path.join(process.cwd(), "supabase", "migrations"));
  assert.equal(
    migrations.some((f) => f.includes("cleanup_visual_qa")),
    false,
    "Operational cleanup script must not be in supabase/migrations"
  );
});

test("2. Validates exact audited UUIDs for QA Visual + QA018 (4 products, 4 customers, 6 invitations, 4 sessions, 4 drafts, audit_log 21-35)", () => {
  const execSql = getExecSql();

  for (const token of [
    "00000000-0000-4000-8000-000000000001",
    // 4 QA Visual products
    "9489b4c4-ae64-4304-9ad4-d600881ec1e4:QA-VIS-ARETE",
    "899e2e9c-d7bf-474e-a112-707e37468db1:QA-VIS-BALIN",
    "26c9a97b-4cda-4bfb-a592-134a1a1b0ab1:QA-VIS-CADENA",
    "f567feeb-bf6d-4ef6-8313-9efda7fbfb72:QA-VIS-ANILLO",
    // 4 customers (2 QA Visual + 2 QA018)
    "cedafd30-5850-47c4-889e-4a546010e672:QA Visual Detal:retail",
    "1c15e181-b14d-4f43-aa51-d40b57aeddd4:QA Visual Mayorista:wholesale",
    "05a5df15-38bc-4904-be8f-f08b46d118c7:QA018 Temporal 24h:retail",
    "2bf12fa8-16c2-4175-9f45-8250a4e731ef:QA018 Sin Vencimiento:wholesale",
    // 6 invitations (2 QA Visual + 4 QA018)
    "5de5bc9a-6f3a-4b57-a476-b4f44f8c1f00",
    "1ee4da32-cc1a-4b7c-9393-2491b3519d58",
    "b59d7020-a35f-48ee-9ebf-8eea7cbadb90",
    "58aade3f-810a-491c-9af4-ddb94c19d7c1",
    "8598a47b-c6b6-4528-b966-f62523a090ff",
    "d3c584e0-d618-43a6-8c56-ef13edba755b",
    // 4 sessions (2 QA Visual + 2 QA018)
    "1b1af7ba-e180-46a5-b2bc-448ed1d56350",
    "597a76e0-e104-48d2-80f3-f736090b8913",
    "49191a0a-56e4-444e-8a1f-7c19269555bb",
    "90330636-f678-46a8-b126-63e1864ce3db",
    // 4 empty draft orders (order_number 1, 2, 3, 4)
    "6dd8da39-5bc6-48b8-af6b-1b9268ff8fa2",
    "eedaaec4-1032-4ea0-b078-929b66f66622",
    "87da7616-8619-457c-a72b-326e2accbe64",
    "a0389348-2e61-4f69-837b-8e8d2a9f7d1e",
    // 1 historical released reservation
    "b44af057-5e04-475a-8348-14862399d1fb",
    // 3 balin tiers & 4 initial inventory movements
    "5cc0dc70-ff48-4013-8888-1c1fc31cf9c2",
    "5478759a-3c69-442e-8e64-f4f8bf49d4b1",
    "d3cdc215-f2e6-4278-bf3f-a31070c64ef6",
    "4406363a-efb9-4bc5-8690-343351a013fe",
    "a196f156-efe0-4080-b0ef-b533de1d86bb",
    "bd9e263d-7808-4d97-961b-bf901ef5e858",
    "4e8dd2f4-1494-4790-91bd-fc36909d1407",
    // Exact audit_log IDs 21-35
    "21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35",
  ]) {
    assert.ok(execSql.includes(token), `Missing exact audited token: ${token}`);
  }

  // Individual validation of all 4 drafts (order_number 1, 2, 3, 4)
  for (const num of [1, 2, 3, 4]) {
    assert.ok(execSql.includes(`o.order_number = ${num}`), `Missing individual draft #${num} check`);
  }
  assert.ok(execSql.includes("o.status = 'draft'::public.order_status"));
  assert.ok(execSql.includes("o.subtotal = 0"));
  assert.ok(execSql.includes("o.shipping_total = 0"));
  assert.ok(execSql.includes("o.total = 0"));
  assert.ok(execSql.includes("not exists (select 1 from public.order_items"));
  assert.ok(execSql.includes("not exists (select 1 from public.inventory_reservations"));
  assert.ok(execSql.includes("not exists (select 1 from public.payments"));
});

test("3. Deletes in exact safe FK order (reservation before orders), never updates inventory_balances, and never touches protected config tables", () => {
  const execSql = getExecSql();

  const orderMarkers = [
    "delete from public.inventory_reservations",
    "delete from public.orders",
    "delete from public.customer_portal_sessions",
    "delete from public.customer_invitations",
    "delete from public.customers",
    "delete from public.inventory_movements",
    "delete from public.product_price_tiers",
    "delete from public.inventory_balances",
    "delete from public.products",
    "delete from public.audit_log",
  ];

  let prevIdx = -1;
  for (const marker of orderMarkers) {
    const idx = execSql.indexOf(marker);
    assert.ok(idx > prevIdx, `Expected '${marker}' after previous delete step`);
    prevIdx = idx;
  }

  const deleteStatements = execSql.match(/delete\s+from[\s\S]*?;/gi) ?? [];
  assert.equal(deleteStatements.length, 10, `Expected exactly 10 scoped DELETE statements, got ${deleteStatements.length}`);
  for (const stmt of deleteStatements) {
    assert.ok(/\bwhere\b/i.test(stmt), `Found DELETE without WHERE: ${stmt}`);
  }

  // Must validate exact historical released reservation and NEVER update inventory_balances
  assert.ok(execSql.includes("status = 'released'::public.reservation_status"));
  assert.ok(execSql.includes("and quantity = 3"));
  assert.ok(execSql.includes("released_at is not null"));
  assert.equal(/\bupdate\s+public\.inventory_balances\b/i.test(execSql), false, "Must not UPDATE inventory_balances");

  for (const protectedTable of [
    "public.organizations",
    "public.profiles",
    "auth.users",
    "public.financial_accounts",
    "public.categories",
    "cron.job",
  ]) {
    const forbidden = new RegExp(`delete\\s+from\\s+${protectedTable.replace(".", "\\.")}`, "i");
    assert.equal(forbidden.test(execSql), false, `Must never delete from ${protectedTable}`);
  }
});

test("4. Uses public.stock_movement_type, enforces strict complete audit_log count = 15 (IDs 21-35), resets sequence conditionally, and checks postconditions", () => {
  const execSql = getExecSql();

  assert.ok(execSql.includes("'adjustment_in'::public.stock_movement_type"));
  assert.equal(execSql.includes("inventory_movement_type"), false);
  assert.ok(execSql.includes("if v_count <> 15 then"));
  assert.ok(execSql.includes("coalesce(v_all_audit_ids, array[]::bigint[]) <> v_expected_audit_ids"));
  assert.ok(execSql.includes("pg_get_serial_sequence('public.orders', 'order_number')"));
  assert.ok(execSql.includes("setval(v_seq_name, 1, false)"));
  assert.ok(execSql.includes("select last_value, is_called from %s"));
  assert.equal(/\bnextval\s*\(/i.test(execSql), false);
  assert.ok(execSql.includes("jobname = 'atem-release-expired-reservations'"));
  assert.ok(execSql.includes("count(*), count(*) filter (where active = true)"));
  assert.ok(execSql.includes("if v_cron_total <> 1 or v_cron_active <> 1 then"));
  assert.ok(execSql.includes("total=%, active=%"));
  assert.ok(execSql.includes("PRECONDITION_FAILED"));
  assert.ok(execSql.includes("POSTCONDITION_FAILED"));
});
