const net = require("node:net");
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const [options, host] = Array.isArray(args[0]) ? args[0] : args;
  if ((typeof options === "object" ? options.host : host) !== "127.0.0.1")
    throw new Error("Non-loopback connection");
  return connect.apply(this, args);
};

// Preserve Next's default hostname for URL construction without exposing a wildcard listener.
if (process.env.LOOKUP_LOOPBACK_ONLY === "1") {
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (port, hostname, ...rest) {
    if (hostname !== undefined || ![3001, 3002].includes(port) || String(port) !== process.env.PORT)
      throw new Error("Unexpected lookup listener");
    return listen.call(this, port, "127.0.0.1", ...rest);
  };
}
