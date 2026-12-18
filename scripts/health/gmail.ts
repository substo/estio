import { createHash } from "node:crypto";
import { z } from "zod";
import { brief, describe, type Brief } from "./brief";
import { actions } from "../../lib/platform-health/report";

export const grant = z.object({
  owner: z.string().email(),
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  refreshToken: z.string().min(1),
});
export type Grant = z.infer<typeof grant>;
export async function sendGmail(
  g: Grant,
  kind: "incident" | "recovery" | "test",
  codes: string,
  id: string,
  request = fetch,
  context?: { current: Brief; prior: string },
) {
  const owner = z.string().email().parse(g.owner.toLowerCase());
  const body = new URLSearchParams({
    client_id: g.clientId,
    client_secret: g.clientSecret,
    refresh_token: g.refreshToken,
    grant_type: "refresh_token",
  });
  const options = () => ({ redirect: "error" as const, signal: AbortSignal.timeout(6000) });
  const token = await request("https://oauth2.googleapis.com/token", { method: "POST", body, ...options() });
  if (!token.ok) throw Error();
  const access = z
    .string()
    .min(1)
    .parse((await token.json()).access_token);
  const headers = { Authorization: "Bearer " + access, "Content-Type": "application/json" };
  const base = "https://gmail.googleapis.com/gmail/v1/users/me";
  const profile = await request(base + "/profile", { headers, ...options() });
  if (!profile.ok || (await profile.json()).emailAddress?.toLowerCase() !== owner) throw Error();
  const details = codes
    ? codes.split(",").map((key) => {
        if (key === "heartbeat") return "The host heartbeat is missing. Check the server and monitor.";
        if (!Object.hasOwn(actions, key)) throw Error();
        return actions[key as keyof typeof actions];
      })
    : [];
  const summary = context ? describe(brief.parse(context.current), kind, context.prior) : null;
  const message = createHash("sha256").update(id).digest("hex");
  const raw = Buffer.from(
    [
      "From: " + owner,
      "To: " + owner,
      "Subject: Estio and Substo health " + (summary?.subject ?? kind),
      "Message-ID: <" + message + "@estio.co>",
      "Content-Type: text/plain; charset=UTF-8",
      "",
      ...(summary?.lines ?? ["System Health " + kind, ...details]),
      "",
      "https://estio.co/admin/platform/health",
    ].join("\r\n"),
  ).toString("base64url");
  const sent = await request(base + "/messages/send", {
    method: "POST",
    headers,
    body: JSON.stringify({ raw }),
    ...options(),
  });
  if (!sent.ok || !(await sent.json()).id) throw Error();
}
