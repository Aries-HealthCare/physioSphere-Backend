import mongoose, { Schema, type Document } from "mongoose";

export const REGISTRATION_FUNNEL_EVENTS = [
  "registration_universe_view",
  "registration_sphere_interaction",
  "consultation_sphere_selected",
  "career_guidance_sphere_selected",
  "country_guidance_sphere_selected",
  "credential_documentation_sphere_selected",
  "mock_tests_sphere_selected",
  "subject_mock_tests_sphere_selected",
  "learning_sphere_selected",
  "online_lectures_sphere_selected",
  "free_registration_cta_clicked",
] as const;

export type RegistrationFunnelEventName = (typeof REGISTRATION_FUNNEL_EVENTS)[number];

export interface IRegistrationFunnelEvent extends Document {
  eventName: RegistrationFunnelEventName;
  sphereKey: string | null;
  originatingPage: string;
  deviceType: "desktop" | "tablet" | "mobile";
  campaign: string;
  trafficSource: string;
  countryContext: string | null;
  createdAt: Date;
}

const registrationFunnelEventSchema = new Schema<IRegistrationFunnelEvent>(
  {
    eventName: {
      type: String,
      enum: REGISTRATION_FUNNEL_EVENTS,
      required: true,
      index: true,
    },
    sphereKey: {
      type: String,
      default: null,
      trim: true,
      maxlength: 64,
      index: true,
    },
    originatingPage: {
      type: String,
      default: "/",
      trim: true,
      maxlength: 200,
      index: true,
    },
    deviceType: {
      type: String,
      enum: ["desktop", "tablet", "mobile"],
      default: "desktop",
      index: true,
    },
    campaign: {
      type: String,
      default: "Free Student Registration",
      trim: true,
      maxlength: 120,
    },
    trafficSource: {
      type: String,
      default: "direct_website",
      trim: true,
      maxlength: 80,
      index: true,
    },
    countryContext: {
      type: String,
      default: null,
      trim: true,
      maxlength: 40,
    },
  },
  {
    collection: "registration_funnel_events",
    timestamps: { createdAt: true, updatedAt: false },
  }
);

registrationFunnelEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 365 * 24 * 60 * 60 });
registrationFunnelEventSchema.index({ eventName: 1, createdAt: -1 });

export const RegistrationFunnelEventModel =
  (mongoose.models.RegistrationFunnelEvent as mongoose.Model<IRegistrationFunnelEvent>) ||
  mongoose.model<IRegistrationFunnelEvent>(
    "RegistrationFunnelEvent",
    registrationFunnelEventSchema
  );
