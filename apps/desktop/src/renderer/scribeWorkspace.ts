/**
 * Pure renderer workspace reducer for the Anvil Scribe desktop studio.
 *
 * Owns session-local memo history, multi-output stacks per memo, custom
 * profile CRUD, search filtering, and provenance policy enforcement.
 * Performs no I/O and stores nothing on disk while offline.
 */
import {
  BUILTIN_PROFILE_IDS,
  BUILTIN_PROFILES,
  BUILTIN_TARGET_IDS,
  BUILTIN_TARGETS,
  DEFAULT_TARGET_ID,
  FREEFORM_PROFILE_ID,
  MAX_CUSTOM_PROFILES,
  MAX_CUSTOM_TARGETS,
  MAX_SESSION_MEMOS,
  PROFILE_SLUG,
  slugifyProfileLabel,
  trainingPolicyForOrigin,
} from '../contracts/scribe.ts';
import type { ConnectionMode, MemoOrigin, MemoOutput, MemoRecord, ModelTarget, ScribeProfile, ScribeSettings } from '../contracts/scribe.ts';

export interface WorkspaceState {
  readonly memos: readonly MemoRecord[];
  readonly activeMemoId: string;
  readonly customProfiles: readonly ScribeProfile[];
  readonly settings: ScribeSettings;
  readonly searchQuery: string;
  readonly lastError: string | null;
}

export interface ProfileInput {
  readonly id?: string;
  readonly label: string;
  readonly description: string;
  readonly prompt: string;
}

export interface TargetInput {
  readonly label: string;
  readonly detail: string;
  readonly model: string;
  readonly endpointUrl: string;
  readonly credentialRef: string;
}

export type WorkspaceAction =
  | { readonly type: 'memo.new'; readonly id: string; readonly now: number }
  | { readonly type: 'memo.select'; readonly memoId: string }
  | { readonly type: 'memo.delete'; readonly memoId: string; readonly fallbackId: string; readonly now: number }
  | {
      readonly type: 'memo.syncEditor';
      readonly transcript?: string;
      readonly rawTranscript?: string;
      readonly steering?: string;
      readonly selectedProfileId?: string;
      readonly origin?: MemoOrigin;
      readonly now: number;
    }
  | { readonly type: 'memo.recordOutput'; readonly output: MemoOutput; readonly now: number }
  | { readonly type: 'memo.selectOutput'; readonly outputId: string }
  | {
      readonly type: 'memo.importExternal';
      readonly id: string;
      readonly origin: MemoOrigin;
      readonly rawTranscript: string;
      readonly transcript?: string;
      readonly createdAt: number;
      readonly outputs?: readonly MemoOutput[];
    }
  | { readonly type: 'profile.create'; readonly input: ProfileInput }
  | { readonly type: 'profile.update'; readonly id: string; readonly label: string; readonly description: string; readonly prompt: string }
  | { readonly type: 'profile.delete'; readonly id: string }
  | { readonly type: 'profile.duplicate'; readonly sourceId: string }
  | { readonly type: 'settings.connection'; readonly connectionMode: ConnectionMode; readonly serverUrl: string }
  | { readonly type: 'settings.selectTarget'; readonly targetId: string }
  | { readonly type: 'settings.addTarget'; readonly input: TargetInput }
  | { readonly type: 'settings.deleteTarget'; readonly targetId: string }
  | { readonly type: 'search.set'; readonly query: string }
  | { readonly type: 'error.clear' };

function emptyMemo(id: string, now: number, origin: MemoOrigin = 'desktop_typed'): MemoRecord {
  return {
    id,
    origin,
    trainingPolicy: trainingPolicyForOrigin(origin),
    createdAt: now,
    updatedAt: now,
    rawTranscript: '',
    transcript: '',
    steering: '',
    selectedProfileId: FREEFORM_PROFILE_ID,
    outputs: [],
    activeOutputId: null,
  };
}

export function createWorkspace(init: { readonly initialMemoId: string; readonly now: number }): WorkspaceState {
  const first = emptyMemo(init.initialMemoId, init.now);
  return {
    memos: [first],
    activeMemoId: first.id,
    customProfiles: [],
    settings: {
      connectionMode: 'offline',
      serverUrl: '',
      selectedTargetId: DEFAULT_TARGET_ID,
      customTargets: [],
    },
    searchQuery: '',
    lastError: null,
  };
}

// ---------------------------------------------------------------------------
// Selectors

export function allProfiles(state: WorkspaceState): readonly ScribeProfile[] {
  return [...BUILTIN_PROFILES, ...state.customProfiles];
}

export function allTargets(state: WorkspaceState): readonly ModelTarget[] {
  return [...BUILTIN_TARGETS, ...state.settings.customTargets];
}

export function activeTarget(state: WorkspaceState): ModelTarget {
  const targets = allTargets(state);
  const found = targets.find((t) => t.id === state.settings.selectedTargetId) ?? targets[0];
  if (found === undefined) throw new Error('workspace has no model targets');
  return found;
}

export function findProfile(state: WorkspaceState, profileId: string): ScribeProfile | null {
  if (profileId === FREEFORM_PROFILE_ID) return null;
  return allProfiles(state).find((p) => p.id === profileId) ?? null;
}

export function activeMemo(state: WorkspaceState): MemoRecord {
  const found = state.memos.find((m) => m.id === state.activeMemoId) ?? state.memos[0];
  if (found === undefined) throw new Error('workspace has no memos');
  return found;
}

export function activeOutput(memo: MemoRecord): MemoOutput | null {
  if (memo.outputs.length === 0) return null;
  if (memo.activeOutputId === null) return memo.outputs[memo.outputs.length - 1] ?? null;
  return memo.outputs.find((o) => o.id === memo.activeOutputId) ?? memo.outputs[memo.outputs.length - 1] ?? null;
}

export function memoTitle(memo: MemoRecord): string {
  const firstLine = memo.transcript
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line !== '');
  if (firstLine === undefined) return 'Untitled memo';
  if (firstLine.length <= 48) return firstLine;
  return `${firstLine.slice(0, 47).trimEnd()}…`;
}

/** True when device vendor terms permanently exclude the memo from evaluation or training. */
export function isTrainingExcluded(memo: MemoRecord): boolean {
  return memo.origin === 'glasses' || memo.trainingPolicy === 'excluded_device_terms';
}

export function filteredMemos(state: WorkspaceState): readonly MemoRecord[] {
  const q = state.searchQuery.trim().toLowerCase();
  if (q === '') return state.memos;
  return state.memos.filter(
    (memo) =>
      memo.transcript.toLowerCase().includes(q) ||
      memo.steering.toLowerCase().includes(q) ||
      memo.outputs.some((out) => out.text.toLowerCase().includes(q) || out.profileLabel.toLowerCase().includes(q)),
  );
}

// ---------------------------------------------------------------------------
// Reducer

export function reduceWorkspace(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case 'memo.new':
      return createNewMemo(state, action.id, action.now);
    case 'memo.select':
      return selectMemo(state, action.memoId);
    case 'memo.delete':
      return deleteMemo(state, action.memoId, action.fallbackId, action.now);
    case 'memo.syncEditor':
      return syncEditor(state, action);
    case 'memo.recordOutput':
      return recordOutput(state, action.output, action.now);
    case 'memo.selectOutput':
      return selectOutput(state, action.outputId);
    case 'memo.importExternal':
      return importExternalMemo(state, action);
    case 'profile.create':
      return createCustomProfile(state, action.input);
    case 'profile.update':
      return updateCustomProfile(state, action.id, action.label, action.description, action.prompt);
    case 'profile.delete':
      return deleteCustomProfile(state, action.id);
    case 'profile.duplicate':
      return duplicateProfile(state, action.sourceId);
    case 'settings.connection':
      return updateConnectionSettings(state, action.connectionMode, action.serverUrl);
    case 'settings.selectTarget':
      return selectTarget(state, action.targetId);
    case 'settings.addTarget':
      return addCustomTarget(state, action.input);
    case 'settings.deleteTarget':
      return deleteCustomTarget(state, action.targetId);
    case 'search.set':
      return action.query === state.searchQuery ? state : { ...state, searchQuery: action.query };
    case 'error.clear':
      return state.lastError === null ? state : { ...state, lastError: null };
    default:
      return state;
  }
}

function isBlankMemo(memo: MemoRecord): boolean {
  return memo.transcript === '' && memo.steering === '' && memo.outputs.length === 0 && memo.origin === 'desktop_typed';
}

function createNewMemo(state: WorkspaceState, id: string, now: number): WorkspaceState {
  const current = activeMemo(state);
  if (isBlankMemo(current)) {
    return current.selectedProfileId === FREEFORM_PROFILE_ID
      ? state
      : updateMemoInList(state, current.id, (m) => ({ ...m, selectedProfileId: FREEFORM_PROFILE_ID }));
  }
  const fresh = emptyMemo(id, now);
  const memos = [fresh, ...state.memos].slice(0, MAX_SESSION_MEMOS);
  return { ...state, memos, activeMemoId: fresh.id, lastError: null };
}

function selectMemo(state: WorkspaceState, memoId: string): WorkspaceState {
  if (memoId === state.activeMemoId || !state.memos.some((m) => m.id === memoId)) return state;
  return { ...state, activeMemoId: memoId, lastError: null };
}

function deleteMemo(state: WorkspaceState, memoId: string, fallbackId: string, now: number): WorkspaceState {
  const remaining = state.memos.filter((m) => m.id !== memoId);
  if (remaining.length === state.memos.length) return state;
  const first = remaining[0];
  if (first === undefined) {
    const fresh = emptyMemo(fallbackId, now);
    return { ...state, memos: [fresh], activeMemoId: fresh.id, lastError: null };
  }
  const activeMemoId = state.activeMemoId === memoId ? first.id : state.activeMemoId;
  return { ...state, memos: remaining, activeMemoId, lastError: null };
}

function syncEditor(
  state: WorkspaceState,
  action: Extract<WorkspaceAction, { readonly type: 'memo.syncEditor' }>,
): WorkspaceState {
  const current = activeMemo(state);
  const nextTranscript = action.transcript ?? current.transcript;
  const nextSteering = action.steering ?? current.steering;
  const requestedProfile = action.selectedProfileId ?? current.selectedProfileId;
  const validProfile =
    requestedProfile === FREEFORM_PROFILE_ID || findProfile(state, requestedProfile) !== null
      ? requestedProfile
      : current.selectedProfileId;
  // Glasses provenance is immutable: editing a glasses memo never reclassifies it as desktop.
  const nextOrigin =
    current.origin === 'glasses'
      ? 'glasses'
      : action.origin !== undefined
        ? action.origin
        : current.origin;
  const nextPolicy =
    current.trainingPolicy === 'excluded_device_terms'
      ? 'excluded_device_terms'
      : trainingPolicyForOrigin(nextOrigin);
  // Preserve captured raw audio/external transcripts; for typed memos before any rewrite, keep raw synced.
  const nextRaw =
    current.origin === 'glasses'
      ? current.rawTranscript
      : action.rawTranscript !== undefined
        ? action.rawTranscript
        : nextOrigin === 'desktop_typed' && current.outputs.length === 0
          ? nextTranscript
          : current.rawTranscript;

  if (
    nextTranscript === current.transcript &&
    nextSteering === current.steering &&
    validProfile === current.selectedProfileId &&
    nextOrigin === current.origin &&
    nextPolicy === current.trainingPolicy &&
    nextRaw === current.rawTranscript
  ) {
    return state;
  }

  return updateMemoInList(state, current.id, (memo) => ({
    ...memo,
    origin: nextOrigin,
    trainingPolicy: nextPolicy,
    rawTranscript: nextRaw,
    transcript: nextTranscript,
    steering: nextSteering,
    selectedProfileId: validProfile,
    updatedAt: action.now,
  }));
}

function recordOutput(state: WorkspaceState, output: MemoOutput, now: number): WorkspaceState {
  const current = activeMemo(state);
  if (current.outputs.some((existing) => existing.jobId === output.jobId)) return state;
  return updateMemoInList(state, current.id, (memo) => ({
    ...memo,
    outputs: [...memo.outputs, output],
    activeOutputId: output.id,
    updatedAt: now,
  }));
}

function selectOutput(state: WorkspaceState, outputId: string): WorkspaceState {
  const current = activeMemo(state);
  if (current.activeOutputId === outputId || !current.outputs.some((o) => o.id === outputId)) return state;
  return updateMemoInList(state, current.id, (memo) => ({ ...memo, activeOutputId: outputId }));
}

function importExternalMemo(
  state: WorkspaceState,
  action: Extract<WorkspaceAction, { readonly type: 'memo.importExternal' }>,
): WorkspaceState {
  if (state.memos.some((m) => m.id === action.id)) return state;
  const outputs = action.outputs ?? [];
  const lastOut = outputs[outputs.length - 1];
  const memo: MemoRecord = {
    id: action.id,
    origin: action.origin,
    trainingPolicy: trainingPolicyForOrigin(action.origin),
    createdAt: action.createdAt,
    updatedAt: action.createdAt,
    rawTranscript: action.rawTranscript,
    transcript: action.transcript ?? action.rawTranscript,
    steering: '',
    selectedProfileId: FREEFORM_PROFILE_ID,
    outputs,
    activeOutputId: lastOut !== undefined ? lastOut.id : null,
  };
  const memos = [memo, ...state.memos].slice(0, MAX_SESSION_MEMOS);
  const activeStillPresent = memos.some((m) => m.id === state.activeMemoId);
  return { ...state, memos, activeMemoId: activeStillPresent ? state.activeMemoId : memo.id, lastError: null };
}

function validateProfileFields(label: string, description: string, prompt: string): string | null {
  if (label.trim() === '') return 'Give the profile a name.';
  if (label.trim().length > 48) return 'Keep the profile name under 48 characters.';
  if (description.trim().length > 160) return 'Keep the description under 160 characters.';
  if (prompt.trim() === '') return 'Add rewrite instructions for this profile.';
  if (prompt.trim().length > 1600) return 'Keep profile instructions under 1,600 characters.';
  return null;
}

function uniqueCustomSlug(state: WorkspaceState, base: string): string {
  const taken = new Set([...BUILTIN_PROFILE_IDS, FREEFORM_PROFILE_ID, ...state.customProfiles.map((p) => p.id)]);
  if (!taken.has(base)) return base;
  for (let i = 2; i <= 99; i += 1) {
    const suffix = `-${i}`;
    const candidate = `${base.slice(0, 32 - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base.slice(0, 26)}-${state.customProfiles.length + 1}`;
}

function createCustomProfile(state: WorkspaceState, input: ProfileInput): WorkspaceState {
  if (state.customProfiles.length >= MAX_CUSTOM_PROFILES) {
    return { ...state, lastError: `You can keep up to ${MAX_CUSTOM_PROFILES} custom profiles.` };
  }
  const error = validateProfileFields(input.label, input.description, input.prompt);
  if (error !== null) return { ...state, lastError: error };

  const requestedSlug = input.id !== undefined ? input.id.trim().toLowerCase() : slugifyProfileLabel(input.label);
  if (!PROFILE_SLUG.test(requestedSlug)) {
    return { ...state, lastError: 'Profile IDs use lowercase letters, digits, hyphens or underscores.' };
  }
  if (BUILTIN_PROFILE_IDS.has(requestedSlug) || requestedSlug === FREEFORM_PROFILE_ID) {
    if (input.id !== undefined) return { ...state, lastError: 'Built-in profile IDs are reserved.' };
  }
  const id = input.id !== undefined ? requestedSlug : uniqueCustomSlug(state, requestedSlug);
  if (state.customProfiles.some((p) => p.id === id)) {
    return { ...state, lastError: 'A custom profile with that ID already exists.' };
  }
  const created: ScribeProfile = {
    id,
    label: input.label.trim(),
    description: input.description.trim(),
    prompt: input.prompt.trim(),
    builtin: false,
  };
  return {
    ...state,
    customProfiles: [...state.customProfiles, created],
    lastError: null,
  };
}

function updateCustomProfile(state: WorkspaceState, id: string, label: string, description: string, prompt: string): WorkspaceState {
  if (BUILTIN_PROFILE_IDS.has(id)) return { ...state, lastError: 'Built-in profiles are read-only. Duplicate one to customize it.' };
  const existing = state.customProfiles.find((p) => p.id === id);
  if (existing === undefined) return state;
  const error = validateProfileFields(label, description, prompt);
  if (error !== null) return { ...state, lastError: error };
  const updated: ScribeProfile = {
    ...existing,
    label: label.trim(),
    description: description.trim(),
    prompt: prompt.trim(),
  };
  return {
    ...state,
    customProfiles: state.customProfiles.map((p) => (p.id === id ? updated : p)),
    lastError: null,
  };
}

function deleteCustomProfile(state: WorkspaceState, id: string): WorkspaceState {
  if (BUILTIN_PROFILE_IDS.has(id)) return { ...state, lastError: 'Built-in profiles can’t be deleted.' };
  const customProfiles = state.customProfiles.filter((p) => p.id !== id);
  if (customProfiles.length === state.customProfiles.length) return state;
  const memos = state.memos.map((m) => (m.selectedProfileId === id ? { ...m, selectedProfileId: FREEFORM_PROFILE_ID } : m));
  return { ...state, customProfiles, memos, lastError: null };
}

function duplicateProfile(state: WorkspaceState, sourceId: string): WorkspaceState {
  const source = findProfile(state, sourceId);
  if (source === null) return state;
  const baseLabel = `${source.label} (custom)`.slice(0, 48);
  return createCustomProfile(state, {
    label: baseLabel,
    description: source.description,
    prompt: source.prompt,
  });
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function updateConnectionSettings(state: WorkspaceState, connectionMode: ConnectionMode, serverUrl: string): WorkspaceState {
  const trimmed = serverUrl.trim();
  if (trimmed !== '' && !isValidHttpUrl(trimmed)) {
    return { ...state, lastError: 'Enter an http:// or https:// server URL.' };
  }
  return {
    ...state,
    settings: { ...state.settings, connectionMode, serverUrl: trimmed },
    lastError: null,
  };
}

function selectTarget(state: WorkspaceState, targetId: string): WorkspaceState {
  if (targetId === state.settings.selectedTargetId) return state;
  if (!allTargets(state).some((t) => t.id === targetId)) return state;
  return {
    ...state,
    settings: { ...state.settings, selectedTargetId: targetId },
    lastError: null,
  };
}

function uniqueTargetSlug(state: WorkspaceState, base: string): string {
  const taken = new Set([...BUILTIN_TARGET_IDS, ...state.settings.customTargets.map((t) => t.id)]);
  if (!taken.has(base)) return base;
  for (let i = 2; i <= 99; i += 1) {
    const suffix = `-${i}`;
    const candidate = `${base.slice(0, 32 - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base.slice(0, 26)}-${state.settings.customTargets.length + 1}`;
}

const CREDENTIAL_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/;
const SECRET_LIKE_PREFIX = /^(?:sk-|pk-|gh[pousr]_|AKIA|AIza|xox[baprs]-|Bearer\b)/i;

function addCustomTarget(state: WorkspaceState, input: TargetInput): WorkspaceState {
  if (state.settings.customTargets.length >= MAX_CUSTOM_TARGETS) {
    return { ...state, lastError: `You can keep up to ${MAX_CUSTOM_TARGETS} custom models.` };
  }
  const label = input.label.trim();
  const model = input.model.trim();
  const endpointUrl = input.endpointUrl.trim();
  const detail = input.detail.trim();
  const credentialRef = input.credentialRef.trim();
  if (label === '') return { ...state, lastError: 'Give the model a label.' };
  if (label.length > 48) return { ...state, lastError: 'Keep the model label under 48 characters.' };
  if (model === '') return { ...state, lastError: 'Enter the exact model ID.' };
  if (model.length > 128) return { ...state, lastError: 'Keep the model ID under 128 characters.' };
  if (endpointUrl === '' || !isValidHttpUrl(endpointUrl)) {
    return { ...state, lastError: 'Enter a valid http:// or https:// endpoint URL.' };
  }
  if (credentialRef !== '') {
    if (SECRET_LIKE_PREFIX.test(credentialRef) || !CREDENTIAL_REF_PATTERN.test(credentialRef)) {
      return { ...state, lastError: 'Enter a short key reference name (such as keychain:writer), never a raw API key.' };
    }
  }
  const id = uniqueTargetSlug(state, slugifyProfileLabel(label));
  const created: ModelTarget = {
    id,
    label,
    detail: detail === '' ? 'Custom model endpoint' : detail.slice(0, 120),
    model,
    provider: 'custom',
    endpointUrl,
    credentialRef,
    builtin: false,
  };
  return {
    ...state,
    settings: {
      ...state.settings,
      selectedTargetId: created.id,
      customTargets: [...state.settings.customTargets, created],
    },
    lastError: null,
  };
}

function deleteCustomTarget(state: WorkspaceState, targetId: string): WorkspaceState {
  if (BUILTIN_TARGET_IDS.has(targetId)) return { ...state, lastError: 'Built-in Anvil Serving targets can’t be deleted.' };
  const customTargets = state.settings.customTargets.filter((t) => t.id !== targetId);
  if (customTargets.length === state.settings.customTargets.length) return state;
  const selectedTargetId = state.settings.selectedTargetId === targetId ? DEFAULT_TARGET_ID : state.settings.selectedTargetId;
  return {
    ...state,
    settings: { ...state.settings, selectedTargetId, customTargets },
    lastError: null,
  };
}

function updateMemoInList(state: WorkspaceState, memoId: string, fn: (memo: MemoRecord) => MemoRecord): WorkspaceState {
  let changed = false;
  const memos = state.memos.map((memo) => {
    if (memo.id !== memoId) return memo;
    const next = fn(memo);
    if (next !== memo) changed = true;
    return next;
  });
  return changed ? { ...state, memos } : state;
}
