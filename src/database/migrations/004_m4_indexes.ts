import { AppointmentModel } from "../models/appointment.model";
import { BackgroundJobModel } from "../models/backgroundJob.model";
import { CoachingProgrammeModel } from "../models/coachingProgramme.model";
import { InternalNoteModel } from "../models/internalNote.model";
import { MentorAssignmentModel } from "../models/mentorAssignment.model";
import { NotificationModel } from "../models/notification.model";
import { ReadinessAssessmentModel } from "../models/readinessAssessment.model";
import { StudentGuidanceModel } from "../models/studentGuidance.model";
import { StudyPlanModel } from "../models/studyPlan.model";
import { SupportTicketModel } from "../models/supportTicket.model";

export const migration004 = {
  version: "004_m4_indexes",
  description:
    "Ensure unique, compound, and sparse indexes for Readiness, Study Planner, CRM, Notifications, Support, and Background Jobs",
  async up(): Promise<void> {
    await Promise.all([
      ReadinessAssessmentModel.createIndexes(),
      StudyPlanModel.createIndexes(),
      MentorAssignmentModel.createIndexes(),
      StudentGuidanceModel.createIndexes(),
      InternalNoteModel.createIndexes(),
      CoachingProgrammeModel.createIndexes(),
      AppointmentModel.createIndexes(),
      NotificationModel.createIndexes(),
      SupportTicketModel.createIndexes(),
      BackgroundJobModel.createIndexes(),
    ]);
  },
};
