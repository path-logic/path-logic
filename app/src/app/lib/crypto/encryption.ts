/**
 * AES-GCM 256-bit Vault Encryption (v2) using Web Crypto API.
 *
 * Security Model:
 * - No legacy v1 userId-derived keys exist.
 * - Master key is derived from a user-chosen vault passphrase using PBKDF2-HMAC-SHA256
 *   with a random 128-bit per-file salt and 310,000 iterations.
 * - Each encryption uses a fresh random 96-bit IV (Initialization Vector).
 * - Binary envelope format:
 *     [0..3]   Magic bytes: "PLV2" (0x50 0x4c 0x56 0x32)
 *     [4]      Version byte: 0x02
 *     [5..20]  Random salt (16 bytes)
 *     [21..32] Random IV (12 bytes)
 *     [33..]   AES-256-GCM ciphertext + auth tag
 */

const MAGIC_BYTES: ReadonlyArray<number> = [0x50, 0x4c, 0x56, 0x32]; // "PLV2"
const FORMAT_VERSION = 0x02;
const PBKDF2_ITERATIONS = 310_000;
const KEY_LENGTH = 256;
const SALT_LENGTH = 16; // 128 bits
const IV_LENGTH = 12; // 96 bits for AES-GCM
const HEADER_LENGTH = MAGIC_BYTES.length + 1 + SALT_LENGTH + IV_LENGTH; // 33 bytes

export enum VaultCryptoErrorCode {
    MissingPassphrase = 'MISSING_PASSPHRASE',
    InvalidFormat = 'INVALID_FORMAT',
    DecryptionFailed = 'DECRYPTION_FAILED'
}

export class VaultCryptoError extends Error {
    constructor(
        public readonly code: VaultCryptoErrorCode,
        message: string
    ) {
        super(message);
        this.name = 'VaultCryptoError';
    }
}

function assertPassphrase(passphrase: string): string {
    if (!passphrase || passphrase.length === 0) {
        throw new VaultCryptoError(
            VaultCryptoErrorCode.MissingPassphrase,
            'Vault passphrase is required.'
        );
    }
    return passphrase;
}

/**
 * Returns true if the byte buffer begins with the v2 PLV2 magic header and minimum length.
 */
export function isV2EncryptedPayload(data: Uint8Array): boolean {
    if (data.byteLength <= HEADER_LENGTH) {
        return false;
    }
    for (let i = 0; i < MAGIC_BYTES.length; i++) {
        if (data[i] !== MAGIC_BYTES[i]) {
            return false;
        }
    }
    return data[MAGIC_BYTES.length] === FORMAT_VERSION;
}

/**
 * Derive a non-extractable 256-bit AES-GCM key from a user-chosen passphrase and random salt.
 */
export async function deriveVaultKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
    assertPassphrase(passphrase);
    if (salt.byteLength !== SALT_LENGTH) {
        throw new VaultCryptoError(
            VaultCryptoErrorCode.InvalidFormat,
            `Expected ${SALT_LENGTH}-byte salt.`
        );
    }

    const encoder = new TextEncoder();
    const passphraseBytes = encoder.encode(passphrase);

    const keyMaterial = await crypto.subtle.importKey(
        'raw',
        passphraseBytes as BufferSource,
        'PBKDF2',
        false,
        ['deriveKey']
    );

    return crypto.subtle.deriveKey(
        {
            name: 'PBKDF2',
            salt: salt as BufferSource,
            iterations: PBKDF2_ITERATIONS,
            hash: 'SHA-256'
        },
        keyMaterial,
        {
            name: 'AES-GCM',
            length: KEY_LENGTH
        },
        false,
        ['encrypt', 'decrypt']
    );
}

/**
 * Encrypt arbitrary bytes with a pre-derived AES-GCM key and its salt.
 * Output layout: PLV2 + version(0x02) + salt(16) + iv(12) + ciphertext.
 */
export async function encryptData(
    data: Uint8Array,
    key: CryptoKey,
    salt: Uint8Array
): Promise<Uint8Array> {
    if (salt.byteLength !== SALT_LENGTH) {
        throw new VaultCryptoError(
            VaultCryptoErrorCode.InvalidFormat,
            `Expected ${SALT_LENGTH}-byte salt.`
        );
    }

    const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
    const ciphertext = await crypto.subtle.encrypt(
        {
            name: 'AES-GCM',
            iv
        },
        key,
        data as BufferSource
    );

    const result = new Uint8Array(HEADER_LENGTH + ciphertext.byteLength);
    result.set(MAGIC_BYTES, 0);
    result[MAGIC_BYTES.length] = FORMAT_VERSION;
    result.set(salt, MAGIC_BYTES.length + 1);
    result.set(iv, MAGIC_BYTES.length + 1 + SALT_LENGTH);
    result.set(new Uint8Array(ciphertext), HEADER_LENGTH);

    return result;
}

/**
 * Decrypt a v2-encrypted envelope using the user-chosen vault passphrase.
 */
export async function decryptData(
    encryptedData: Uint8Array,
    passphrase: string
): Promise<Uint8Array> {
    assertPassphrase(passphrase);

    if (!isV2EncryptedPayload(encryptedData)) {
        throw new VaultCryptoError(
            VaultCryptoErrorCode.InvalidFormat,
            'Encrypted payload is not a valid Path Logic v2 vault.'
        );
    }

    const saltStart = MAGIC_BYTES.length + 1;
    const ivStart = saltStart + SALT_LENGTH;
    const salt = encryptedData.slice(saltStart, ivStart);
    const iv = encryptedData.slice(ivStart, HEADER_LENGTH);
    const ciphertext = encryptedData.slice(HEADER_LENGTH);

    const key = await deriveVaultKey(passphrase, salt);

    try {
        const plaintext = await crypto.subtle.decrypt(
            {
                name: 'AES-GCM',
                iv
            },
            key,
            ciphertext
        );
        return new Uint8Array(plaintext);
    } catch {
        throw new VaultCryptoError(
            VaultCryptoErrorCode.DecryptionFailed,
            'Unable to decrypt vault. Verify your passphrase and try again.'
        );
    }
}

/**
 * Encrypt a SQLite database export into a v2 vault envelope.
 */
export async function encryptDatabase(
    dbExport: Uint8Array,
    passphrase: string
): Promise<Uint8Array> {
    assertPassphrase(passphrase);
    const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
    const key = await deriveVaultKey(passphrase, salt);
    return encryptData(dbExport, key, salt);
}

/**
 * Decrypt a v2 SQLite vault envelope using the user-chosen passphrase.
 */
export async function decryptDatabase(
    encryptedDb: Uint8Array,
    passphrase: string
): Promise<Uint8Array> {
    return decryptData(encryptedDb, passphrase);
}
