// Tells a fault in this site's own hosting apart from a fault in the thing being checked.
import net from 'node:net';

// Two unrelated services, reached by name so that broken DNS on this host is caught as well as a dead network.
export const REFERENCES = ['one.one.one.one', 'dns.google'];
const TIMEOUT_MS = 5000;

// A TCP connection rather than an ICMP ping, which the service's sandbox may not be allowed to send.
const connect = (host) => new Promise((resolve, reject) => {
  const socket = net.connect({ host, port: 443 });
  const timer = setTimeout(() => socket.destroy(new Error('timed out')), TIMEOUT_MS);
  socket.once('connect', () => { socket.destroy(); resolve(); });
  socket.once('error', reject);
  socket.once('close', () => clearTimeout(timer));
});

export function hostCheck(reach = connect) {
  let pending;
  // True if either answers. Checks that fail at the same moment share one attempt.
  return () => {
    pending ??= Promise.any(REFERENCES.map(reach)).then(() => true, () => false).finally(() => { pending = undefined; });
    return pending;
  };
}

export const hostOnline = hostCheck();
