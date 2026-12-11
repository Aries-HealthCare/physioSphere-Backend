import { describe, expect, it, vi } from "vitest";
import { buildVerificationEmail, sendSmtpEmail } from "../../src/config/email";
import { parseEnv } from "../../src/config/env";

describe("Hostinger SMTP email delivery", () => {
  it("formats From header and delivers verification email payload through SMTP transporter", async () => {
    const config = parseEnv({
      NODE_ENV: "development",
      EMAIL_PROVIDER: "smtp",
      EMAIL_FROM: "noreply@physiosphere.in",
      SMTP_HOST: "smtp.hostinger.com",
      SMTP_PORT: "465",
      SMTP_USER: "noreply@physiosphere.in",
      SMTP_PASS: "hostinger-mailbox-secret",
      SMTP_FROM_NAME: "PhysioSphere Admissions",
    });

    const sendMail = vi.fn().mockResolvedValue({ messageId: "<msg-001@physiosphere.in>" });
    const email = buildVerificationEmail({
      to: "candidate@example.com",
      fullName: "Dr. Meera Iyer",
      studentId: "PS-2026-000101",
      verificationUrl: "https://physiosphere.in/verify-email/?token=abc",
      token: "abc",
    });

    const msgId = await sendSmtpEmail(email, config, { sendMail });

    expect(msgId).toBe("<msg-001@physiosphere.in>");
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: '"PhysioSphere Admissions" <noreply@physiosphere.in>',
        to: "candidate@example.com",
        subject: email.subject,
        text: email.text,
        html: email.html,
      })
    );
  });

  it("throws explicitly when SMTP credentials are missing", async () => {
    const config = parseEnv({
      NODE_ENV: "development",
      EMAIL_PROVIDER: "smtp",
    });

    await expect(
      sendSmtpEmail(
        {
          to: "user@example.com",
          subject: "Test",
          text: "Body",
          html: "<p>Body</p>",
          template: "general_transactional",
        },
        config,
        { sendMail: vi.fn() }
      )
    ).rejects.toThrow(/SMTP_USER/);
  });
});
