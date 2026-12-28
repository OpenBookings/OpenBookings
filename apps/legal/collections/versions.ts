import { LEGAL_SLUGS, type LegalSlug } from "@openbookings/site-config/legal";
import { convertLexicalToPlaintext } from "@payloadcms/richtext-lexical/plaintext";
import { type Access, type CollectionBeforeValidateHook, type CollectionConfig, ValidationError } from "payload";
import { amsterdamToday } from "@/lib/in-force";
import type { Version } from "@/payload-types";
import { LEGAL_NUMBERS, numberProblems } from "@/lib/numbers";

export const DOCUMENT_TITLES: Record<LegalSlug, string> = {
  terms: "Terms",
  privacy: "Privacy Policy",
  "host-agreement": "Host Agreement",
  "host-privacy": "Privacy notice for hosts",
};

/** What a version is missing before it may be published, by field. */
function publishProblems(v: Record<string, unknown>): { path: string; message: string }[] {
  const problems: { path: string; message: string }[] = [];
  const document = v.document as LegalSlug;
  if (!/^[A-Za-z0-9]+([.-][A-Za-z0-9]+)*$/.test(String(v.version ?? ""))) {
    problems.push({ path: "version", message: "Give a version number like 2.0" });
  }
  if (!v.effectiveFrom || new Date(v.effectiveFrom as string).toISOString().slice(0, 10) < amsterdamToday(new Date())) {
    problems.push({ path: "effectiveFrom", message: "The date can't be before today" });
  }
  if (document === "host-agreement" && ((v.inShort as unknown[] | undefined) ?? []).length !== 4) {
    problems.push({ path: "inShort", message: "Fill in all four lines" });
  }
  const numbers = Object.fromEntries(((v.keyNumbers as { key: string; value: number }[] | undefined) ?? []).map((n) => [n.key, n.value]));
  const text = v.text ? convertLexicalToPlaintext({ data: v.text as Version["text"] }) : "";
  const placeholders = text.match(/\[[A-Z][A-Z _-]+\]/g);
  if (placeholders) problems.push({ path: "text", message: `Still to fill in: ${[...new Set(placeholders)].join(", ")}` });
  const wrong = numberProblems(document, text, numbers);
  if (wrong.length) problems.push({ path: "keyNumbers", message: wrong.join(". ") });
  return problems;
}

/** Only the server says when a version was published, and only a complete one is. */
const checkPublish: CollectionBeforeValidateHook = ({ data, originalDoc }) => {
  const version = { ...originalDoc, ...data };
  if (version.state !== "published") return { ...data, publishedAt: null };
  const errors = publishProblems(version);
  if (errors.length) {
    const refusal = new ValidationError({ collection: "versions", errors }, undefined);
    // The editor shows this one; Payload's own only names the fields.
    refusal.message = errors.map((e) => e.message).join(". ");
    throw refusal;
  }
  return { ...data, publishedAt: new Date().toISOString() };
};

const signedIn: Access = ({ req }) => Boolean(req.user);
const onlyDrafts: Access = ({ req }) => (req.user ? { state: { equals: "draft" } } : false);

export const Versions: CollectionConfig = {
  slug: "versions",
  admin: { useAsTitle: "version", defaultColumns: ["document", "version", "effectiveFrom", "state"] },
  defaultSort: "-effectiveFrom",
  indexes: [{ fields: ["document", "version"], unique: true }],
  access: {
    create: signedIn,
    read: ({ req }) => (req.user ? true : { state: { equals: "published" } }),
    // A published version is what people agreed to: it never changes again.
    update: onlyDrafts,
    delete: onlyDrafts,
  },
  hooks: { beforeValidate: [checkPublish] },
  fields: [
    {
      name: "document",
      type: "select",
      required: true,
      options: LEGAL_SLUGS.map((value) => ({ value, label: DOCUMENT_TITLES[value] })),
    },
    { name: "version", type: "text", required: true, hooks: { beforeDuplicate: [({ value }) => `${value} copy`] } },
    { name: "effectiveFrom", type: "date", required: true, admin: { date: { pickerAppearance: "dayOnly", displayFormat: "d MMM yyyy" } } },
    { name: "text", type: "richText", required: true },
    {
      name: "inShort",
      type: "array",
      maxRows: 4,
      admin: { condition: (data) => data.document === "host-agreement" },
      fields: [{ name: "line", type: "text", required: true }],
    },
    {
      name: "keyNumbers",
      type: "array",
      fields: [
        {
          name: "key",
          type: "select",
          required: true,
          options: Object.entries(LEGAL_NUMBERS).map(([value, { label }]) => ({ value, label })),
        },
        { name: "value", type: "number", required: true },
      ],
    },
    {
      name: "state",
      type: "select",
      required: true,
      defaultValue: "draft",
      options: [
        { value: "draft", label: "Draft" },
        { value: "published", label: "Published" },
      ],
      admin: { position: "sidebar", description: "A published version can't be changed." },
      hooks: { beforeDuplicate: [() => "draft"] },
    },
    {
      name: "publishedAt",
      type: "date",
      admin: { position: "sidebar", readOnly: true, date: { pickerAppearance: "dayAndTime" } },
      hooks: { beforeDuplicate: [() => null] },
    },
  ],
};
