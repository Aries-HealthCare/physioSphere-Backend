import crypto from "crypto";
import mongoose from "mongoose";
import {
  buildGenericTransactionalEmail,
  buildLeadAcknowledgementEmail,
  sendTransactionalEmail,
} from "../config/email";
import { env } from "../config/env";
import { LeadModel } from "../database/models/lead.model";
import {
  BackgroundJobModel,
  type IBackgroundJob,
  type JobType,
} from "../database/models/backgroundJob.model";
import { EntitlementModel } from "../database/models/entitlement.model";
import { NotificationModel } from "../database/models/notification.model";
import { OrderModel } from "../database/models/order.model";
import { StudyPlanModel } from "../database/models/studyPlan.model";
import { UserModel } from "../database/models/user.model";
import { reconcileExpiredAttempts } from "../modules/exam-engine/examEngine.service";
import { syncGoogleMeetEventConference } from "../services/googleCalendar.service";
import { sendWhatsAppTemplateMessage } from "../services/whatsapp.service";
import { logger } from "../utils/logger";

const WORKER_ID = `worker-${process.pid}-${crypto.randomBytes(3).toString("hex")}`;
const BASE_RETRY_DELAY_MS = 15_000;
let workerTimer: NodeJS.Timeout | null = null;
let processingInProgress = false;

export async function enqueueJob(params: {
  jobType: JobType;
  payload?: Record<string, unknown>;
  dedupeKey?: string | null;
  runAt?: Date;
  maxAttempts?: number;
}): Promise<IBackgroundJob> {
  if (params.dedupeKey) {
    const existing = await BackgroundJobModel.findOne({ dedupeKey: params.dedupeKey });
    if (existing) return existing;
  }

  try {
    return await BackgroundJobModel.create({
      jobType: params.jobType,
      dedupeKey: params.dedupeKey ?? null,
      payload: params.payload ?? {},
      status: "pending",
      runAt: params.runAt ?? new Date(),
      maxAttempts: params.maxAttempts ?? 5,
    });
  } catch (err) {
    if (
      params.dedupeKey &&
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: number }).code === 11000
    ) {
      const existing = await BackgroundJobModel.findOne({ dedupeKey: params.dedupeKey });
      if (existing) return existing;
    }
    throw err;
  }
}

export async function claimNextJob(
  workerId = WORKER_ID,
  leaseMs = 60_000
): Promise<IBackgroundJob | null> {
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + leaseMs);

  return BackgroundJobModel.findOneAndUpdate(
    {
      $or: [
        { status: "pending", runAt: { $lte: now } },
        { status: "leased", leaseExpiresAt: { $lte: now } },
      ],
    },
    {
      $set: {
        status: "leased",
        leaseOwner: workerId,
        leaseExpiresAt: leaseUntil,
      },
      $inc: { attempts: 1 },
    },
    {
      sort: { runAt: 1, createdAt: 1 },
      new: true,
    }
  );
}

export async function completeJob(jobId: mongoose.Types.ObjectId | string): Promise<void> {
  await BackgroundJobModel.updateOne(
    { _id: jobId },
    {
      $set: {
        status: "completed",
        leaseOwner: null,
        leaseExpiresAt: null,
        completedAt: new Date(),
        lastError: null,
      },
    }
  );
}

export async function failJob(
  job: IBackgroundJob,
  errorMessage: string,
  baseDelayMs = BASE_RETRY_DELAY_MS
): Promise<"requeued" | "dead_letter"> {
  const isDeadLetter = job.attempts >= job.maxAttempts;
  if (isDeadLetter) {
    await BackgroundJobModel.updateOne(
      { _id: job._id },
      {
        $set: {
          status: "dead_letter",
          leaseOwner: null,
          leaseExpiresAt: null,
          lastError: errorMessage.slice(0, 1000),
        },
      }
    );
    return "dead_letter";
  }

  const backoffMs = baseDelayMs * Math.pow(2, Math.max(0, job.attempts - 1));
  await BackgroundJobModel.updateOne(
    { _id: job._id },
    {
      $set: {
        status: "pending",
        leaseOwner: null,
        leaseExpiresAt: null,
        runAt: new Date(Date.now() + backoffMs),
        lastError: errorMessage.slice(0, 1000),
      },
    }
  );
  return "requeued";
}

async function executeJobHandler(job: IBackgroundJob): Promise<void> {
  switch (job.jobType) {
    case "send_email_notification": {
      const notificationId = String(job.payload?.notificationId ?? "");
      if (!mongoose.Types.ObjectId.isValid(notificationId)) {
        throw new Error("Missing or invalid notificationId in email job payload.");
      }
      const notification = await NotificationModel.findById(notificationId);
      if (!notification) return;

      const user = await UserModel.findById(notification.recipientUserId).select("email").lean();
      if (!user?.email) {
        await NotificationModel.updateOne(
          { _id: notification._id },
          { $set: { deliveryStatus: "failed", lastError: "Recipient email missing." } }
        );
        return;
      }

      await sendTransactionalEmail(
        buildGenericTransactionalEmail({
          to: user.email,
          subject: notification.title,
          body: notification.body,
        })
      );

      await NotificationModel.updateOne(
        { _id: notification._id },
        { $set: { deliveryStatus: "sent", sentAt: new Date(), lastError: null } }
      );
      return;
    }

    case "send_lead_acknowledgement_email": {
      const leadId = String(job.payload?.leadId ?? "");
      const targetLabel = String(job.payload?.targetLabel ?? "international physiotherapy career pathways");
      const leadRef = String(job.payload?.leadReference ?? leadId);
      const lead = await LeadModel.findOne({ leadId });
      if (!lead || !lead.email) return;

      if (env.NODE_ENV !== "test" && env.EMAIL_PROVIDER === "console") {
        await LeadModel.updateOne(
          { _id: lead._id },
          {
            $set: {
              "acknowledgementEmail.status": "skipped_unconfigured",
              "acknowledgementEmail.provider": "console",
              "acknowledgementEmail.lastError":
                "EMAIL_PROVIDER is configured as console; live email delivery skipped.",
            },
          }
        );
        return;
      }

      const registrationUrl = `${env.FRONTEND_URL.replace(/\/$/, "")}/register/`;
      try {
        const result = await sendTransactionalEmail(
          buildLeadAcknowledgementEmail({
            to: lead.email,
            fullName: lead.fullName,
            targetLabel,
            leadReference: leadRef,
            registrationUrl,
          })
        );
        await LeadModel.updateOne(
          { _id: lead._id },
          {
            $set: {
              "acknowledgementEmail.status": "sent",
              "acknowledgementEmail.provider": result.provider,
              "acknowledgementEmail.messageId": result.messageId ?? null,
              "acknowledgementEmail.sentAt": new Date(),
              "acknowledgementEmail.lastError": null,
            },
          }
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await LeadModel.updateOne(
          { _id: lead._id },
          {
            $set: {
              "acknowledgementEmail.status": "failed",
              "acknowledgementEmail.lastError": msg.slice(0, 400),
            },
          }
        );
        throw err;
      }
      return;
    }

    case "reconcile_expired_exams": {
      await reconcileExpiredAttempts();
      return;
    }

    case "expire_entitlements": {
      const now = new Date();
      const expiredDocs = await EntitlementModel.find({
        status: "active",
        validUntil: { $lt: now },
      }).lean();

      if (expiredDocs.length > 0) {
        await EntitlementModel.updateMany(
          { _id: { $in: expiredDocs.map((d) => d._id) } },
          { $set: { status: "expired" } }
        );

        for (const doc of expiredDocs) {
          const dedupeKey = `ent_expired_${String(doc._id)}`;
          await NotificationModel.updateOne(
            { dedupeKey },
            {
              $setOnInsert: {
                recipientUserId: doc.studentUserId,
                channel: "in_app",
                category: "transactional",
                eventType: "package_expiry",
                title: `Access Expired: ${doc.sourceItemCode}`,
                body: `Your validity window for ${doc.sourceItemCode} ended on ${new Date(
                  doc.validUntil
                ).toDateString()}.`,
                actionUrl: "/student/packages/",
                dedupeKey,
                deliveryStatus: "sent",
                sentAt: now,
              },
            },
            { upsert: true }
          );
        }
      }
      return;
    }

    case "study_missed_task_reminders": {
      const now = new Date();
      const activePlans = await StudyPlanModel.find({
        status: "active",
        "tasks.status": "pending",
        "tasks.dueDate": { $lt: now },
      });

      for (const plan of activePlans) {
        let missedCount = 0;
        for (const task of plan.tasks) {
          if (task.status === "pending" && new Date(task.dueDate) < now) {
            task.status = "missed";
            missedCount += 1;
          }
        }
        if (missedCount > 0) {
          await plan.save();
          const dayKey = now.toISOString().slice(0, 10);
          const dedupeKey = `missed_tasks_${String(plan.studentUserId)}_${dayKey}`;
          await NotificationModel.updateOne(
            { dedupeKey },
            {
              $setOnInsert: {
                recipientUserId: plan.studentUserId,
                channel: "in_app",
                category: "transactional",
                eventType: "study_reminder",
                title: `Study Planner Reminder (${plan.examCategory})`,
                body: `You have ${missedCount} overdue study task(s). Visit your Study Planner to reschedule or catch up.`,
                actionUrl: "/student/study-planner/",
                dedupeKey,
                deliveryStatus: "sent",
                sentAt: now,
              },
            },
            { upsert: true }
          );
        }
      }
      return;
    }

    case "payment_reconciliation": {
      const cutoff = new Date(Date.now() - 30 * 60 * 1000);
      await OrderModel.updateMany(
        { status: "payment_pending", updatedAt: { $lt: cutoff } },
        { $set: { status: "failed" } }
      );
      return;
    }

    case "send_whatsapp_notification": {
      const payload = job.payload as {
        recipientPhoneE164?: string | null;
        hasConsent?: boolean;
        templateName?: string;
        bodyParameters?: string[];
      };
      await sendWhatsAppTemplateMessage({
        recipientPhoneE164: payload.recipientPhoneE164 ?? null,
        hasMessagingConsent: Boolean(payload.hasConsent),
        templateName: payload.templateName,
        bodyParameters: Array.isArray(payload.bodyParameters) ? payload.bodyParameters : [],
      });
      return;
    }

    case "sync_google_meet_conference": {
      const appointmentId = String(job.payload?.appointmentId ?? "");
      if (appointmentId) {
        await syncGoogleMeetEventConference(appointmentId);
      }
      return;
    }

    case "custom_noop_fail_test": {
      throw new Error("Intentional failure for dead-letter retry test.");
    }
  }
}

export async function processDueJobs(
  workerId = WORKER_ID,
  maxBatch = 20,
  options?: { baseRetryDelayMs?: number }
): Promise<{ processed: number; succeeded: number; failed: number; deadLettered: number }> {
  let processed = 0;
  let succeeded = 0;
  let failed = 0;
  let deadLettered = 0;

  for (let i = 0; i < maxBatch; i += 1) {
    const job = await claimNextJob(workerId);
    if (!job) break;
    processed += 1;
    try {
      await executeJobHandler(job);
      await completeJob(job._id as mongoose.Types.ObjectId);
      succeeded += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const outcome = await failJob(job, msg, options?.baseRetryDelayMs ?? BASE_RETRY_DELAY_MS);
      if (outcome === "dead_letter") deadLettered += 1;
      else failed += 1;
    }
  }

  return { processed, succeeded, failed, deadLettered };
}

export function startJobWorker(): void {
  if (process.env.NODE_ENV === "test" || workerTimer) return;

  workerTimer = setInterval(() => {
    if (processingInProgress) return;
    processingInProgress = true;

    const minuteBucket = Math.floor(Date.now() / 60_000);
    void Promise.all([
      enqueueJob({
        jobType: "reconcile_expired_exams",
        dedupeKey: `cron_reconcile_exams_${minuteBucket}`,
      }),
      enqueueJob({
        jobType: "expire_entitlements",
        dedupeKey: `cron_expire_entitlements_${minuteBucket}`,
      }),
      enqueueJob({
        jobType: "study_missed_task_reminders",
        dedupeKey: `cron_missed_tasks_${Math.floor(Date.now() / (15 * 60_000))}`,
      }),
    ])
      .then(() => processDueJobs(WORKER_ID, 25))
      .catch((err) => {
        logger.error(
          { err: err instanceof Error ? err.message : String(err) },
          "Background job worker cycle error"
        );
      })
      .finally(() => {
        processingInProgress = false;
      });
  }, 30_000);

  if (workerTimer.unref) {
    workerTimer.unref();
  }
}

export function stopJobWorker(): void {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}
