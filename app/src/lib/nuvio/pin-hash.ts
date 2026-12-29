import { pbkdf2Async } from "@noble/hashes/pbkdf2";
import { sha256 } from "@noble/hashes/sha2";
import { hashProfilePassword } from "@/lib/profile-password";

export const NUVIO_PIN_KDF = "pbkdf2";
const NUVIO_PIN_ITERATIONS = 120_000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deriveNuvioPinHash(
  pin: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array | null> {
  const subtle = globalThis.crypto?.subtle;
  try {
    // Pages served over plain http, such as Harbor Server at home, get no WebCrypto.
    if (!subtle)
      return await pbkdf2Async(sha256, new TextEncoder().encode(pin), salt, {
        c: iterations,
        dkLen: 32,
        asyncTick: 20,
      });
    const key = await subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, [
      "deriveBits",
    ]);
    const bits = await subtle.deriveBits(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      key,
      256,
    );
    return new Uint8Array(bits);
  } catch {
    return null;
  }
}

/** A Nuvio PIN as it is kept on this device. */
export async function hashNuvioPin(pin: string): Promise<string> {
  const salt = globalThis.crypto?.getRandomValues(new Uint8Array(16));
  const derived = salt ? await deriveNuvioPinHash(pin, salt, NUVIO_PIN_ITERATIONS) : null;
  if (!salt || !derived) return hashProfilePassword(pin);
  return `${NUVIO_PIN_KDF}$${NUVIO_PIN_ITERATIONS}$${bytesToBase64(salt)}$${bytesToBase64(derived)}`;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function verifyNuvioPinHash(pin: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length === 4 && parts[0] === NUVIO_PIN_KDF) {
    const iterations = Number(parts[1]);
    if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) {
      return false;
    }
    try {
      const salt = base64ToBytes(parts[2]);
      const expected = base64ToBytes(parts[3]);
      const actual = await deriveNuvioPinHash(pin, salt, iterations);
      return Boolean(actual && timingSafeEqualBytes(actual, expected));
    } catch {
      return false;
    }
  }
  // Legacy fixed-salt SHA-256 cache from earlier builds.
  return (await hashProfilePassword(pin)) === storedHash;
}
