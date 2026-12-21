// Leave Next's hostname option unset, as on the two web slots. Restrict
// its real listener to a random IPv4 loopback port below the routing layer.
const net = require("node:net");
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (port, host, ...rest) {
  if (port !== 0 || host !== undefined) throw Error("Unexpected test listener");
  this.once("listening", () => {
    const bound = this.address();
    if (bound.address !== "127.0.0.1") throw Error("Non-local test listener");
    process.stdout.write("Fixture listener " + bound.port + "\n");
  });
  return listen.call(this, port, "127.0.0.1", ...rest);
};
// Prisma uses an isolated Unix socket. No external service is needed.
net.Socket.prototype.connect = function () {
  throw Error("Unexpected outbound connection in the DearBuild listener");
};
