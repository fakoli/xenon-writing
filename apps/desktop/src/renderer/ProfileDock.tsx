import { FREEFORM_PROFILE_ID } from '../contracts/scribe.ts';
import type { ModelTarget, ScribeProfile } from '../contracts/scribe.ts';

export interface ProfileDockProps {
  readonly profiles: readonly ScribeProfile[];
  readonly selectedProfileId: string;
  readonly targets: readonly ModelTarget[];
  readonly selectedTargetId: string;
  readonly offlineFixtureActive: boolean;
  readonly onSelectProfile: (profileId: string) => void;
  readonly onSelectTarget: (targetId: string) => void;
}

/**
 * Compact single-row Profile + Model selector inside the Source pane.
 * Freeform is the default so typed steering passes through verbatim; selecting
 * a Scribe profile composes its instructions with optional steering.
 */
export function ProfileDock({
  profiles,
  selectedProfileId,
  targets,
  selectedTargetId,
  offlineFixtureActive,
  onSelectProfile,
  onSelectTarget,
}: ProfileDockProps) {
  const builtinProfiles = profiles.filter((p) => p.builtin);
  const customProfiles = profiles.filter((p) => !p.builtin);
  const builtinTargets = targets.filter((t) => t.builtin);
  const customTargets = targets.filter((t) => !t.builtin);
  const activeProfile =
    selectedProfileId === FREEFORM_PROFILE_ID ? null : (profiles.find((p) => p.id === selectedProfileId) ?? null);

  return (
    <div className="profile-dock">
      <div className="selector-grid">
        <div className="selector-field">
          <label htmlFor="profile-select" className="field-label">
            Profile
          </label>
          <select
            id="profile-select"
            className="profile-select"
            value={selectedProfileId}
            onChange={(e) => onSelectProfile(e.target.value)}
          >
            <option value={FREEFORM_PROFILE_ID}>Freeform</option>
            <optgroup label="Built-in">
              {builtinProfiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.label}
                </option>
              ))}
            </optgroup>
            {customProfiles.length > 0 ? (
              <optgroup label="Custom">
                {customProfiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.label}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </div>

        <div className="selector-field">
          <label htmlFor="target-select" className="field-label">
            Model
          </label>
          <select
            id="target-select"
            className="profile-select"
            value={selectedTargetId}
            onChange={(e) => onSelectTarget(e.target.value)}
          >
            <optgroup label="Anvil Serving">
              {builtinTargets.map((target) => (
                <option key={target.id} value={target.id}>
                  {`${target.label} (${target.model})`}
                </option>
              ))}
            </optgroup>
            {customTargets.length > 0 ? (
              <optgroup label="Custom models">
                {customTargets.map((target) => (
                  <option key={target.id} value={target.id}>
                    {`${target.label} (${target.model})`}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </div>
      </div>
      {activeProfile !== null || offlineFixtureActive ? (
        <p className="profile-hint">
          {activeProfile !== null && offlineFixtureActive
            ? `${activeProfile.description} Offline fixture active — model choice applies when connected.`
            : activeProfile !== null
              ? activeProfile.description
              : 'Offline fixture active — model choice applies when connected.'}
        </p>
      ) : null}
    </div>
  );
}
