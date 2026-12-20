// The simulated web slots listen only on private Unix sockets.
const { Socket } = require("node:net");
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (!/^\/tmp\/dearbuild-test-[a-zA-Z0-9]+\/(blue|green)\.sock$/.test(options?.path))
    throw new Error("Unexpected network access");
  return connect.apply(this, args);
};
globalThis.fetch = async () => { throw new Error("Unexpected fetch"); };
