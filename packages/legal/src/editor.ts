/** What the admin console's editor needs in the browser: no database and no Node. */
export { draftProblems, fillFacts, MATERIAL_NOTICE_DAYS, tidyDraft, URGENT_GROUNDS } from "./admin/text";
export { compareTexts } from "./compare";
export { documentFacts, factUnit, LEGAL_FACTS, type FactKey } from "./facts";
export { LegalMarkdownError } from "./markdown";
export { LegalBody } from "./render";
export { LEGAL_DOCUMENT_LABELS, type ChangeType, type LegalDocument, type LegalFacts, type LegalLocale, type LegalText } from "./types";
export { LegalChanges } from "./ui/LegalCompare";
export { LEGAL_LOCALE_LABELS } from "./ui/strings";
