import mongoose from "mongoose";
import { BackgroundJobModel } from "../../database/models/backgroundJob.model";
import { MessageTemplateModel } from "../../database/models/messageTemplate.model";
import { NotificationModel, type INotification } from "../../database/models/notification.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { sendWhatsAppTemplateMessage } from "../../services/whatsapp.service";
import { BadRequestError } from "../../utils/appError";

export interface CreateNotificationInput {
  recipientUserId: string | mongoose.Types.ObjectId;
  channel?: "in_app" | "email" | "whatsapp";
  category?: "transactional" | "marketing";
  eventType: string;
  title: string;
  body: string;
  actionUrl?: string | null;
  dedupeKey?: string | null;
  templateCode?: string | null;
  scheduledFor?: Date | string | null;
  dispatchEmail?: boolean;
}

const DEFAULT_TEMPLATES = [
  {
    code: "REG_WELCOME",
    name: "Free Registration Welcome",
    channel: "email" as const,
    category: "transactional" as const,
    eventType: "registration_welcome",
    subject: "Welcome to PhysioSphere — Activate Your International Career Journey",
    body: "Hello {{studentName}}, your free PhysioSphere account ({{studentId}}) is ready. Complete email verification to unlock your Digital Membership ID.",
    variables: ["studentName", "studentId"],
    whatsappTemplateName: null,
  },
  {
    code: "EMAIL_VERIFY",
    name: "Email Verification Link",
    channel: "email" as const,
    category: "transactional" as const,
    eventType: "email_verification",
    subject: "Verify your PhysioSphere email address",
    body: "Hi {{studentName}}, click the secure link to verify your email and activate your PhysioSphere Student Portal.",
    variables: ["studentName", "verifyUrl"],
    whatsappTemplateName: null,
  },
  {
    code: "PAY_CONFIRMED",
    name: "Payment & Invoice Confirmation",
    channel: "email" as const,
    category: "transactional" as const,
    eventType: "payment_confirmed",
    subject: "Payment Confirmed — Invoice {{invoiceNumber}}",
    body: "Thank you {{studentName}}. Your payment of {{amount}} for {{packageName}} has been confirmed and services are active.",
    variables: ["studentName", "invoiceNumber", "amount", "packageName"],
    whatsappTemplateName: null,
  },
  {
    code: "APPT_CONFIRM",
    name: "Consultation & Google Meet Confirmation",
    channel: "whatsapp" as const,
    category: "transactional" as const,
    eventType: "appointment_scheduled",
    subject: "Session Confirmed: {{topic}}",
    body: "Hi {{studentName}}, your session on {{topic}} with {{hostName}} is confirmed for {{scheduledAt}} ({{timezone}}). Meet Link: {{meetingUrl}}",
    variables: ["studentName", "topic", "hostName", "scheduledAt", "timezone", "meetingUrl"],
    whatsappTemplateName: "appointment_confirmation",
  },
  {
    code: "DOC_CORRECTION",
    name: "Document Correction Requested",
    channel: "in_app" as const,
    category: "transactional" as const,
    eventType: "document_correction",
    subject: "Document Resubmission Requested: {{documentTitle}}",
    body: "Hi {{studentName}}, our compliance team requested updates on {{documentTitle}}: {{remarks}}",
    variables: ["studentName", "documentTitle", "remarks"],
    whatsappTemplateName: null,
  },
  {
    code: "SUPPORT_UPDATE",
    name: "Support Ticket Reply Notification",
    channel: "email" as const,
    category: "transactional" as const,
    eventType: "support_update",
    subject: "Update on Ticket {{ticketNumber}}: {{subject}}",
    body: "Hi {{studentName}}, {{staffName}} replied to your support ticket {{ticketNumber}}.",
    variables: ["studentName", "ticketNumber", "subject", "staffName"],
    whatsappTemplateName: null,
  },
];

export async function ensureDefaultMessageTemplates(): Promise<void> {
  for (const tpl of DEFAULT_TEMPLATES) {
    await MessageTemplateModel.updateOne(
      { code: tpl.code },
      { $setOnInsert: { ...tpl, isActive: true } },
      { upsert: true }
    );
  }
}

export async function createNotification(
  input: CreateNotificationInput
): Promise<INotification> {
  const recipientObjId = new mongoose.Types.ObjectId(String(input.recipientUserId));
  const category = input.category ?? "transactional";
  const channel = input.channel ?? "in_app";
  const scheduledDate = input.scheduledFor ? new Date(input.scheduledFor) : null;
  const isFutureScheduled = Boolean(scheduledDate && scheduledDate.getTime() > Date.now() + 5_000);

  if (category === "marketing") {
    const profile = await StudentProfileModel.findOne({ userId: recipientObjId })
      .select("marketingConsent")
      .lean();
    if (!profile?.marketingConsent) {
      throw BadRequestError(
        "MARKETING_CONSENT_REQUIRED",
        "Cannot send promotional notifications without explicit marketing consent."
      );
    }
  }

  if (input.dedupeKey) {
    const existing = await NotificationModel.findOne({ dedupeKey: input.dedupeKey });
    if (existing) {
      return existing;
    }
  }

  const asyncEmail = channel === "email" || Boolean(input.dispatchEmail);
  let deliveryStatus: "pending" | "sent" | "failed" =
    isFutureScheduled || asyncEmail || channel === "whatsapp" ? "pending" : "sent";
  let providerMessageId: string | null = null;
  let lastError: string | null = null;
  let sentAt: Date | null = deliveryStatus === "sent" ? new Date() : null;

  if (channel === "whatsapp" && !isFutureScheduled) {
    const profile = await StudentProfileModel.findOne({ userId: recipientObjId })
      .select("fullName phoneCountryCode phoneNumber")
      .lean();
    const fullPhone =
      profile?.phoneCountryCode && profile?.phoneNumber
        ? `${profile.phoneCountryCode}${profile.phoneNumber}`
        : null;
    const waRes = await sendWhatsAppTemplateMessage({
      recipientPhoneE164: fullPhone,
      hasMessagingConsent: Boolean(fullPhone),
      bodyParameters: [profile?.fullName || "Student", input.title, input.body],
    });
    if (waRes.status === "sent") {
      deliveryStatus = "sent";
      providerMessageId = waRes.providerMessageId;
      sentAt = new Date();
    } else {
      deliveryStatus = "failed";
      lastError = waRes.error || `WhatsApp delivery ${waRes.status}`;
    }
  }

  let created: INotification;
  try {
    created = await NotificationModel.create({
      recipientUserId: recipientObjId,
      channel,
      category,
      eventType: input.eventType,
      title: input.title,
      body: input.body,
      actionUrl: input.actionUrl ?? null,
      ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
      templateCode: input.templateCode ?? null,
      scheduledFor: scheduledDate,
      deliveryStatus,
      providerMessageId,
      lastError,
      sentAt,
    });
  } catch (err) {
    if (
      input.dedupeKey &&
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: number }).code === 11000
    ) {
      const existing = await NotificationModel.findOne({ dedupeKey: input.dedupeKey });
      if (existing) return existing;
    }
    throw err;
  }

  if (asyncEmail || (channel === "whatsapp" && isFutureScheduled)) {
    const jobType = channel === "whatsapp" ? "send_whatsapp_notification" : "send_email_notification";
    const jobDedupe = input.dedupeKey
      ? `${channel}_${input.dedupeKey}`
      : `${channel}_${String(created._id)}`;
    await BackgroundJobModel.updateOne(
      { dedupeKey: jobDedupe },
      {
        $setOnInsert: {
          jobType,
          dedupeKey: jobDedupe,
          payload: { notificationId: String(created._id) },
          status: "pending",
          runAt: scheduledDate && isFutureScheduled ? scheduledDate : new Date(),
          attempts: 0,
          maxAttempts: 5,
        },
      },
      { upsert: true }
    );
  }

  return created;
}
