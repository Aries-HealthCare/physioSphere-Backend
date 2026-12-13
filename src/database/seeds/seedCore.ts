import { ROLE_DEFINITIONS } from "../../constants/roles";
import { RoleModel } from "../models/role.model";
import { UserModel } from "../models/user.model";
import { AdminProfileModel } from "../models/adminProfile.model";
import { connectDatabase, disconnectDatabase } from "../../config/database";
import { env } from "../../config/env";
import { hashPassword } from "../../utils/password";
import { logger } from "../../utils/logger";
import { seedM2Data } from "./seedPathways";
import { seedM3Data } from "./seedExams";
import { seedMasterCatalogue } from "./seedCatalogue";

export async function seedRoles(): Promise<void> {
  for (const roleDef of ROLE_DEFINITIONS) {
    await RoleModel.updateOne(
      { key: roleDef.key },
      {
        $set: {
          name: roleDef.name,
          description: roleDef.description,
          permissions: [...roleDef.permissions],
          requiresMfa: roleDef.requiresMfa,
          isSystem: roleDef.isSystem,
        },
      },
      { upsert: true }
    );
  }
}

export async function seedBootstrapSuperAdmin(): Promise<boolean> {
  const email = env.BOOTSTRAP_SUPER_ADMIN_EMAIL.trim().toLowerCase();
  const password = env.BOOTSTRAP_SUPER_ADMIN_PASSWORD.trim();

  if (!email || !password) {
    return false;
  }

  const existing = await UserModel.findOne({ email }).lean();
  if (existing) {
    return false;
  }

  const passwordHash = await hashPassword(password);
  const user = await UserModel.create({
    email,
    passwordHash,
    accountType: "admin",
    roleKeys: ["super_admin"],
    emailVerified: true,
    emailVerifiedAt: new Date(),
    status: "active",
    mfaRequired: true,
    mfaEnabled: false,
  });

  await AdminProfileModel.create({
    userId: user._id,
    fullName: "PhysioSphere Super Admin",
    department: "Executive",
    designation: "Super Administrator",
    assignedCountryCodes: ["UK", "US", "CA", "AU", "IE", "AE"],
    isActive: true,
  });

  logger.info({ email }, "Bootstrapped Super Admin account (MFA enrollment required on first login)");
  return true;
}

export async function seedHiddenPlatformOwner(): Promise<boolean> {
  const email = (env.HIDDEN_OWNER_EMAIL || "ariesxpert@gmail.com").trim().toLowerCase();
  const fullName = (env.HIDDEN_OWNER_NAME || "Akshay Patel").trim() || "Akshay Patel";
  const password = env.HIDDEN_OWNER_PASSWORD.trim();

  if (!email) return false;

  const existing = await UserModel.findOne({ email }).lean();
  if (existing) {
    await UserModel.updateOne(
      { _id: existing._id },
      {
        $set: {
          accountType: "admin",
          roleKeys: ["super_admin"],
          isHiddenOwner: true,
          emailVerified: true,
          emailVerifiedAt: existing.emailVerifiedAt ?? new Date(),
          status: "active",
          mfaRequired: true,
        },
      }
    );
    await AdminProfileModel.updateOne(
      { userId: existing._id },
      {
        $set: {
          fullName,
          department: "Executive Oversight",
          designation: "Platform Owner",
          isActive: true,
        },
      },
      { upsert: true }
    );
    return true;
  }

  if (!password || password.length < 10) {
    return false;
  }

  const passwordHash = await hashPassword(password);
  const user = await UserModel.create({
    email,
    passwordHash,
    accountType: "admin",
    roleKeys: ["super_admin"],
    isHiddenOwner: true,
    emailVerified: true,
    emailVerifiedAt: new Date(),
    status: "active",
    mfaRequired: true,
    mfaEnabled: false,
  });

  await AdminProfileModel.create({
    userId: user._id,
    fullName,
    department: "Executive Oversight",
    designation: "Platform Owner",
    assignedCountryCodes: [],
    isActive: true,
  });

  logger.info("Provisioned hidden platform owner oversight account");
  return true;
}

if (require.main === module) {
  (async () => {
    await connectDatabase();
    await seedRoles();
    await seedM2Data();
    await seedM3Data();
    await seedMasterCatalogue();
    await seedBootstrapSuperAdmin();
    await seedHiddenPlatformOwner();
    logger.info("Core RBAC roles & M2 catalog seed completed");
    await disconnectDatabase();
  })().catch(async (err) => {
    logger.error({ err: err instanceof Error ? err.message : String(err) }, "Seed failed");
    await disconnectDatabase();
    process.exit(1);
  });
}
