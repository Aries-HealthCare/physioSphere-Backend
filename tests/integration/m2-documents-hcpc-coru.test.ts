import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createVerifiedStudent(app: ReturnType<typeof createApp>, email: string) {
  const reg = await request(app).post("/api/v1/auth/register").send({
    fullName: "Dr. Rohan Verma",
    age: 27,
    gender: "male",
    residentialAddress: "21 Koregaon Park, Pune",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9811223344",
    email,
    destinationDecision: "decided",
    targetCountryCode: "UK",
    password: "StrongPassword#2026",
    confirmPassword: "StrongPassword#2026",
    termsAccepted: true,
    privacyAccepted: true,
  });
  const emails = getSentEmails();
  await request(app)
    .post("/api/v1/auth/verify-email")
    .send({ token: emails[emails.length - 1].metadata!.token });
  const login = await request(app).post("/api/v1/auth/login").send({
    email,
    password: "StrongPassword#2026",
  });
  return {
    studentId: reg.body.data.studentId as string,
    accessToken: login.body.data.accessToken as string,
  };
}

async function createAdminToken(roleKey: string) {
  const user = await UserModel.create({
    email: `${roleKey}@physiosphere.in`,
    passwordHash: await hashPassword("AdminPass#2026"),
    accountType: "admin",
    roleKeys: [roleKey],
    emailVerified: true,
    status: "active",
    mfaEnabled: true,
  });
  await AdminProfileModel.create({ userId: user._id, fullName: roleKey });
  return signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: [roleKey],
  });
}

describe("M2 Private Document Vault, HCPC SOP Mapping & CORU Assistance", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  it("uploads versioned private documents, enforces owner/role download URL permissions, and records reviews", async () => {
    const studentA = await createVerifiedStudent(app, "docs.a@example.com");
    const studentB = await createVerifiedStudent(app, "docs.b@example.com");
    const financeToken = await createAdminToken("finance_manager");
    const hcpcReviewerToken = await createAdminToken("hcpc_reviewer");

    // Validate upload intent
    const intentRes = await request(app)
      .post("/api/v1/documents/upload-intent")
      .set("Authorization", `Bearer ${studentA.accessToken}`)
      .send({
        fileName: "bpt-transcript.pdf",
        mimeType: "application/pdf",
        sizeBytes: 245000,
      });
    expect(intentRes.status).toBe(200);
    expect(intentRes.body.data.storageKey).toContain(`private/students/${studentA.studentId}/`);

    // Reject disallowed MIME type
    const badMime = await request(app)
      .post("/api/v1/documents/upload-intent")
      .set("Authorization", `Bearer ${studentA.accessToken}`)
      .send({
        fileName: "malware.exe",
        mimeType: "application/x-msdownload",
        sizeBytes: 1024,
      });
    expect(badMime.status).toBe(422);

    // Register document v1 and append v2
    const docCreate = await request(app)
      .post("/api/v1/documents")
      .set("Authorization", `Bearer ${studentA.accessToken}`)
      .send({
        category: "academic_transcripts",
        title: "BPT Official Transcript",
        fileName: "bpt-transcript.pdf",
        mimeType: "application/pdf",
        sizeBytes: 245000,
        storageKey: intentRes.body.data.storageKey,
      });
    expect(docCreate.status).toBe(201);
    const docId = docCreate.body.data.document._id as string;

    const docV2 = await request(app)
      .post("/api/v1/documents")
      .set("Authorization", `Bearer ${studentA.accessToken}`)
      .send({
        documentId: docId,
        category: "academic_transcripts",
        title: "BPT Official Transcript",
        fileName: "bpt-transcript-v2.pdf",
        mimeType: "application/pdf",
        sizeBytes: 255000,
      });
    expect(docV2.status).toBe(201);
    expect(docV2.body.data.document.currentVersion).toBe(2);

    // Student B & Finance Manager cannot fetch download URL
    const bDownload = await request(app)
      .get(`/api/v1/documents/${docId}/download-url`)
      .set("Authorization", `Bearer ${studentB.accessToken}`);
    expect(bDownload.status).toBe(403);

    const financeDownload = await request(app)
      .get(`/api/v1/documents/${docId}/download-url`)
      .set("Authorization", `Bearer ${financeToken}`);
    expect(financeDownload.status).toBe(403);

    // Owner & HCPC Reviewer can fetch expiring signed download URL and review
    const ownerDownload = await request(app)
      .get(`/api/v1/documents/${docId}/download-url`)
      .set("Authorization", `Bearer ${studentA.accessToken}`);
    expect(ownerDownload.status).toBe(200);
    expect(ownerDownload.body.data.downloadUrl).toBeTruthy();

    const reviewRes = await request(app)
      .patch(`/api/v1/documents/${docId}/review`)
      .set("Authorization", `Bearer ${hcpcReviewerToken}`)
      .send({
        status: "approved",
        reviewerComments: "Verified university seal and clinical hours.",
      });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.data.document.status).toBe("approved");
  });

  it("grounds HCPC SOP Mapping strictly in student's own uploaded documents and enforces distinct CORU Recognition vs Registration", async () => {
    const student = await createVerifiedStudent(app, "hcpc.coru@example.com");
    const otherStudent = await createVerifiedStudent(app, "other.doc@example.com");
    const docReviewerToken = await createAdminToken("documentation_specialist");

    // Other student uploads a doc
    const otherDoc = await request(app)
      .post("/api/v1/documents")
      .set("Authorization", `Bearer ${otherStudent.accessToken}`)
      .send({
        category: "degree_certificate",
        title: "Other Student Degree",
        fileName: "degree.pdf",
        mimeType: "application/pdf",
        sizeBytes: 50000,
      });

    // Student uploads own transcript
    const ownDoc = await request(app)
      .post("/api/v1/documents")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({
        category: "academic_transcripts",
        title: "My BPT Transcript",
        fileName: "my-transcript.pdf",
        mimeType: "application/pdf",
        sizeBytes: 60000,
      });

    // Referencing another student's or non-existent document fails grounding check
    const ungrounded = await request(app)
      .put("/api/v1/hcpc/me/entries/1.1")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({
        primaryQualificationEvidence: "Completed clinical triage module.",
        documentReferences: [
          {
            documentId: otherDoc.body.data.document._id,
            pageNumber: "3",
            paragraphRef: "Para 2",
          },
        ],
      });
    expect(ungrounded.status).toBe(400);
    expect(ungrounded.body.error.code).toBe("UNGROUNDED_DOCUMENT_REFERENCE");

    // Grounded reference succeeds, submits, and exports
    const grounded = await request(app)
      .put("/api/v1/hcpc/me/entries/1.1")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({
        primaryQualificationEvidence: "BPT clinical placement triage and referral protocol.",
        learningOutcomes: "Recognise scope limits and refer red flags promptly.",
        documentReferences: [
          {
            documentId: ownDoc.body.data.document._id,
            pageNumber: "4",
            paragraphRef: "Section 2.1",
          },
        ],
      });
    expect(grounded.status).toBe(200);

    const submitSop = await request(app)
      .post("/api/v1/hcpc/me/submit")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({});
    expect(submitSop.status).toBe(200);
    expect(submitSop.body.data.mapping.status).toBe("submitted");

    const exportSop = await request(app)
      .get("/api/v1/hcpc/me/export")
      .set("Authorization", `Bearer ${student.accessToken}`);
    expect(exportSop.status).toBe(200);
    expect(exportSop.body.data.markdown).toContain("My BPT Transcript (Page 4, Section 2.1)");

    // CORU: registration blocked until qualification recognition is approved
    const initCoru = await request(app)
      .get("/api/v1/coru/me")
      .set("Authorization", `Bearer ${student.accessToken}`);
    expect(initCoru.status).toBe(200);
    expect(initCoru.body.data.coruCase.registrationApplication.status).toBe(
      "locked_until_recognition"
    );

    const blockedReg = await request(app)
      .patch("/api/v1/coru/me")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({
        registrationApplication: { status: "submitted", applicationRef: "CORU-REG-99" },
      });
    expect(blockedReg.status).toBe(400);
    expect(blockedReg.body.error.code).toBe("CORU_RECOGNITION_REQUIRED");

    // Admin approves Qualification Recognition -> Registration becomes eligible
    const approveRec = await request(app)
      .patch(`/api/v1/coru/admin/${student.studentId}`)
      .set("Authorization", `Bearer ${docReviewerToken}`)
      .send({
        qualificationRecognition: {
          status: "approved",
          officialOutcome: "Recognised by CORU Physiotherapists Registration Board",
        },
      });
    expect(approveRec.status).toBe(200);
    expect(approveRec.body.data.coruCase.registrationApplication.status).toBe("eligible");

    const regOk = await request(app)
      .patch("/api/v1/coru/me")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({
        registrationApplication: { status: "submitted", applicationRef: "CORU-REG-99" },
      });
    expect(regOk.status).toBe(200);
    expect(regOk.body.data.coruCase.registrationApplication.status).toBe("submitted");
  });
});
