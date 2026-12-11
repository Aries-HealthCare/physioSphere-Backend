import { Router, type NextFunction, type Request, type Response } from "express";
import { CountryModel } from "../../database/models/country.model";
import { LicensingAuthorityModel } from "../../database/models/licensingAuthority.model";
import { NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

export const countriesRouter = Router();

countriesRouter.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const [countries, authorities] = await Promise.all([
      CountryModel.find({ isActive: true }).sort({ displayOrder: 1 }).lean(),
      LicensingAuthorityModel.find({ isActive: true }).sort({ code: 1 }).lean(),
    ]);

    const grouped = countries.map((country) => ({
      ...country,
      authorities: authorities.filter((a) => a.countryCode === country.code),
    }));

    sendSuccess(req, res, { countries: grouped }, 200);
  } catch (err) {
    next(err);
  }
});

countriesRouter.get("/compare", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const codesParam = typeof req.query.codes === "string" ? req.query.codes : "";
    const codes = codesParam
      .split(",")
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean);

    const countryFilter =
      codes.length > 0 ? { isActive: true, code: { $in: codes } } : { isActive: true };
    const [countries, authorities] = await Promise.all([
      CountryModel.find(countryFilter).sort({ displayOrder: 1 }).lean(),
      LicensingAuthorityModel.find(
        codes.length > 0
          ? { isActive: true, countryCode: { $in: codes } }
          : { isActive: true }
      )
        .sort({ code: 1 })
        .lean(),
    ]);

    const comparison = authorities.map((auth) => {
      const country = countries.find((c) => c.code === auth.countryCode);
      return {
        countryCode: auth.countryCode,
        countryName: country?.name ?? auth.countryCode,
        authorityCode: auth.code,
        authorityName: auth.name,
        examName: auth.examName,
        serviceScopeNote: auth.serviceScopeNote,
        academicEligibility: auth.academicEligibility,
        experienceRequirements: auth.experienceRequirements,
        englishRequirements: auth.englishRequirements,
        examinationRequirements: auth.examinationRequirements,
        documentationRequirements: auth.documentationRequirements,
        estimatedTimeline: auth.estimatedTimeline,
        officialAuthorityFees: auth.officialAuthorityFees,
        physioSphereServiceSummary: auth.physioSphereServiceSummary,
        officialLinks: auth.officialLinks,
      };
    });

    sendSuccess(req, res, { comparison }, 200);
  } catch (err) {
    next(err);
  }
});

countriesRouter.get("/:code", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const code = String(req.params.code).toUpperCase();
    const country = await CountryModel.findOne({ code, isActive: true }).lean();
    if (!country) {
      next(NotFoundError("COUNTRY_NOT_FOUND", `Country '${code}' was not found.`));
      return;
    }

    const authorities = await LicensingAuthorityModel.find({
      countryCode: code,
      isActive: true,
    }).lean();

    sendSuccess(req, res, { country, authorities }, 200);
  } catch (err) {
    next(err);
  }
});
