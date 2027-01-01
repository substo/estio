const { WebSocketServer } = require("ws");
const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const server = new WebSocketServer({ host: "127.0.0.1", port: 0, path: "/v1/device" });
let verified = false;
server.on("connection", (socket, req) => {
    assert.equal(req.headers.authorization, "Bearer synthetic");
    socket.send(JSON.stringify({ type: "ready", bindingId: "test", gatewayNodeId: "fixture" }));
    const expected = ["hello", "pong", "open_result"];
    socket.on("message", (data) => {
        const frame = JSON.parse(data.toString());
        assert.equal(frame.type, expected.shift());
        if (frame.type === "hello") {
            assert.deepEqual(frame, { type: "hello", networkType: "wifi" });
            socket.send(JSON.stringify({ type: "ping" }));
        } else if (frame.type === "pong") {
            socket.send(JSON.stringify({ type: "open", streamId: "unapproved", host: "example.invalid", port: 443 }));
        } else {
            assert.equal(frame.streamId, "unapproved");
            assert.equal(frame.ok, false);
            verified = true;
            setTimeout(() => socket.close(), 80);
        }
    });
});
server.on("listening", () => {
    const child = spawn(process.argv[2], [], {
        stdio: "inherit", timeout: 20000,
        env: { ...process.env, SIMRELAY_TEST_PORT: String(server.address().port) },
    });
    child.on("exit", code => {
        for (const socket of server.clients) socket.terminate();
        server.close();
        assert.equal(code, 0);
        assert.equal(verified, true);
    });
});
