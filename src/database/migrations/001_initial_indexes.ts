import { CounterModel } from "../models/counter.model";
import { RoleModel } from "../models/role.model";
import { UserModel } from "../models/user.model";
import { StudentProfileModel } from "../models/studentProfile.model";
import { AdminProfileModel } from "../models/adminProfile.model";
import { SessionModel } from "../models/session.model";
import { VerificationTokenModel } from "../models/verificationToken.model";
import { PasswordResetTokenModel } from "../models/passwordResetToken.model";
import { AuditLogModel } from "../models/auditLog.model";
import { LeadModel } from "../models/lead.model";

export const migration001 = {
  version: "001_initial_indexes",
  description: "Ensure non-destructive unique, compound, and TTL indexes for Phase 01-04 core collections",
  async up(): Promise<void> {
    await Promise.all([
      CounterModel.createIndexes(),
      RoleModel.createIndexes(),
      UserModel.createIndexes(),
      StudentProfileModel.createIndexes(),
      AdminProfileModel.createIndexes(),
      SessionModel.createIndexes(),
      VerificationTokenModel.createIndexes(),
      PasswordResetTokenModel.createIndexes(),
      AuditLogModel.createIndexes(),
      LeadModel.createIndexes(),
    ]);
  },
};
