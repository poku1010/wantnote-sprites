// Is this network address inside someone's private network? Used on the answer DNS gave, just before connecting.
import { isIP } from 'node:net';

export function isPrivateAddress(addr) {
  const kind = isIP(addr);
  if (kind === 4) return isPrivateV4(addr);
  if (kind === 6) {
    const a = addr.toLowerCase();
    const mapped = a.match(/^(?:0*:)*:?(?:ffff:)(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateV4(mapped[1]);
    if (a === '::' || a === '::1') return true;
    if (/^::ffff:/.test(a)) return true; // mapped address in hex form
    if (/^f[cd]/.test(a)) return true; // unique local, Fly 6PN included
    if (/^fe[89ab]/.test(a)) return true; // link local
    if (/^fe[c-f]/.test(a)) return true; // old site local
    if (/^ff/.test(a)) return true; // multicast
    if (/^64:ff9b:/.test(a)) return true; // NAT64 can wrap a private v4
    if (/^2002:/.test(a)) return true; // 6to4 can wrap a private v4
    return false;
  }
  return true; // not an address at all
}

function isPrivateV4(addr) {
  const [a, b, c] = addr.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) return true;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return false;
}
