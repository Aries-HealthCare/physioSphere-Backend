import mongoose from "mongoose";
import { AdminProfileModel } from "../../database/models/adminProfile.model";
import { ClinicalCaseModel } from "../../database/models/clinicalCase.model";
import { CoachingProgrammeModel } from "../../database/models/coachingProgramme.model";
import { ConsultationRequestModel } from "../../database/models/consultationRequest.model";
import { CoruCaseModel } from "../../database/models/coruCase.model";
import { ExaminationModel } from "../../database/models/examination.model";
import { ExaminationAttemptModel } from "../../database/models/examinationAttempt.model";
import { ExaminationResultModel } from "../../database/models/examinationResult.model";
import { HcpcSopMappingModel } from "../../database/models/hcpcSopMapping.model";
import { InvoiceModel } from "../../database/models/invoice.model";
import { LeadModel } from "../../database/models/lead.model";
import { MentorAssignmentModel } from "../../database/models/mentorAssignment.model";
import { OrderModel } from "../../database/models/order.model";
import { PaymentModel } from "../../database/models/payment.model";
import { QuestionModel } from "../../database/models/question.model";
import { RefundModel } from "../../database/models/refund.model";
import { StudentDocumentModel } from "../../database/models/studentDocument.model";
import { StudentPathwayModel } from "../../database/models/studentPathway.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { StudyPlanModel } from "../../database/models/studyPlan.model";
import { SupportTicketModel } from "../../database/models/supportTicket.model";
import { SystemSettingModel } from "../../database/models/systemSetting.model";
import { hasPermission } from "../../middleware/rbac";

export type EmployeeWorkspaceType =
  | "super_admin"
  | "professor"
  | "mentor"
  | "counsellor"
  | "finance"
  | "examination"
  | "documentation"
  | "support"
  | "custom";

export interface WorkspaceNavSubItem {
  label: string;
  href: string;
  counterKey?: string;
  requiredPermission?: string;
}

export interface WorkspaceNavItem {
  label: string;
  href: string;
  matchPaths: string[];
  iconKey: string;
  badge?: string;
  counterKey?: string;
  requiredPermission?: string;
  children?: WorkspaceNavSubItem[];
}

export interface WorkspaceNavGroup {
  groupTitle: string;
  items: WorkspaceNavItem[];
}

function cleanHrefPath(href: string): string {
  const path = href.split("?")[0] || "/admin/";
  return path.endsWith("/") ? path : `${path}/`;
}

function filterGroupsByPermissions(
  groups: WorkspaceNavGroup[],
  permissions: string[]
): WorkspaceNavGroup[] {
  return groups
    .map((group) => ({
      ...group,
      items: group.items
        .filter((item) => !item.requiredPermission || hasPermission(permissions, item.requiredPermission))
        .map((item) => ({
          ...item,
          children: item.children?.filter(
            (sub) => !sub.requiredPermission || hasPermission(permissions, sub.requiredPermission)
          ),
        })),
    }))
    .filter((group) => group.items.length > 0);
}

function collectAllowedPaths(groups: WorkspaceNavGroup[], permissions: string[]): string[] {
  const paths = new Set<string>(["/admin/"]);
  for (const g of groups) {
    for (const item of g.items) {
      paths.add(cleanHrefPath(item.href));
      for (const mp of item.matchPaths) {
        paths.add(mp.endsWith("/") ? mp : `${mp}/`);
      }
      for (const sub of item.children || []) {
        paths.add(cleanHrefPath(sub.href));
      }
    }
  }
  if (hasPermission(permissions, "students:read") || hasPermission(permissions, "students:read_assigned")) {
    paths.add("/admin/crm/");
  }
  return Array.from(paths);
}

function detectWorkspaceType(roleKeys: string[], permissions: string[]): EmployeeWorkspaceType {
  if (permissions.includes("*")) {
    return "super_admin";
  }

  const has = (p: string) => hasPermission(permissions, p);

  // Use role-capability affinity combined with strict effective permission checks
  if ((roleKeys.includes("mentor") || roleKeys.includes("clinical_mentor")) && (has("guidance:write") || has("study_planner:write"))) {
    return "mentor";
  }
  if ((roleKeys.includes("professor") || roleKeys.includes("teacher")) && (has("guidance:write") || has("study_planner:write") || has("questions:read"))) {
    return "professor";
  }
  if ((has("finance:read") || has("analytics:revenue")) && !has("students:read") && !has("exams:write")) {
    return "finance";
  }
  if ((has("exams:write") || has("exams:publish") || has("questions:write")) && !has("finance:read")) {
    return "examination";
  }
  if ((has("documents:review") || has("hcpc:review")) && !has("leads:write") && !has("finance:read")) {
    return "documentation";
  }
  if (has("leads:read") && (has("leads:write") || has("consultations:read")) && !has("users:manage") && !has("documents:review")) {
    return "counsellor";
  }
  if ((has("support:read") || has("support:write")) && !has("leads:write") && !has("finance:read") && !has("exams:write")) {
    return "support";
  }
  if (has("study_planner:write") && has("pathways:read") && !has("questions:read")) {
    return "mentor";
  }
  if (has("study_planner:write") || (has("guidance:write") && has("questions:read"))) {
    return "professor";
  }

  return "custom";
}

function buildSection7SuperAdminGroups(): WorkspaceNavGroup[] {
  return [
    {
      groupTitle: "Executive Workspace",
      items: [
        { label: "Dashboard", href: "/admin/", matchPaths: ["/admin/"], iconKey: "dashboard" },
        {
          label: "Lead Management",
          href: "/admin/leads/",
          matchPaths: ["/admin/leads/"],
          iconKey: "leads",
          counterKey: "pendingConsultations",
          requiredPermission: "leads:read",
          children: [
            { label: "All Leads & Pipeline", href: "/admin/leads/?tab=leads", requiredPermission: "leads:read" },
            { label: "Consultations", href: "/admin/leads/?tab=consultations", requiredPermission: "consultations:read", counterKey: "pendingConsultations" },
            { label: "Conversion Reports", href: "/admin/leads/?tab=reports", requiredPermission: "leads:read" },
          ],
        },
        {
          label: "Student Management",
          href: "/admin/students/",
          matchPaths: ["/admin/students/", "/admin/students/new/", "/admin/students/verification/", "/admin/students/bulk-actions/", "/admin/students/segments/", "/admin/crm/"],
          iconKey: "students",
          counterKey: "unverifiedStudents",
          requiredPermission: "students:read",
          children: [
            { label: "All Students", href: "/admin/students/", requiredPermission: "students:read" },
            { label: "Add New Student", href: "/admin/students/new/", requiredPermission: "students:write" },
            { label: "Student Verification", href: "/admin/students/verification/", requiredPermission: "students:read", counterKey: "unverifiedStudents" },
            { label: "Bulk Actions", href: "/admin/students/bulk-actions/", requiredPermission: "students:write" },
            { label: "Tags & Segments", href: "/admin/students/segments/", requiredPermission: "students:read" },
            { label: "Student 360 CRM", href: "/admin/crm/", requiredPermission: "students:read" },
          ],
        },
        {
          label: "Paths & Steps",
          href: "/admin/pathways/",
          matchPaths: ["/admin/pathways/", "/admin/compliance/"],
          iconKey: "pathways",
          counterKey: "pendingDocuments",
          requiredPermission: "pathways:read",
          children: [
            { label: "Countries & Authorities", href: "/admin/pathways/?tab=countries", requiredPermission: "pathways:read" },
            { label: "Pathway Builder", href: "/admin/pathways/", requiredPermission: "pathways:read" },
            { label: "Student Pathways", href: "/admin/pathways/?tab=student-pathways", requiredPermission: "pathways:read" },
            { label: "Document Reviews", href: "/admin/compliance/?tab=documents", requiredPermission: "documents:review", counterKey: "pendingDocuments" },
            { label: "HCPC SOP Mapping", href: "/admin/compliance/?tab=hcpc", requiredPermission: "hcpc:review" },
            { label: "CORU Assistance", href: "/admin/compliance/?tab=coru", requiredPermission: "documents:review" },
          ],
        },
      ],
    },
    {
      groupTitle: "Commerce & Examinations",
      items: [
        {
          label: "Packages & Services",
          href: "/admin/commerce/?tab=services",
          matchPaths: ["/admin/commerce/"],
          iconKey: "packages",
          requiredPermission: "pricing:read",
          children: [
            { label: "Service Catalogue", href: "/admin/commerce/?tab=services", requiredPermission: "pricing:read" },
            { label: "Predefined Packages", href: "/admin/commerce/?tab=predefined_packages", requiredPermission: "pricing:read" },
            { label: "Student Custom Packages", href: "/admin/commerce/?tab=custom_packages", requiredPermission: "pricing:read" },
            { label: "Coupons & Promotions", href: "/admin/commerce/?tab=coupons", requiredPermission: "pricing:read" },
          ],
        },
        {
          label: "Mock Tests",
          href: "/admin/exams/",
          matchPaths: ["/admin/exams/"],
          iconKey: "exams",
          requiredPermission: "exams:read",
          children: [
            { label: "Question Bank", href: "/admin/exams/?tab=questions", requiredPermission: "questions:read" },
            { label: "Clinical Case Bank", href: "/admin/exams/?tab=cases", requiredPermission: "clinical_cases:read" },
            { label: "Examination Builder", href: "/admin/exams/?tab=builder", requiredPermission: "exams:read" },
            { label: "XML Import Centre", href: "/admin/exams/?tab=imports", requiredPermission: "questions:write" },
          ],
        },
        {
          label: "Exam Configurations",
          href: "/admin/exam-configurations/",
          matchPaths: ["/admin/exam-configurations/"],
          iconKey: "sliders",
          requiredPermission: "exams:read",
        },
        {
          label: "Payments & Pricing",
          href: "/admin/revenue/",
          matchPaths: ["/admin/revenue/"],
          iconKey: "payments",
          badge: "₹10L",
          requiredPermission: "analytics:revenue",
          children: [
            { label: "Revenue Command", href: "/admin/revenue/", requiredPermission: "analytics:revenue" },
            { label: "Orders & Payments", href: "/admin/commerce/?tab=payments", requiredPermission: "finance:read" },
            { label: "Regional Pricing Matrix", href: "/admin/commerce/?tab=pricing", requiredPermission: "pricing:read" },
          ],
        },
        { label: "Invoices", href: "/admin/invoices/", matchPaths: ["/admin/invoices/"], iconKey: "invoices", requiredPermission: "finance:read" },
        { label: "Refunds & Reconciliation", href: "/admin/refunds/", matchPaths: ["/admin/refunds/"], iconKey: "refunds", requiredPermission: "finance:read" },
      ],
    },
    {
      groupTitle: "Business Operations",
      items: [
        {
          label: "Professors & Mentorship",
          href: "/admin/mentorship/",
          matchPaths: ["/admin/mentorship/"],
          iconKey: "mentorship",
          requiredPermission: "students:read",
          children: [
            { label: "Mentors & Professors", href: "/admin/mentorship/?tab=mentors", requiredPermission: "students:read" },
            { label: "Coaching Programs", href: "/admin/mentorship/?tab=coaching", requiredPermission: "students:read" },
            { label: "Study Planner", href: "/admin/mentorship/?tab=planner", requiredPermission: "students:read" },
            { label: "Appointments", href: "/admin/mentorship/?tab=appointments", requiredPermission: "students:read" },
          ],
        },
        {
          label: "Reports & Analytics",
          href: "/admin/analytics/",
          matchPaths: ["/admin/analytics/"],
          iconKey: "analytics",
          counterKey: "activeInterventions",
          requiredPermission: "analytics:read",
          children: [
            { label: "Business Intelligence", href: "/admin/analytics/?tab=bi", requiredPermission: "analytics:read" },
            { label: "Readiness Analytics", href: "/admin/analytics/?tab=readiness", requiredPermission: "analytics:read" },
            { label: "Intervention Centre", href: "/admin/analytics/?tab=interventions", requiredPermission: "analytics:read", counterKey: "activeInterventions" },
            { label: "Attempts & Results", href: "/admin/analytics/?tab=attempts", requiredPermission: "analytics:read" },
          ],
        },
        { label: "Communications", href: "/admin/communications/", matchPaths: ["/admin/communications/"], iconKey: "communications", requiredPermission: "support:read" },
        { label: "Support Tickets", href: "/admin/support/", matchPaths: ["/admin/support/"], iconKey: "support", counterKey: "openTickets", requiredPermission: "support:read" },
      ],
    },
    {
      groupTitle: "Administration",
      items: [
        { label: "Admin Management", href: "/admin/admin-management/", matchPaths: ["/admin/admin-management/"], iconKey: "admin_users", requiredPermission: "users:read" },
        { label: "Role Management", href: "/admin/roles/", matchPaths: ["/admin/roles/"], iconKey: "roles", requiredPermission: "roles:read" },
        { label: "Website Content", href: "/admin/content/", matchPaths: ["/admin/content/"], iconKey: "content", requiredPermission: "roles:read" },
        { label: "System Health", href: "/admin/system-health/", matchPaths: ["/admin/system-health/"], iconKey: "health", counterKey: "deadLetterJobs", requiredPermission: "audit:read" },
        { label: "System Settings", href: "/admin/settings/", matchPaths: ["/admin/settings/", "/admin/operations/"], iconKey: "settings", requiredPermission: "audit:read" },
        { label: "Audit Logs", href: "/admin/audit-logs/", matchPaths: ["/admin/audit-logs/", "/admin/governance/"], iconKey: "audit", requiredPermission: "audit:read" },
      ],
    },
  ];
}

function buildRoleSpecificGroups(
  workspaceType: EmployeeWorkspaceType,
  permissions: string[]
): WorkspaceNavGroup[] {
  if (workspaceType === "super_admin") {
    return buildSection7SuperAdminGroups();
  }

  if (workspaceType === "professor") {
    return filterGroupsByPermissions(
      [
        {
          groupTitle: "Professor Workspace",
          items: [
            { label: "Dashboard", href: "/admin/", matchPaths: ["/admin/"], iconKey: "dashboard" },
            { label: "My Students", href: "/admin/students/", matchPaths: ["/admin/students/", "/admin/crm/"], iconKey: "students", requiredPermission: "students:read_assigned" },
            { label: "My Classes", href: "/admin/mentorship/?tab=coaching", matchPaths: ["/admin/mentorship/"], iconKey: "mentorship", requiredPermission: "study_planner:write" },
            { label: "Teaching Calendar", href: "/admin/mentorship/?tab=appointments", matchPaths: ["/admin/mentorship/"], iconKey: "calendar", requiredPermission: "study_planner:write" },
            { label: "Study Materials & Plans", href: "/admin/mentorship/?tab=planner", matchPaths: ["/admin/mentorship/"], iconKey: "planner", requiredPermission: "study_planner:write" },
            { label: "Question Bank", href: "/admin/exams/?tab=questions", matchPaths: ["/admin/exams/"], iconKey: "exams", requiredPermission: "questions:read" },
            { label: "Examination Results", href: "/admin/analytics/?tab=results", matchPaths: ["/admin/analytics/"], iconKey: "analytics", requiredPermission: "analytics:read" },
            { label: "Student Performance", href: "/admin/analytics/?tab=readiness", matchPaths: ["/admin/analytics/"], iconKey: "analytics", requiredPermission: "analytics:read" },
            { label: "Consultation Sessions", href: "/admin/mentorship/?tab=appointments", matchPaths: ["/admin/mentorship/"], iconKey: "consultations", requiredPermission: "consultations:read" },
            { label: "Communications", href: "/admin/communications/", matchPaths: ["/admin/communications/"], iconKey: "communications", requiredPermission: "support:read" },
          ],
        },
      ],
      permissions
    );
  }

  if (workspaceType === "mentor") {
    return filterGroupsByPermissions(
      [
        {
          groupTitle: "Mentorship Workspace",
          items: [
            { label: "Dashboard", href: "/admin/", matchPaths: ["/admin/"], iconKey: "dashboard" },
            { label: "Assigned Students", href: "/admin/students/", matchPaths: ["/admin/students/"], iconKey: "students", requiredPermission: "students:read_assigned" },
            { label: "Student Journeys", href: "/admin/pathways/?tab=student-pathways", matchPaths: ["/admin/pathways/"], iconKey: "pathways", requiredPermission: "pathways:read" },
            { label: "Study Plans", href: "/admin/mentorship/?tab=planner", matchPaths: ["/admin/mentorship/"], iconKey: "planner", requiredPermission: "study_planner:write" },
            { label: "One-on-One Consultations", href: "/admin/mentorship/?tab=appointments", matchPaths: ["/admin/mentorship/"], iconKey: "consultations", requiredPermission: "consultations:read" },
            { label: "Student Performance", href: "/admin/analytics/?tab=readiness", matchPaths: ["/admin/analytics/"], iconKey: "analytics", requiredPermission: "analytics:read" },
            { label: "Mentor Recommendations", href: "/admin/crm/", matchPaths: ["/admin/crm/"], iconKey: "mentorship", requiredPermission: "guidance:write" },
            { label: "Progress Reports", href: "/admin/analytics/?tab=bi", matchPaths: ["/admin/analytics/"], iconKey: "analytics", requiredPermission: "analytics:read" },
            { label: "Communications", href: "/admin/communications/", matchPaths: ["/admin/communications/"], iconKey: "communications", requiredPermission: "support:read" },
          ],
        },
      ],
      permissions
    );
  }

  if (workspaceType === "counsellor") {
    return filterGroupsByPermissions(
      [
        {
          groupTitle: "Admissions & Counselling",
          items: [
            { label: "Dashboard", href: "/admin/", matchPaths: ["/admin/"], iconKey: "dashboard" },
            { label: "My Leads & Pipeline", href: "/admin/leads/?tab=leads", matchPaths: ["/admin/leads/"], iconKey: "leads", requiredPermission: "leads:read" },
            { label: "Country Guidance", href: "/admin/leads/?tab=consultations", matchPaths: ["/admin/leads/"], iconKey: "consultations", requiredPermission: "consultations:read" },
            { label: "Package Recommendations", href: "/admin/commerce/?tab=predefined_packages", matchPaths: ["/admin/commerce/"], iconKey: "packages", requiredPermission: "packages:read" },
            { label: "Admissions", href: "/admin/students/", matchPaths: ["/admin/students/", "/admin/crm/"], iconKey: "students", requiredPermission: "students:read" },
            { label: "Conversion Reports", href: "/admin/leads/?tab=reports", matchPaths: ["/admin/leads/"], iconKey: "analytics", requiredPermission: "leads:read" },
            { label: "Communications", href: "/admin/communications/", matchPaths: ["/admin/communications/"], iconKey: "communications", requiredPermission: "support:read" },
          ],
        },
      ],
      permissions
    );
  }

  if (workspaceType === "finance") {
    return filterGroupsByPermissions(
      [
        {
          groupTitle: "Finance Workspace",
          items: [
            { label: "Financial Overview", href: "/admin/", matchPaths: ["/admin/"], iconKey: "dashboard" },
            { label: "Orders & Payments", href: "/admin/commerce/?tab=payments", matchPaths: ["/admin/commerce/"], iconKey: "payments", requiredPermission: "finance:read" },
            { label: "Pricing Matrix", href: "/admin/commerce/?tab=pricing", matchPaths: ["/admin/commerce/"], iconKey: "packages", requiredPermission: "pricing:read" },
            { label: "Invoices", href: "/admin/invoices/", matchPaths: ["/admin/invoices/"], iconKey: "invoices", requiredPermission: "finance:read" },
            { label: "Refunds & Reconciliation", href: "/admin/refunds/", matchPaths: ["/admin/refunds/"], iconKey: "refunds", requiredPermission: "finance:read" },
            { label: "Financial Reports", href: "/admin/revenue/", matchPaths: ["/admin/revenue/"], iconKey: "analytics", requiredPermission: "analytics:revenue" },
            { label: "Audit Logs", href: "/admin/audit-logs/", matchPaths: ["/admin/audit-logs/"], iconKey: "audit", requiredPermission: "audit:read" },
          ],
        },
      ],
      permissions
    );
  }

  if (workspaceType === "examination") {
    return filterGroupsByPermissions(
      [
        {
          groupTitle: "Examination Workspace",
          items: [
            { label: "Examination Dashboard", href: "/admin/", matchPaths: ["/admin/"], iconKey: "dashboard" },
            { label: "Mock Tests", href: "/admin/exams/", matchPaths: ["/admin/exams/"], iconKey: "exams", requiredPermission: "exams:read" },
            { label: "Question Banks", href: "/admin/exams/?tab=questions", matchPaths: ["/admin/exams/"], iconKey: "exams", requiredPermission: "questions:read" },
            { label: "Clinical Case Bank", href: "/admin/exams/?tab=cases", matchPaths: ["/admin/exams/"], iconKey: "exams", requiredPermission: "clinical_cases:read" },
            { label: "XML Import Centre", href: "/admin/exams/?tab=imports", matchPaths: ["/admin/exams/"], iconKey: "exams", requiredPermission: "questions:write" },
            { label: "Exam Configurations", href: "/admin/exam-configurations/", matchPaths: ["/admin/exam-configurations/"], iconKey: "sliders", requiredPermission: "exams:read" },
            { label: "Examination Builder", href: "/admin/exams/?tab=builder", matchPaths: ["/admin/exams/"], iconKey: "exams", requiredPermission: "exams:write" },
            { label: "Attempts & Analysis", href: "/admin/analytics/?tab=attempts", matchPaths: ["/admin/analytics/"], iconKey: "analytics", requiredPermission: "analytics:read" },
          ],
        },
      ],
      permissions
    );
  }

  if (workspaceType === "documentation") {
    return filterGroupsByPermissions(
      [
        {
          groupTitle: "Documentation & Compliance",
          items: [
            { label: "Dashboard", href: "/admin/", matchPaths: ["/admin/"], iconKey: "dashboard" },
            { label: "Assigned Students", href: "/admin/students/", matchPaths: ["/admin/students/", "/admin/crm/"], iconKey: "students", requiredPermission: "students:read" },
            { label: "Document Management", href: "/admin/compliance/?tab=documents", matchPaths: ["/admin/compliance/"], iconKey: "pathways", requiredPermission: "documents:review" },
            { label: "HCPC SOP Mapping", href: "/admin/compliance/?tab=hcpc", matchPaths: ["/admin/compliance/"], iconKey: "pathways", requiredPermission: "hcpc:review" },
            { label: "CORU Applications", href: "/admin/compliance/?tab=coru", matchPaths: ["/admin/compliance/"], iconKey: "pathways", requiredPermission: "documents:review" },
            { label: "Student Pathways", href: "/admin/pathways/?tab=student-pathways", matchPaths: ["/admin/pathways/"], iconKey: "pathways", requiredPermission: "pathways:read" },
            { label: "Communications", href: "/admin/communications/", matchPaths: ["/admin/communications/"], iconKey: "communications", requiredPermission: "support:read" },
          ],
        },
      ],
      permissions
    );
  }

  if (workspaceType === "support") {
    return filterGroupsByPermissions(
      [
        {
          groupTitle: "Support Operations",
          items: [
            { label: "Dashboard", href: "/admin/", matchPaths: ["/admin/"], iconKey: "dashboard" },
            { label: "Open Support Tickets", href: "/admin/support/", matchPaths: ["/admin/support/"], iconKey: "support", requiredPermission: "support:read" },
            { label: "Student Lookup", href: "/admin/students/", matchPaths: ["/admin/students/", "/admin/crm/"], iconKey: "students", requiredPermission: "students:read" },
            { label: "Communications", href: "/admin/communications/", matchPaths: ["/admin/communications/"], iconKey: "communications", requiredPermission: "support:read" },
          ],
        },
      ],
      permissions
    );
  }

  // Dynamic Custom / Hybrid Role Workspace: built purely from granted backend permissions!
  return filterGroupsByPermissions(buildSection7SuperAdminGroups(), permissions);
}

const WORKSPACE_LABELS: Record<
  EmployeeWorkspaceType,
  { title: string; subtitle: string; badge: string }
> = {
  super_admin: {
    title: "Super Admin",
    subtitle: "Platform Control",
    badge: "Unrestricted Governance",
  },
  professor: {
    title: "Professor Workspace",
    subtitle: "Classes & Clinical Academics",
    badge: "Teaching & Assessments",
  },
  mentor: {
    title: "Mentor Workspace",
    subtitle: "Student Journeys & Study Plans",
    badge: "Mentorship & Readiness",
  },
  counsellor: {
    title: "Counsellor Workspace",
    subtitle: "Lead Pipeline & Admissions",
    badge: "Sales & Country Guidance",
  },
  finance: {
    title: "Finance Workspace",
    subtitle: "Payments, Invoices & Refunds",
    badge: "Financial Operations",
  },
  examination: {
    title: "Exam Manager",
    subtitle: "Question Banks & CBT Config",
    badge: "Examination Engine",
  },
  documentation: {
    title: "Documentation Desk",
    subtitle: "Verification, HCPC & CORU",
    badge: "Regulatory Compliance",
  },
  support: {
    title: "Support Desk",
    subtitle: "Student Tickets & Enquiries",
    badge: "Student Support",
  },
  custom: {
    title: "Custom Workspace",
    subtitle: "Permission-Scoped Panel",
    badge: "Custom RBAC Role",
  },
};

export async function getEmployeeWorkspacePayload(params: {
  userId: string;
  roleKeys: string[];
  permissions: string[];
}) {
  const { userId, roleKeys, permissions } = params;
  const adminProfile = await AdminProfileModel.findOne({ userId }).lean();
  const workspaceType = detectWorkspaceType(roleKeys, permissions);
  const meta = WORKSPACE_LABELS[workspaceType];
  const navigationGroups = buildRoleSpecificGroups(workspaceType, permissions);
  const allowedPaths = collectAllowedPaths(navigationGroups, permissions);

  const assignedCountryCodes = adminProfile?.assignedCountryCodes ?? [];
  const countryScopeFilter =
    assignedCountryCodes.length > 0 && !permissions.includes("*")
      ? { targetCountryCode: { $in: assignedCountryCodes } }
      : {};

  // Determine student scope for professor / mentor
  let assignedStudentUserIds: mongoose.Types.ObjectId[] = [];
  if (
    (workspaceType === "professor" || workspaceType === "mentor") &&
    !hasPermission(permissions, "students:read")
  ) {
    const [mentorLinks, profileLinks] = await Promise.all([
      MentorAssignmentModel.find({ mentorUserId: userId, status: "active" })
        .select("studentUserId")
        .lean(),
      Promise.resolve(adminProfile?.assignedStudentUserIds ?? []),
    ]);
    const idSet = new Set<string>([
      ...mentorLinks.map((m) => String(m.studentUserId)),
      ...profileLinks.map((id) => String(id)),
    ]);
    assignedStudentUserIds = Array.from(idSet)
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));
  }

  let kpis: Record<string, unknown> = {};
  let summaryList: unknown[] = [];
  let secondaryList: unknown[] = [];

  if (workspaceType === "professor") {
    const studentFilter =
      assignedStudentUserIds.length > 0
        ? { userId: { $in: assignedStudentUserIds } }
        : hasPermission(permissions, "students:read")
        ? countryScopeFilter
        : { userId: { $in: [] } };

    const [assignedStudents, activeClasses, studyPlansCount, examResults] = await Promise.all([
      StudentProfileModel.find(studentFilter)
        .select("userId studentId fullName targetCountryCode targetAuthorityCode targetExamCode academicVerificationStatus")
        .limit(12)
        .lean(),
      CoachingProgrammeModel.countDocuments({ status: "active" }),
      StudyPlanModel.countDocuments(
        assignedStudentUserIds.length > 0 ? { studentUserId: { $in: assignedStudentUserIds } } : {}
      ),
      ExaminationResultModel.find(
        assignedStudentUserIds.length > 0 ? { studentUserId: { $in: assignedStudentUserIds } } : {}
      )
        .sort({ scoredAt: -1 })
        .limit(10)
        .select("studentId examCode examTitle percentage weakTopics scoredAt")
        .lean(),
    ]);

    const avgScore =
      examResults.length > 0
        ? Math.round(examResults.reduce((acc, r) => acc + (r.percentage || 0), 0) / examResults.length)
        : 0;

    kpis = {
      assignedStudentsCount: assignedStudents.length,
      activeClassesCount: activeClasses,
      studyPlansCount,
      averageScorePercent: avgScore,
      assessmentsReviewed: examResults.length,
    };
    summaryList = assignedStudents;
    secondaryList = examResults;
  } else if (workspaceType === "mentor") {
    const studentFilter =
      assignedStudentUserIds.length > 0
        ? { userId: { $in: assignedStudentUserIds } }
        : hasPermission(permissions, "students:read")
        ? countryScopeFilter
        : { userId: { $in: [] } };

    const [mentees, activePathways, studyPlansCount, consultations] = await Promise.all([
      StudentProfileModel.find(studentFilter)
        .select("userId studentId fullName destinationDecision targetCountryCode targetAuthorityCode profileVerificationStatus")
        .limit(12)
        .lean(),
      StudentPathwayModel.countDocuments({
        status: "active",
        ...(assignedStudentUserIds.length > 0 ? { studentUserId: { $in: assignedStudentUserIds } } : {}),
      }),
      StudyPlanModel.countDocuments(
        assignedStudentUserIds.length > 0 ? { studentUserId: { $in: assignedStudentUserIds } } : {}
      ),
      ConsultationRequestModel.find({ status: { $in: ["pending", "scheduled"] } })
        .sort({ createdAt: -1 })
        .limit(8)
        .select("studentId fullName preferredCountry status createdAt")
        .lean(),
    ]);

    kpis = {
      menteesCount: mentees.length,
      activePathwaysCount: activePathways,
      studyPlansCount,
      upcomingConsultationsCount: consultations.length,
    };
    summaryList = mentees;
    secondaryList = consultations;
  } else if (workspaceType === "counsellor") {
    const [totalLeads, qualifiedLeads, convertedLeads, followUpLeads, pendingConsultations, recentLeads] =
      await Promise.all([
        LeadModel.countDocuments(),
        LeadModel.countDocuments({ status: "Qualified" }),
        LeadModel.countDocuments({ status: "Converted" }),
        LeadModel.countDocuments({ status: "FollowUp" }),
        ConsultationRequestModel.countDocuments({ status: { $in: ["pending", "scheduled"] } }),
        LeadModel.find().sort({ createdAt: -1 }).limit(12).select("leadId fullName email preferredPathway status leadSource nextFollowUpAt").lean(),
      ]);

    kpis = {
      totalLeads,
      qualifiedLeads,
      convertedLeads,
      followUpLeads,
      pendingConsultations,
    };
    summaryList = recentLeads;
  } else if (workspaceType === "finance") {
    const [capturedAgg, refundAgg, invoiceCount, targetSetting, recentOrders, recentInvoices] =
      await Promise.all([
        PaymentModel.aggregate<{ _id: string; total: number }>([
          { $match: { status: "captured" } },
          { $group: { _id: "$currency", total: { $sum: "$amountMinorUnits" } } },
        ]),
        RefundModel.aggregate<{ _id: string; total: number }>([
          { $group: { _id: "$currency", total: { $sum: "$amountMinorUnits" } } },
        ]),
        InvoiceModel.countDocuments(),
        SystemSettingModel.findOne({ key: "monthly_revenue_target_inr_minor" }).lean(),
        OrderModel.find().sort({ createdAt: -1 }).limit(10).select("orderNumber studentId currency totalMinorUnits status createdAt").lean(),
        InvoiceModel.find().sort({ issuedAt: -1 }).limit(10).select("invoiceNumber studentId studentName currency totalMinorUnits issuedAt").lean(),
      ]);

    const inrGross = capturedAgg.find((c) => c._id === "INR")?.total ?? 0;
    const inrRefunds = refundAgg.find((r) => r._id === "INR")?.total ?? 0;
    const monthlyTargetInrMinor = Number(targetSetting?.value ?? 100_000_000);

    kpis = {
      grossInrMinorUnits: inrGross,
      refundsInrMinorUnits: inrRefunds,
      netInrMinorUnits: Math.max(0, inrGross - inrRefunds),
      invoicesIssuedCount: invoiceCount,
      monthlyTargetInrMinorUnits: monthlyTargetInrMinor,
    };
    summaryList = recentOrders;
    secondaryList = recentInvoices;
  } else if (workspaceType === "examination") {
    const [publishedExams, approvedQuestions, clinicalCasesCount, attemptsCompleted, recentExamsRaw] =
      await Promise.all([
        ExaminationModel.countDocuments({ status: "published" }),
        QuestionModel.countDocuments({ approvalStatus: "approved" }),
        ClinicalCaseModel.countDocuments(),
        ExaminationAttemptModel.countDocuments({ status: { $in: ["submitted", "timed_out"] } }),
        ExaminationModel.find()
          .sort({ updatedAt: -1 })
          .limit(10)
          .select("examCode title examCategory status sections frozenQuestionsSnapshot prices")
          .lean(),
      ]);

    const recentExams = recentExamsRaw.map((ex) => {
      const sectionQCount = (ex.sections || []).reduce(
        (acc, sec) => acc + ((sec.questionIds || []).length || 0),
        0
      );
      const questionCount = (ex.frozenQuestionsSnapshot || []).length || sectionQCount;
      const inrPrice = (ex.prices || []).find((p) => p.currency === "INR") || (ex.prices || [])[0];
      return {
        examCode: ex.examCode,
        title: ex.title,
        examCategory: ex.examCategory,
        status: ex.status,
        questionCount,
        sellingPriceMinorUnits: inrPrice?.amountMinorUnits ?? 0,
        currency: inrPrice?.currency ?? "INR",
      };
    });

    kpis = {
      publishedExamsCount: publishedExams,
      approvedQuestionsCount: approvedQuestions,
      clinicalCasesCount,
      attemptsCompletedCount: attemptsCompleted,
    };
    summaryList = recentExams;
  } else if (workspaceType === "documentation") {
    const [pendingDocs, correctionDocs, hcpcCount, coruCount, docQueue] = await Promise.all([
      StudentDocumentModel.countDocuments({ status: { $in: ["uploaded", "under_review"] } }),
      StudentDocumentModel.countDocuments({ status: "correction_required" }),
      HcpcSopMappingModel.countDocuments(),
      CoruCaseModel.countDocuments(),
      StudentDocumentModel.find({ status: { $in: ["uploaded", "under_review", "correction_required"] } })
        .sort({ updatedAt: -1 })
        .limit(12)
        .select("studentId category title status updatedAt")
        .lean(),
    ]);

    kpis = {
      pendingDocsCount: pendingDocs,
      correctionDocsCount: correctionDocs,
      hcpcCasesCount: hcpcCount,
      coruCasesCount: coruCount,
    };
    summaryList = docQueue;
  } else if (workspaceType === "support") {
    const [openTickets, highPriorityTickets, inProgressTickets, resolvedTickets, ticketQueue] =
      await Promise.all([
        SupportTicketModel.countDocuments({ status: "open" }),
        SupportTicketModel.countDocuments({ status: { $in: ["open", "in_progress"] }, priority: { $in: ["high", "urgent"] } }),
        SupportTicketModel.countDocuments({ status: "in_progress" }),
        SupportTicketModel.countDocuments({ status: { $in: ["resolved", "closed"] } }),
        SupportTicketModel.find({ status: { $in: ["open", "in_progress", "waiting_on_student"] } })
          .sort({ updatedAt: -1 })
          .limit(12)
          .select("ticketNumber studentId category priority subject status updatedAt")
          .lean(),
      ]);

    kpis = {
      openTicketsCount: openTickets,
      highPriorityTicketsCount: highPriorityTickets,
      inProgressTicketsCount: inProgressTickets,
      resolvedTicketsCount: resolvedTickets,
    };
    summaryList = ticketQueue;
  } else if (workspaceType === "custom") {
    const studentCount = hasPermission(permissions, "students:read")
      ? await StudentProfileModel.countDocuments(countryScopeFilter)
      : 0;
    const leadCount = hasPermission(permissions, "leads:read")
      ? await LeadModel.countDocuments()
      : 0;
    const examsCount = hasPermission(permissions, "exams:read")
      ? await ExaminationModel.countDocuments({ status: "published" })
      : 0;
    const ticketsCount = hasPermission(permissions, "support:read")
      ? await SupportTicketModel.countDocuments({ status: "open" })
      : 0;

    kpis = {
      studentsCount: studentCount,
      leadsCount: leadCount,
      examsCount,
      openTicketsCount: ticketsCount,
      grantedPermissionsCount: permissions.length,
    };
  }

  return {
    workspaceType,
    workspaceTitle: meta.title,
    workspaceSubtitle: meta.subtitle,
    workspaceBadge: meta.badge,
    roleKeys,
    permissions,
    assignedCountryCodes,
    navigationGroups,
    allowedPaths,
    kpis,
    summaryList,
    secondaryList,
  };
}
