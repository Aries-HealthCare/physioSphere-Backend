import mongoose, { Schema, type Document, type Types } from "mongoose";

export const CONTENT_TYPES = [
  "blog",
  "promotional_card",
  "banner",
  "popup",
  "announcement",
  "featured_offer",
] as const;

export type ContentType = (typeof CONTENT_TYPES)[number];

export const CONTENT_STATUSES = ["draft", "published", "unpublished"] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export interface IContentItem extends Document {
  contentType: ContentType;
  title: string;
  slug: string;
  category: string;
  summary: string;
  body: string;
  badgeText: string | null;
  ctaLabel: string | null;
  ctaHref: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  targetCountries: string[];
  displayOrder: number;
  status: ContentStatus;
  startsAt: Date | null;
  endsAt: Date | null;
  publishedAt: Date | null;
  createdBy: Types.ObjectId | null;
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const contentItemSchema = new Schema<IContentItem>(
  {
    contentType: {
      type: String,
      enum: CONTENT_TYPES,
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 140,
    },
    category: {
      type: String,
      required: true,
      trim: true,
      default: "General",
      maxlength: 80,
      index: true,
    },
    summary: {
      type: String,
      required: true,
      trim: true,
      maxlength: 600,
    },
    body: {
      type: String,
      required: true,
      trim: true,
      maxlength: 30000,
    },
    badgeText: { type: String, trim: true, default: null, maxlength: 60 },
    ctaLabel: { type: String, trim: true, default: null, maxlength: 80 },
    ctaHref: { type: String, trim: true, default: null, maxlength: 300 },
    seoTitle: { type: String, trim: true, default: null, maxlength: 160 },
    seoDescription: { type: String, trim: true, default: null, maxlength: 320 },
    targetCountries: {
      type: [String],
      default: [],
    },
    displayOrder: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: CONTENT_STATUSES,
      default: "draft",
      index: true,
    },
    startsAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },
    publishedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  {
    collection: "content_items",
    timestamps: true,
  }
);

contentItemSchema.index({ status: 1, contentType: 1, displayOrder: 1, publishedAt: -1 });

export const ContentItemModel =
  (mongoose.models.ContentItem as mongoose.Model<IContentItem>) ||
  mongoose.model<IContentItem>("ContentItem", contentItemSchema);
