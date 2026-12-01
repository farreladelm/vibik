import { DEFAULT_VIBIK_SETTINGS, type VibikSettings } from './types.js';

export const MAX_SETTING_DELAY_MS = 60_000;

type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

function validateDelayMs(key: string, value: unknown): ValidationResult<number> {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > MAX_SETTING_DELAY_MS
  ) {
    return {
      ok: false,
      error: `${key} must be a finite number between 0 and ${MAX_SETTING_DELAY_MS}`,
    };
  }
  return { ok: true, value: Math.round(value) };
}

function validateBoolean(key: string, value: unknown): ValidationResult<boolean> {
  if (typeof value !== 'boolean') {
    return { ok: false, error: `${key} must be a boolean` };
  }
  return { ok: true, value };
}

const SETTING_VALIDATORS: {
  [K in keyof VibikSettings]: (value: unknown) => ValidationResult<VibikSettings[K]>;
} = {
  showMode(value) {
    if (value !== 'auto' && value !== 'manual') {
      return { ok: false, error: 'showMode must be "auto" or "manual"' };
    }
    return { ok: true, value };
  },
  autoShowDelayMs: (value) => validateDelayMs('autoShowDelayMs', value),
  postSolveDelayMs: (value) => validateDelayMs('postSolveDelayMs', value),
  autoHideWhenIdle: (value) => validateBoolean('autoHideWhenIdle', value),
  inspectionEnabled: (value) => validateBoolean('inspectionEnabled', value),
};

const SETTING_KEYS = Object.keys(SETTING_VALIDATORS) as Array<keyof VibikSettings>;

function isPlainObject(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw) && typeof raw === 'object' && !Array.isArray(raw);
}

/**
 * Normalizes persisted settings against defaults, reporting whether any field needed repair.
 */
export function normalizeSettings(raw: unknown): { settings: VibikSettings; modified: boolean } {
  const input = isPlainObject(raw) ? raw : null;
  let modified = input === null;
  const settings: VibikSettings = { ...DEFAULT_VIBIK_SETTINGS };

  for (const key of SETTING_KEYS) {
    const result = SETTING_VALIDATORS[key](input?.[key]);
    if (result.ok) {
      (settings as Record<keyof VibikSettings, unknown>)[key] = result.value;
    } else {
      modified = true;
    }
  }

  return { settings, modified };
}

/**
 * Validates a partial settings update payload for PATCH /api/settings.
 */
export function validateSettingsPatch(
  raw: unknown,
): { ok: true; patch: Partial<VibikSettings> } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Settings payload must be a JSON object' };
  }

  const patch: Partial<VibikSettings> = {};
  for (const key of Object.keys(raw)) {
    if (!(key in SETTING_VALIDATORS)) {
      return { ok: false, error: `Unknown setting: ${key}` };
    }
    const typedKey = key as keyof VibikSettings;
    const result = SETTING_VALIDATORS[typedKey](raw[key]);
    if (!result.ok) {
      return result;
    }
    (patch as Record<keyof VibikSettings, unknown>)[typedKey] = result.value;
  }

  return { ok: true, patch };
}
