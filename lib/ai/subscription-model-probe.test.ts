import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { probeSubscriptionModels } from "./subscription-model-probe";

const cache = (id: string, generation = 1) => JSON.stringify({ tokens: { account_id: id, generation } });
const refusal = /^Error: Subscription model discovery failed\.$/;

test("subscription catalogs are isolated, complete, and never require a generation", async t => {
    const dir = await mkdtemp(join(tmpdir(), "model-probe-test-"));
    const command = join(dir, "test-codex");
    const homes = join(dir, "homes");
    const env = { ...process.env };
    t.after(async () => {
        for (const key of ["CODEX_CLI_PATH", "CODEX_ACCESS_TOKEN", "OPENAI_API_KEY", "UNRELATED_PROBE_ENV"]) {
            if (env[key] === undefined) delete process.env[key];
            else process.env[key] = env[key];
        }
        await rm(dir, { recursive: true, force: true });
    });
    await writeFile(command, "#!" + process.execPath + "\n" + String.raw`
const fs = require("node:fs"), assert = require("node:assert/strict");
const { CODEX_HOME, HOME, CODEX_ACCESS_TOKEN, OPENAI_API_KEY, UNRELATED_PROBE_ENV } = process.env;
assert.equal(fs.realpathSync(HOME), process.cwd());
assert.equal(HOME, CODEX_HOME);
assert.equal(OPENAI_API_KEY, undefined);
assert.equal(UNRELATED_PROBE_ENV, undefined);
assert.equal(process.argv[2], "app-server");
assert.ok(process.argv.includes('forced_login_method="chatgpt"'));
assert.ok(process.argv.includes('cli_auth_credentials_store="file"'));
fs.appendFileSync(__dirname + "/homes", HOME + "\n");
assert.equal(fs.existsSync("auth.json"), !CODEX_ACCESS_TOKEN);
if (!CODEX_ACCESS_TOKEN) assert.equal(fs.statSync("auth.json").mode & 0o777, 0o600);
const identity = CODEX_ACCESS_TOKEN || JSON.parse(fs.readFileSync("auth.json")).tokens.account_id;
const row = { id: identity, displayName: "Model " + identity, isDefault: true, hidden: false, inputModalities: ["text"], extra: "private" };
const emit = response => console.log(JSON.stringify(response));
const send = (id, result) => emit({id, result});
require("node:readline").createInterface({input: process.stdin}).on("line", line => {
    const {id, method, params} = JSON.parse(line);
    if (method === "initialize") return send(id, { userAgent: "test" });
    if (method === "initialized") return;
    if (method === "account/read") {
        assert.equal(params.refreshToken, false);
        if (identity === "rotate" || identity === "partialRotate" || identity === "wrong") {
            fs.writeFileSync("auth.json", JSON.stringify({tokens:{account_id: identity === "wrong" ? "other" : identity, generation:2}}));
        }
        return send(id, { account: { type: identity === "api" ? "apiKey" : "chatgpt", email: "private" }, requiresOpenaiAuth:true });
    }
    assert.equal(method, "model/list");
    assert.notEqual(identity, "api");
    assert.equal(params.includeHidden, false);
    if (!params.cursor) {
        emit({method:"notification", params:{extra:"private"}});
        if (identity === "huge") return console.log("x".repeat(3000000));
        if (identity === "empty") return send(id, {data:[], nextCursor:null});
        return send(id, {data:[row, {...row, id:"hidden", hidden:true}, {...row, id:"image", inputModalities:["image"]}], nextCursor:"page-two"});
    }
    if (identity !== "endless") assert.equal(params.cursor, "page-two");
    if (identity === "partial" || identity === "partialRotate") process.exit(0);
    if (identity === "endless") return send(id, {data:[], nextCursor:"page-two" + id});
    if (identity === "cycle") return send(id, {data:[], nextCursor:"page-two"});
    if (identity === "error") return emit({id, error:{message:"private provider failure"}});
    if (identity === "bad") return send(id, {data:[{}], nextCursor:null});
    if (identity === "duplicate") return send(id, {data:[row], nextCursor:null});
    if (identity === "twoDefaults") return send(id, {data:[{...row, id:"other"}], nextCursor:null});
    send(id, {data:[{...row, id:"second", displayName:"Second", isDefault:false}], nextCursor:null});
});
`, { mode: 0o700 });
    Object.assign(process.env, {
        CODEX_CLI_PATH: command, CODEX_ACCESS_TOKEN: "ambient", OPENAI_API_KEY: "ambient", UNRELATED_PROBE_ENV: "private",
    });

    for (const args of [{}, { authCache: cache("a"), accessToken: "b" }, { authCache: "invalid" }]) {
        await assert.rejects(probeSubscriptionModels(args), refusal);
    }
    await assert.rejects(readFile(homes), { code: "ENOENT" });

    const changes: string[] = [];
    const persistAuthCache = async (value: string) => { changes.push(value); };
    const results = await Promise.all([
        probeSubscriptionModels({ authCache: cache("rotate"), persistAuthCache }),
        probeSubscriptionModels({ accessToken: "token", persistAuthCache }),
        probeSubscriptionModels({ authCache: cache("stable"), persistAuthCache }),
    ]);
    for (const [i, id] of ["rotate", "token", "stable"].entries()) {
        assert.deepEqual(results[i], [
            { id, label: "Model " + id, isDefault: true },
            { id: "second", label: "Second", isDefault: false },
        ]);
    }
    assert.deepEqual(changes, [cache("rotate", 2)]);
    for (const id of ["api", "partial", "cycle", "endless", "error", "bad", "duplicate", "twoDefaults", "empty", "wrong", "huge"]) {
        await assert.rejects(probeSubscriptionModels({ authCache: cache(id), persistAuthCache }), refusal, id);
    }
    assert.deepEqual(changes, [cache("rotate", 2)]);
    await assert.rejects(probeSubscriptionModels({ authCache: cache("partialRotate"), persistAuthCache }), refusal);
    assert.deepEqual(changes, [cache("rotate", 2), cache("partialRotate", 2)]);
    await assert.rejects(probeSubscriptionModels({
        authCache: cache("rotate"), persistAuthCache: async () => { throw new Error("private storage error"); },
    }), refusal);
    process.env.CODEX_CLI_PATH = join(dir, "missing");
    await assert.rejects(probeSubscriptionModels({ accessToken: "private token" }), refusal);
    const paths = (await readFile(homes, "utf8")).trim().split("\n");
    assert.equal(new Set(paths).size, paths.length);
    for (const path of paths) await assert.rejects(readFile(path), { code: "ENOENT" });
});
