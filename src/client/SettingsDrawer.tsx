import { useEffect, useState } from 'react';
import type { ShowMode, VibikSettings } from '../shared/types.js';

export interface SettingsDrawerProps {
  settings: VibikSettings;
  onUpdateSettings: (partial: Partial<VibikSettings>) => void;
  onClose: () => void;
}

/**
 * Settings drawer rendered inside the Vibik header for configuring auto-show,
 * post-solve delay, idle auto-hide, and WCA 15s inspection.
 */
export function SettingsDrawer({ settings, onUpdateSettings, onClose }: SettingsDrawerProps) {
  const [autoShowDelayDraft, setAutoShowDelayDraft] = useState<string>(
    String(settings.autoShowDelayMs / 1000),
  );
  const [postSolveDelayDraft, setPostSolveDelayDraft] = useState<string>(
    String(settings.postSolveDelayMs / 1000),
  );

  useEffect(() => {
    setAutoShowDelayDraft(String(settings.autoShowDelayMs / 1000));
  }, [settings.autoShowDelayMs]);

  useEffect(() => {
    setPostSolveDelayDraft(String(settings.postSolveDelayMs / 1000));
  }, [settings.postSolveDelayMs]);

  const handleDelayInputChange = (
    field: 'autoShowDelayMs' | 'postSolveDelayMs',
    rawValue: string,
  ) => {
    if (field === 'autoShowDelayMs') {
      setAutoShowDelayDraft(rawValue);
    } else {
      setPostSolveDelayDraft(rawValue);
    }
    if (rawValue.trim() === '') return;
    const seconds = Number(rawValue);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60) return;
    onUpdateSettings({ [field]: Math.round(seconds * 1000) });
  };

  return (
    <section className="settings-drawer" aria-label="Settings" data-testid="settings-drawer">
      <div className="settings-drawer-header">
        <span className="settings-drawer-title">Settings</span>
        <button
          type="button"
          className="settings-close-btn"
          aria-label="Close settings"
          onClick={onClose}
        >
          Done
        </button>
      </div>
      <div className="settings-grid">
        <label className="setting-row">
          <span className="setting-label">Auto-show mode</span>
          <select
            className="setting-select"
            aria-label="Auto-show mode"
            data-testid="setting-show-mode"
            value={settings.showMode}
            onChange={(e) => onUpdateSettings({ showMode: e.target.value as ShowMode })}
          >
            <option value="auto">Auto</option>
            <option value="manual">Manual</option>
          </select>
        </label>

        <label className="setting-row">
          <span className="setting-label">Auto-show delay (s)</span>
          <input
            type="number"
            min={0}
            max={60}
            step={0.5}
            className="setting-number-input"
            aria-label="Auto-show delay (s)"
            data-testid="setting-auto-show-delay"
            value={autoShowDelayDraft}
            onChange={(e) => handleDelayInputChange('autoShowDelayMs', e.target.value)}
          />
        </label>

        <label className="setting-row">
          <span className="setting-label">Post-solve delay (s)</span>
          <input
            type="number"
            min={0}
            max={60}
            step={0.5}
            className="setting-number-input"
            aria-label="Post-solve delay (s)"
            data-testid="setting-post-solve-delay"
            value={postSolveDelayDraft}
            onChange={(e) => handleDelayInputChange('postSolveDelayMs', e.target.value)}
          />
        </label>

        <label className="setting-row setting-toggle-row">
          <span className="setting-label">Auto-hide when idle</span>
          <input
            type="checkbox"
            className="setting-checkbox"
            aria-label="Auto-hide when idle"
            data-testid="setting-auto-hide-idle"
            checked={settings.autoHideWhenIdle}
            onChange={(e) => onUpdateSettings({ autoHideWhenIdle: e.target.checked })}
          />
        </label>

        <label className="setting-row setting-toggle-row">
          <span className="setting-label">WCA 15s inspection</span>
          <input
            type="checkbox"
            className="setting-checkbox"
            aria-label="WCA 15s inspection"
            data-testid="setting-inspection-enabled"
            checked={settings.inspectionEnabled}
            onChange={(e) => onUpdateSettings({ inspectionEnabled: e.target.checked })}
          />
        </label>
      </div>
    </section>
  );
}
