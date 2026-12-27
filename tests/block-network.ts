import dgram from 'node:dgram';
import dns from 'node:dns';
import { appendFileSync } from 'node:fs';
import net from 'node:net';

/**
 * Cuts this process off from the network: every attempt to connect, to send or
 * to look up a name fails and is reported. All TCP traffic of Node goes through
 * `Socket.connect`, whether fetch, http, tls or a library starts it. Requests
 * that come in still work.
 */
export function blockNetwork(report: (attempt: string) => void): () => void {
  const { connect } = net.Socket.prototype;
  const { send } = dgram.Socket.prototype;
  const { lookup } = dns;
  const { lookup: lookupPromise } = dns.promises;
  const refuse = (attempt: string, detail: unknown): never => {
    report(`${attempt} ${JSON.stringify(detail)}`);
    throw new Error(`The test allows no network: ${attempt}`);
  };
  net.Socket.prototype.connect = (...args: unknown[]) => refuse('connect', args[0]);
  dgram.Socket.prototype.send = (...args: unknown[]) => refuse('send', args.slice(1));
  // A server that starts to listen "looks up" its own IP address, which asks nobody.
  const onlyAddresses = (original: Function) => (host: string, ...rest: unknown[]) => (net.isIP(host) ? original(host, ...rest) : refuse('lookup', host));
  dns.lookup = onlyAddresses(lookup) as typeof lookup;
  dns.promises.lookup = onlyAddresses(lookupPromise) as typeof lookupPromise;
  return () => {
    net.Socket.prototype.connect = connect;
    dgram.Socket.prototype.send = send;
    dns.lookup = lookup;
    dns.promises.lookup = lookupPromise;
  };
}

// For a whole process of its own: node --import ./tests/block-network.ts
const { BLOCKED_NETWORK_LOG } = process.env;
if (BLOCKED_NETWORK_LOG) {
  appendFileSync(BLOCKED_NETWORK_LOG, 'blocked\n');
  blockNetwork((attempt) => appendFileSync(BLOCKED_NETWORK_LOG, `${attempt}\n`));
}
