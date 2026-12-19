const net = require("node:net");
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const [options, host] = Array.isArray(args[0]) ? args[0] : args;
  if ((typeof options === "object" ? options.host : host) !== "127.0.0.1")
    throw new Error("Non-loopback connection");
  return connect.apply(this, args);
};
