import { z } from "zod";

export const CONTRACT_SCHEMA_VERSION = 1 as const;
export const MICROS_PER_UNIT = 1_000_000 as const;

export const SchemaVersionSchema = z.literal(CONTRACT_SCHEMA_VERSION);

export const IsoUtcTimestampSchema = z
  .string()
  .datetime({ offset: true })
  .describe("ISO-8601 UTC timestamp");

export const SafeIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/, "ID must be alphanumeric with . _ : -");

export const Sha256HexSchema = z
  .string()
  .regex(/^[a-f0-9]{64}$/, "Must be lowercase 64-char SHA-256 hex digest");

export const CurrencyCodeSchema = z
  .string()
  .regex(/^[A-Z]{3}$/, "ISO-4217 uppercase 3-letter currency code")
  .default("USD");

/** Languages a game can ship in. A new one is added here; the compiler then lists every text it needs. */
export const LanguageSchema = z.enum(["en", "tr"]);
export type Language = z.infer<typeof LanguageSchema>;
export const LANGUAGE_NAMES: Record<Language, string> = { en: "English", tr: "Türkçe" };

/** One text in every language it has been written in. */
export type Localized = Partial<Record<Language, string>>;
export const localized = (max: number) => {
  const text = z.string().trim().min(1).max(max).optional();
  return z.object(
    Object.fromEntries(LanguageSchema.options.map((l) => [l, text])) as Record<Language, typeof text>,
  );
};

export const NonNegativeMicrosSchema = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER)
  .describe("Fixed-point integer micros (1 USD = 1,000,000 micros)");

export const AccessModeSchema = z.enum([
  "LOCAL",
  "FREE_LIBRARY",
  "FREE_TIER",
  "BYOK",
  "BYOA",
  "SUBSCRIPTION_CONNECTOR",
  "MANAGED_CREDITS",
  "MANUAL_IMPORT",
  "ENTERPRISE",
]);
export type AccessMode = z.infer<typeof AccessModeSchema>;

export const LicenseClassificationSchema = z.enum([
  "cc0",
  "mit",
  "apache_2_0",
  "bsd",
  "proprietary_cleared",
  "cc_by",
  "non_commercial",
  "gpl_copyleft",
  "polyform_shield",
  "unknown",
]);
export type LicenseClassification = z.infer<typeof LicenseClassificationSchema>;

export const CommercialUseStatusSchema = z.enum([
  "allowed",
  "allowed_with_attribution",
  "disallowed",
  "unknown",
]);
export type CommercialUseStatus = z.infer<typeof CommercialUseStatusSchema>;

export const PrivacyProfileSchema = z.enum([
  "local-only",
  "hybrid-consent",
  "managed-opt-in",
]);
export type PrivacyProfile = z.infer<typeof PrivacyProfileSchema>;

export const EngineIdSchema = z.enum(["unreal", "godot", "unity", "mock"]);
export type EngineId = z.infer<typeof EngineIdSchema>;

export function checkedAddMicros(a: number, b: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b < 0) {
    throw new RangeError(`Invalid micros operands: a=${a}, b=${b}`);
  }
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) {
    throw new RangeError(`Micros integer overflow: ${a} + ${b}`);
  }
  return sum;
}

export function checkedSubMicros(a: number, b: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b < 0) {
    throw new RangeError(`Invalid micros operands: a=${a}, b=${b}`);
  }
  if (b > a) {
    throw new RangeError(`Insufficient micros balance: ${a} < ${b}`);
  }
  return a - b;
}
