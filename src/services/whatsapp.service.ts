import { env } from "../config/env";
import { AppointmentModel } from "../database/models/appointment.model";

export interface WhatsAppDeliveryResult {
  status: "sent" | "failed" | "skipped_unconfigured" | "skipped_no_consent";
  providerMessageId: string | null;
  error: string | null;
}

export function isWhatsAppConfigured(): boolean {
  return Boolean(env.WHATSAPP_CLOUD_API_TOKEN.trim() && env.WHATSAPP_PHONE_NUMBER_ID.trim());
}

export async function sendWhatsAppTemplateMessage(params: {
  recipientPhoneE164: string | null;
  hasMessagingConsent: boolean;
  templateName?: string;
  bodyParameters: string[];
}): Promise<WhatsAppDeliveryResult> {
  const digits = (params.recipientPhoneE164 || "").replace(/[^0-9]/g, "");
  if (!params.hasMessagingConsent || digits.length < 8) {
    return {
      status: "skipped_no_consent",
      providerMessageId: null,
      error: "Missing valid WhatsApp phone number or explicit consent.",
    };
  }

  if (!isWhatsAppConfigured()) {
    return {
      status: "skipped_unconfigured",
      providerMessageId: null,
      error: "WhatsApp Business Cloud API credentials are not configured.",
    };
  }

  const templateName = params.templateName || env.WHATSAPP_TEMPLATE_APPOINTMENT;
  const endpoint = `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${encodeURIComponent(
    env.WHATSAPP_PHONE_NUMBER_ID.trim()
  )}/messages`;

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.WHATSAPP_CLOUD_API_TOKEN.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: digits,
        type: "template",
        template: {
          name: templateName,
          language: { code: "en" },
          components: [
            {
              type: "body",
              parameters: params.bodyParameters.map((text) => ({
                type: "text",
                text: text.slice(0, 250),
              })),
            },
          ],
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "WhatsApp Graph API error");
      return {
        status: "failed",
        providerMessageId: null,
        error: `WhatsApp Cloud API (${res.status}): ${errText.slice(0, 200)}`,
      };
    }

    const json = (await res.json()) as { messages?: Array<{ id?: string }> };
    return {
      status: "sent",
      providerMessageId: json.messages?.[0]?.id ?? null,
      error: null,
    };
  } catch (err) {
    return {
      status: "failed",
      providerMessageId: null,
      error: err instanceof Error ? err.message : "Network error contacting WhatsApp Cloud API.",
    };
  }
}

export async function sendAppointmentWhatsAppConfirmation(params: {
  appointmentId?: string;
  recipientPhoneE164: string | null;
  hasConsent: boolean;
  recipientName: string;
  otherPartyName: string;
  topic: string;
  scheduledForIso: string;
  timezone: string;
  meetingUrl: string;
}): Promise<WhatsAppDeliveryResult> {
  const result = await sendWhatsAppTemplateMessage({
    recipientPhoneE164: params.recipientPhoneE164,
    hasMessagingConsent: params.hasConsent,
    templateName: env.WHATSAPP_TEMPLATE_APPOINTMENT,
    bodyParameters: [
      params.recipientName,
      params.topic,
      params.otherPartyName,
      `${new Date(params.scheduledForIso).toUTCString()} (${params.timezone})`,
      params.meetingUrl || "Link will be updated once Google Meet is provisioned",
    ],
  });

  if (params.appointmentId) {
    await AppointmentModel.updateOne(
      { _id: params.appointmentId },
      {
        $set: {
          "notificationDelivery.whatsappStatus": result.status,
          "notificationDelivery.providerMessageId": result.providerMessageId,
          "notificationDelivery.lastError": result.error,
        },
      }
    );
  }

  return result;
}
