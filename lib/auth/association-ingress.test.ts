import assert from "node:assert/strict";
import { AsyncResource } from "node:async_hooks";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import test from "node:test";
import { associationRequestBound, observeAssociation } from "./association-ingress";
import { associationPath, guidancePath, sharePath, type OwnerPostPath } from "./host-routing-policy";

const authority = {
  host: "estio.co", origin: "https://estio.co", "sec-fetch-site": "same-origin",
  "x-forwarded-host": "estio.co", "x-forwarded-proto": "https", "x-forwarded-port": "443",
};
const header = "x-dearbuild-routing";
const modes = [null, "v1", "audit-v1", "pin-v1"] as const;

function observe(path: OwnerPostPath, ...values: string[]) {
  const request = {
    method: "POST", url: path, socket: { remoteAddress: "127.0.0.1", localPort: 3001 },
    rawHeaders: [...Object.entries(authority).flat(), ...values.flatMap(value => [header, value])],
  } as IncomingMessage;
  const response = new EventEmitter() as ServerResponse;
  observeAssociation(request, response);
  return response;
}

function bound(path: OwnerPostPath, value: string | null, port = 3001) {
  const headers = new Headers(authority);
  if (value !== null) headers.set(header, value);
  return associationRequestBound(new Request("https://localhost:" + port + path, { method: "POST", headers }), path);
}

test("each concurrent request retains only its own operation until close", async () => {
  await Promise.all(modes.map(mode => new AsyncResource("listener").runInAsyncScope(async () => {
    const response = observe(associationPath, ...(mode ? [mode] : []));
    await new Promise(resolve => setImmediate(resolve));
    for (const other of modes) assert.equal(bound(associationPath, other), mode === other);
    assert.ok(!bound(associationPath, mode, 3002));
    assert.ok(!bound(guidancePath, mode));
    response.emit("close");
    assert.ok(!bound(associationPath, mode));
  })));
});

test("reject ambiguous, unknown and misplaced operation markers even if Next strips them", () => {
  new AsyncResource("listener").runInAsyncScope(() => {
    for (const fields of [[""], ["v2"], ["PIN-V1"], [" pin-v1"], ["audit-v1, pin-v1"],
      ["pin-v1", "pin-v1"], ["v1", "audit-v1"], ["audit-v1", "pin-v1"]]) {
      observe(associationPath, ...fields);
      for (const mode of modes) assert.ok(!bound(associationPath, mode));
    }
    for (const path of [guidancePath, sharePath] as const) {
      for (const mode of modes) {
        if (!mode) continue;
        observe(path, mode);
        assert.ok(!bound(path, mode));
        assert.ok(!bound(path, null));
      }
    }
  });
});
