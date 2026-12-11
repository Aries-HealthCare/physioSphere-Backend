export const DESTINATION_COUNTRIES = [
  "UK",
  "US",
  "CA",
  "AU",
  "IE",
  "AE",
] as const;

export type DestinationCountryCode = (typeof DESTINATION_COUNTRIES)[number];

export const UAE_AUTHORITIES = ["DHA", "DOH", "MOHAP"] as const;
export type UaeAuthorityCode = (typeof UAE_AUTHORITIES)[number];

export const ALL_AUTHORITY_CODES = [
  "HCPC",
  "FSBPT",
  "CAPR",
  "APC",
  "CORU",
  "DHA",
  "DOH",
  "MOHAP",
] as const;

export type AuthorityCode = (typeof ALL_AUTHORITY_CODES)[number];

export const COUNTRY_TO_DEFAULT_PATHWAY: Record<
  DestinationCountryCode,
  {
    countryName: string;
    authorityCode: AuthorityCode | null;
    examCode: string | null;
  }
> = {
  UK: {
    countryName: "United Kingdom",
    authorityCode: "HCPC",
    examCode: null,
  },
  US: {
    countryName: "United States",
    authorityCode: "FSBPT",
    examCode: "NPTE",
  },
  CA: {
    countryName: "Canada",
    authorityCode: "CAPR",
    examCode: "CPTE Written",
  },
  AU: {
    countryName: "Australia",
    authorityCode: "APC",
    examCode: "APC Written",
  },
  IE: {
    countryName: "Ireland",
    authorityCode: "CORU",
    examCode: null,
  },
  AE: {
    countryName: "United Arab Emirates",
    authorityCode: null,
    examCode: null,
  },
};

export const UAE_AUTHORITY_EXAMS: Record<UaeAuthorityCode, string> = {
  DHA: "DHA Prometric",
  DOH: "DOH Abu Dhabi",
  MOHAP: "MOHAP UAE",
};
