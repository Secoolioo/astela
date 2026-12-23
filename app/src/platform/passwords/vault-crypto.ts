import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** The length of the data key in bytes: AES-256. */
export const dataKeyLength = 32;

/** The format of a sealed entry; a later format gets a new number. */
const formatVersion = 1;
/** The length of the initialization vector that AES-GCM recommends, in bytes. */
const ivLength = 12;
/** The length of the authentication tag in bytes. */
const tagLength = 16;

/** The error of a key or a sealed entry that does not fit: a wrong key, or changed bytes. */
export class VaultCryptoError extends Error {
  /** @param message - What did not fit, without any secret. */
  constructor(message: string) {
    super(message);
    this.name = 'VaultCryptoError';
  }
}

/** Makes a new random data key. */
export function newDataKey(): Uint8Array {
  return randomBytes(dataKeyLength);
}

function checkKey(key: Uint8Array): void {
  if (key.length !== dataKeyLength) throw new VaultCryptoError('The data key has the wrong length');
}

/**
 * Seals a text with AES-256-GCM under a random initialization vector, which is new for every
 * call. The id of the entry is authenticated as additional data, so a sealed entry that is
 * moved to the row of another entry does not open.
 * @param key - The data key.
 * @param plain - The text to protect.
 * @param id - The id of the row that holds the result.
 * @returns The format number, the vector, the encrypted text and the tag, one after the other.
 */
export function seal(key: Uint8Array, plain: string, id: string): Uint8Array {
  checkKey(key);
  const iv = randomBytes(ivLength);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: tagLength });
  cipher.setAAD(Buffer.from(id, 'utf8'));
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.of(formatVersion), iv, body, cipher.getAuthTag()]);
}

/**
 * Opens what {@link seal} made.
 * @param key - The data key.
 * @param sealed - The sealed bytes.
 * @param id - The id of the row that held them.
 * @throws VaultCryptoError If the key or the id is wrong, or any byte changed.
 */
export function open(key: Uint8Array, sealed: Uint8Array, id: string): string {
  checkKey(key);
  if (sealed.length < 1 + ivLength + tagLength || sealed[0] !== formatVersion) {
    throw new VaultCryptoError('The entry is not in a known format');
  }
  const iv = sealed.subarray(1, 1 + ivLength);
  const tag = sealed.subarray(sealed.length - tagLength);
  const body = sealed.subarray(1 + ivLength, sealed.length - tagLength);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: tagLength });
    decipher.setAAD(Buffer.from(id, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    throw new VaultCryptoError('The entry does not open with this key');
  }
}
