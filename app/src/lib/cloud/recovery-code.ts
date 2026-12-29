import type { Json } from "@/lib/tv-link/sync";
import { fromBase64, STANDARD_ROUNDS, stretch, toBase64 } from "./seal";

/** What the account knows about a recovery code: enough to check one, not to read it. */
export type RecoveryCode = { salt: string; rounds: number; hash: string };

// Without the letters and numbers that are easily taken for another. Its length is 30.
const LETTERS = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
const LENGTH = 16;

/** A new one to write down, as `XXXX-XXXX-XXXX-XXXX`. */
export function makeCode(): string {
  let code = "";
  while (code.length < LENGTH)
    for (const byte of crypto.getRandomValues(new Uint8Array(32)))
      // Bytes from 240 up would make the first letters likelier.
      if (byte < 240 && code.length < LENGTH) code += LETTERS[byte % LETTERS.length];
  return (code.match(/.{4}/g) ?? []).join("-");
}

/** However it was typed. Null when it can't be one. */
export function plainCode(typed: string): string | null {
  const words = typed.toUpperCase().replace(/[\s\u2010-\u2014-]/gu, "");
  return words.length === LENGTH && [...words].every((one) => LETTERS.includes(one)) ? words : null;
}

export function readCode(value: Json | undefined): RecoveryCode | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { salt, rounds, hash } = value;
  const bytes = fromBase64(salt)?.length ?? 0;
  if (bytes < 8 || bytes > 64 || fromBase64(hash)?.length !== 32) return null;
  if (typeof rounds !== "number" || !Number.isInteger(rounds)) return null;
  if (rounds < 100_000 || rounds > 10_000_000) return null;
  return { salt: salt as string, rounds, hash: hash as string };
}

/** Takes about a second. */
export async function sealCode(code: string, rounds = STANDARD_ROUNDS): Promise<RecoveryCode> {
  const words = plainCode(code);
  if (!words) throw new Error("not a recovery code");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await stretch(new TextEncoder().encode(words), salt, rounds);
  return { salt: toBase64(salt), rounds, hash: toBase64(hash) };
}

export async function codeFits(code: RecoveryCode, typed: string): Promise<boolean> {
  const words = plainCode(typed);
  const salt = fromBase64(code.salt);
  const hash = fromBase64(code.hash);
  if (!words || !salt || !hash) return false;
  const made = await stretch(new TextEncoder().encode(words), salt, code.rounds);
  return made.length === hash.length && made.reduce((d, byte, i) => d | (byte ^ hash[i]), 0) === 0;
}
