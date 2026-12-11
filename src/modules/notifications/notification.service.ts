import mongoose from "mongoose";
import { BackgroundJobModel } from "../../database/models/backgroundJob.model";
import { NotificationModel, type INotification } from "../../database/models/notification.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { BadRequestError } from "../../utils/appError";

export interface CreateNotificationInput {
  recipientUserId: string | mongoose.Types.ObjectId;
  channel?: "in_app" | "email";
  category?: "transactional" | "marketing";
  eventType: string;
  title: string;
  body: string;
  actionUrl?: string | null;
  dedupeKey?: string | null;
  dispatchEmail?: boolean;
}

export async function createNotification(
  input: CreateNotificationInput
): Promise<INotification> {
  const recipientObjId = new mongoose.Types.ObjectId(String(input.recipientUserId));
  const category = input.category ?? "transactional";
  const channel = input.channel ?? "in_app";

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
      dedupeKey: input.dedupeKey ?? null,
      deliveryStatus: channel === "email" || input.dispatchEmail ? "pending" : "sent",
      sentAt: channel === "email" || input.dispatchEmail ? null : new Date(),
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

  if (channel === "email" || input.dispatchEmail) {
    const jobDedupe = input.dedupeKey ? `email_${input.dedupeKey}` : `email_${String(created._id)}`;
    await BackgroundJobModel.updateOne(
      { dedupeKey: jobDedupe },
      {
        $setOnInsert: {
          jobType: "send_email_notification",
          dedupeKey: jobDedupe,
          payload: { notificationId: String(created._id) },
          status: "pending",
          runAt: new Date(),
          attempts: 0,
          maxAttempts: 5,
        },
      },
      { upsert: true }
    );
  }

  return created;
}
