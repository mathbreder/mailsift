import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const BACKGROUND_SOURCE = fileURLToPath(
  new URL('../../src/addon/background.ts', import.meta.url)
);

describe('background event registration', () => {
  const source = readFileSync(BACKGROUND_SOURCE, 'utf8');

  it('registers wake-up listeners synchronously before initialization starts', () => {
    const registrationStart = source.indexOf('function registerBackgroundEventListeners(): void');
    const registrationEnd = source.indexOf(
      '\n}\n\nregisterBackgroundEventListeners();',
      registrationStart
    );
    const initializationStart = source.indexOf('initializationPromise = initialize();');
    const registration = source.slice(registrationStart, registrationEnd);
    const moduleSetup = source.indexOf('registerBackgroundEventListeners();', registrationEnd);

    expect(registrationStart).toBeGreaterThanOrEqual(0);
    expect(registrationEnd).toBeGreaterThan(registrationStart);
    expect(registration).not.toMatch(/\bawait\b/);
    expect(registration).toContain('browser.action.onClicked.addListener');
    expect(registration).toContain('browser.messageDisplayAction.onClicked.addListener');
    expect(registration).toContain('browser.menus.onClicked.addListener');
    expect(registration).toContain('browser.alarms.onAlarm.addListener');
    expect(registration).toContain('browser.runtime.onMessage.addListener');
    expect(moduleSetup).toBeGreaterThan(registrationStart);
    expect(moduleSetup).toBeLessThan(initializationStart);
  });

  it('does not defer listener registration until after menu or alarm API calls', () => {
    const menuSetup = source.slice(
      source.indexOf('async function registerToolbarAndMenus()'),
      source.indexOf('function runAfterInitialization(')
    );
    const alarmSetup = source.slice(
      source.indexOf('async function setupAlarmListeners()'),
      source.indexOf('async function handleAlarm(')
    );

    expect(menuSetup).not.toContain('browser.action.onClicked.addListener');
    expect(menuSetup).not.toContain('browser.messageDisplayAction.onClicked.addListener');
    expect(menuSetup).not.toContain('browser.menus.onClicked.addListener');
    expect(menuSetup).not.toContain('browser.runtime.onMessage.addListener');
    expect(alarmSetup).not.toContain('browser.alarms.onAlarm.addListener');
  });
});
