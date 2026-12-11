import { ClinicalCaseModel } from "../models/clinicalCase.model";
import { CouponModel } from "../models/coupon.model";
import { EntitlementModel } from "../models/entitlement.model";
import { ExaminationModel } from "../models/examination.model";
import { ExaminationAttemptModel } from "../models/examinationAttempt.model";
import { ExaminationProfileModel } from "../models/examinationProfile.model";
import { ExaminationResultModel } from "../models/examinationResult.model";
import { InvoiceModel } from "../models/invoice.model";
import { OrderModel } from "../models/order.model";
import { PackageItemModel } from "../models/packageItem.model";
import { PaymentEventModel, PaymentModel } from "../models/payment.model";
import { QuestionModel } from "../models/question.model";
import { RefundModel } from "../models/refund.model";
import { ServiceItemModel } from "../models/serviceItem.model";
import { StudentAnswerModel } from "../models/studentAnswer.model";

export const migration003 = {
  version: "003_m3_indexes",
  description: "Ensure non-destructive indexes for M3 commerce, Razorpay payments, entitlements, question bank, and exam engine",
  async up(): Promise<void> {
    await Promise.all([
      ServiceItemModel.createIndexes(),
      PackageItemModel.createIndexes(),
      CouponModel.createIndexes(),
      OrderModel.createIndexes(),
      PaymentModel.createIndexes(),
      PaymentEventModel.createIndexes(),
      RefundModel.createIndexes(),
      InvoiceModel.createIndexes(),
      EntitlementModel.createIndexes(),
      ClinicalCaseModel.createIndexes(),
      QuestionModel.createIndexes(),
      ExaminationProfileModel.createIndexes(),
      ExaminationModel.createIndexes(),
      ExaminationAttemptModel.createIndexes(),
      StudentAnswerModel.createIndexes(),
      ExaminationResultModel.createIndexes(),
    ]);
  },
};
