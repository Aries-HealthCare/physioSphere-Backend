import crypto from "crypto";
import { env } from "../config/env";
import { AdminProfileModel } from "../database/models/adminProfile.model";
import { AppointmentModel } from "../database/models/appointment.model";
import { BadRequestError } from "../utils/appError";
import { decryptText, encryptText } from "../utils/crypto";

export interface GoogleCalendarIntegrationStatus {
  serverConfigured: boolean;
  redirectUri: string;
  connected: boolean;
  calendarId: string;
  googleEmail: string | null;
  connectedAt: Date | null;
  lastSyncError: string | null;
}

export interface CreateGoogleMeetResult {
  status: "not_configured" | "pending" | "created" | "failed";
  eventId: string | null;
  meetingUrl: string;
  error: string | null;
}

export function isGoogleCalendarConfigured(): boolean {
  return Boolean(env.GOOGLE_OAUTH_CLIENT_ID.trim() && env.GOOGLE_OAUTH_CLIENT_SECRET.trim());
}

export function getGoogleRedirectUri(): string {
  if (env.GOOGLE_OAUTH_REDIRECT_URI.trim()) {
    return env.GOOGLE_OAUTH_REDIRECT_URI.trim();
  }
  return `${env.PUBLIC_API_URL.replace(/\/$/, "")}/api/${env.API_VERSION}/mentors/google-calendar/callback`;
}

export function buildSignedOAuthState(userId: string): string {
  const issuedAt = Date.now();
  const payload = `${userId}.${issuedAt}`;
  const sig = crypto
    .createHmac("sha256", env.MFA_ENCRYPTION_KEY)
    .update(payload)
    .digest("hex");
  return Buffer.from(`${payload}.${sig}`, "utf8").toString("base64url");
}

export function verifySignedOAuthState(state: string): { userId: string } {
  let decoded = "";
  try {
    decoded = Buffer.from(state, "base64url").toString("utf8");
  } catch {
    throw BadRequestError("INVALID_OAUTH_STATE", "Invalid Google OAuth state token.");
  }

  const parts = decoded.split(".");
  if (parts.length !== 3) {
    throw BadRequestError("INVALID_OAUTH_STATE", "Malformed Google OAuth state token.");
  }
  const [userId, issuedAtStr, sig] = parts;
  const issuedAt = Number(issuedAtStr);
  if (!userId || !Number.isFinite(issuedAt) || Date.now() - issuedAt > 15 * 60 * 1000) {
    throw BadRequestError("EXPIRED_OAUTH_STATE", "Google OAuth session expired. Please retry.");
  }

  const expectedSig = crypto
    .createHmac("sha256", env.MFA_ENCRYPTION_KEY)
    .update(`${userId}.${issuedAtStr}`)
    .digest("hex");

  const sigBuf = Buffer.from(sig, "hex");
  const expectedBuf = Buffer.from(expectedSig, "hex");
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    throw BadRequestError("INVALID_OAUTH_STATE", "OAuth state verification failed.");
  }

  return { userId };
}

export function generateGoogleAuthUrl(userId: string): { authUrl: string; redirectUri: string } {
  if (!isGoogleCalendarConfigured()) {
    throw BadRequestError(
      "GOOGLE_OAUTH_NOT_CONFIGURED",
      "Google Calendar OAuth credentials (GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET) are not configured on the server."
    );
  }
  const redirectUri = getGoogleRedirectUri();
  const params = new URLSearchParams({
    client_id: env.GOOGLE_OAUTH_CLIENT_ID.trim(),
    redirect_uri: redirectUri,
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    scope:
      "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/userinfo.email",
    state: buildSignedOAuthState(userId),
  });
  return {
    authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    redirectUri,
  };
}

export async function exchangeGoogleCodeAndSave(
  code: string,
  userId: string
): Promise<{ googleEmail: string | null }> {
  if (!isGoogleCalendarConfigured()) {
    throw BadRequestError(
      "GOOGLE_OAUTH_NOT_CONFIGURED",
      "Google Calendar OAuth credentials are not configured."
    );
  }

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_OAUTH_CLIENT_ID.trim(),
      client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET.trim(),
      redirect_uri: getGoogleRedirectUri(),
      grant_type: "authorization_code",
    }).toString(),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => "Token exchange failed");
    throw BadRequestError("GOOGLE_OAUTH_EXCHANGE_FAILED", `Google token exchange failed: ${errText.slice(0, 240)}`);
  }

  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };

  if (!tokenJson.access_token) {
    throw BadRequestError("GOOGLE_OAUTH_EXCHANGE_FAILED", "No access_token returned by Google.");
  }

  let googleEmail: string | null = null;
  try {
    const userRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    if (userRes.ok) {
      const userJson = (await userRes.json()) as { email?: string };
      googleEmail = userJson.email ?? null;
    }
  } catch {
    googleEmail = null;
  }

  const existing = await AdminProfileModel.findOne({ userId }).lean();
  const encryptedRefreshToken = tokenJson.refresh_token
    ? encryptText(tokenJson.refresh_token)
    : existing?.googleCalendar?.encryptedRefreshToken ?? null;

  await AdminProfileModel.updateOne(
    { userId },
    {
      $set: {
        "googleCalendar.connected": true,
        "googleCalendar.calendarId": existing?.googleCalendar?.calendarId || "primary",
        "googleCalendar.googleEmail": googleEmail,
        "googleCalendar.encryptedAccessToken": encryptText(tokenJson.access_token),
        "googleCalendar.encryptedRefreshToken": encryptedRefreshToken,
        "googleCalendar.tokenExpiresAt": tokenJson.expires_in
          ? new Date(Date.now() + tokenJson.expires_in * 1000)
          : null,
        "googleCalendar.connectedAt": new Date(),
        "googleCalendar.lastSyncError": null,
      },
    }
  );

  return { googleEmail };
}

export async function disconnectGoogleCalendar(userId: string): Promise<void> {
  await AdminProfileModel.updateOne(
    { userId },
    {
      $set: {
        "googleCalendar.connected": false,
        "googleCalendar.googleEmail": null,
        "googleCalendar.encryptedAccessToken": null,
        "googleCalendar.encryptedRefreshToken": null,
        "googleCalendar.tokenExpiresAt": null,
        "googleCalendar.connectedAt": null,
        "googleCalendar.lastSyncError": null,
      },
    }
  );
}

async function getValidHostAccessToken(hostUserId: string): Promise<{
  accessToken: string;
  calendarId: string;
} | null> {
  if (!isGoogleCalendarConfigured()) return null;

  const profile = await AdminProfileModel.findOne({ userId: hostUserId }).lean();
  const gcal = profile?.googleCalendar;
  if (!gcal?.connected) return null;

  const calendarId = gcal.calendarId || "primary";
  const expiresAtMs = gcal.tokenExpiresAt ? new Date(gcal.tokenExpiresAt).getTime() : 0;
  const stillValid =
    Boolean(gcal.encryptedAccessToken) && (!expiresAtMs || expiresAtMs - Date.now() > 60_000);

  if (stillValid && gcal.encryptedAccessToken) {
    return {
      accessToken: decryptText(gcal.encryptedAccessToken),
      calendarId,
    };
  }

  if (!gcal.encryptedRefreshToken) {
    return null;
  }

  const refreshToken = decryptText(gcal.encryptedRefreshToken);
  const refreshRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_OAUTH_CLIENT_ID.trim(),
      client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET.trim(),
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }).toString(),
  });

  if (!refreshRes.ok) {
    await AdminProfileModel.updateOne(
      { userId: hostUserId },
      { $set: { "googleCalendar.lastSyncError": "OAuth refresh token rejected by Google." } }
    );
    return null;
  }

  const refreshJson = (await refreshRes.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!refreshJson.access_token) return null;

  await AdminProfileModel.updateOne(
    { userId: hostUserId },
    {
      $set: {
        "googleCalendar.encryptedAccessToken": encryptText(refreshJson.access_token),
        "googleCalendar.tokenExpiresAt": refreshJson.expires_in
          ? new Date(Date.now() + refreshJson.expires_in * 1000)
          : null,
        "googleCalendar.lastSyncError": null,
      },
    }
  );

  return { accessToken: refreshJson.access_token, calendarId };
}

function extractMeetLinkFromEvent(eventJson: {
  hangoutLink?: string;
  conferenceData?: {
    createRequest?: { status?: { statusCode?: string } };
    entryPoints?: Array<{ entryPointType?: string; uri?: string }>;
  };
}): { meetingUrl: string; pending: boolean } {
  const videoEntry = eventJson.conferenceData?.entryPoints?.find(
    (ep) => ep.entryPointType === "video" && typeof ep.uri === "string"
  );
  const meetingUrl = (videoEntry?.uri || eventJson.hangoutLink || "").trim();
  const statusCode = eventJson.conferenceData?.createRequest?.status?.statusCode;
  const pending = !meetingUrl && statusCode === "pending";
  return { meetingUrl, pending };
}

export async function createGoogleMeetEventForAppointment(params: {
  hostUserId: string | null;
  summary: string;
  description: string;
  startIso: string;
  durationMinutes: number;
  timezone: string;
  attendeeEmails?: string[];
  requestIdKey: string;
}): Promise<CreateGoogleMeetResult> {
  if (!params.hostUserId || !isGoogleCalendarConfigured()) {
    return {
      status: "not_configured",
      eventId: null,
      meetingUrl: "",
      error: "Google Calendar OAuth is not configured or connected for this host.",
    };
  }

  const auth = await getValidHostAccessToken(params.hostUserId);
  if (!auth) {
    return {
      status: "not_configured",
      eventId: null,
      meetingUrl: "",
      error: "Host has not connected an active Google Calendar OAuth grant.",
    };
  }

  const startMs = new Date(params.startIso).getTime();
  const endIso = new Date(startMs + params.durationMinutes * 60_000).toISOString();

  try {
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
        auth.calendarId
      )}/events?conferenceDataVersion=1`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          summary: params.summary,
          description: params.description,
          start: { dateTime: params.startIso, timeZone: params.timezone || "Asia/Kolkata" },
          end: { dateTime: endIso, timeZone: params.timezone || "Asia/Kolkata" },
          attendees: (params.attendeeEmails || [])
            .filter(Boolean)
            .map((email) => ({ email })),
          conferenceData: {
            createRequest: {
              requestId: params.requestIdKey,
              conferenceSolutionKey: { type: "hangoutsMeet" },
            },
          },
        }),
      }
    );

    if (!res.ok) {
      const errBody = await res.text().catch(() => "Calendar event creation failed");
      return {
        status: "failed",
        eventId: null,
        meetingUrl: "",
        error: `Google Calendar API (${res.status}): ${errBody.slice(0, 200)}`,
      };
    }

    const eventJson = (await res.json()) as {
      id?: string;
      hangoutLink?: string;
      conferenceData?: {
        createRequest?: { status?: { statusCode?: string } };
        entryPoints?: Array<{ entryPointType?: string; uri?: string }>;
      };
    };

    const { meetingUrl, pending } = extractMeetLinkFromEvent(eventJson);
    if (meetingUrl) {
      return {
        status: "created",
        eventId: eventJson.id ?? null,
        meetingUrl,
        error: null,
      };
    }

    if (pending) {
      return {
        status: "pending",
        eventId: eventJson.id ?? null,
        meetingUrl: "",
        error: null,
      };
    }

    return {
      status: "failed",
      eventId: eventJson.id ?? null,
      meetingUrl: "",
      error: "Google Calendar event created without a confirmed Meet URL.",
    };
  } catch (err) {
    return {
      status: "failed",
      eventId: null,
      meetingUrl: "",
      error: err instanceof Error ? err.message : "Network error contacting Google Calendar API.",
    };
  }
}

export async function syncGoogleMeetEventConference(appointmentId: string): Promise<void> {
  const appt = await AppointmentModel.findById(appointmentId);
  if (!appt || !appt.hostUserId || !appt.googleCalendarEventId || appt.meetingUrl) return;

  const auth = await getValidHostAccessToken(String(appt.hostUserId));
  if (!auth) return;

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      auth.calendarId
    )}/events/${encodeURIComponent(appt.googleCalendarEventId)}`,
    {
      headers: { Authorization: `Bearer ${auth.accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Google Calendar event fetch failed (${res.status})`);
  }

  const eventJson = (await res.json()) as {
    hangoutLink?: string;
    conferenceData?: {
      createRequest?: { status?: { statusCode?: string } };
      entryPoints?: Array<{ entryPointType?: string; uri?: string }>;
    };
  };

  const { meetingUrl, pending } = extractMeetLinkFromEvent(eventJson);
  if (meetingUrl) {
    appt.meetingUrl = meetingUrl;
    appt.googleMeetStatus = "created";
    appt.googleMeetError = null;
    await appt.save();
    return;
  }

  if (pending) {
    throw new Error("Google Meet conference creation still pending; retrying.");
  }
}
