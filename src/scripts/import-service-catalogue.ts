import fs from "fs";
import path from "path";
import * as XLSX from "xlsx";
import { z } from "zod";

const serviceRowSchema = z.object({
  country: z.string().min(1),
  authority: z.string().optional().default(""),
  serviceName: z.string().min(1),
  level: z.string().optional().default(""),
  scope: z.string().optional().default(""),
  limitations: z.string().optional().default(""),
});

export type ParsedCatalogueRow = z.infer<typeof serviceRowSchema>;

export function parseServiceCatalogueWorkbook(filePath: string): {
  sheetNames: string[];
  rows: ParsedCatalogueRow[];
  rawRowCount: number;
} {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Workbook file not found at: ${resolved}`);
  }

  const workbook = XLSX.readFile(resolved);
  const rows: ParsedCatalogueRow[] = [];
  let rawRowCount = 0;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
    rawRowCount += records.length;

    for (const record of records) {
      const normalized = {
        country: String(record.Country ?? record.country ?? sheetName).trim(),
        authority: String(record.Authority ?? record.authority ?? "").trim(),
        serviceName: String(
          record.Service ?? record.service ?? record["Service Name"] ?? record.Stage ?? ""
        ).trim(),
        level: String(record.Level ?? record.level ?? "").trim(),
        scope: String(record.Scope ?? record.scope ?? record.Description ?? "").trim(),
        limitations: String(record.Limitations ?? record.limitations ?? record.Exclusions ?? "").trim(),
      };

      const parsed = serviceRowSchema.safeParse(normalized);
      if (parsed.success) {
        rows.push(parsed.data);
      }
    }
  }

  return {
    sheetNames: workbook.SheetNames,
    rows,
    rawRowCount,
  };
}

if (require.main === module) {
  const fileFlagIdx = process.argv.indexOf("--file");
  const targetPath =
    fileFlagIdx !== -1 && process.argv[fileFlagIdx + 1]
      ? process.argv[fileFlagIdx + 1]
      : "../Physiosphere assistance at various levels.xlsx";

  try {
    const summary = parseServiceCatalogueWorkbook(targetPath);
    console.log(
      JSON.stringify(
        {
          ok: true,
          sheetNames: summary.sheetNames,
          rawRowCount: summary.rawRowCount,
          validRows: summary.rows.length,
          preview: summary.rows.slice(0, 5),
        },
        null,
        2
      )
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
