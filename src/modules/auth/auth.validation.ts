import { z } from "zod";
import {
  DESTINATION_COUNTRIES,
  UAE_AUTHORITIES,
} from "../../constants/destinations";
import { strongPasswordSchema } from "../../utils/password";

export const registerStudentBodySchema = z
  .object({
    fullName: z.string().trim().min(2, "Full name is required.").max(120),
    age: z.coerce
      .number()
      .int("Age must be a whole number.")
      .min(17, "Applicant must be at least 17 years old.")
      .max(100, "Please enter a valid age."),
    gender: z.enum(["female", "male", "non_binary", "prefer_not_to_say"]),
    residentialAddress: z
      .string()
      .trim()
      .max(500)
      .optional(),
    addressLine1: z
      .string()
      .trim()
      .max(200, "Address must not exceed 200 characters.")
      .optional(),
    streetAddress: z
      .string()
      .trim()
      .max(200, "Street address must not exceed 200 characters.")
      .optional(),
    city: z
      .string()
      .trim()
      .max(100, "City must not exceed 100 characters.")
      .optional(),
    state: z
      .string()
      .trim()
      .max(100, "State / Province must not exceed 100 characters.")
      .optional(),
    pinCode: z
      .string()
      .trim()
      .max(20, "PIN / Postal code must not exceed 20 characters.")
      .optional(),
    residentialCountry: z
      .string()
      .trim()
      .min(2, "Residential country is required.")
      .max(80),
    phoneCountryCode: z
      .string()
      .trim()
      .regex(/^\+\d{1,4}$/, "Country code must start with '+' followed by 1–4 digits."),
    phoneNumber: z
      .string()
      .trim()
      .regex(/^[0-9\s-]{6,20}$/, "Enter a valid mobile number."),
    email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(160),
    avatarDataUrl: z
      .string()
      .trim()
      .refine(
        (val) =>
          val === "" ||
          /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val),
        "Profile photograph must be a valid JPEG, PNG, or WebP image."
      )
      .refine((val) => val.length <= 350000, "Profile photograph exceeds maximum size.")
      .optional()
      .nullable(),
    destinationDecision: z.enum(["decided", "not_decided"]),
    targetCountryCode: z.enum(DESTINATION_COUNTRIES).optional().nullable(),
    targetAuthorityCode: z.enum(UAE_AUTHORITIES).optional().nullable(),
    password: strongPasswordSchema,
    confirmPassword: z.string(),
    termsAccepted: z.literal(true, {
      errorMap: () => ({ message: "You must accept the Terms and Conditions." }),
    }),
    privacyAccepted: z.literal(true, {
      errorMap: () => ({ message: "You must accept the Privacy Policy." }),
    }),
    marketingConsent: z.boolean().optional().default(false),
    registrationAttribution: z
      .object({
        source: z.string().trim().max(80).optional().nullable(),
        campaign: z.string().trim().max(120).optional().nullable(),
        component: z.string().trim().max(120).optional().nullable(),
        originatingPage: z.string().trim().max(200).optional().nullable(),
        careerInterest: z.string().trim().max(120).optional().nullable(),
        utmSource: z.string().trim().max(80).optional().nullable(),
        utmMedium: z.string().trim().max(80).optional().nullable(),
        utmCampaign: z.string().trim().max(120).optional().nullable(),
        referrer: z.string().trim().max(250).optional().nullable(),
        deviceType: z.string().trim().max(32).optional().nullable(),
      })
      .strict()
      .optional()
      .nullable(),
  })
  .superRefine((data, ctx) => {
    const hasStructured = Boolean(
      data.addressLine1 || data.streetAddress || data.city || data.state || data.pinCode
    );
    if (hasStructured || !data.residentialAddress) {
      if (!data.addressLine1 || data.addressLine1.trim().length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["addressLine1"],
          message: "Address (flat, house no., building) is required.",
        });
      }
      if (!data.streetAddress || data.streetAddress.trim().length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["streetAddress"],
          message: "Street address is required.",
        });
      }
      if (!data.state || data.state.trim().length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["state"],
          message: "State / Province is required.",
        });
      }
      if (!data.city || data.city.trim().length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["city"],
          message: "City is required.",
        });
      }
      if (!data.pinCode || !/^[A-Za-z0-9\s-]{3,12}$/.test(data.pinCode.trim())) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pinCode"],
          message: "Enter a valid PIN / Postal code.",
        });
      }
    } else if (data.residentialAddress.trim().length < 5) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["residentialAddress"],
        message: "Residential address is required.",
      });
    }

    if (
      data.pinCode &&
      data.residentialCountry.trim().toLowerCase() === "india" &&
      !/^\d{6}$/.test(data.pinCode.trim())
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["pinCode"],
        message: "Enter a valid 6-digit Indian PIN code.",
      });
    }

    if (data.password !== data.confirmPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirmPassword"],
        message: "Passwords do not match.",
      });
    }

    if (data.destinationDecision === "decided") {
      if (!data.targetCountryCode) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["targetCountryCode"],
          message: "Please select your target destination country.",
        });
      }
      if (data.targetCountryCode === "AE" && !data.targetAuthorityCode) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["targetAuthorityCode"],
          message: "Please select DHA, DOH, or MOHAP for United Arab Emirates.",
        });
      }
    }
  });

export const verifyEmailBodySchema = z.object({
  token: z.string().trim().min(16, "Verification token is invalid."),
});

export const resendVerificationBodySchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
});

export const loginBodySchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z.string().min(1, "Password is required.").max(128),
});

export const mfaSetupBodySchema = z.object({
  mfaToken: z.string().trim().min(10).optional(),
});

export const mfaVerifySetupBodySchema = z.object({
  mfaToken: z.string().trim().min(10).optional(),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit authenticator code."),
});

export const mfaVerifyLoginBodySchema = z.object({
  mfaToken: z.string().trim().min(10, "MFA challenge token is required."),
  code: z.string().trim().min(6, "Enter your 6-digit code or recovery code.").max(20),
});

export const forgotPasswordBodySchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
});

export const resetPasswordBodySchema = z
  .object({
    token: z.string().trim().min(16, "Reset token is invalid."),
    password: strongPasswordSchema,
    confirmPassword: z.string(),
  })
  .superRefine((data, ctx) => {
    if (data.password !== data.confirmPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirmPassword"],
        message: "Passwords do not match.",
      });
    }
  });

export type RegisterStudentInput = z.infer<typeof registerStudentBodySchema>;
