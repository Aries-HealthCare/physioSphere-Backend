import crypto from "crypto";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "../config/env";
import { storageConfig } from "../config/storage";
import { ValidationAppError } from "../utils/appError";

export const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export const MAX_DOCUMENT_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

let s3Client: S3Client | null = null;

function getS3Client(): S3Client | null {
  if (!storageConfig.isConfigured) return null;
  if (!s3Client) {
    s3Client = new S3Client({
      region: storageConfig.region || "auto",
      endpoint: storageConfig.endpoint || undefined,
      forcePathStyle: true,
      credentials: {
        accessKeyId: storageConfig.accessKeyId,
        secretAccessKey: storageConfig.secretAccessKey,
      },
    });
  }
  return s3Client;
}

export function validateDocumentFileMeta(params: {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}): string {
  if (!ALLOWED_DOCUMENT_MIME_TYPES.has(params.mimeType)) {
    throw ValidationAppError(
      "Unsupported file type. Only PDF, JPEG, PNG, and WebP files are accepted.",
      { mimeType: ["Unsupported MIME type"] }
    );
  }
  if (params.sizeBytes <= 0 || params.sizeBytes > MAX_DOCUMENT_SIZE_BYTES) {
    throw ValidationAppError("File size must be between 1 byte and 10 MB.", {
      sizeBytes: ["File exceeds 10 MB limit"],
    });
  }
  const safeBase = params.fileName
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_{2,}/g, "_")
    .slice(0, 120);
  if (!safeBase) {
    throw ValidationAppError("Invalid file name.", { fileName: ["Invalid file name"] });
  }
  return safeBase;
}

export function buildPrivateStorageKey(
  studentId: string,
  safeFileName: string,
  versionNumber: number
): string {
  const uniqueSuffix = crypto.randomBytes(6).toString("hex");
  return `private/students/${studentId}/v${versionNumber}-${uniqueSuffix}-${safeFileName}`;
}

export async function createSignedUploadIntent(params: {
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
}) {
  const client = getS3Client();
  const expiresInSeconds = 300;

  if (client) {
    const command = new PutObjectCommand({
      Bucket: storageConfig.bucket,
      Key: params.storageKey,
      ContentType: params.mimeType,
      ContentLength: params.sizeBytes,
      ServerSideEncryption: "AES256",
    });
    const uploadUrl = await getSignedUrl(client, command, { expiresIn: expiresInSeconds });
    return {
      mode: "s3_presigned" as const,
      storageProvider: storageConfig.provider || "s3",
      uploadUrl,
      expiresInSeconds,
    };
  }

  // Metadata vault fallback when external S3/R2 credentials are not yet configured
  return {
    mode: "signed_metadata_vault" as const,
    storageProvider: "private_metadata_vault",
    uploadUrl: null,
    expiresInSeconds,
  };
}

export async function createSignedDownloadUrl(params: {
  storageKey: string;
  fileName: string;
}) {
  const client = getS3Client();
  const expiresInSeconds = 300;
  const expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();

  if (client) {
    const command = new GetObjectCommand({
      Bucket: storageConfig.bucket,
      Key: params.storageKey,
      ResponseContentDisposition: `attachment; filename="${params.fileName.replace(/"/g, "")}"`,
    });
    const downloadUrl = await getSignedUrl(client, command, { expiresIn: expiresInSeconds });
    return {
      mode: "s3_presigned" as const,
      downloadUrl,
      expiresAt,
      expiresInSeconds,
    };
  }

  const sig = crypto
    .createHmac("sha256", env.JWT_ACCESS_SECRET)
    .update(`${params.storageKey}:${expiresAt}`)
    .digest("hex");

  return {
    mode: "signed_metadata_vault" as const,
    downloadUrl: `${env.PUBLIC_API_URL.replace(/\/$/, "")}/api/${env.API_VERSION}/documents/private-token?key=${encodeURIComponent(params.storageKey)}&exp=${encodeURIComponent(expiresAt)}&sig=${sig}`,
    expiresAt,
    expiresInSeconds,
  };
}
