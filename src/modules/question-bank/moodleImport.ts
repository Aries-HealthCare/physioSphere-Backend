import type { ExamCategory } from "../../database/models/packageItem.model";

export interface MoodleParseDefaults {
  examCategories: ExamCategory[];
  countryCode: string;
  subject: string;
  topic: string;
  clinicalSystem: string;
  difficulty?: "easy" | "moderate" | "hard";
  codePrefix?: string;
}

export interface ParsedMoodleQuestion {
  questionCode: string;
  examCategories: ExamCategory[];
  countryCode: string;
  subject: string;
  topic: string;
  subtopic: string;
  clinicalSystem: string;
  competency: string;
  difficulty: "easy" | "moderate" | "hard";
  cognitiveLevel: "recall" | "application" | "clinical_reasoning";
  questionType: "standalone" | "case_based" | "media_enhanced";
  detectedCase?: {
    caseNumber: string;
    title: string;
    vignette: string;
  } | null;
  embeddedImagesCount: number;
  questionText: string;
  options: { key: string; text: string }[];
  correctOptionKey: string;
  correctRationale: string;
  distractorExplanations: Record<string, string>;
  clinicalReferences: string[];
  mediaUrls: string[];
  isAiDraft: boolean;
  blueprintTag: string;
  sourceFormat: "moodle_xml" | "moodle_gift";
  warnings: string[];
}

export interface MoodleImportErrorItem {
  index: number;
  reason: string;
  snippet: string;
}

export interface MoodleParseResult {
  questions: ParsedMoodleQuestion[];
  errors: MoodleImportErrorItem[];
}

const OPTION_KEYS = ["A", "B", "C", "D", "E", "F"];
const NO_RATIONALE_NOTICE =
  "Imported from Moodle without general feedback rationale; clinical reviewer must complete and verify before approval.";

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)));
}

function unwrapCdataAndCleanText(raw: string): string {
  let cleaned = raw.trim();
  const cdataMatch = cleaned.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i);
  if (cdataMatch) {
    cleaned = cdataMatch[1];
  } else {
    cleaned = cleaned.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1");
  }
  cleaned = decodeXmlEntities(cleaned);
  // Strip HTML tags cleanly to readable plain text
  cleaned = cleaned
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*p\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
  return cleaned;
}

function extractFirstTagText(block: string, tagName: string): string {
  const outerRegex = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const outerMatch = block.match(outerRegex);
  if (!outerMatch) return "";
  const innerTextMatch = outerMatch[1].match(/<text\b[^>]*>([\s\S]*?)<\/text>/i);
  const raw = innerTextMatch ? innerTextMatch[1] : outerMatch[1];
  return unwrapCdataAndCleanText(raw);
}

function sanitizeCodePart(input: string, fallback: string): string {
  const cleaned = input
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return cleaned || fallback;
}

function parseCategoryLabel(rawCategory: string, fallbackSubject: string, fallbackTopic: string) {
  const cleaned = rawCategory
    .replace(/^\$course\$\//i, "")
    .replace(/^\$system\$\//i, "")
    .trim();
  if (!cleaned) {
    return { subject: fallbackSubject, topic: fallbackTopic };
  }
  const parts = cleaned
    .split("/")
    .map((p) => p.trim())
    .filter((p) => p && !p.startsWith("top"));
  if (parts.length >= 2) {
    return { subject: parts[parts.length - 2], topic: parts[parts.length - 1] };
  }
  if (parts.length === 1) {
    return { subject: fallbackSubject, topic: parts[0] };
  }
  return { subject: fallbackSubject, topic: fallbackTopic };
}

function extractQuestionStemAndCase(body: string): {
  stem: string;
  detectedCase: { caseNumber: string; title: string; vignette: string } | null;
} {
  const outerMatch = body.match(/<questiontext\b[^>]*>([\s\S]*?)<\/questiontext>/i);
  if (!outerMatch) return { stem: "", detectedCase: null };
  const innerTextMatch = outerMatch[1].match(/<text\b[^>]*>([\s\S]*?)<\/text>/i);
  let raw = (innerTextMatch ? innerTextMatch[1] : outerMatch[1]).trim();
  const cdataMatch = raw.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i);
  if (cdataMatch) {
    raw = cdataMatch[1];
  } else {
    raw = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1");
  }

  const caseMatch = raw.match(
    /^\s*(?:<p[^>]*>)?\s*<b>\s*Case\s*(\d+)\s*:\s*([^<]+?)\s*<\/b>\s*(?:<\/p>)?([\s\S]*?)<hr\s*\/?>([\s\S]*)$/i
  );
  if (caseMatch) {
    const caseNumber = caseMatch[1].trim();
    const title = decodeXmlEntities(caseMatch[2]).trim();
    const vignette = unwrapCdataAndCleanText(caseMatch[3]);
    const postHrStem = unwrapCdataAndCleanText(caseMatch[4]);
    if (title && vignette.length >= 10 && postHrStem.length >= 10) {
      return {
        stem: postHrStem,
        detectedCase: { caseNumber, title, vignette },
      };
    }
  }

  return {
    stem: unwrapCdataAndCleanText(raw),
    detectedCase: null,
  };
}

const ALLOWED_IMAGE_MIMES: Record<string, string> = {
  png: "png",
  jpg: "jpeg",
  jpeg: "jpeg",
  gif: "gif",
  webp: "webp",
};

function extractEmbeddedMedia(body: string): {
  mediaUrls: string[];
  mediaWarnings: string[];
} {
  const mediaUrls: string[] = [];
  const mediaWarnings: string[] = [];
  const fileMatches = Array.from(body.matchAll(/<file\b([^>]*)>([\s\S]*?)<\/file>/gi));

  for (const m of fileMatches) {
    const attrs = m[1] || "";
    const rawContent = (m[2] || "").replace(/\s+/g, "");
    if (!rawContent) continue;

    const encodingMatch = attrs.match(/\bencoding\s*=\s*["']([^"']+)["']/i);
    const encoding = (encodingMatch?.[1] || "base64").toLowerCase();
    if (encoding !== "base64") {
      mediaWarnings.push(`Skipped non-base64 embedded file (encoding=${encoding}).`);
      continue;
    }

    const nameMatch = attrs.match(/\bname\s*=\s*["']([^"']+)["']/i);
    const fileName = nameMatch?.[1] || "";
    const ext = fileName.split(".").pop()?.toLowerCase() || "";
    const mime = ALLOWED_IMAGE_MIMES[ext];
    if (!mime) {
      mediaWarnings.push(
        `Rejected unsupported/unsafe embedded file '${fileName || "unnamed"}'; only raster PNG/JPEG/GIF/WEBP allowed.`
      );
      continue;
    }

    const approxBytes = Math.floor((rawContent.length * 3) / 4);
    if (approxBytes > 256 * 1024) {
      mediaWarnings.push(
        `Skipped oversized embedded asset '${fileName}' (${Math.round(approxBytes / 1024)} KB > 256 KB limit).`
      );
      continue;
    }

    mediaUrls.push(`data:image/${mime};base64,${rawContent}`);
  }

  return { mediaUrls, mediaWarnings };
}

export function parseMoodleXml(xmlContent: string, defaults: MoodleParseDefaults): MoodleParseResult {
  const questions: ParsedMoodleQuestion[] = [];
  const errors: MoodleImportErrorItem[] = [];

  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xmlContent)) {
    errors.push({
      index: 0,
      reason:
        "UNSAFE_XML_ENTITY_REJECTED: DOCTYPE and ENTITY declarations are forbidden for XXE security.",
      snippet: xmlContent.slice(0, 120),
    });
    return { questions, errors };
  }

  const questionBlocks = Array.from(
    xmlContent.matchAll(/<question\b([^>]*)>([\s\S]*?)<\/question>/gi)
  );

  if (questionBlocks.length === 0) {
    errors.push({
      index: 0,
      reason: "No <question> elements found in Moodle XML payload.",
      snippet: xmlContent.slice(0, 120),
    });
    return { questions, errors };
  }

  let currentSubject = defaults.subject;
  let currentTopic = defaults.topic;
  let seq = 0;

  for (let i = 0; i < questionBlocks.length; i++) {
    const attrs = questionBlocks[i][1] || "";
    const body = questionBlocks[i][2] || "";
    const typeMatch = attrs.match(/\btype\s*=\s*["']([^"']+)["']/i);
    const qType = (typeMatch?.[1] || "").toLowerCase();

    if (qType === "category") {
      const catText = extractFirstTagText(body, "category");
      const parsedCat = parseCategoryLabel(catText, defaults.subject, defaults.topic);
      currentSubject = parsedCat.subject;
      currentTopic = parsedCat.topic;
      continue;
    }

    if (qType && !["multichoice", "truefalse", "mcq"].includes(qType)) {
      errors.push({
        index: i + 1,
        reason: `Unsupported Moodle XML question type '${qType}'. Only multichoice and truefalse are supported.`,
        snippet: body.slice(0, 100).trim(),
      });
      continue;
    }

    const name = extractFirstTagText(body, "name");
    const { stem, detectedCase } = extractQuestionStemAndCase(body);
    const { mediaUrls, mediaWarnings } = extractEmbeddedMedia(body);
    if (!stem || stem.length < 10) {
      errors.push({
        index: i + 1,
        reason: "Question stem (<questiontext>) is empty or shorter than 10 characters.",
        snippet: stem || name || body.slice(0, 80),
      });
      continue;
    }

    const answerMatches = Array.from(
      body.matchAll(/<answer\b([^>]*)>([\s\S]*?)<\/answer>/gi)
    );
    if (answerMatches.length < 2 || answerMatches.length > 6) {
      errors.push({
        index: i + 1,
        reason: `Expected 2 to 6 <answer> options, found ${answerMatches.length}.`,
        snippet: stem.slice(0, 80),
      });
      continue;
    }

    const options: { key: string; text: string }[] = [];
    const distractorExplanations: Record<string, string> = {};
    let bestCorrectKey = "";
    let bestFraction = 0;

    for (let optIdx = 0; optIdx < answerMatches.length; optIdx++) {
      const optKey = OPTION_KEYS[optIdx];
      const optAttrs = answerMatches[optIdx][1] || "";
      const optBody = answerMatches[optIdx][2] || "";
      const fractionMatch = optAttrs.match(/\bfraction\s*=\s*["']([^"']+)["']/i);
      const fraction = fractionMatch ? Number.parseFloat(fractionMatch[1]) : 0;

      // Extract answer text: Moodle XML may put <text> before <feedback>, so isolate direct <text>
      const bodyWithoutFeedback = optBody.replace(/<feedback\b[^>]*>[\s\S]*?<\/feedback>/gi, "");
      const directTextMatch = bodyWithoutFeedback.match(/<text\b[^>]*>([\s\S]*?)<\/text>/i);
      const optText = unwrapCdataAndCleanText(
        directTextMatch ? directTextMatch[1] : bodyWithoutFeedback
      );

      if (!optText) {
        continue;
      }

      options.push({ key: optKey, text: optText.slice(0, 990) });

      if (!Number.isNaN(fraction) && fraction > bestFraction) {
        bestFraction = fraction;
        bestCorrectKey = optKey;
      }

      const feedbackText = extractFirstTagText(optBody, "feedback");
      if (feedbackText) {
        distractorExplanations[optKey] = feedbackText;
      }
    }

    if (options.length < 2 || !bestCorrectKey || bestFraction <= 0) {
      errors.push({
        index: i + 1,
        reason:
          "Question must contain at least 2 non-empty options and an option with positive fraction (> 0).",
        snippet: stem.slice(0, 80),
      });
      continue;
    }

    const generalFeedback = extractFirstTagText(body, "generalfeedback");
    const warnings: string[] = [...mediaWarnings];
    let rationale = generalFeedback;
    if (!rationale || rationale.length < 5) {
      rationale = distractorExplanations[bestCorrectKey] || NO_RATIONALE_NOTICE;
      if (rationale === NO_RATIONALE_NOTICE) {
        warnings.push("Missing general feedback rationale; clinical review required before publish.");
      }
    }

    seq += 1;
    const prefix = sanitizeCodePart(defaults.codePrefix || "MDXML", "MDXML");
    const suffix = sanitizeCodePart(name || `Q${seq}`, `Q${seq}`);
    const questionCode = `${prefix}-${String(seq).padStart(3, "0")}-${suffix}`.slice(0, 56);

    const inferredQuestionType: ParsedMoodleQuestion["questionType"] = detectedCase
      ? "case_based"
      : mediaUrls.length > 0
      ? "media_enhanced"
      : "standalone";

    questions.push({
      questionCode,
      examCategories: defaults.examCategories,
      countryCode: defaults.countryCode.toUpperCase(),
      subject: currentSubject,
      topic: currentTopic,
      subtopic: "",
      clinicalSystem: defaults.clinicalSystem,
      competency: "Clinical Reasoning",
      difficulty: defaults.difficulty || "moderate",
      cognitiveLevel: "clinical_reasoning",
      questionType: inferredQuestionType,
      detectedCase,
      embeddedImagesCount: mediaUrls.length,
      questionText: stem.slice(0, 3900),
      options,
      correctOptionKey: bestCorrectKey,
      correctRationale: rationale.slice(0, 2900),
      distractorExplanations,
      clinicalReferences: [],
      mediaUrls,
      isAiDraft: false,
      blueprintTag: "Moodle XML Import",
      sourceFormat: "moodle_xml",
      warnings,
    });
  }

  return { questions, errors };
}

function unescapeGift(str: string): string {
  return str
    .replace(/\\([~=#{}:])/g, "$1")
    .replace(/\\n/g, "\n")
    .replace(/\[html\]|\[markdown\]|\[plain\]|\[moodle\]/gi, "")
    .trim();
}

function splitGiftAnswerTokens(answerBlock: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let i = 0;
  while (i < answerBlock.length) {
    const ch = answerBlock[i];
    if (ch === "\\" && i + 1 < answerBlock.length) {
      current += ch + answerBlock[i + 1];
      i += 2;
      continue;
    }
    if ((ch === "=" || ch === "~") && current.trim().length > 0) {
      tokens.push(current.trim());
      current = ch;
    } else {
      current += ch;
    }
    i += 1;
  }
  if (current.trim().length > 0) {
    tokens.push(current.trim());
  }
  return tokens;
}

export function parseMoodleGift(
  giftContent: string,
  defaults: MoodleParseDefaults
): MoodleParseResult {
  const questions: ParsedMoodleQuestion[] = [];
  const errors: MoodleImportErrorItem[] = [];

  const normalizedLines = giftContent
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"));

  let currentSubject = defaults.subject;
  let currentTopic = defaults.topic;

  // Split into blank-line separated blocks while tracking $CATEGORY directives
  const rawBlocks = normalizedLines.join("\n").split(/\n\s*\n+/);
  let seq = 0;

  for (let i = 0; i < rawBlocks.length; i++) {
    let block = rawBlocks[i].trim();
    if (!block) continue;

    // Handle leading $CATEGORY lines within block
    const lines = block.split("\n");
    const nonCatLines: string[] = [];
    for (const line of lines) {
      const catMatch = line.trim().match(/^\$CATEGORY:\s*(.+)$/i);
      if (catMatch) {
        const parsedCat = parseCategoryLabel(catMatch[1], defaults.subject, defaults.topic);
        currentSubject = parsedCat.subject;
        currentTopic = parsedCat.topic;
      } else {
        nonCatLines.push(line);
      }
    }

    block = nonCatLines.join("\n").trim();
    if (!block) continue;

    // Find unescaped { ... } answer block
    const braceStart = block.search(/(?<!\\)\{/);
    const braceEnd = block.lastIndexOf("}");
    if (braceStart === -1 || braceEnd === -1 || braceEnd <= braceStart) {
      errors.push({
        index: i + 1,
        reason: "Missing valid '{ ... }' GIFT answer block.",
        snippet: block.slice(0, 100),
      });
      continue;
    }

    let rawHeader = block.slice(0, braceStart).trim();
    const answerContent = block.slice(braceStart + 1, braceEnd).trim();

    let title = "";
    const titleMatch = rawHeader.match(/^::([\s\S]*?)::\s*([\s\S]*)$/);
    if (titleMatch) {
      title = titleMatch[1].trim();
      rawHeader = titleMatch[2].trim();
    }

    const stem = unwrapCdataAndCleanText(unescapeGift(rawHeader));
    if (!stem || stem.length < 10) {
      errors.push({
        index: i + 1,
        reason: "GIFT question stem is empty or shorter than 10 characters.",
        snippet: rawHeader.slice(0, 80),
      });
      continue;
    }

    // Check True/False syntax {T}, {TRUE}, {F}, {FALSE}
    const tfUpper = answerContent.replace(/\s+/g, "").toUpperCase();
    const options: { key: string; text: string }[] = [];
    const distractorExplanations: Record<string, string> = {};
    let correctOptionKey = "";

    if (tfUpper === "T" || tfUpper === "TRUE" || tfUpper === "F" || tfUpper === "FALSE") {
      options.push({ key: "A", text: "True" }, { key: "B", text: "False" });
      correctOptionKey = tfUpper.startsWith("T") ? "A" : "B";
    } else {
      const tokens = splitGiftAnswerTokens(answerContent);
      if (tokens.length < 2 || tokens.length > 6) {
        errors.push({
          index: i + 1,
          reason: `GIFT question must have 2 to 6 choices, found ${tokens.length}.`,
          snippet: stem.slice(0, 80),
        });
        continue;
      }

      for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
        const token = tokens[tIdx];
        const marker = token[0];
        if (marker !== "=" && marker !== "~") continue;
        let rest = token.slice(1).trim();
        // Optional percentage weight e.g. %100% or %-25%
        rest = rest.replace(/^%-?\d+(?:\.\d+)?%\s*/, "");

        const hashIdx = rest.search(/(?<!\\)#/);
        const optRaw = hashIdx >= 0 ? rest.slice(0, hashIdx) : rest;
        const feedbackRaw = hashIdx >= 0 ? rest.slice(hashIdx + 1) : "";

        const optKey = OPTION_KEYS[options.length];
        const optText = unwrapCdataAndCleanText(unescapeGift(optRaw));
        if (!optText) continue;

        options.push({ key: optKey, text: optText.slice(0, 990) });
        if (marker === "=" && !correctOptionKey) {
          correctOptionKey = optKey;
        }
        const fbClean = unwrapCdataAndCleanText(unescapeGift(feedbackRaw));
        if (fbClean) {
          distractorExplanations[optKey] = fbClean;
        }
      }
    }

    if (options.length < 2 || !correctOptionKey) {
      errors.push({
        index: i + 1,
        reason: "GIFT question requires at least 2 valid choices and one '=' correct option.",
        snippet: stem.slice(0, 80),
      });
      continue;
    }

    const warnings: string[] = [];
    const rationale = distractorExplanations[correctOptionKey] || NO_RATIONALE_NOTICE;
    if (rationale === NO_RATIONALE_NOTICE) {
      warnings.push("Missing correct feedback rationale; clinical review required before publish.");
    }

    seq += 1;
    const prefix = sanitizeCodePart(defaults.codePrefix || "MDGFT", "MDGFT");
    const suffix = sanitizeCodePart(title || `Q${seq}`, `Q${seq}`);
    const questionCode = `${prefix}-${String(seq).padStart(3, "0")}-${suffix}`.slice(0, 56);

    questions.push({
      questionCode,
      examCategories: defaults.examCategories,
      countryCode: defaults.countryCode.toUpperCase(),
      subject: currentSubject,
      topic: currentTopic,
      subtopic: "",
      clinicalSystem: defaults.clinicalSystem,
      competency: "Clinical Reasoning",
      difficulty: defaults.difficulty || "moderate",
      cognitiveLevel: "clinical_reasoning",
      questionType: "standalone",
      detectedCase: null,
      embeddedImagesCount: 0,
      questionText: stem.slice(0, 3900),
      options,
      correctOptionKey,
      correctRationale: rationale.slice(0, 2900),
      distractorExplanations,
      clinicalReferences: [],
      mediaUrls: [],
      isAiDraft: false,
      blueprintTag: "Moodle GIFT Import",
      sourceFormat: "moodle_gift",
      warnings,
    });
  }

  return { questions, errors };
}
