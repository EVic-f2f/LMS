const crypto = require("crypto");
const { promisify } = require("util");

const scryptAsync = promisify(crypto.scrypt);
const scryptOptions = {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024
};
const dummyPasswordHash = `scrypt$${Buffer.alloc(16).toString("base64url")}$${Buffer.alloc(64).toString("base64url")}`;

async function burnScrypt(password) {
    await scryptAsync(String(password), Buffer.alloc(16), 64, scryptOptions);
}

async function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const derivedKey = await scryptAsync(String(password), salt, 64, scryptOptions);
    return `scrypt$${salt.toString("base64url")}$${Buffer.from(derivedKey).toString("base64url")}`;
}

async function verifyPassword(password, storedHash) {
    const value = String(storedHash || "");
    if (value.startsWith("scrypt$")) {
        const [, encodedSalt, encodedHash, extra] = value.split("$");
        if (!encodedSalt || !encodedHash || extra) {
            await burnScrypt(password);
            return { valid: false, needsUpgrade: false };
        }
        let salt;
        let expected;
        try {
            salt = Buffer.from(encodedSalt, "base64url");
            expected = Buffer.from(encodedHash, "base64url");
        } catch {
            await burnScrypt(password);
            return { valid: false, needsUpgrade: false };
        }
        if (salt.length !== 16 || expected.length !== 64) {
            await burnScrypt(password);
            return { valid: false, needsUpgrade: false };
        }
        const actual = Buffer.from(await scryptAsync(String(password), salt, expected.length, scryptOptions));
        return {
            valid: crypto.timingSafeEqual(actual, expected),
            needsUpgrade: false
        };
    }

    if (!/^[0-9a-f]{64}$/i.test(value)) {
        await burnScrypt(password);
        return { valid: false, needsUpgrade: false };
    }
    const legacyHash = Buffer.from(crypto.createHash("sha256").update(String(password)).digest("hex"), "hex");
    const expectedLegacyHash = Buffer.from(value, "hex");
    const valid = crypto.timingSafeEqual(legacyHash, expectedLegacyHash);
    if (!valid) await burnScrypt(password);
    return { valid, needsUpgrade: valid };
}

module.exports = {
    dummyPasswordHash,
    hashPassword,
    verifyPassword
};
