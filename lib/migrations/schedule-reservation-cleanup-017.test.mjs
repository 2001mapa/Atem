import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const MIGRATIONS_DIR = path.join(process.cwd(), "supabase", "migrations");
const SQL_PATH = path.join(
  MIGRATIONS_DIR,
  "202612030017_schedule_reservation_cleanup.sql"
);

function readExecutableSql(sql) {
  return sql.replace(/--.*$/gm, "");
}

test("1. Migration 017 exists and enables pg_cron idempotently in extensions schema", () => {
  assert.equal(fs.existsSync(SQL_PATH), true, "Migration 017 file must exist");
  const raw = fs.readFileSync(SQL_PATH, "utf8");
  const execSql = readExecutableSql(raw);

  assert.match(
    execSql,
    /create\s+extension\s+if\s+not\s+exists\s+pg_cron\s+with\s+schema\s+extensions\s*;/i
  );
});

test("2. Migration 017 schedules stable job name every 15 minutes calling release_expired_inventory_reservations(null)", () => {
  const execSql = readExecutableSql(fs.readFileSync(SQL_PATH, "utf8"));

  assert.ok(
    execSql.includes("'atem-release-expired-reservations'"),
    "Must use stable job name atem-release-expired-reservations"
  );
  assert.ok(
    execSql.includes("'*/15 * * * *'"),
    "Must schedule job every 15 minutes (*/15 * * * *)"
  );
  assert.match(
    execSql,
    /perform\s+cron\.schedule\s*\(\s*'atem-release-expired-reservations'\s*,\s*'(\*\/15 \* \* \* \*)'\s*,\s*\$cron\$select\s+public\.release_expired_inventory_reservations\(null\);\$cron\$\s*\)\s*;/i
  );
});

test("3. Migration 017 unschedules only prior jobs with the same stable name (idempotent, no duplicates)", () => {
  const execSql = readExecutableSql(fs.readFileSync(SQL_PATH, "utf8"));

  assert.match(
    execSql,
    /from\s+cron\.job\s+where\s+jobname\s*=\s*'atem-release-expired-reservations'/i,
    "Must filter cron.job strictly by jobname = 'atem-release-expired-reservations'"
  );
  assert.match(
    execSql,
    /perform\s+cron\.unschedule\s*\(\s*v_job\.jobid\s*\)\s*;/i,
    "Must unschedule matched prior jobs by jobid"
  );

  // Must not unschedule all jobs unconditionally
  assert.equal(
    /delete\s+from\s+cron\.job/i.test(execSql),
    false,
    "Must not DELETE directly from cron.job"
  );
  assert.equal(
    /cron\.unschedule\s*\(\s*jobid\s*\)\s+from\s+cron\.job\s*;/i.test(execSql),
    false,
    "Must not unschedule all cron jobs without WHERE jobname filter"
  );
});

test("4. Migration 017 contains no DELETE/TRUNCATE/DROP on commercial tables and no secrets or HTTP calls", () => {
  const execSql = readExecutableSql(fs.readFileSync(SQL_PATH, "utf8"));

  assert.equal(/\bdelete\s+from\b/i.test(execSql), false, "Must not contain DELETE");
  assert.equal(/\btruncate\b/i.test(execSql), false, "Must not contain TRUNCATE");
  assert.equal(/\bdrop\b/i.test(execSql), false, "Must not contain DROP");

  // No secrets, tokens, URLs, or HTTP calls in executable SQL
  assert.equal(/CRON_SECRET/i.test(execSql), false, "Must not reference CRON_SECRET");
  assert.equal(/https?:\/\//i.test(execSql), false, "Must not contain URLs");
  assert.equal(/Bearer\s+/i.test(execSql), false, "Must not contain Bearer tokens");
  assert.equal(/eyJ[A-Za-z0-9_-]{10,}/.test(execSql), false, "Must not contain JWTs");
  assert.equal(/net\.http_/i.test(execSql), false, "Must not make HTTP calls from pg_cron");
});

test("5. Migration 017 does NOT execute release_expired_inventory_reservations outside the cron.schedule command string", () => {
  const execSql = readExecutableSql(fs.readFileSync(SQL_PATH, "utf8"));

  // Remove the $cron$...$cron$ command literal passed to cron.schedule
  const outsideCronCommand = execSql.replace(/\$cron\$[\s\S]*?\$cron\$/g, "");

  assert.equal(
    /release_expired_inventory_reservations/i.test(outsideCronCommand),
    false,
    "Function must only appear inside the $cron$...$cron$ command literal, never executed directly during migration"
  );
});

test("6. Migrations 001-016 remain intact and unmodified in git", () => {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  assert.ok(files.length >= 17, `Expected at least 17 migrations, found ${files.length}`);
  assert.ok(
    files.includes("202612030017_schedule_reservation_cleanup.sql"),
    "Migration 017 must be present in supabase/migrations"
  );

  // Verify git reports zero modifications to tracked migrations 001-016
  const gitDiff = execFileSync(
    "git",
    ["diff", "--name-only", "--", "supabase/migrations"],
    { encoding: "utf8" }
  ).trim();

  assert.equal(
    gitDiff,
    "",
    `Earlier migrations must not be modified; found git diff on: ${gitDiff}`
  );
});
