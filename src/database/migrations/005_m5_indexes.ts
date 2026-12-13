import { AuditLogModel } from "../models/auditLog.model";
import { ContentItemModel } from "../models/contentItem.model";
import { ExaminationAttemptModel } from "../models/examinationAttempt.model";
import { MessageTemplateModel } from "../models/messageTemplate.model";
import { NotificationModel } from "../models/notification.model";
import { SupportTicketModel } from "../models/supportTicket.model";

export const migration005 = {
  version: "005_m5_indexes",
  description:
    "Ensure compound indexes for Content CMS, Message Templates, Exam Integrity telemetry, Notifications, Support Tickets, and Audit Logs",
  async up(): Promise<void> {
    await Promise.all([
      ContentItemModel.createIndexes(),
      MessageTemplateModel.createIndexes(),
      ExaminationAttemptModel.createIndexes(),
      NotificationModel.createIndexes(),
      SupportTicketModel.createIndexes(),
      AuditLogModel.createIndexes(),
    ]);
  },
};
