/**
 * Web Crypto API AES-GCM 256 Encryption (PBKDF2-HMAC-SHA256 + random salt) & SHA-256 Hashing
 * for Export/Import Package Data.
 *
 * Binary envelope format (base64-encoded):
 *   [0..3]   Magic bytes: "PLE2" (0x50 0x4c 0x45 0x32)
 *   [4]      Version byte: 0x02
 *   [5..20]  Random 128-bit salt (16 bytes)
 *   [21..32] Random 96-bit IV (12 bytes)
 *   [33..]   AES-256-GCM ciphertext + auth tag
 */

const MAGIC_BYTES: ReadonlyArray<number> = [0x50, 0x4c, 0x45, 0x32]; // "PLE2"
const FORMAT_VERSION = 0x02;
const ENCRYPTION_ALGORITHM = 'AES-GCM';
const KEY_LENGTH_BITS = 256;
const PBKDF2_ITERATIONS = 310_000;
const SALT_LENGTH_BYTES = 16;
const IV_LENGTH_BYTES = 12;
const HEADER_LENGTH_BYTES = MAGIC_BYTES.length + 1 + SALT_LENGTH_BYTES + IV_LENGTH_BYTES; // 33 bytes

function assertPassphrase(passphrase: string): string {
    if (!passphrase || passphrase.trim().length === 0) {
        throw new Error('Encryption passphrase is required.');
    }
    return passphrase;
}

function hasValidEnvelopeHeader(bytes: Uint8Array): boolean {
    if (bytes.byteLength <= HEADER_LENGTH_BYTES) {
        return false;
    }
    for (let i = 0; i < MAGIC_BYTES.length; i++) {
        if (bytes[i] !== MAGIC_BYTES[i]) {
            return false;
        }
    }
    return bytes[MAGIC_BYTES.length] === FORMAT_VERSION;
}

/**
 * Derive a non-extractable 256-bit AES-GCM CryptoKey from a user passphrase and random salt
 * using PBKDF2-HMAC-SHA256 (310,000 iterations).
 */
export async function deriveExportKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
    const validPassphrase = assertPassphrase(passphrase);
    if (salt.byteLength !== SALT_LENGTH_BYTES) {
        throw new Error(`Invalid salt length: expected ${SALT_LENGTH_BYTES} bytes.`);
    }

    const encoder = new TextEncoder();
    const passphraseBytes = encoder.encode(validPassphrase);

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
            name: ENCRYPTION_ALGORITHM,
            length: KEY_LENGTH_BITS
        },
        false,
        ['encrypt', 'decrypt']
    );
}

/**
 * Encrypt string content into a base64 AES-256-GCM payload with PLE2 header, random salt, and random IV.
 */
export async function encryptPayload(content: string, passphrase: string): Promise<string> {
    const validPassphrase = assertPassphrase(passphrase);
    const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH_BYTES));
    const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH_BYTES));
    const key = await deriveExportKey(validPassphrase, salt);

    const encoder = new TextEncoder();
    const encodedContent = encoder.encode(content);

    const encryptedBuffer = await crypto.subtle.encrypt(
        { name: ENCRYPTION_ALGORITHM, iv },
        key,
        encodedContent as BufferSource
    );

    const combined = new Uint8Array(HEADER_LENGTH_BYTES + encryptedBuffer.byteLength);
    combined.set(MAGIC_BYTES, 0);
    combined[MAGIC_BYTES.length] = FORMAT_VERSION;
    combined.set(salt, MAGIC_BYTES.length + 1);
    combined.set(iv, MAGIC_BYTES.length + 1 + SALT_LENGTH_BYTES);
    combined.set(new Uint8Array(encryptedBuffer), HEADER_LENGTH_BYTES);

    return bytesToBase64(combined);
}

/**
 * Decrypt a base64 PLE2 AES-256-GCM payload into plain text string.
 */
export async function decryptPayload(encryptedBase64: string, passphrase: string): Promise<string> {
    const validPassphrase = assertPassphrase(passphrase);
    const combined = base64ToBytes(encryptedBase64);

    if (!hasValidEnvelopeHeader(combined)) {
        throw new Error('Invalid encrypted payload: missing PLE2 header or buffer too short.');
    }

    const saltStart = MAGIC_BYTES.length + 1;
    const ivStart = saltStart + SALT_LENGTH_BYTES;
    const salt = combined.slice(saltStart, ivStart);
    const iv = combined.slice(ivStart, HEADER_LENGTH_BYTES);
    const ciphertext = combined.slice(HEADER_LENGTH_BYTES);

    const key = await deriveExportKey(validPassphrase, salt);
    let decryptedBuffer: ArrayBuffer;
    try {
        decryptedBuffer = await crypto.subtle.decrypt(
            { name: ENCRYPTION_ALGORITHM, iv },
            key,
            ciphertext
        );
    } catch {
        throw new Error('Decryption failed: Incorrect passphrase or corrupted payload ciphertext.');
    }

    const decoder = new TextDecoder();
    return decoder.decode(decryptedBuffer);
}

/**
 * Calculate SHA-256 hash string (hex encoded) for any text or Uint8Array view/subarray.
 */
export async function computeSHA256(data: string | Uint8Array): Promise<string> {
    const view: Uint8Array = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const exactSlice: ArrayBuffer = view.buffer.slice(
        view.byteOffset,
        view.byteOffset + view.byteLength
    ) as ArrayBuffer;
    const hashBuffer = await crypto.subtle.digest('SHA-256', exactSlice);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64(bytes: Uint8Array): string {
    let binary = '';
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(bytes[i] ?? 0);
    }
    return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}
