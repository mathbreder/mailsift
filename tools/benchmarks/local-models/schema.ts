export const OUTPUT_CATEGORIES = ['phishing', 'invoice', 'newsletter', 'personal', 'support', 'security_alert', 'other'] as const;
export const OUTPUT_PRIORITIES = ['low', 'medium', 'high'] as const;

export interface ParsedOutput {
  readonly category: string;
  readonly priority: string;
  readonly risk: number;
}

export function parseClassificationOutput(text: string): ParsedOutput | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort().join(',');
  if (keys !== 'category,priority,risk') return null;
  const { category, priority, risk } = record;
  if (typeof category !== 'string' || !(OUTPUT_CATEGORIES as readonly string[]).includes(category)) return null;
  if (typeof priority !== 'string' || !(OUTPUT_PRIORITIES as readonly string[]).includes(priority)) return null;
  if (typeof risk !== 'number' || !Number.isInteger(risk) || risk < 0 || risk > 100) return null;
  return { category, priority, risk };
}

export function validateClassificationOutput(text: string): boolean {
  return parseClassificationOutput(text) !== null;
}
