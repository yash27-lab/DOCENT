import { buildTemplateExtraction, type StructuredExtraction } from "./extraction-templates";
import { createEmptyPiiScan, scanForPii, type PiiScan } from "./pii-detection";
import { hasReadableText } from "../shared/text";

export type {
  ExtractionField,
  ExtractionFieldStatus,
  ExtractionFieldValidation,
  StructuredExtraction
} from "./extraction-templates";
export type { PiiFinding, PiiRiskLevel, PiiScan } from "./pii-detection";

export type DocumentMetadata = {
  title: string;
  author: string;
  creator: string;
  producer: string;
  subject: string;
};

export type DocumentAnalysis = {
  documentClass: string;
  sensitivity: "Restricted" | "Internal" | "Standard" | "Unknown";
  confidence: number;
  summary: string;
  signals: string[];
};

export type DocumentIntelligence = {
  analysis: DocumentAnalysis;
  extraction: StructuredExtraction;
  pii: PiiScan;
};

const ocrCapableExtensions = new Set(["PDF", "PNG", "JPG", "JPEG", "TIF", "TIFF"]);
const nationalIdentifierLanguage = /\b(?:social security|ssn|taxpayer identification|tin)\b/i;

function countKeywordMatches(source: string, patterns: RegExp[]) {
  return patterns.reduce((total, pattern) => total + (pattern.test(source) ? 1 : 0), 0);
}

function detectSignals(source: string) {
  const signals: string[] = [];

  if (nationalIdentifierLanguage.test(source)) {
    signals.push("National identifier language detected");
  }

  if (/\b(?:patients?|diagnosis|diagnoses|insurance|providers?|treatments?)\b/i.test(source)) {
    signals.push("Healthcare-related language detected");
  }

  if (/\b(?:bank account|routing number|payment terms|amount due|invoices?)\b/i.test(source)) {
    signals.push("Financial or billing language detected");
  }

  if (/\b(?:employees?|employers?|citizenship|employment eligibility|passports?)\b/i.test(source)) {
    signals.push("Employment verification language detected");
  }

  if (/\b(?:signatures?|sign here|authorized signature)\b/i.test(source)) {
    signals.push("Signature fields detected");
  }

  if (/\b(?:address(?:es)?|phones?|emails?|contacts?)\b/i.test(source)) {
    signals.push("Contact information fields detected");
  }

  return signals;
}

function describePiiSignal(pii: PiiScan) {
  if (pii.findings.length === 0) {
    return null;
  }

  const categories = pii.findings.map((finding) => `${finding.category} (${finding.count})`).join(", ");
  return `Local PII scan flagged: ${categories}`;
}

function detectSensitivity(source: string, pii: PiiScan): DocumentAnalysis["sensitivity"] {
  if (pii.riskLevel === "High") {
    return "Restricted";
  }

  if (nationalIdentifierLanguage.test(source) || /\b(?:patients?|diagnosis|diagnoses|insurance|passports?|date of birth|dob)\b/i.test(source)) {
    return "Restricted";
  }

  if (pii.riskLevel === "Low" || /\b(?:invoices?|payments?|employees?|vendors?|purchase orders?|contracts?)\b/i.test(source)) {
    return "Internal";
  }

  return "Standard";
}

function buildFallbackIntelligence(extension: string): DocumentIntelligence {
  if (extension === "PDF") {
    return {
      analysis: {
        documentClass: "Unclassified PDF",
        sensitivity: "Unknown",
        confidence: 24,
        summary: "PDF parsed locally, but there was not enough extracted text to classify it with confidence.",
        signals: []
      },
      extraction: {
        template: null,
        summary: "No structured template was detected from the available text.",
        fields: []
      },
      pii: createEmptyPiiScan()
    };
  }

  if (ocrCapableExtensions.has(extension)) {
    return {
      analysis: {
        documentClass: "Unclassified scanned document",
        sensitivity: "Unknown",
        confidence: 18,
        summary: "The file was inspected locally, but OCR did not recover enough text to classify it with confidence.",
        signals: []
      },
      extraction: {
        template: null,
        summary: "No structured template was detected from the available OCR text.",
        fields: []
      },
      pii: createEmptyPiiScan()
    };
  }

  return {
    analysis: {
      documentClass: "Unparsed file",
      sensitivity: "Unknown",
      confidence: 0,
      summary: "No content analysis is available for this file type yet.",
      signals: []
    },
    extraction: {
      template: null,
      summary: "Structured extraction is unavailable for this file type.",
      fields: []
    },
    pii: createEmptyPiiScan()
  };
}

const classificationProfiles = [
  {
    label: "Tax form",
    patterns: [/\birs\b/i, /\bw-9\b/i, /\b1040\b/i, /\b1099\b/i, /\btaxpayers?\b/i, /\bwithholding\b/i, /\binternal revenue\b/i]
  },
  {
    label: "Employment verification form",
    patterns: [/\bi-9\b/i, /\bemployment eligibility\b/i, /\bemployers?\b/i, /\bemployees?\b/i, /\bcitizenship\b/i, /\balien registration\b/i]
  },
  {
    label: "Healthcare claim or intake form",
    patterns: [/\bcms-1500\b/i, /\bpatients?\b/i, /\bproviders?\b/i, /\bdiagnos(?:is|es)\b/i, /\binsurance\b/i, /\bsubscribers?\b/i, /\btreatments?\b/i]
  },
  {
    label: "Invoice or billing document",
    patterns: [/\binvoices?\b/i, /\bamount due\b/i, /\bbill to\b/i, /\bsubtotal\b/i, /\bpayment terms\b/i, /\bpurchase orders?\b/i]
  },
  {
    label: "Contract or legal agreement",
    patterns: [/\bagreements?\b/i, /\b(?:party|parties)\b/i, /\beffective date\b/i, /\bterms and conditions\b/i, /\bgoverning law\b/i, /\bsignatures?\b/i]
  },
  {
    label: "General form",
    patterns: [/\bforms?\b/i, /\bsignatures?\b/i, /\bnames?\b/i, /\baddresses?\b/i, /\bdates?\b/i]
  }
];

export function buildDocumentIntelligence(
  fileExtension: string,
  previewText: string,
  metadata: DocumentMetadata
): DocumentIntelligence {
  const extension = fileExtension.trim().replace(/^\./, "").toUpperCase();
  if (!hasReadableText(previewText) || !ocrCapableExtensions.has(extension)) {
    return buildFallbackIntelligence(extension);
  }

  const source = `${previewText}\n${metadata.title}\n${metadata.subject}`;
  const pii = scanForPii(source);
  // File metadata may help classify a document, but it is not field evidence.
  const templateResult = buildTemplateExtraction(previewText);

  let documentClass = extension === "PDF" ? "General PDF" : "General document";
  let confidence = 42;

  if (templateResult) {
    documentClass = templateResult.match.template.documentClass;
    confidence = Math.min(96, 60 + templateResult.match.score * 6);
  } else {
    let bestScore = 0;

    for (const profile of classificationProfiles) {
      const score = countKeywordMatches(source, profile.patterns);
      if (score > bestScore) {
        bestScore = score;
        documentClass = profile.label;
      }
    }

    if (bestScore > 0) {
      confidence = Math.min(96, 54 + bestScore * 9);
    }
  }

  const signals = detectSignals(source);
  const piiSignal = describePiiSignal(pii);

  if (piiSignal) {
    if (pii.riskLevel === "High") {
      signals.unshift(piiSignal);
    } else {
      signals.push(piiSignal);
    }
  }

  const sensitivity = detectSensitivity(source, pii);
  const extraction: StructuredExtraction = templateResult
    ? templateResult.extraction
    : {
        template: null,
        summary: "No structured template was detected from the available text.",
        fields: []
      };
  const summary = `Likely ${documentClass.toLowerCase()}. ${sensitivity} handling recommended.${signals.length > 0 ? ` ${signals[0]}.` : ""}`;

  return {
    analysis: {
      documentClass,
      sensitivity,
      confidence,
      summary,
      signals
    },
    extraction,
    pii
  };
}
