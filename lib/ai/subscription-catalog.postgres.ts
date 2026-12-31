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
    const { planCrmRoute } = await import("./crm-routing");
    const { executeCrmRouteStep } = await import("./llm");
    const { aiRoutingSettingsSchema } = await import("./routing");
    const { routingPayload } = await import("../../components/ai-settings/settings-model");
    for (const app of ["estio","substo"]) {
        const chain = [{ kind: "chatgpt_subscription" as const, model: app + "-other", reasoning: "medium" as const }];
        const { version, ...posted } = routingPayload(chain, {}, 0);
        const settings = aiRoutingSettingsSchema.parse(posted);
        const scope = { scopeType: "LOCATION" as const, scopeId: app, domain: "location.ai" as const };
        await settingsService.upsertDocument({ ...scope, expectedVersion: version,
            payload: { whatsappTranscriptRetentionDays: 90, aiRouting: settings } });
        const saved = await settingsService.getDocument<{ aiRouting: typeof settings }>(scope);
        const connections = (await loadAiConnections(app)).connections!;
        const route = planCrmRoute({ operation: "crm_text", settings: saved!.payload.aiRouting,
            connections, interactive: false, budget: null });
        assert.equal(route.steps.length,1);
        await executeCrmRouteStep(route.steps[0], "System", "Fixture", {locationId:app});
        const args = JSON.parse(readFileSync(home+"/arguments","utf8").trim().split("\n").at(-1)!);
        assert.deepEqual(args,{account:app,model:app+"-other",effort:'model_reasoning_effort="medium"'});
        await assert.rejects(executeCrmRouteStep({...route.steps[0],reasoning:"high"}, "System", "Fixture", {locationId:app}),/reasoning level/);
    }
    assert.deepEqual(attempts(),["estio-other","substo-other"]);
    writeFileSync(home+"/attempts","");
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

test("API choice reaches only its scoped adapter and expires on key replacement", async () => {
    const { refreshProviderModelCatalog } = await import("./provider-model-catalog");
    const { planCrmRoute } = await import("./crm-routing");
    const { executeCrmRouteStep } = await import("./llm");
    const { resolvePropertyImageGenerationModel } = await import("./property-image-model-routing");
    const original = global.fetch;
    try {
        for (const app of ["estio", "substo"]) for (const google of [true, false]) {
            const scope = { scopeType: "LOCATION" as const, scopeId: app };
            const provider = google ? "google_gemini" : "openai_api";
            const kind = google ? "gemini_key" : "openai_key";
            const modelId = google ? "gemini-2.5-flash" : "openai:gpt-4o-mini";
            const key = { ...scope, domain: "location.ai" as const,
                secretKey: google ? SETTINGS_SECRET_KEYS.GOOGLE_AI_API_KEY : SETTINGS_SECRET_KEYS.OPENAI_API_KEY };
            await settingsService.setSecret({ ...key, plaintext: "fixture-" + app });
            const catalog = { ...scope, provider } as const;
            const checkedAt = new Date();
            const image = google ? "gemini-3.1-flash-image" : "openai:gpt-image-2";
            await refreshProviderModelCatalog({ ...catalog, checkedAt,
                models: [modelId, image].map(id => ({ ...catalog, modelId: id, capabilities: ["text"], source: "fixture" })) });
            // An older reply cannot withdraw the current selection.
            await refreshProviderModelCatalog({ ...catalog, checkedAt: new Date(0), models: [] });
            const plan = async () => planCrmRoute({ operation: "crm_text", interactive: false,
                settings: { version: 1, chain: [{ kind, model: modelId }], taskDefaults: {} },
                connections: (await loadAiConnections(app)).connections!,
                budget: { capMicros: 50000, usedMicros: 0, estimateMicros: 10000 } });
            const route = await plan();
            assert.equal(route.steps.length, 1, route.stopReason ?? "");
            let calls = 0;
            global.fetch = async (url, init) => {
                calls++;
                const body = JSON.parse(String(init?.body));
                if (google) {
                    assert.ok(String(url).includes("/models/" + modelId + ":generateContent"));
                    assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingBudget: 0 });
                    assert.match(JSON.stringify(body.contents), /Synthetic input/);
                    return Response.json({candidates:[{content:{role:"model",parts:[{text:"ok"}]}}]});
                }
                assert.equal(body.model, "gpt-4o-mini");
                assert.equal(body.reasoning, undefined);
                assert.equal(body.input, "Synthetic input");
                return Response.json({output_text:"ok"});
            };
            await executeCrmRouteStep(route.steps[0], "System", "Synthetic input", {locationId:app, thinkingBudget:0});
            assert.equal(calls, 1);
            const screenshot = { locationId: app, operation: "crm_extraction" as const, screenshotJpeg: "YQ==" };
            if (google) {
                global.fetch = async (url, init) => {
                    calls++;
                    assert.ok(String(url).includes("/models/" + modelId + ":generateContent"));
                    const { contents } = JSON.parse(String(init?.body));
                    assert.deepEqual(contents[0].parts.at(-1).inlineData, { mimeType: "image/jpeg", data: "YQ==" });
                    return Response.json({ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] } }] });
                };
                await executeCrmRouteStep(route.steps[0], "System", "Fixture", screenshot);
                await assert.rejects(executeCrmRouteStep({ ...route.steps[0], model: "gemini-flash-latest" }, "System", "Fixture", screenshot), /image input/);
            } else {
                await assert.rejects(executeCrmRouteStep(route.steps[0], "System", "Fixture", screenshot), /image input/);
            }
            const media = (requestedModel: string) => resolvePropertyImageGenerationModel({locationId:app,requestedModel});
            assert.equal((await media(image))?.model, image);
            assert.equal(await media(modelId), null);
            assert.equal(await media("chatgpt_subscription:removed"), null);
            await settingsService.setSecret({ ...key, plaintext: "replacement-" + app });
            assert.deepEqual((await plan()).steps, []);
            assert.equal(await media(image), null);
            await assert.rejects(executeCrmRouteStep(route.steps[0], "System", "Synthetic input", { locationId: app }), /unavailable/);
            assert.equal(calls, google ? 2 : 1, "an older plan cannot use a replacement key");
        }
    } finally { global.fetch = original; }
});
