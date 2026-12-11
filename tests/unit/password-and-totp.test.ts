import * as OTPAuth from "otpauth";
import { describe, expect, it } from "vitest";
import { decryptText, encryptText } from "../../src/utils/crypto";
import { hashPassword, strongPasswordSchema, verifyPassword } from "../../src/utils/password";
import { generateRecoveryCodes, generateTotpEnrollment, verifyTotpCode } from "../../src/utils/totp";

describe("Password, AES-256-GCM encryption, and TOTP helpers", () => {
  it("enforces strong password policy and verifies bcrypt hash", async () => {
    expect(strongPasswordSchema.safeParse("weakpass").success).toBe(false);
    expect(strongPasswordSchema.safeParse("StrongPass#2026").success).toBe(true);

    const hash = await hashPassword("StrongPass#2026");
    expect(hash).not.toBe("StrongPass#2026");
    expect(await verifyPassword("StrongPass#2026", hash)).toBe(true);
    expect(await verifyPassword("WrongPass#2026", hash)).toBe(false);
  });

  it("encrypts and decrypts MFA secrets cleanly with AES-256-GCM", () => {
    const plainSecret = "JBSWY3DPEHPK3PXP";
    const cipher = encryptText(plainSecret);
    expect(cipher).not.toContain(plainSecret);
    expect(decryptText(cipher)).toBe(plainSecret);
  });

  it("generates valid TOTP QR enrollment and verifies valid RFC 6238 tokens", async () => {
    const enrollment = await generateTotpEnrollment("admin@physiosphere.in");
    expect(enrollment.qrDataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(enrollment.otpauthUri).toContain("PhysioSphere");

    const totp = new OTPAuth.TOTP({
      issuer: "PhysioSphere Admin",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(enrollment.secretBase32),
    });
    const currentCode = totp.generate();
    expect(verifyTotpCode(enrollment.secretBase32, currentCode)).toBe(true);
    expect(verifyTotpCode(enrollment.secretBase32, "000000")).toBe(false);

    const recovery = generateRecoveryCodes(8);
    expect(recovery).toHaveLength(8);
    expect(new Set(recovery).size).toBe(8);
  });
});
