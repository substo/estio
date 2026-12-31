// Run only with scripts/test-subscription-catalog.sh. No real sign-in, model or external requests.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import test, { after } from "node:test";

const home = process.env.HOME!;
assert.match(home, /^\/tmp\/catalog-test\.\w+$/);
assert.equal(process.env.DATABASE_URL, "postgresql://catalog_test@localhost:57346/postgres?host=" + home + "&connection_limit=5");
assert.equal(process.env.DIRECT_URL, process.env.DATABASE_URL);
assert.equal(process.env.CODEX_CLI_PATH, home + "/cli");
global.fetch = async () => { throw new Error("No live provider"); };
const db: typeof import("@/lib/db").default = require("@/lib/db").default;
const { settingsService } = require("@/lib/settings/service") as typeof import("@/lib/settings/service");
const { SETTINGS_SECRET_KEYS } = require("@/lib/settings/constants") as typeof import("@/lib/settings/constants");
const { dailyOrder, refreshSubscriptionScope } = require("./subscription-catalog-refresh") as typeof import("./subscription-catalog-refresh");
const { resolveCatalogCredential, withCredentialExecutionLock, getChatGptSubscriptionModelPickerState: picker, callPreferredPersonalChatGptWithMetadata: draft,
    callChatGptSubscriptionWithMetadata: background } = require("./chatgpt-subscription") as typeof import("./chatgpt-subscription");
const { subscriptionSettings, prefix } = require("./subscription-catalog") as typeof import("./subscription-catalog");
const { loadAiConnections } = require("./connections-store") as typeof import("./connections-store");
const report = (ids: string[]) => writeFileSync(home + "/report", JSON.stringify(ids));
const attempts = () => existsSync(home+"/attempts") ? readFileSync(home+"/attempts","utf8").trim().split("\n") : [];
after(async () => db.$disconnect());

test("daily reports reach the correct workspace, member, picker and actual Codex arguments", async () => {
    for (const app of ["estio","substo"] as const) {
        await db.location.create({data:{id:app,authRealm:app,name:app}});
        const user = app + "-member";
        await db.user.create({data:{id:user,email:user+"@example.test",authRealm:app,clerkId:user,locations:{connect:{id:app}}}});
        for (const scopeType of ["LOCATION","USER"] as const) {
            const scope = subscriptionSettings({scopeType,scopeId:scopeType==="LOCATION"?app:user});
            const data = {catalogSession:"first",enabled:true,health:"connected",verifiedAt:new Date().toISOString(),
                credentialKind:"managed_chatgpt",eligibility:"location_owned_subscription",preferMyConnection:true};
            await settingsService.upsertDocument({...scope,expectedVersion:0,payload:scopeType==="LOCATION"?{chatGptSubscription:data}:data});
            await settingsService.setSecret({...scope,secretKey:SETTINGS_SECRET_KEYS.CHATGPT_CODEX_AUTH_CACHE,
                plaintext:JSON.stringify({tokens:{account_id:scope.scopeId}})});
        }
    }
    const mine = { scopeType: "USER" as const, scopeId: "estio-member" };
    const executionContext = { executionMode:"interactive" as const,locationId:"estio",userId:mine.scopeId };
    const call = (modelId?: string) => draft("System","Fictional question",{executionContext,modelId});
    assert.deepEqual((await picker("estio",mine.scopeId)).models, []);
    report(["other","new"]);
    const cache = require("next/cache");
    cache.revalidateTag = () => {};
    const { runAiProviderCatalogRefresh } = require("./provider-catalog-refresh");
    const cron = await runAiProviderCatalogRefresh();
    assert.deepEqual(cron.subscriptions,{found:4,refreshed:4,skipped:0,failed:0,deferred:0});
    await withCredentialExecutionLock("user:" + mine.scopeId, async () => {
        const busy = await runAiProviderCatalogRefresh();
        assert.equal(busy.subscriptions.deferred, 1);
        assert.equal(busy.subscriptions.refreshed, 3);
        assert.ok(busy.failures.some((f: {scopeId:string}) => f.scopeId === "chatgpt_subscription"));
    });
    assert.deepEqual(attempts(), []);
    assert.deepEqual((await picker("substo",mine.scopeId)).models, []);
    for (const app of ["estio","substo"]) {
        assert.equal((await picker(app)).defaultModel,prefix+app+"-new");
        assert.equal((await picker(app,app+"-member")).defaultModel,prefix+app+"-member-new");
        const hosted = (await loadAiConnections(app)).connections?.find(c=>c.kind==="chatgpt_subscription");
        assert.equal(hosted?.defaultModel,app+"-new");
        assert.deepEqual(hosted?.models.map(m=>m.id),[app+"-new",app+"-other"]);
    }
    await call();
    await background(prefix,"System","Background",{executionContext:{locationId:"estio",executionMode:"background"}});
    assert.deepEqual(attempts(),["estio-member-new","estio-new"]);
    await assert.rejects(call("estio-new"),/no longer listed/);
    report([]);
    await assert.rejects(refreshSubscriptionScope(mine), /discovery failed/);
    assert.equal((await picker("estio",mine.scopeId)).defaultModel,prefix+"estio-member-new");
    report(["replacement"]);
    await refreshSubscriptionScope(mine);
    await assert.rejects(call("estio-member-new"),/no longer listed/);
    assert.equal(attempts().length,2);
    await call();
    assert.equal(attempts().at(-1),"estio-member-replacement");
    const scope = subscriptionSettings(mine);
    const doc = await settingsService.getDocument<any>(scope);
    await settingsService.upsertDocument({...scope,expectedVersion:doc!.version,payload:{...doc!.payload,catalogSession:"changed"}});
    assert.deepEqual((await picker("estio",mine.scopeId)).models,[]);
    await assert.rejects(call("estio-member-replacement"),/no longer listed/);
    await call();
    assert.equal(attempts().at(-1),"native-default");
    await refreshSubscriptionScope(mine);
    await db.aiProviderModel.updateMany({where:mine,data:{lastSeenAt:new Date(0)}});
    assert.deepEqual((await picker("estio",mine.scopeId)).models,[]);
    await assert.rejects(call("estio-member-replacement"),/no longer listed/);
    assert.equal(attempts().length,4);

    const earlier = await resolveCatalogCredential(mine);
    assert.ok(earlier?.binding);
    const before = await settingsService.getDocument<any>(scope);
    await withCredentialExecutionLock("user:" + mine.scopeId, async () => {
        await settingsService.upsertDocument({...scope,expectedVersion:before!.version,payload:{...before!.payload,catalogSession:"replacement"}});
        await settingsService.setSecret({...scope, secretKey:SETTINGS_SECRET_KEYS.CHATGPT_CODEX_AUTH_CACHE,
            plaintext:JSON.stringify({tokens:{account_id:"replacement"}})});
    });
    await earlier.markUnhealthy!();
    await earlier.persistAuthCache!('{"tokens":{"account_id":"old"}}');
    const changed = await settingsService.getDocument<any>(scope);
    assert.equal(changed?.payload.health,"connected");
    await refreshSubscriptionScope(mine);
    assert.equal((await picker("estio",mine.scopeId)).defaultModel,prefix+"replacement-replacement");
    await assert.rejects(background(prefix,"System","Stale draft",{executionContext, personalBinding:earlier.binding}),/access changed/);
    assert.equal(attempts().length,4);

    // Revoke the member after model selection, before the CLI can receive the prompt.
    const delegate = db.aiProviderModel;
    const findMany = delegate.findMany.bind(delegate);
    const original = delegate.findMany;
    let revoked = false;
    try {
        delegate.findMany = (async (input: any) => {
            const result = await findMany(input);
            if (!revoked) {
                await db.user.update({where:{id:mine.scopeId},data:{locations:{disconnect:{id:"estio"}}}});
                revoked = true;
            }
            return result;
        }) as typeof original;
        await assert.rejects(call(), /access changed/);
        assert.equal(revoked,true);
        assert.equal(attempts().length,4);
    } finally { delegate.findMany = original; }
});

test("a full batch of failures cannot starve the same account every day", () => {
    for (const n of [17, 32, 99]) {
        const rows = Array.from({length:n}, (_,i) => ({scopeType:"USER" as const,scopeId:String(i)}));
        const first = new Set<string>();
        for (let day=0; day<16*Math.ceil(n/16); day++) first.add(dailyOrder(rows.reverse(), day)[0].scopeId);
        assert.equal(first.size,n);
    }
});
