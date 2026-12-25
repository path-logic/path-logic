import { describe, expect, it } from 'vitest';

import {
    decryptDatabase,
    encryptDatabase,
    isV2EncryptedPayload,
    VaultCryptoError,
    VaultCryptoErrorCode
} from './encryption';

describe('encryption (v2 PBKDF2 + AES-256-GCM)', () => {
    const sampleData = new TextEncoder().encode('SQLite format 3\0test-ledger-payload');
    const passphrase = 'correct-horse-battery-staple!';

    it('round-trips database bytes with PLV2 header', async () => {
        const encrypted = await encryptDatabase(sampleData, passphrase);
        expect(isV2EncryptedPayload(encrypted)).toBe(true);
        expect(Array.from(encrypted.slice(0, 4))).toEqual([0x50, 0x4c, 0x56, 0x32]);
        expect(encrypted[4]).toBe(0x02);

        const decrypted = await decryptDatabase(encrypted, passphrase);
        expect(Array.from(decrypted)).toEqual(Array.from(sampleData));
    });

    it('uses a fresh random salt and IV for every encryption', async () => {
        const first = await encryptDatabase(sampleData, passphrase);
        const second = await encryptDatabase(sampleData, passphrase);

        expect(first).not.toEqual(second);
        // Salt bytes (5..21) and IV bytes (21..33) should differ across calls
        expect(first.slice(5, 21)).not.toEqual(second.slice(5, 21));
        expect(first.slice(21, 33)).not.toEqual(second.slice(21, 33));
    });

    it('rejects wrong passphrases with DecryptionFailed', async () => {
        const encrypted = await encryptDatabase(sampleData, passphrase);

        await expect(decryptDatabase(encrypted, 'wrong-passphrase')).rejects.toSatisfy(
            (err: unknown) =>
                err instanceof VaultCryptoError &&
                err.code === VaultCryptoErrorCode.DecryptionFailed
        );
    });

    it('rejects legacy/unversioned/malformed payloads with InvalidFormat', async () => {
        const legacyBytes = new Uint8Array(64).fill(0xaa);
        expect(isV2EncryptedPayload(legacyBytes)).toBe(false);

        await expect(decryptDatabase(legacyBytes, passphrase)).rejects.toSatisfy(
            (err: unknown) =>
                err instanceof VaultCryptoError && err.code === VaultCryptoErrorCode.InvalidFormat
        );
    });

    it('rejects empty passphrases with MissingPassphrase', async () => {
        await expect(encryptDatabase(sampleData, '')).rejects.toSatisfy(
            (err: unknown) =>
                err instanceof VaultCryptoError &&
                err.code === VaultCryptoErrorCode.MissingPassphrase
        );

        const encrypted = await encryptDatabase(sampleData, passphrase);
        await expect(decryptDatabase(encrypted, '')).rejects.toSatisfy(
            (err: unknown) =>
                err instanceof VaultCryptoError &&
                err.code === VaultCryptoErrorCode.MissingPassphrase
        );
    });
});
