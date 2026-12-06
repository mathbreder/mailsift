import { describe, expect, it } from 'vitest';
import {
  validateBaseUrl,
  validateBatchLimit,
  validateInterval,
  validateMyEmail,
  validateTimeout,
} from '../../../src/ui/popup/settings-validation';

describe('settings inline validation', () => {
  it.each(['30', '120', '600'])('accepts timeout %s', (value) => {
    expect(validateTimeout(value)).toBeNull();
  });

  it.each(['', 'abc', '29', '601', '1.5'])('flags timeout "%s"', (value) => {
    expect(validateTimeout(value)).toMatch(/30/);
  });

  it('validates batch limit 1 to 500 and interval 1 to 3600', () => {
    expect(validateBatchLimit('1')).toBeNull();
    expect(validateBatchLimit('500')).toBeNull();
    expect(validateBatchLimit('0')).not.toBeNull();
    expect(validateBatchLimit('501')).not.toBeNull();
    expect(validateInterval('3600')).toBeNull();
    expect(validateInterval('3601')).not.toBeNull();
    expect(validateInterval('')).not.toBeNull();
  });

  it('accepts http and https endpoints and does not flag an empty one', () => {
    expect(validateBaseUrl('http://127.0.0.1:11434')).toBeNull();
    expect(validateBaseUrl('https://localhost:8080')).toBeNull();
    expect(validateBaseUrl('  ')).toBeNull();
  });

  it('flags endpoints that are not absolute http(s) URLs', () => {
    expect(validateBaseUrl('localhost:11434')).not.toBeNull();
    expect(validateBaseUrl('ftp://host')).not.toBeNull();
    expect(validateBaseUrl('not a url')).not.toBeNull();
  });

  it('only warns about email format and never forbids it', () => {
    expect(validateMyEmail('')).toBeNull();
    expect(validateMyEmail('voce@dominio.com')).toBeNull();
    expect(validateMyEmail('sem-arroba')).toMatch(/adicionado/);
  });
});
