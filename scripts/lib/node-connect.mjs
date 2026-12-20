/**
 * Node.js stand-in for Cloudflare's connect() from "cloudflare:sockets", for
 * local development and tests only (Cloudflare uses its own implementation).
 * Supports secureTransport "on" (TLS), "starttls" (startTls()) and "off".
 */
import net from "node:net";
import tls from "node:tls";
import { Duplex } from "node:stream";

function wrap(sock, extra = {}) {
  const { readable, writable } = Duplex.toWeb(sock);
  return {
    readable,
    writable,
    opened: new Promise((res, rej) => { sock.once(sock instanceof tls.TLSSocket ? "secureConnect" : "connect", res); sock.once("error", rej); }),
    close: async () => { sock.destroy(); },
    ...extra,
  };
}

export function nodeConnect(tlsOptions = {}) {
  return function connect({ hostname, port }, { secureTransport = "off" } = {}) {
    if (secureTransport === "on") return wrap(tls.connect({ host: hostname, port, servername: hostname, ...tlsOptions }));
    const plain = net.connect({ host: hostname, port });
    const s = wrap(plain, {
      startTls() {
        if (secureTransport !== "starttls") throw new Error("startTls() needs secureTransport: starttls");
        plain.removeAllListeners("data");
        return wrap(tls.connect({ socket: plain, servername: hostname, ...tlsOptions }));
      },
    });
    return s;
  };
}
