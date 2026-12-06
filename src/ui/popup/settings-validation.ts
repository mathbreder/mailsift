/**
 * Inline validation hints for the settings form.
 *
 * Pure and advisory: a message describes a problem next to the field, but the
 * stored value is still produced by the same code as before (including its
 * fallbacks), so nothing here changes what is saved or read.
 */

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function integerInRange(raw: string, min: number, max: number, unit: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '' || !/^-?\d+$/.test(trimmed)) {
    return `Informe um número inteiro entre ${min} e ${max}${unit}.`;
  }
  const value = Number(trimmed);
  if (value < min || value > max) {
    return `Informe um valor entre ${min} e ${max}${unit}.`;
  }
  return null;
}

/** Timeout in seconds, 30 to 600. */
export function validateTimeout(raw: string): string | null {
  return integerInRange(raw, 30, 600, ' segundos');
}

/** Maximum emails per run, 1 to 500. */
export function validateBatchLimit(raw: string): string | null {
  return integerInRange(raw, 1, 500, '');
}

/** Interval between analyses in seconds, 1 to 3600. */
export function validateInterval(raw: string): string | null {
  return integerInRange(raw, 1, 3600, ' segundos');
}

/** Endpoint must be an absolute http(s) URL; an empty value is not flagged. */
export function validateBaseUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return 'Use um endereço que comece com http:// ou https://.';
    }
    return null;
  } catch {
    return 'Endereço inválido. Exemplo: http://127.0.0.1:11434.';
  }
}

/** Own email address; an empty value is not flagged. */
export function validateMyEmail(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  return EMAIL_PATTERN.test(trimmed) ? null : 'O formato do e-mail parece inválido. Ele será adicionado mesmo assim.';
}
