// Room codes and the encryption made from them. Public brokers let anyone
// listen, so the topic name and the messages give nothing away without the code.

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 6;

export function randomId(bytes = 8): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function newCode(): string {
  let code = '';
  while (code.length < CODE_LENGTH) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0]! & 31;
    code += ALPHABET[b] ?? '';
  }
  return code;
}

/** What someone typed or pasted, as a code ("k7m-2pq" → "K7M2PQ"). */
export function cleanCode(s: string): string {
  return s.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, CODE_LENGTH);
}

export function isCode(s: string): boolean {
  return s.length === CODE_LENGTH && [...s].every((c) => ALPHABET.includes(c));
}

export interface Seal {
  topic: string;
  seal(text: string): Promise<string>;
  /** Null for anything not sealed with the same code. */
  open(data: string): Promise<string | null>;
}

export async function createSeal(code: string): Promise<Seal> {
  if (!globalThis.crypto?.subtle) throw new Error('Online play needs a secure page (https or localhost)');
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode('chivalry-counter/room/v1'), iterations: 100_000 }, raw, 384),
  );
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const topic = `chivalrycounter/v1/${Array.from(bits.slice(32), (b) => b.toString(16).padStart(2, '0')).join('')}`;
  return {
    topic,
    async seal(text) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
      let bin = '';
      for (const b of iv) bin += String.fromCharCode(b);
      for (const b of ct) bin += String.fromCharCode(b);
      return btoa(bin);
    },
    async open(data) {
      try {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
        return new TextDecoder().decode(pt);
      } catch {
        return null;
      }
    },
  };
}
