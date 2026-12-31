import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, symlink, rm, appendFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { advance, day, fresh, interval, issues, minute, project, report } from "../../lib/platform-health/report";
import { loadReport } from "../../lib/platform-health/state";
import { mediaProblem } from "../../lib/platform-health/evidence";
import { soleOwner, identity } from "../../lib/platform-health/owner";
import { sample, now } from "./fixture";
import { changes, classify, tail } from "./services";
import { inspect, page } from "./media";
import { deltas, postgres } from "./postgres";
import { initial, dispatch, problems } from "./alerts";
import { sendGmail } from "./gmail";
import { signal } from "./heartbeat";
import * as hostBrand from "../../lib/auth/host-brand";
import { onRequestError } from "../../instrumentation";

test("thresholds, missing data, pressure and slot selection", () => {
  const s = sample();
  assert.deepEqual(issues(s, null, false, false), []);
  s.host!.free = 8 * 2 ** 30;
  s.host!.cpu = 95;
  assert.deepEqual(issues(s, null, false, false), []);
  s.host!.free--;
  s.host!.available = 1;
  s.db!.connections = 80;
  s.db!.locks = 1;
  s.services![1].online = false;
  s.services![2].crashes = 3;
  s.substo = false;
  assert.deepEqual(issues(s, s, false, false), [
    "disk",
    "pressure",
    "memory",
    "connections",
    "blocked",
    "substo",
    "web",
    "loop",
  ]);
  s.host!.free = 0;
  s.db = null;
  s.services = null;
  assert.deepEqual(issues(s, null, true, true), [
    "critical",
    "memory",
    "postgres",
    "substo",
    "services",
    "media",
    "backups",
  ]);
});
test("stale clocks, incident boundaries, retention and full-history reader cost", async (t) => {
  const dir = await mkdtemp(tmpdir() + "/health-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.equal(await loadReport(dir), null);
  const file = dir + "/report.json";
  for (const raw of ["{", "{}", "x".repeat(1048577)]) {
    await writeFile(file, raw);
    assert.equal(await loadReport(dir), null);
  }
  assert(!fresh(now + 1, now) && !fresh(now - 11 * minute, now) && fresh(now, now));
  const first = advance(null, sample(now - day), ["disk"]);
  const second = advance(first, sample(now - interval), ["disk"]);
  const next = advance(second, sample(), []);
  assert.equal(next.events[0].start, now - day);
  assert.equal(next.events[0].end, now);
  assert.equal(advance(next, sample(now + 8 * day), []).points.length, 1);
  next.points = Array.from({ length: 2100 }, (_, i) => project(sample(now - (2100 - i) * interval)));
  const full = advance(next, sample(), []);
  assert.equal(full.points.length, 2016);
  const json = JSON.stringify(full);
  await writeFile(file, json);
  const start = performance.now();
  for (let i = 0; i < 5; i++) assert.equal((await loadReport(dir))?.points.length, 2016);
  console.log("7d bytes", json.length, "mean read + validation ms", Math.round((performance.now() - start) / 5));
  assert(!report.safeParse({ ...full, events: [{ key: "secret", start: 0, end: null, revision: null }] }).success);
  await rm(file);
  await symlink("other", file);
  await writeFile(dir + "/other", json);
  assert.equal(await loadReport(dir), null);
});
test("each app error marker omits URL, message, arguments and credentials", async () => {
  const lines: string[] = [];
  const log = console.error;
  try {
    console.error = (...args: unknown[]) => {
      lines.push(args.join(" "));
    };
    for (const host of ["estio.co", "substo.com", "private.invalid"])
      await onRequestError(
        Error("sensitive"),
        { headers: { host, authorization: "private" }, path: "/private", method: "GET" },
        { routePath: "/private", routeType: "route", routerKind: "App Router", revalidateReason: undefined },
      );
  } finally {
    console.error = log;
  }
  assert.deepEqual(lines, [
    "[health-error] estio route",
    "[health-error] substo route",
    "[health-error] other route",
  ]);
  const evidence = classify(
    lines.join("\n") +
      "\n[process] pid=1 uptimeS=31 rssMb=1890 heapMb=1760/1830 loopLagP99Ms=71\nFATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\nError: private",
  );
  assert.equal(evidence.heap, 1760);
  assert.equal(evidence.exhausted, 1);
  assert.equal(evidence.estio, 1);
  assert.equal(evidence.substo, 1);
  assert(!JSON.stringify(evidence).includes("private"));
});
test("log tail skips old events, caps a flood and reads once", async (t) => {
  const dir = await mkdtemp(tmpdir() + "/health-log-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  const p = dir + "/log";
  await writeFile(p, "old");
  const a = {},
    b = {};
  assert.equal(tail(p, {}, a).text, "");
  await appendFile(p, "x".repeat(140000));
  const part = tail(p, a, b);
  assert(part.gap);
  assert.equal(part.text.length, 131072);
  assert.equal(tail(p, b, {}).text, "");
  const old = sample().services![0];
  assert.deepEqual(changes(old, now, 0, now), { planned: true, crashes: 0 });
  assert.equal(changes(old, now, 4, now).crashes, 4);
  assert.equal(changes(old, now, 0, now - day).crashes, 1);
});
test("statement time, repeated reads, global and per-entry resets, extension denial", () => {
  const row = { id: "012345abcdef", calls: 10, ms: 1, blocks: 3, rows: 10, since: "a" };
  const a = { transactions: 10, reads: 30, epoch: "1", entries: [row] };
  const b = { ...a, transactions: 14, entries: [{ ...row, calls: 13, ms: 1501, blocks: 3000 }] };
  assert.equal(deltas(b, a).statements![0].ms, 500);
  assert.equal(deltas({ ...b, entries: [{ ...b.entries[0], ms: 3 }] }, a).statements!.length, 1);
  assert.equal(deltas({ ...a, epoch: "2" }, b).transactions, null);
  assert(deltas(a, b).reset);
  assert.deepEqual(deltas({ ...b, entries: [{ ...b.entries[0], since: "b" }] }, a).statements, []);
  const result = postgres((sql) => {
    if (sql.includes("pg_stat_statements")) {
      assert.match(sql, /pg_stat_statements\(false\)/);
      throw Error();
    }
    return { ...sample().db, ...a };
  }, null);
  assert.equal(result.db.statements, null);
});
test("bounded media pagination, missing, mismatched and independently verified samples", async () => {
  const row = {
    id: "11111111-1111-4111-8111-111111111111",
    realm: "estio" as const,
    bucket: "source",
    key: "mock/file",
    bytes: 3,
    hash: "a".repeat(64),
  };
  let downloads = 0;
  const store = {
    head: async () => 3,
    digest: async () => {
      downloads++;
      return "a".repeat(64);
    },
  };
  const first = await inspect(Array(13).fill(row), null, "source", store, store, now);
  assert.equal(downloads, 2);
  assert.equal(first.current!.estio.source.found, 12);
  assert.equal(first.cursor, row.id);
  assert(!mediaProblem(first, now));
  const second = await inspect(
    [
      { ...row, realm: "substo" },
      { ...row, bytes: 5 },
    ],
    first,
    "source",
    store,
    { ...store, head: async () => null },
    now,
  );
  assert.equal(second.cursor, null);
  assert.equal(second.last!.substo.copy.missing, 1);
  assert.equal(second.last!.estio.source.mismatch, 1);
  assert(mediaProblem(second, now));
  assert(mediaProblem(first, now + day));
  assert.throws(() => page(() => [], "' or true"));
  assert(!JSON.stringify(second).includes("mock/file"));
});
test("independent heartbeat failure and database outage, email retry, rate limit, test and recovery", async () => {
  assert.equal(problems(null, false, false, now), "estio,heartbeat,substo");
  assert.equal(problems({ at: now - day, issues: [] }, true, true, now), "heartbeat");
  assert.equal(problems({ at: now, issues: ["postgres"] }, true, true, now), "postgres");
  assert(!signal.safeParse({ at: now, issues: ["private"] }).success);
  let s = initial;
  const sent: string[] = [];
  const run = async (minutes: number, key: string, test = false, fail = false) => {
    s = await dispatch(
      s,
      key,
      now + minutes * minute,
      test,
      async () => {},
      async (kind) => {
        sent.push(kind);
        if (fail) throw Error();
      },
    );
  };
  await run(0, "postgres", false, true);
  assert(s.failed);
  await run(5, "postgres");
  await run(10, "postgres");
  await run(20, "postgres");
  await run(21, "");
  await run(32, "", true);
  await assert.rejects(run(33, "", true));
  await run(45, "disk");
  assert(s.retry);
  await run(61, "disk");
  assert.deepEqual(sent, ["incident", "incident", "recovery", "test", "incident"]);
});
test("a failed controlled test remains visible and does not send an automatic retry", async () => {
  const failed = await dispatch(
    initial,
    "",
    now,
    true,
    async () => {},
    async () => {
      throw Error();
    },
  );
  const result = await dispatch(
    failed,
    "",
    now + 20 * minute,
    false,
    async () => {},
    async () => assert.fail(),
  );
  assert.equal(result.failed, true);
  assert.equal(result.retry, null);
});
test("Google sends only to the same owner, refuses mismatched mailbox and unreviewed content", async () => {
  const g = { clientId: "mock", clientSecret: "secret", owner: "admin@example.test", refreshToken: "fixture" };
  let sends = 0,
    mailbox = g.owner;
  const mock: typeof fetch = async (url, input) => {
    if (String(url).endsWith("/token")) return Response.json({ access_token: "private" });
    if (String(url).endsWith("/profile")) return Response.json({ emailAddress: mailbox });
    const raw = Buffer.from(JSON.parse(String(input?.body)).raw, "base64url").toString();
    assert.match(raw, /To: admin@example.test/);
    assert(!/secret|fixture|private/.test(raw));
    sends++;
    return Response.json({ id: "accepted" });
  };
  await sendGmail(g, "incident", "disk", "1", mock);
  await assert.rejects(sendGmail(g, "incident", "private", "2", mock));
  mailbox = "other@example.test";
  await assert.rejects(sendGmail(g, "test", "", "3", mock));
  assert.equal(sends, 1);
  const user = { id: "id", email: g.owner, googleSyncEnabled: true };
  assert(!soleOwner([user, user]) && !soleOwner([user], "different"));
  assert.notEqual(identity(user), identity({ ...user, email: mailbox }));
});
function load(file: string, deps: Record<string, unknown>) {
  const built = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports: Record<string, any> = {};
  runInNewContext(built.outputText, {
    exports,
    require: (key: string) => {
      assert(key in deps, key);
      return deps[key];
    },
    process: { env: {} },
  });
  return exports;
}
test("real page and directly invoked action deny unauthorized realms, users and impersonation before any state read", async () => {
  for (const [realm, userId, actor, role] of [
    ["substo", "uid", null, "PLATFORM_ADMIN"],
    ["estio", null, null, "PLATFORM_ADMIN"],
    ["estio", "uid", "actor", "PLATFORM_ADMIN"],
    ["estio", "uid", null, "STANDARD"],
    ["tenant", "uid", null, "PLATFORM_ADMIN"],
  ]) {
    const access = load("lib/auth/platform-access.ts", {
      "next/headers": { headers: () => new Headers({ host: realm === "estio" ? "estio.co" : "other.example" }) },
      "@/lib/auth/host-brand": { getHostBrandConfig: () => ({}), resolveHostBrand: () => realm },
      "server-only": {},
      react: { cache: (f: unknown) => f },
      "@clerk/nextjs/server": { auth: async () => ({ userId, actor }) },
      "@/lib/auth/request-realm": { getRequestAuthRealm: async () => realm },
      "@/lib/auth/auth-realm": { isBusinessRealm: (r: string) => r !== "tenant", realmClerkIdWhere: () => ({}) },
      "@/lib/db": {
        default: { user: { findUnique: async () => ({ clerkId: userId, authRealm: realm, platformRole: role }) } },
      },
    });
    const file = "app/(main)/platform/health/page.tsx";
    const source = readFileSync(file, "utf8");
    const result = ts.transpileModule(source + "\nexport {change};", {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    });
    const exports: Record<string, any> = {};
    const deps: Record<string, unknown> = {
      "next/headers": {
        headers: async () => ({
          get: () => (realm === "tenant" ? "tenant.example" : realm === "substo" ? "substo.com" : "estio.co"),
        }),
      },
      "@/lib/auth/host-brand": hostBrand,
      "next/navigation": {
        notFound: () => {
          throw Error("denied");
        },
      },
      "@/lib/auth/platform-access": access,
    };
    runInNewContext(result.outputText, { exports, require: (name: string) => deps[name] ?? {} });
    await assert.rejects(exports.default({ searchParams: Promise.resolve({}) }), /denied/);
    await assert.rejects(exports.change(new FormData()), /denied/);
  }
});

test("phone reminders require a pinned owner, approval, no extra charge and stop after uncertain delivery", async () => {
  const { accepts, enrollment, transition } = await import("./phone");
  const user = { id: "owner", email: "owner@example.test", phone: "+12025550123", googleSyncEnabled: false };
  const source = {
    approved: true,
    identity: identity(user),
    location: "workspace",
    phone: user.phone,
    sms: { device: "device", conversation: "conversation", noAdditionalCost: true },
  };
  const config = enrollment.parse(source);
  assert(accepts(user, config));
  assert(!accepts({ ...user, phone: "+12025550124" }, config));
  assert(!accepts({ ...user, id: "other" }, config));
  assert(!enrollment.safeParse({ ...source, approved: false }).success);
  assert(!enrollment.safeParse({ ...source, sms: { ...source.sms, noAdditionalCost: false } }).success);
  let count = 0;
  let previous: Parameters<typeof transition>[0] = null;
  const run = (incident: boolean, t: number, fail = false) =>
    transition(
      previous,
      incident,
      now + t * minute,
      async (s) => {
        previous = s;
      },
      async () => {
        count++;
        if (fail) throw Error();
      },
    );
  await run(false, 0);
  await run(true, 1);
  await run(true, 32);
  await run(false, 34);
  assert.equal(count, 2);
  await assert.rejects(run(true, 70, true));
  await run(true, 140);
  assert.equal(count, 3);
});
