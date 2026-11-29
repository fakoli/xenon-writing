import { useState } from 'react';
import { originLabel } from '../contracts/scribe.ts';
import type { ConnectionMode, MemoRecord, ScribeProfile } from '../contracts/scribe.ts';
import type { ProfileInput, TargetInput, WorkspaceState } from './scribeWorkspace.ts';
import { allProfiles, allTargets, filteredMemos, isTrainingExcluded, memoTitle } from './scribeWorkspace.ts';

function outputCountLabel(memo: MemoRecord): string {
  const n = memo.outputs.length;
  if (n === 0) return 'No drafts';
  return n === 1 ? '1 draft' : `${n} drafts`;
}

function excerpt(text: string): string {
  const compact = text.replace(/\s+/gu, ' ').trim();
  if (compact === '') return 'Empty memo — open in Compose to record or type.';
  if (compact.length <= 160) return compact;
  return `${compact.slice(0, 159).trimEnd()}…`;
}

export interface HistoryViewProps {
  readonly workspace: WorkspaceState;
  readonly locked: boolean;
  readonly onNewMemo: () => void;
  readonly onOpenMemo: (memoId: string) => void;
  readonly onDeleteMemo: (memoId: string) => void;
  readonly onSearch: (query: string) => void;
}

/** Full-width Scribe History tab: search, inspect provenance/drafts, and jump back into Compose. */
export function HistoryView(props: HistoryViewProps) {
  const { workspace, locked } = props;
  const memos = filteredMemos(workspace);

  return (
    <section className="library-view glass-panel" aria-labelledby="history-view-heading">
      <div className="library-head">
        <div className="pane-title-inline">
          <h2 id="history-view-heading">History</h2>
          <span className="pill">Session only · Offline</span>
        </div>
        <div className="library-actions">
          <input
            type="search"
            className="library-search"
            aria-label="Search memos"
            placeholder="Filter memos…"
            value={workspace.searchQuery}
            onChange={(e) => props.onSearch(e.target.value)}
          />
          <button
            type="button"
            className="primary"
            aria-disabled={locked}
            onClick={() => !locked && props.onNewMemo()}
          >
            + New memo
          </button>
        </div>
      </div>

      {locked ? (
        <p className="status" data-kind="info">
          <span aria-hidden="true">ⓘ</span> Finish or cancel active work in Compose before switching memos.
        </p>
      ) : null}

      <ul className="library-grid">
        {memos.length === 0 ? (
          <li className="memo-card">
            <p className="profile-item-desc">No memos match that filter.</p>
          </li>
        ) : (
          memos.map((memo) => {
            const isActive = memo.id === workspace.activeMemoId;
            const excluded = isTrainingExcluded(memo);
            return (
              <li key={memo.id} className="memo-card" data-active={isActive ? 'true' : undefined}>
                <div className="memo-card-row">
                  <h3 className="card-title">{memoTitle(memo)}</h3>
                  <div className="memo-meta">
                    <span className="pill">{originLabel(memo.origin)}</span>
                    <span className="pill" data-tone={memo.outputs.length > 0 ? 'brand' : undefined}>
                      {outputCountLabel(memo)}
                    </span>
                    {excluded ? (
                      <span className="pill" data-tone="warn">
                        Eval &amp; training excluded
                      </span>
                    ) : null}
                  </div>
                </div>
                <p className="memo-excerpt">{excerpt(memo.transcript)}</p>
                {memo.outputs.length > 0 ? (
                  <div className="memo-meta">
                    {memo.outputs.map((out) => (
                      <span key={out.id} className="pill">
                        {out.profileLabel}
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className="actions">
                  <button
                    type="button"
                    className={isActive ? 'compact primary' : 'compact'}
                    aria-disabled={locked && !isActive}
                    onClick={() => (!locked || isActive) && props.onOpenMemo(memo.id)}
                  >
                    {isActive ? 'Return to Compose' : 'Open in Compose'}
                  </button>
                  <button
                    type="button"
                    className="compact danger"
                    aria-label={`Delete memo ${memoTitle(memo)}`}
                    aria-disabled={locked}
                    onClick={() => !locked && props.onDeleteMemo(memo.id)}
                  >
                    Delete
                  </button>
                </div>
              </li>
            );
          })
        )}
      </ul>
    </section>
  );
}

export interface ProfilesViewProps {
  readonly workspace: WorkspaceState;
  readonly selectedProfileId: string;
  readonly onUseProfile: (profileId: string) => void;
  readonly onCreateProfile: (input: ProfileInput) => boolean;
  readonly onUpdateProfile: (id: string, label: string, description: string, prompt: string) => boolean;
  readonly onDeleteProfile: (id: string) => void;
  readonly onDuplicateProfile: (sourceId: string) => void;
  readonly onClearError: () => void;
}

/** Full-width Scribe Profiles tab: inspect built-ins, duplicate as custom, and manage custom prompts. */
export function ProfilesView(props: ProfilesViewProps) {
  const { workspace, selectedProfileId } = props;
  const profiles = allProfiles(workspace);
  const [expandedProfileId, setExpandedProfileId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftPrompt, setDraftPrompt] = useState('');

  const beginCreate = () => {
    props.onClearError();
    setEditingId(null);
    setCreating(true);
    setDraftLabel('');
    setDraftDesc('');
    setDraftPrompt('');
  };

  const beginEdit = (profile: ScribeProfile) => {
    props.onClearError();
    setCreating(false);
    setEditingId(profile.id);
    setDraftLabel(profile.label);
    setDraftDesc(profile.description);
    setDraftPrompt(profile.prompt);
  };

  const cancelForm = () => {
    props.onClearError();
    setCreating(false);
    setEditingId(null);
  };

  const submitForm = () => {
    if (creating) {
      if (props.onCreateProfile({ label: draftLabel, description: draftDesc, prompt: draftPrompt })) {
        setCreating(false);
        setDraftLabel('');
        setDraftDesc('');
        setDraftPrompt('');
      }
    } else if (editingId !== null) {
      if (props.onUpdateProfile(editingId, draftLabel, draftDesc, draftPrompt)) {
        setEditingId(null);
        setDraftLabel('');
        setDraftDesc('');
        setDraftPrompt('');
      }
    }
  };

  return (
    <section className="library-view glass-panel" aria-labelledby="profiles-view-heading">
      <div className="library-head">
        <h2 id="profiles-view-heading">Profiles</h2>
        <button type="button" className="primary" onClick={beginCreate}>
          + New profile
        </button>
      </div>

      {workspace.lastError !== null ? (
        <p className="status" role="status" data-kind="warning">
          <span aria-hidden="true">⚠</span> {workspace.lastError}
        </p>
      ) : null}

      {creating || editingId !== null ? (
        <div className="profile-form" role="region" aria-label={creating ? 'New custom profile' : 'Edit custom profile'}>
          <div className="profile-form-grid">
            <div className="profile-form-field">
              <label htmlFor="profile-label-input">Profile name</label>
              <input
                id="profile-label-input"
                type="text"
                value={draftLabel}
                onChange={(e) => setDraftLabel(e.target.value)}
                placeholder="e.g. Standup update"
              />
            </div>
            <div className="profile-form-field">
              <label htmlFor="profile-desc-input">Short description</label>
              <input
                id="profile-desc-input"
                type="text"
                value={draftDesc}
                onChange={(e) => setDraftDesc(e.target.value)}
                placeholder="Yesterday, today and blockers."
              />
            </div>
          </div>
          <div className="profile-form-field">
            <label htmlFor="profile-prompt-input">Rewrite instructions</label>
            <textarea
              id="profile-prompt-input"
              rows={4}
              value={draftPrompt}
              onChange={(e) => setDraftPrompt(e.target.value)}
              placeholder="Describe the structure, tone and rules…"
            />
          </div>
          <div className="actions">
            <button type="button" className="primary" onClick={submitForm}>
              {creating ? 'Save profile' : 'Update profile'}
            </button>
            <button type="button" onClick={cancelForm}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      <ul className="library-grid">
        {profiles.map((profile) => {
          const expanded = expandedProfileId === profile.id;
          const active = selectedProfileId === profile.id;
          return (
            <li key={profile.id} className="profile-item" data-active={active ? 'true' : undefined}>
              <div className="profile-item-head">
                <h3 className="card-title">{profile.label}</h3>
                <span className="pill" data-tone={profile.builtin ? undefined : 'brand'}>
                  {profile.builtin ? 'Built-in' : 'Custom'}
                </span>
              </div>
              <p className="profile-item-desc">{profile.description}</p>
              {expanded ? <p className="profile-prompt-preview">{profile.prompt}</p> : null}
              <div className="actions">
                <button type="button" className={active ? 'compact primary' : 'compact'} onClick={() => props.onUseProfile(profile.id)}>
                  {active ? 'Selected' : 'Use in Compose'}
                </button>
                <button
                  type="button"
                  className="compact"
                  aria-expanded={expanded}
                  onClick={() => setExpandedProfileId(expanded ? null : profile.id)}
                >
                  {expanded ? 'Hide prompt' : 'Inspect'}
                </button>
                <button type="button" className="compact" onClick={() => props.onDuplicateProfile(profile.id)}>
                  Duplicate
                </button>
                {!profile.builtin ? (
                  <>
                    <button type="button" className="compact" onClick={() => beginEdit(profile)}>
                      Edit
                    </button>
                    <button type="button" className="compact danger" onClick={() => props.onDeleteProfile(profile.id)}>
                      Delete
                    </button>
                  </>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export interface SettingsViewProps {
  readonly workspace: WorkspaceState;
  readonly textScalePercent: number;
  readonly atSmallest: boolean;
  readonly atLargest: boolean;
  readonly onDecreaseText: () => void;
  readonly onIncreaseText: () => void;
  readonly onSaveConnection: (mode: ConnectionMode, serverUrl: string) => void;
  readonly onSelectTarget: (targetId: string) => void;
  readonly onAddTarget: (input: TargetInput) => boolean;
  readonly onDeleteTarget: (targetId: string) => void;
  readonly onClearError: () => void;
  readonly onDone: () => void;
}

/** Dedicated Settings view: display scale, Anvil Scribe endpoint, and model targets (built-in + custom). */
export function SettingsView(props: SettingsViewProps) {
  const { workspace } = props;
  const { settings } = workspace;
  const targets = allTargets(workspace);

  const [connMode, setConnMode] = useState<ConnectionMode>(settings.connectionMode);
  const [serverUrl, setServerUrl] = useState(settings.serverUrl);
  const [addingModel, setAddingModel] = useState(false);
  const [modelLabel, setModelLabel] = useState('');
  const [modelId, setModelId] = useState('');
  const [modelEndpoint, setModelEndpoint] = useState('');
  const [modelDetail, setModelDetail] = useState('');
  const [modelCredRef, setModelCredRef] = useState('');

  const saveConnection = () => {
    props.onSaveConnection(connMode, serverUrl);
  };

  const resetModelForm = () => {
    setModelLabel('');
    setModelId('');
    setModelEndpoint('');
    setModelDetail('');
    setModelCredRef('');
  };

  const openAddModel = () => {
    props.onClearError();
    resetModelForm();
    setAddingModel(true);
  };

  const cancelAddModel = () => {
    props.onClearError();
    resetModelForm();
    setAddingModel(false);
  };

  const submitModel = () => {
    const ok = props.onAddTarget({
      label: modelLabel,
      detail: modelDetail,
      model: modelId,
      endpointUrl: modelEndpoint,
      credentialRef: modelCredRef,
    });
    if (ok) {
      resetModelForm();
      setAddingModel(false);
    }
  };

  return (
    <section className="library-view glass-panel" aria-labelledby="settings-view-heading">
      <div className="library-head">
        <h2 id="settings-view-heading">Settings</h2>
        <button type="button" className="compact" onClick={props.onDone}>
          Done
        </button>
      </div>

      {workspace.lastError !== null ? (
        <p className="status" role="status" data-kind="warning">
          <span aria-hidden="true">⚠</span> {workspace.lastError}
        </p>
      ) : null}

      <div className="settings-sections">
        <section className="settings-card" aria-labelledby="settings-display-heading">
          <div className="settings-card-head">
            <h3 id="settings-display-heading" className="card-title">
              Display &amp; text size
            </h3>
            <span className="pill">{`${props.textScalePercent}%`}</span>
          </div>
          <p className="profile-item-desc">Adjust reading and editor scale across the studio.</p>
          <div className="text-size" role="group" aria-label="Text size">
            <button
              type="button"
              aria-label="A− Decrease text size"
              aria-disabled={props.atSmallest}
              onClick={() => !props.atSmallest && props.onDecreaseText()}
            >
              A−
            </button>
            <button
              type="button"
              aria-label="A+ Increase text size"
              aria-disabled={props.atLargest}
              onClick={() => !props.atLargest && props.onIncreaseText()}
            >
              A+
            </button>
          </div>
        </section>

        <section className="settings-card" aria-labelledby="settings-connection-heading">
          <div className="settings-card-head">
            <h3 id="settings-connection-heading" className="card-title">
              Anvil Scribe server
            </h3>
            <span className="pill" data-tone={settings.connectionMode === 'scribe' ? 'brand' : undefined}>
              {settings.connectionMode === 'scribe' ? 'Configured (offline preview)' : 'Offline'}
            </span>
          </div>
          <p className="profile-item-desc">
            Choose where Anvil Scribe talks. This build stays offline with synthetic fixtures until live transport is enabled.
          </p>
          <div className="profile-form-grid">
            <div className="profile-form-field">
              <label htmlFor="connection-mode-select">Mode</label>
              <select
                id="connection-mode-select"
                className="profile-select"
                value={connMode}
                onChange={(e) => setConnMode(e.target.value as ConnectionMode)}
              >
                <option value="offline">Offline (synthetic fixtures)</option>
                <option value="scribe">Anvil Scribe server</option>
              </select>
            </div>
            <div className="profile-form-field">
              <label htmlFor="scribe-url-input">Server URL</label>
              <input
                id="scribe-url-input"
                type="url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="https://scribe.example.test"
              />
            </div>
          </div>
          <div className="actions">
            <button type="button" className="compact primary" onClick={saveConnection}>
              Save endpoint
            </button>
          </div>
        </section>

        <section className="settings-card settings-card-wide" aria-labelledby="settings-models-heading">
          <div className="settings-card-head">
            <h3 id="settings-models-heading" className="card-title">
              Models
            </h3>
            <button type="button" className="compact primary" onClick={openAddModel}>
              + Add model
            </button>
          </div>
          <p className="profile-item-desc">
            Select an Anvil Serving alias or configure an additional OpenAI-compatible model endpoint and key.
          </p>

          {addingModel ? (
            <div className="profile-form" role="region" aria-label="Add custom model">
              <div className="profile-form-grid">
                <div className="profile-form-field">
                  <label htmlFor="model-label-input">Display name</label>
                  <input
                    id="model-label-input"
                    type="text"
                    value={modelLabel}
                    onChange={(e) => setModelLabel(e.target.value)}
                    placeholder="e.g. External Writer"
                  />
                </div>
                <div className="profile-form-field">
                  <label htmlFor="model-id-input">Model ID</label>
                  <input
                    id="model-id-input"
                    type="text"
                    value={modelId}
                    onChange={(e) => setModelId(e.target.value)}
                    placeholder="e.g. gpt-4.1-mini"
                  />
                </div>
                <div className="profile-form-field">
                  <label htmlFor="model-endpoint-input">Endpoint URL</label>
                  <input
                    id="model-endpoint-input"
                    type="url"
                    value={modelEndpoint}
                    onChange={(e) => setModelEndpoint(e.target.value)}
                    placeholder="https://api.example.test/v1"
                  />
                </div>
                <div className="profile-form-field">
                  <label htmlFor="model-key-input">Key reference (optional)</label>
                  <input
                    id="model-key-input"
                    type="text"
                    autoComplete="off"
                    value={modelCredRef}
                    onChange={(e) => setModelCredRef(e.target.value)}
                    placeholder="e.g. keychain:external-writer (never raw keys)"
                  />
                </div>
              </div>
              <div className="profile-form-field">
                <label htmlFor="model-detail-input">Notes (optional)</label>
                <input
                  id="model-detail-input"
                  type="text"
                  value={modelDetail}
                  onChange={(e) => setModelDetail(e.target.value)}
                  placeholder="Short description shown in Settings"
                />
              </div>
              <div className="actions">
                <button type="button" className="compact primary" onClick={submitModel}>
                  Save model
                </button>
                <button type="button" className="compact" onClick={cancelAddModel}>
                  Cancel
                </button>
              </div>
            </div>
          ) : null}

          <ul className="library-grid">
            {targets.map((target) => {
              const selected = settings.selectedTargetId === target.id;
              return (
                <li key={target.id} className="profile-item" data-active={selected ? 'true' : undefined}>
                  <div className="profile-item-head">
                    <strong>{target.label}</strong>
                    <div className="memo-meta">
                      <span className="pill">{target.model}</span>
                      <span className="pill" data-tone={target.builtin ? undefined : 'brand'}>
                        {target.builtin ? 'Anvil Serving' : target.credentialRef !== '' ? `Custom · ${target.credentialRef}` : 'Custom'}
                      </span>
                    </div>
                  </div>
                  <p className="profile-item-desc">
                    {target.endpointUrl !== '' ? `${target.detail} · ${target.endpointUrl}` : target.detail}
                  </p>
                  <div className="actions">
                    <button
                      type="button"
                      className={selected ? 'compact primary' : 'compact'}
                      onClick={() => props.onSelectTarget(target.id)}
                    >
                      {selected ? 'Active model' : 'Use model'}
                    </button>
                    {!target.builtin ? (
                      <button
                        type="button"
                        className="compact danger"
                        onClick={() => props.onDeleteTarget(target.id)}
                      >
                        Delete
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </section>
  );
}
