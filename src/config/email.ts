import nodemailer, { type Transporter } from "nodemailer";
import { env, type EnvConfig } from "./env";
import { logger } from "../utils/logger";

export type EmailTemplateKey =
  | "email_verification"
  | "student_id_activated"
  | "password_reset"
  | "payment_confirmed"
  | "document_review"
  | "exam_result"
  | "mentor_guidance"
  | "support_update"
  | "package_expiry"
  | "study_reminder"
  | "lead_acknowledgement"
  | "general_transactional";

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  template: EmailTemplateKey;
  metadata?: Record<string, string>;
}

const memoryOutbox: OutgoingEmail[] = [];

export function getSentEmails(): OutgoingEmail[] {
  return [...memoryOutbox];
}

export function clearSentEmails(): void {
  memoryOutbox.length = 0;
}

let smtpTransporter: Transporter | null = null;

export function getSmtpTransporter(config: EnvConfig = env): Transporter {
  if (smtpTransporter) {
    return smtpTransporter;
  }

  smtpTransporter = nodemailer.createTransport({
    host: config.SMTP_HOST || "smtp.hostinger.com",
    port: config.SMTP_PORT,
    secure: config.smtpSecure,
    pool: true,
    maxConnections: 5,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    auth: {
      user: config.SMTP_USER,
      pass: config.SMTP_PASS,
    },
  });

  return smtpTransporter;
}

export function closeSmtpTransporter(): void {
  if (smtpTransporter) {
    smtpTransporter.close();
    smtpTransporter = null;
  }
}

export async function sendSmtpEmail(
  email: OutgoingEmail,
  config: EnvConfig = env,
  transporterOverride?: Pick<Transporter, "sendMail">
): Promise<string | undefined> {
  if (!config.SMTP_USER || !config.SMTP_PASS) {
    throw new Error("Hostinger SMTP credentials (SMTP_USER / SMTP_PASS) are not configured.");
  }

  const transporter = transporterOverride ?? getSmtpTransporter(config);
  const fromAddress = config.EMAIL_FROM || config.SMTP_USER;
  const fromName = (config.SMTP_FROM_NAME || "PhysioSphere").replace(/"/g, "");

  const info = await transporter.sendMail({
    from: `"${fromName}" <${fromAddress}>`,
    to: email.to,
    subject: email.subject,
    text: email.text,
    html: email.html,
  });

  logger.info(
    {
      to: email.to,
      subject: email.subject,
      template: email.template,
      messageId: info.messageId,
    },
    "Transactional email delivered via Hostinger SMTP"
  );

  return info.messageId;
}

export interface EmailDeliveryResult {
  provider: string;
  messageId?: string;
}

export interface EmailDiagnostics {
  provider: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUserConfigured: boolean;
  smtpPassConfigured: boolean;
  emailFrom: string;
  fromMatchesSmtpUser: boolean;
  frontendUrl: string;
  warnings: string[];
}

export function getEmailDiagnostics(config: EnvConfig = env): EmailDiagnostics {
  const smtpUserConfigured = Boolean(config.SMTP_USER);
  const smtpPassConfigured = Boolean(config.SMTP_PASS);
  const fromMatchesSmtpUser =
    Boolean(config.SMTP_USER) &&
    config.EMAIL_FROM.trim().toLowerCase() === config.SMTP_USER.trim().toLowerCase();

  const warnings: string[] = [];
  if (config.EMAIL_PROVIDER === "console") {
    warnings.push(
      "EMAIL_PROVIDER is set to 'console'. Emails are logged to server stdout instead of being delivered."
    );
  }
  if (config.EMAIL_PROVIDER === "smtp" && (!config.SMTP_USER || !config.SMTP_PASS)) {
    warnings.push("SMTP_USER or SMTP_PASS is missing.");
  }
  if (config.EMAIL_PROVIDER === "smtp" && config.SMTP_USER && !fromMatchesSmtpUser) {
    warnings.push(
      "EMAIL_FROM does not match SMTP_USER. Hostinger SMTP requires EMAIL_FROM to match the authenticated SMTP_USER mailbox."
    );
  }

  return {
    provider: config.EMAIL_PROVIDER,
    smtpHost: config.SMTP_HOST || "smtp.hostinger.com",
    smtpPort: config.SMTP_PORT,
    smtpSecure: config.smtpSecure,
    smtpUserConfigured,
    smtpPassConfigured,
    emailFrom: config.EMAIL_FROM,
    fromMatchesSmtpUser,
    frontendUrl: config.FRONTEND_URL,
    warnings,
  };
}

export async function sendTransactionalEmail(email: OutgoingEmail): Promise<EmailDeliveryResult> {
  if (env.NODE_ENV === "test" || env.EMAIL_PROVIDER === "memory") {
    memoryOutbox.push(email);
    return { provider: "memory" };
  }

  if (env.EMAIL_PROVIDER === "smtp") {
    const messageId = await sendSmtpEmail(email, env);
    return { provider: "smtp", messageId };
  }

  if (env.EMAIL_PROVIDER === "resend" && env.EMAIL_API_KEY) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.EMAIL_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [email.to],
        subject: email.subject,
        html: email.html,
        text: email.text,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      logger.error({ status: response.status, errorText }, "Resend email delivery failed");
      throw new Error("Failed to send transactional email via Resend.");
    }
    return { provider: "resend" };
  }

  logger.info(
    {
      to: email.to,
      subject: email.subject,
      template: email.template,
    },
    "Transactional email logged (console provider)"
  );
  return { provider: "console" };
}

export function buildVerificationEmail(params: {
  to: string;
  fullName: string;
  studentId: string;
  verificationUrl: string;
  token: string;
}): OutgoingEmail {
  const safeName = params.fullName.replace(/[<>]/g, "");
  return {
    to: params.to,
    subject: "Verify your PhysioSphere email address to activate your Student ID",
    template: "email_verification",
    metadata: {
      studentId: params.studentId,
      verificationUrl: params.verificationUrl,
      token: params.token,
    },
    text: [
      `Dear ${safeName},`,
      "",
      `Welcome to PhysioSphere. Your assigned Student ID is ${params.studentId}.`,
      "Please verify your email address to activate your Student ID and access your Student Portal:",
      params.verificationUrl,
      "",
      "Note: Email verification activates your PhysioSphere educational membership account and does not represent academic or professional qualification verification.",
      "",
      "If you did not create this account, you can safely ignore this message.",
    ].join("\n"),
    html: `
      <div style="font-family:Inter,Arial,sans-serif;background:#071426;color:#FAFAFC;padding:32px;border-radius:16px;max-width:600px;margin:0 auto;">
        <h2 style="color:#D4AF37;margin:0 0 12px;">PhysioSphere International Licensure</h2>
        <p style="margin:0 0 16px;">Dear <strong>${safeName}</strong>,</p>
        <p style="margin:0 0 16px;">Thank you for registering with PhysioSphere. Your reserved Student ID is <strong style="color:#38BDF8;">${params.studentId}</strong>.</p>
        <p style="margin:0 0 24px;">Click the button below to verify your email address and activate your Student ID:</p>
        <p style="margin:0 0 24px;">
          <a href="${params.verificationUrl}" style="display:inline-block;background:#D4AF37;color:#071426;font-weight:700;padding:12px 24px;border-radius:10px;text-decoration:none;">Verify Email &amp; Activate Student ID</a>
        </p>
        <p style="font-size:12px;color:#E5E7EB;border-top:1px solid rgba(255,255,255,0.12);padding-top:16px;">
          Email verification activates your educational account only and does not constitute academic or professional qualification verification.
        </p>
      </div>
    `,
  };
}

export function buildActivationConfirmationEmail(params: {
  to: string;
  fullName: string;
  studentId: string;
  loginUrl: string;
}): OutgoingEmail {
  const safeName = params.fullName.replace(/[<>]/g, "");
  return {
    to: params.to,
    subject: `Your PhysioSphere Student ID (${params.studentId}) is now active`,
    template: "student_id_activated",
    metadata: { studentId: params.studentId },
    text: [
      `Congratulations ${safeName}!`,
      "",
      "Your email address has been verified and your PhysioSphere Student ID is now active.",
      `Student ID: ${params.studentId}`,
      `Login here: ${params.loginUrl}`,
    ].join("\n"),
    html: `
      <div style="font-family:Inter,Arial,sans-serif;background:#071426;color:#FAFAFC;padding:32px;border-radius:16px;max-width:600px;margin:0 auto;">
        <h2 style="color:#D4AF37;margin:0 0 12px;">Student ID Activated</h2>
        <p style="margin:0 0 16px;">Congratulations! Your email address has been verified and your PhysioSphere Student ID is now active.</p>
        <p style="margin:0 0 20px;font-size:18px;color:#38BDF8;"><strong>${params.studentId}</strong></p>
        <p style="margin:0;"><a href="${params.loginUrl}" style="display:inline-block;background:#D4AF37;color:#071426;font-weight:700;padding:12px 24px;border-radius:10px;text-decoration:none;">Sign In to Student Portal</a></p>
      </div>
    `,
  };
}

export function buildPasswordResetEmail(params: {
  to: string;
  resetUrl: string;
  token: string;
}): OutgoingEmail {
  return {
    to: params.to,
    subject: "Reset your PhysioSphere account password",
    template: "password_reset",
    metadata: { resetUrl: params.resetUrl, token: params.token },
    text: [
      "We received a request to reset your PhysioSphere password.",
      `Reset link (valid for 30 minutes): ${params.resetUrl}`,
      "If you did not request this, ignore this message; your password will remain unchanged.",
    ].join("\n"),
    html: `
      <div style="font-family:Inter,Arial,sans-serif;background:#071426;color:#FAFAFC;padding:32px;border-radius:16px;max-width:600px;margin:0 auto;">
        <h2 style="color:#D4AF37;margin:0 0 12px;">Password Reset Request</h2>
        <p style="margin:0 0 20px;">Use the secure link below to set a new password for your PhysioSphere account (expires in 30 minutes):</p>
        <p style="margin:0 0 20px;"><a href="${params.resetUrl}" style="display:inline-block;background:#38BDF8;color:#071426;font-weight:700;padding:12px 24px;border-radius:10px;text-decoration:none;">Reset Password</a></p>
        <p style="font-size:12px;color:#E5E7EB;">If you did not request a password reset, no changes have been made.</p>
      </div>
    `,
  };
}

export function buildLeadAcknowledgementEmail(params: {
  to: string;
  fullName: string;
  targetLabel: string;
  leadReference: string;
  registrationUrl: string;
}): OutgoingEmail {
  const cleanName = params.fullName.replace(/[<>]/g, "").trim();
  const firstName = cleanName.replace(/^Dr\.?\s+/i, "").split(/\s+/)[0] || cleanName || "Doctor";
  const safeTarget = (params.targetLabel || "international physiotherapy career pathways").replace(/[<>]/g, "");
  const safeRef = params.leadReference.replace(/[<>]/g, "");

  return {
    to: params.to,
    subject: "Your PhysioSphere Enquiry Has Been Received",
    template: "lead_acknowledgement",
    metadata: {
      leadReference: safeRef,
      targetLabel: safeTarget,
      registrationUrl: params.registrationUrl,
    },
    text: [
      `Dear ${firstName},`,
      "",
      "Thank you for contacting PhysioSphere.",
      "",
      `We have received your enquiry regarding ${safeTarget}.`,
      "",
      `Your enquiry reference is ${safeRef}.`,
      "",
      "You can create your free PhysioSphere student account to explore available international career pathways, consultations, learning resources and examination preparation services.",
      "",
      `Register for Free: ${params.registrationUrl}`,
      "",
      "Regards,",
      "Team PhysioSphere",
    ].join("\n"),
    html: `
      <div style="font-family:Inter,Arial,sans-serif;background:#071426;color:#FAFAFC;padding:32px;border-radius:16px;max-width:600px;margin:0 auto;border:1px solid rgba(226,183,101,0.35);">
        <h2 style="color:#E2B765;margin:0 0 14px;">PhysioSphere International Career Platform</h2>
        <p style="margin:0 0 14px;">Dear <strong>${firstName}</strong>,</p>
        <p style="margin:0 0 14px;">Thank you for contacting PhysioSphere.</p>
        <p style="margin:0 0 14px;">We have received your enquiry regarding <strong style="color:#38BDF8;">${safeTarget}</strong>.</p>
        <div style="background:#0A1D3A;border:1px solid rgba(226,183,101,0.45);border-radius:12px;padding:14px 18px;margin:0 0 18px;">
          <p style="margin:0;font-size:12px;color:#FFE5A0;text-transform:uppercase;letter-spacing:0.08em;">Enquiry Reference</p>
          <p style="margin:4px 0 0;font-size:18px;font-family:monospace;font-weight:700;color:#FFFFFF;">${safeRef}</p>
        </div>
        <p style="margin:0 0 20px;line-height:1.6;">You can create your free PhysioSphere student account to explore available international career pathways, consultations, learning resources and examination preparation services.</p>
        <p style="margin:0 0 22px;">
          <a href="${params.registrationUrl}" style="display:inline-block;background:#E2B765;color:#050D1A;font-weight:700;padding:12px 24px;border-radius:10px;text-decoration:none;">Register for Free</a>
        </p>
        <p style="margin:0;font-size:13px;color:#CBD5E1;">Regards,<br/><strong>Team PhysioSphere</strong></p>
      </div>
    `,
  };
}

export function buildGenericTransactionalEmail(params: {
  to: string;
  subject: string;
  body: string;
  template?: EmailTemplateKey;
}): OutgoingEmail {
  const safeBody = params.body.replace(/[<>]/g, "");
  return {
    to: params.to,
    subject: params.subject,
    template: params.template ?? "general_transactional",
    text: `${params.subject}\n\n${safeBody}\n\nPhysioSphere International Licensure`,
    html: `
      <div style="font-family:Inter,Arial,sans-serif;background:#071426;color:#FAFAFC;padding:28px;border-radius:14px;max-width:600px;margin:0 auto;">
        <h2 style="color:#D4AF37;margin:0 0 12px;">${params.subject.replace(/[<>]/g, "")}</h2>
        <p style="margin:0 0 16px;line-height:1.6;">${safeBody}</p>
        <p style="font-size:12px;color:#E5E7EB;border-top:1px solid rgba(255,255,255,0.12);padding-top:12px;">
          PhysioSphere International Physiotherapy Licensing &amp; Exam Prep
        </p>
      </div>
    `,
  };
}
