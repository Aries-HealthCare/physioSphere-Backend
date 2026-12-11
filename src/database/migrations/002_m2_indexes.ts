import { ConsultationRequestModel } from "../models/consultationRequest.model";
import { CoruCaseModel } from "../models/coruCase.model";
import { CountryModel } from "../models/country.model";
import { HcpcSopMappingModel } from "../models/hcpcSopMapping.model";
import { LicensingAuthorityModel } from "../models/licensingAuthority.model";
import { PathwayTemplateModel } from "../models/pathwayTemplate.model";
import { SopStandardModel } from "../models/sopStandard.model";
import { StudentDocumentModel } from "../models/studentDocument.model";
import { StudentPathwayModel } from "../models/studentPathway.model";
import { SystemSettingModel } from "../models/systemSetting.model";

export const migration002 = {
  version: "002_m2_indexes",
  description: "Ensure non-destructive indexes for M2 countries, authorities, consultations, pathways, documents, HCPC SOP, and CORU collections",
  async up(): Promise<void> {
    await Promise.all([
      SystemSettingModel.createIndexes(),
      CountryModel.createIndexes(),
      LicensingAuthorityModel.createIndexes(),
      ConsultationRequestModel.createIndexes(),
      PathwayTemplateModel.createIndexes(),
      StudentPathwayModel.createIndexes(),
      StudentDocumentModel.createIndexes(),
      SopStandardModel.createIndexes(),
      HcpcSopMappingModel.createIndexes(),
      CoruCaseModel.createIndexes(),
    ]);
  },
};
