import { reportedEfforts, type CodexEffort } from "./model-policy";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { buildIsolatedCodexEnvironment } from "./codex-environment";

type Credential = {
    authCache?: string | null;
    accessToken?: string | null;
    persistAuthCache?: (next: string) => Promise<void>;
};
type Model = { id: string; label: string; isDefault: boolean; efforts?: CodexEffort[] };
const pageSize = 50;
const pageSchema = z.object({
    data: z.array(z.object({
        id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/),
        displayName: z.string(),
        isDefault: z.boolean(),
        hidden: z.boolean(),
        supportedReasoningEfforts: z.unknown().optional(),
        inputModalities: z.array(z.string()).optional(),
    })).max(pageSize),
    nextCursor: z.string().min(1).max(4096).nullish(),
});
const cacheSchema = z.object({
    OPENAI_API_KEY: z.null().optional(),
    tokens: z.object({ account_id: z.string().min(1).nullish() }),
});

async function listModels(home: string, accessToken: string, onAuthenticated: () => void): Promise<Model[]> {
    const child = spawn(process.env.CODEX_CLI_PATH?.trim() || "codex", [
        "app-server", "-c", 'model_provider="openai"', "-c", 'forced_login_method="chatgpt"',
        "-c", 'cli_auth_credentials_store="file"',
    ], {
        cwd: home, stdio: ["pipe", "pipe", "ignore"],
        env: buildIsolatedCodexEnvironment({
            codexHome: home, accessToken,
            baseEnv: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, HOME: home, TMPDIR: home },
        }),
    });
    const closed = new Promise<void>(resolve => child.once("close", () => resolve()));
    const stop = () => { child.kill("SIGKILL"); };
    const deadline = setTimeout(stop, 15_000);
    child.once("error", stop);
    child.stdin.on("error", stop);
    const send = (method: string, params: object, id?: number) =>
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n");
    const models: Model[] = [];
    const ids = new Set<string>();
    const cursors = new Set<string>();
    let expected = 1;
    let pending = "";
    let bytes = 0;
    try {
        send("initialize", { clientInfo: { name: "estio-catalog", version: "1" } }, expected);
        for await (const chunk of child.stdout.setEncoding("utf8")) {
            bytes += Buffer.byteLength(chunk);
            if (bytes > 2 * 1024 * 1024) throw new Error();
            const lines = (pending + chunk).split("\n");
            pending = lines.pop()!;
            for (const line of lines) {
                if (!line.trim()) continue;
                const message = JSON.parse(line);
                if (message.id === undefined && typeof message.method === "string") continue;
                if (message.id !== expected || message.error || !message.result) throw new Error();
                if (expected === 1) {
                    send("initialized", {});
                    send("account/read", { refreshToken: false }, ++expected);
                    continue;
                }
                let cursor: string | undefined;
                if (expected === 2) {
                    if (message.result.account?.type !== "chatgpt") throw new Error();
                    onAuthenticated();
                } else {
                    const page = pageSchema.parse(message.result);
                    for (const row of page.data) {
                        if (row.hidden || (row.inputModalities && !row.inputModalities.includes("text"))) continue;
                        if (ids.has(row.id)) throw new Error();
                        ids.add(row.id);
                        const label = /^[A-Za-z0-9][A-Za-z0-9 ._:/()+-]{0,119}$/.test(row.displayName)
                            ? row.displayName : row.id;
                        const efforts = reportedEfforts(row.supportedReasoningEfforts);
                        models.push({ id: row.id, label, isDefault: row.isDefault, ...(efforts.length ? { efforts } : {}) });
                    }
                    if (page.nextCursor == null) {
                        if (!models.length || models.filter(m => m.isDefault).length > 1) throw new Error();
                        return models;
                    }
                    cursor = page.nextCursor;
                    if (cursors.has(cursor) || cursors.size >= 9) throw new Error();
                    cursors.add(cursor);
                }
                send("model/list", { cursor, limit: pageSize, includeHidden: false }, ++expected);
            }
        }
        throw new Error(); // An early exit cannot publish the pages received so far.
    } finally {
        clearTimeout(deadline);
        stop();
        await closed;
    }
}

/** A listing is advisory. It never grants access, starts a turn, or uses a machine-wide login. */
export async function probeSubscriptionModels({ authCache, accessToken, persistAuthCache }: Credential): Promise<Model[]> {
    try {
        const token = accessToken?.trim() || "";
        if (!!authCache === !!token) throw new Error();
        const accountId = authCache ? cacheSchema.parse(JSON.parse(authCache)).tokens.account_id : null;
        const home = await mkdtemp(join(tmpdir(), "estio-subscription-catalog-"));
        const authFile = join(home, "auth.json");
        try {
            if (authCache) await writeFile(authFile, authCache, { mode: 0o600 });
            let authenticated = false;
            try {
                return await listModels(home, token, () => { authenticated = true; });
            } finally {
                // A managed login may rotate during discovery even if a later page fails.
                if (authenticated && authCache && persistAuthCache) {
                    const next = await readFile(authFile, "utf8");
                    if (next !== authCache) {
                        if (cacheSchema.parse(JSON.parse(next)).tokens.account_id !== accountId) throw new Error();
                        await persistAuthCache(next);
                    }
                }
            }
        } finally {
            await rm(home, { recursive: true, force: true });
        }
    } catch {
        // Never attach CLI output, credential paths, validation details, or the original exception.
        throw new Error("Subscription model discovery failed.");
    }
}
