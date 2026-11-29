/**
 * Anvil Scribe desktop studio shell: Liquid Glass chrome with top-level
 * Compose / History / Profiles tabs around the pure session reducer
 * (session.ts), recorder state machine (recording.ts), and Scribe workspace
 * reducer (scribeWorkspace.ts).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CONTRACT_VERSION } from '../contracts/session.ts';
import type { FailureCode, MainEvent, OutcomeReport, RouteDescriptor } from '../contracts/session.ts';
import type { AudioSummary, CapabilityAction, CaptureEndReason, PublishedRoute } from '../contracts/ipc.ts';
import { FREEFORM_PROFILE_ID, composeRewriteSteering } from '../contracts/scribe.ts';
import type { ConnectionMode, MemoOrigin } from '../contracts/scribe.ts';
import type { DesktopApi } from '../preload/desktop.ts';
import { copyEligibility, createSession, outcomeGated, reduce, rewriteBlocker, rewriteRequest, transcribeBlocker, transcribeRequest } from './session.ts';
import type { SessionAction, SessionState } from './session.ts';
import { TranscriptPane } from './TranscriptPane.tsx';
import { filledFromAudio, noticeKind } from './noticeKind.ts';
import { createRecorder, recorderBusy, reduceRecorder } from './recording.ts';
import type { RecorderAction, RecorderState } from './recording.ts';
import type { JobKind } from './session.ts';
import { DraftPane, modeLabel } from './DraftPane.tsx';
import type { CopyFeedback, CopyOutcome } from './DraftPane.tsx';
import { canConfirmSend, destinationText, needsSendConfirmation } from './sendConsent.ts';
import { inspectFacts } from './inspectFacts.ts';
import type { AcknowledgeStatus } from './Inspect.tsx';
import { HistoryView, ProfilesView, SettingsView } from './LibraryViews.tsx';
import {
  activeMemo,
  activeOutput,
  allProfiles,
  allTargets,
  createWorkspace,
  findProfile,
  isTrainingExcluded,
  reduceWorkspace,
} from './scribeWorkspace.ts';
import type { ProfileInput, TargetInput, WorkspaceAction, WorkspaceState } from './scribeWorkspace.ts';

export type WorkspaceTab = 'compose' | 'history' | 'profiles' | 'settings';

export interface SessionInit {
  readonly sessionId: string;
  readonly epoch: number;
  readonly route: RouteDescriptor | null;
  readonly transcribeRoute?: RouteDescriptor | null;
  readonly routeLabel?: string;
  readonly routeLocationClass?: string;
  readonly actions?: readonly CapabilityAction[];
  readonly routes?: readonly PublishedRoute[];
  readonly outcomes?: readonly OutcomeReport[];
}

const IMPORT_FAILURES: Partial<Record<FailureCode, string>> = {
  invalid_input: 'That file can’t be used. Choose a WAV file that is mono, 16 kHz, 16-bit and at most 30 seconds.',
  unsupported: 'That WAV is in another format. Choose a mono, 16 kHz, 16-bit WAV of at most 30 seconds.',
  route_unavailable: 'That file couldn’t be opened. Try again, or choose another file.',
  denied: 'This session ended before the file arrived. Choose it again.',
};

const TEXT_SCALES = [0.875, 1, 1.125, 1.25, 1.5, 1.75, 2] as const;
const DEFAULT_SCALE_INDEX = 1;

export interface EarlyEvents {
  readonly events: MainEvent[];
  stop: () => void;
}

interface SessionView {
  readonly state: SessionState;
  readonly kind: JobKind;
  readonly filled: boolean;
}

function useSession(api: DesktopApi | null, init: SessionInit, early: EarlyEvents | undefined) {
  const ref = useRef<SessionView | null>(null);
  if (ref.current === null) ref.current = { state: createSession(init), kind: 'rewrite', filled: false };
  const [view, setView] = useState(ref.current);
  const apply = useCallback((action: SessionAction): SessionState => {
    const current = ref.current as SessionView;
    const next = reduce(current.state, action);
    if (next !== current.state) {
      ref.current = { state: next, kind: noticeKind(current.state, next, action, current.kind), filled: filledFromAudio(current.state, next) };
      setView(ref.current);
    }
    return next;
  }, []);
  useEffect(() => {
    if (api === null) return;
    const unsubscribe = api.onEvent(apply);
    if (early !== undefined) {
      early.stop();
      for (const event of early.events.splice(0)) apply(event);
    }
    return unsubscribe;
  }, [api, apply, early]);
  return { ...view, apply, latest: () => (ref.current as SessionView).state };
}

function useWorkspace() {
  const ref = useRef<WorkspaceState | null>(null);
  if (ref.current === null) ref.current = createWorkspace({ initialMemoId: crypto.randomUUID(), now: Date.now() });
  const [workspace, setWorkspace] = useState(ref.current);
  const dispatch = useCallback((action: WorkspaceAction): WorkspaceState => {
    const next = reduceWorkspace(ref.current as WorkspaceState, action);
    if (next !== ref.current) {
      ref.current = next;
      setWorkspace(next);
    }
    return next;
  }, []);
  return { workspace, dispatch, current: () => ref.current as WorkspaceState };
}

const TWO_COLUMNS = '(min-width: 920px)';
const isStacked = (): boolean => !window.matchMedia(TWO_COLUMNS).matches;
function onLayoutChange(changed: () => void): () => void {
  const query = window.matchMedia(TWO_COLUMNS);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
}
function inSight(element: Element): boolean {
  return element.getBoundingClientRect().bottom <= document.documentElement.clientHeight;
}

function useDraftBelow(draftHandle: string | null): boolean {
  const [below, setBelow] = useState<string | null>(null);
  useLayoutEffect(() => {
    const copy = document.getElementById('copy-draft');
    if (draftHandle === null || copy === null || !isStacked() || inSight(copy)) {
      setBelow(null);
      return;
    }
    setBelow(draftHandle);
    const seen = new IntersectionObserver(() => inSight(copy) && setBelow(null), { threshold: [0, 1] });
    seen.observe(copy);
    const stopFollowing = onLayoutChange(() => setBelow(null));
    return () => {
      seen.disconnect();
      stopFollowing();
    };
  }, [draftHandle]);
  return draftHandle !== null && below === draftHandle;
}

interface EarlyEnd {
  readonly handle: string;
  readonly reason: CaptureEndReason;
  readonly now: number;
}

function useRecorder() {
  const ref = useRef<RecorderState>(createRecorder());
  const [rec, setRec] = useState(ref.current);
  const send = useCallback((action: RecorderAction): RecorderState => {
    const next = reduceRecorder(ref.current, action);
    if (next !== ref.current) {
      ref.current = next;
      setRec(next);
    }
    return next;
  }, []);
  return { rec, send, current: () => ref.current };
}

/** Geometric Anvil mark rendered inline (strict-CSP safe, zero external requests). */
function AnvilMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 8h16l-2 4h-3l2 6H7l2-6H6L4 8Z" />
        <path d="M2 8h4" />
        <path d="M5 20h14" />
      </svg>
    </span>
  );
}

/** Inline settings gear icon (strict-CSP safe, zero external requests). */
function SettingsIcon() {
  return (
    <svg className="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  );
}

export function Composer({ api, session, early }: { readonly api: DesktopApi | null; readonly session: SessionInit; readonly early?: EarlyEvents }) {
  const { state, kind, filled, apply, latest } = useSession(api, session, early);
  const { workspace, dispatch, current: latestWorkspace } = useWorkspace();
  const currentMemo = activeMemo(workspace);
  const selectedOut = activeOutput(currentMemo);
  const profiles = allProfiles(workspace);
  const targets = allTargets(workspace);
  const [draftOwnerMemoId, setDraftOwnerMemoId] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<CopyFeedback | null>(null);
  const importing = useRef(false);
  const { rec, send, current } = useRecorder();
  const capture = api !== null && (session.actions ?? []).includes('capture');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('compose');
  const lastRecordedJobId = useRef<string | null>(null);
  const pendingProfileMeta = useRef<{
    readonly memoId: string;
    readonly profileId: string;
    readonly profileLabel: string;
    readonly userSteering: string;
    readonly transcriptSnapshot: string;
    readonly steeringSnapshot: string;
  } | null>(null);
  const sessionDraftOwned =
    state.draft !== null &&
    (draftOwnerMemoId === currentMemo.id ||
      (state.draft.jobId !== lastRecordedJobId.current && (pendingProfileMeta.current?.memoId ?? currentMemo.id) === currentMemo.id));
  const activeDraftHandle = selectedOut?.draftHandle ?? (sessionDraftOwned ? (state.draft?.draftHandle ?? null) : null);
  const draftBelow = useDraftBelow(activeDraftHandle);

  const envelope = () => {
    const { sessionId, epoch } = latest();
    return { v: CONTRACT_VERSION, sessionId, epoch } as const;
  };

  const earlyEnd = useRef<EarlyEnd | null>(null);

  useEffect(() => {
    if (api === null || !capture) return;
    void api.microphoneStatus(envelope()).then((r) => r.ok && send({ type: 'mic.status', microphone: r.value.microphone }));
    return api.onEvent((event) => {
      if (event.type !== 'capture.ended') return;
      const end = { handle: event.captureHandle, reason: event.reason, now: Date.now() };
      if (current().phase === 'starting') earlyEnd.current = end;
      else send({ type: 'ended', ...end });
    });
  }, [api, capture, send]);

  const [scaleIndex, setScaleIndex] = useState(DEFAULT_SCALE_INDEX);
  const [audio, setAudio] = useState<{ token: string; summary: AudioSummary } | null>(null);
  const [audioNote, setAudioNote] = useState<string | null>(null);
  const [sendConfirmed, setSendConfirmed] = useState(false);
  const [confirmingSend, setConfirmingSend] = useState(false);
  const offered = new Set(session.actions ?? []);

  useEffect(() => {
    document.documentElement.style.setProperty('--text-scale', String(TEXT_SCALES[scaleIndex]));
  }, [scaleIndex]);

  useEffect(() => {
    const memo = activeMemo(latestWorkspace());
    if (state.transcript !== memo.transcript) {
      dispatch({
        type: 'memo.syncEditor',
        transcript: state.transcript,
        rawTranscript: filled ? state.transcript : undefined,
        now: Date.now(),
      });
    }
  }, [state.transcript, filled, dispatch, latestWorkspace]);

  useEffect(() => {
    const draft = state.draft;
    if (draft === null || draft.jobId === lastRecordedJobId.current) return;
    lastRecordedJobId.current = draft.jobId;
    const currentSession = latest();
    const fallbackMemo = activeMemo(latestWorkspace());
    const meta = pendingProfileMeta.current ?? {
      memoId: fallbackMemo.id,
      profileId: FREEFORM_PROFILE_ID,
      profileLabel: 'Freeform',
      userSteering: fallbackMemo.steering,
      transcriptSnapshot: currentSession.transcript,
      steeringSnapshot: currentSession.steering,
    };
    setDraftOwnerMemoId(meta.memoId);
    dispatch({
      type: 'memo.recordOutput',
      now: Date.now(),
      output: {
        id: `out-${draft.jobId}`,
        jobId: draft.jobId,
        draftHandle: draft.draftHandle,
        profileId: meta.profileId,
        profileLabel: meta.profileLabel,
        steering: meta.userSteering,
        mode: draft.mode,
        identity: draft.identity,
        text: draft.text,
        sourceRevision: draft.sourceRevision,
        steeringRevision: draft.steeringRevision,
        transcriptSnapshot: meta.transcriptSnapshot,
        steeringSnapshot: meta.steeringSnapshot,
        createdAt: Date.now(),
      },
    });
  }, [state.draft, dispatch, latest, latestWorkspace]);

  const syncEffectiveSteering = useCallback(
    (nextWorkspace: WorkspaceState) => {
      const memo = activeMemo(nextWorkspace);
      const profile = findProfile(nextWorkspace, memo.selectedProfileId);
      const composed = composeRewriteSteering(profile, memo.steering);
      apply({ type: 'edit.steering', text: composed });
    },
    [apply],
  );

  const editTranscript = (text: string) => {
    apply({ type: 'edit.transcript', text });
    dispatch({ type: 'memo.syncEditor', transcript: text, now: Date.now() });
  };

  const editSteering = (text: string) => {
    const next = dispatch({ type: 'memo.syncEditor', steering: text, now: Date.now() });
    syncEffectiveSteering(next);
  };

  const selectProfile = (profileId: string) => {
    const next = dispatch({ type: 'memo.syncEditor', selectedProfileId: profileId, now: Date.now() });
    syncEffectiveSteering(next);
  };

  const workspaceLocked =
    state.pending !== null ||
    state.transcription !== null ||
    state.abandoned.length > 0 ||
    state.candidate !== null ||
    confirmingSend ||
    recorderBusy(rec) ||
    outcomeGated(state);

  const loadMemoIntoSession = (nextWorkspace: WorkspaceState) => {
    const memo = activeMemo(nextWorkspace);
    apply({ type: 'edit.transcript', text: memo.transcript });
    syncEffectiveSteering(nextWorkspace);
    setAudio(null);
    setAudioNote(null);
    setConfirmingSend(false);
    setCopyFeedback(null);
  };

  const handleNewMemo = () => {
    if (workspaceLocked) return;
    const next = dispatch({ type: 'memo.new', id: crypto.randomUUID(), now: Date.now() });
    loadMemoIntoSession(next);
    setActiveTab('compose');
  };

  const handleOpenMemo = (memoId: string) => {
    if (memoId !== workspace.activeMemoId) {
      if (workspaceLocked) return;
      const next = dispatch({ type: 'memo.select', memoId });
      loadMemoIntoSession(next);
    }
    setActiveTab('compose');
  };

  const handleDeleteMemo = (memoId: string) => {
    if (workspaceLocked) return;
    if (draftOwnerMemoId === memoId) setDraftOwnerMemoId(null);
    const next = dispatch({ type: 'memo.delete', memoId, fallbackId: crypto.randomUUID(), now: Date.now() });
    loadMemoIntoSession(next);
  };

  const handleCreateProfile = (input: ProfileInput): boolean => {
    const next = dispatch({ type: 'profile.create', input });
    return next.lastError === null;
  };

  const handleUpdateProfile = (id: string, label: string, description: string, prompt: string): boolean => {
    const next = dispatch({ type: 'profile.update', id, label, description, prompt });
    if (next.lastError === null && activeMemo(next).selectedProfileId === id) syncEffectiveSteering(next);
    return next.lastError === null;
  };

  const handleDeleteProfile = (id: string) => {
    const next = dispatch({ type: 'profile.delete', id });
    syncEffectiveSteering(next);
  };

  const handleDuplicateProfile = (sourceId: string) => {
    dispatch({ type: 'profile.duplicate', sourceId });
  };

  const handleSaveConnection = (connectionMode: ConnectionMode, serverUrl: string) => {
    dispatch({ type: 'settings.connection', connectionMode, serverUrl });
  };

  const handleSelectTarget = (targetId: string) => {
    dispatch({ type: 'settings.selectTarget', targetId });
  };

  const handleAddTarget = (input: TargetInput): boolean => {
    const next = dispatch({ type: 'settings.addTarget', input });
    return next.lastError === null;
  };

  const handleDeleteTarget = (targetId: string) => {
    dispatch({ type: 'settings.deleteTarget', targetId });
  };

  const importAudio = async () => {
    if (api === null || importing.current || recorderBusy(current())) return;
    importing.current = true;
    const { sessionId, epoch } = latest();
    let result: Awaited<ReturnType<DesktopApi['chooseAudio']>>;
    try {
      result = await api.chooseAudio({ v: CONTRACT_VERSION, sessionId, epoch });
    } finally {
      importing.current = false;
    }
    if (!result.ok) {
      setAudioNote(IMPORT_FAILURES[result.code] ?? 'That file couldn’t be imported. Choose another.');
      return;
    }
    if (result.value.status === 'cancelled') {
      setAudioNote(null);
      return;
    }
    if (result.value.status === 'already_open') {
      setAudioNote('A file chooser is already open.');
      return;
    }
    takeAudio(result.value.assetToken, result.value.summary, 'desktop_import');
  };

  const takeAudio = (assetToken: string, summary: AudioSummary, origin: MemoOrigin) => {
    apply({ type: 'audio.chosen', assetToken });
    dispatch({ type: 'memo.syncEditor', origin, now: Date.now() });
    setAudio({ token: assetToken, summary });
    setAudioNote(null);
  };

  const beginCapture = async () => {
    if (api === null) return;
    earlyEnd.current = null;
    const result = await api.startCapture(envelope());
    const next = send({ type: 'start.result', result, now: Date.now() });
    const end = earlyEnd.current as EarlyEnd | null;
    earlyEnd.current = null;
    if (end !== null && end.handle === next.handle) send({ type: 'ended', ...end });
  };

  const reachesStart = (action: RecorderAction) => {
    const before = current().phase;
    return before !== 'starting' && send(action).phase === 'starting';
  };

  const record = async () => {
    const phase = current().phase;
    if (api === null || (phase !== 'idle' && phase !== 'confirming') || send({ type: 'record' }).phase !== 'checking') return;
    const read = await api.microphoneStatus(envelope()).catch(() => null);
    if (reachesStart({ type: 'mic.checked', microphone: read?.ok === true ? read.value.microphone : null })) void beginCapture();
  };

  const continueRecording = () => {
    if (reachesStart({ type: 'explain.continue' })) void beginCapture();
  };

  const stopRecording = async () => {
    const before = current();
    if (api === null || before.handle === null || send({ type: 'stop' }) === before) return;
    const result = await api.stopCapture({ ...envelope(), captureHandle: before.handle });
    if (result.ok && result.value.status === 'chosen') takeAudio(result.value.assetToken, result.value.summary, 'desktop_mic');
    send({ type: 'stop.result', result, ask: canTranscribeAudio() });
  };

  const canTranscribeAudio = () => api !== null && offered.has('transcribe') && latest().transcribeRoute !== null;

  const confirmTranscription = () => {
    const kept = current().keptAsset;
    if (kept === null || current().phase !== 'confirming') return;
    if (latest().selectedAsset !== kept) {
      send({ type: 'confirm.drop' });
      return;
    }
    if (transcribeBlocker(latest()) !== null) return;
    send({ type: 'confirm.transcribe' });
    transcribe();
  };

  useEffect(() => {
    const moved = state.selectedAsset !== rec.keptAsset || state.transcription !== null;
    if (rec.phase === 'confirming' && moved) send({ type: 'confirm.drop' });
    if (rec.phase === 'idle' && rec.note?.kind === 'waiting' && moved) send({ type: 'note.clear' });
  }, [rec.phase, rec.note, rec.keptAsset, state.selectedAsset, state.transcription, send]);

  const discardRecording = async () => {
    const before = current();
    if (api === null || before.handle === null || send({ type: 'discard' }) === before) return;
    const result = await api.discardCapture({ ...envelope(), captureHandle: before.handle });
    send({ type: 'discard.result', result });
  };

  const recheckMicrophone = async (): Promise<void> => {
    if (api === null) return;
    const result = await api.microphoneStatus(envelope());
    if (result.ok) send({ type: 'mic.status', microphone: result.value.microphone });
  };

  const transcribe = () => {
    const assetToken = latest().selectedAsset;
    if (assetToken === null) return;
    const clientRequestId = crypto.randomUUID();
    const request = transcribeRequest(apply({ type: 'transcribe.request', clientRequestId, assetToken }));
    if (request !== null && request.clientRequestId === clientRequestId) void api?.transcribe(request);
  };

  const rewrite = useCallback(() => {
    const memo = activeMemo(latestWorkspace());
    const profile = findProfile(latestWorkspace(), memo.selectedProfileId);
    const currentSession = latest();
    pendingProfileMeta.current = {
      memoId: memo.id,
      profileId: profile?.id ?? FREEFORM_PROFILE_ID,
      profileLabel: profile?.label ?? 'Freeform',
      userSteering: memo.steering,
      transcriptSnapshot: currentSession.transcript,
      steeringSnapshot: currentSession.steering,
    };
    const clientRequestId = crypto.randomUUID();
    const request = rewriteRequest(apply({ type: 'rewrite.request', clientRequestId }));
    if (request !== null && request.clientRequestId === clientRequestId) void api?.rewrite(request);
  }, [api, apply, latest, latestWorkspace]);

  const requestRewrite = useCallback(() => {
    if (needsSendConfirmation(latest().route, sendConfirmed)) setConfirmingSend(true);
    else rewrite();
  }, [latest, rewrite, sendConfirmed]);

  const focusStatus = () => document.getElementById('source-status')?.focus();
  const confirmSend = () => {
    if (!canConfirmSend(rewriteBlocker(latest()))) return;
    setSendConfirmed(true);
    setConfirmingSend(false);
    rewrite();
    focusStatus();
  };
  const declineSend = () => {
    setConfirmingSend(false);
    focusStatus();
  };

  const cancel = () => {
    const { pending, transcription, sessionId, epoch } = latest();
    if (pending !== null) {
      apply({ type: 'rewrite.cancel', clientRequestId: pending.clientRequestId });
      void api?.cancel({ v: CONTRACT_VERSION, sessionId, epoch, clientRequestId: pending.clientRequestId });
    } else if (transcription !== null) {
      apply({ type: 'transcribe.cancel', clientRequestId: transcription.clientRequestId });
      void api?.cancel({ v: CONTRACT_VERSION, sessionId, epoch, clientRequestId: transcription.clientRequestId });
    }
  };

  const [inspectOpen, setInspectOpen] = useState(false);
  const [ackStatus, setAckStatus] = useState<AcknowledgeStatus>('idle');
  const acknowledging = useRef(false);
  const gated = outcomeGated(state);
  const openInspect = () => {
    setAckStatus('idle');
    setInspectOpen(true);
  };
  const focusOnInspect = () => {
    const active = document.activeElement;
    return active === null || active === document.body || active.id === 'inspect-button' || document.getElementById('inspect-panel')?.contains(active) === true;
  };
  const closeInspect = () => {
    setInspectOpen(false);
    (document.getElementById('inspect-button') ?? document.getElementById('source-status'))?.focus();
  };
  const acknowledge = async (jobId: string) => {
    if (api === null || acknowledging.current) return;
    acknowledging.current = true;
    setAckStatus('sending');
    let result: Awaited<ReturnType<DesktopApi['acknowledgeOutcome']>>;
    try {
      result = await api.acknowledgeOutcome({ ...envelope(), clientRequestId: crypto.randomUUID(), jobId });
    } finally {
      acknowledging.current = false;
    }
    if (!result.ok) {
      setAckStatus('failed');
      return;
    }
    const move = focusOnInspect();
    setAckStatus('idle');
    setInspectOpen(false);
    if (move) focusStatus();
  };

  const wasGated = useRef(gated);
  useEffect(() => {
    const reopened = wasGated.current && !gated;
    wasGated.current = gated;
    if (!reopened) return;
    if (inspectOpen) setInspectOpen(false);
    if (focusOnInspect()) focusStatus();
  }, [gated, inspectOpen]);

  const inspectRoutes = (session.routes ?? []).map((r) => ({ routeKey: r.routeKey, label: r.label, identity: r.identity, locationClass: r.locationClass }));
  const reported = new Set(state.outcomes.map((o) => `${o.kind}:${o.jobId}`));

  const copy = useCallback(
    async (draftHandle: string): Promise<CopyOutcome> => {
      const { sessionId, epoch } = latest();
      let outcome: CopyOutcome = 'failed';
      if (api !== null) {
        const result = await api.copyDraft({ v: CONTRACT_VERSION, sessionId, epoch, draftHandle });
        outcome = result.ok ? 'copied' : result.code === 'denied' ? 'expired' : 'failed';
      }
      setCopyFeedback({ handle: draftHandle, outcome });
      return outcome;
    },
    [api, latest],
  );

  // Ergonomic keyboard shortcuts in Compose: Cmd/Ctrl+Enter to Rewrite, Cmd/Ctrl+Shift+C to Copy draft.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (activeTab !== 'compose' || !(event.metaKey || event.ctrlKey)) return;
      if (event.key === 'Enter' && !confirmingSend) {
        if (rewriteBlocker(latest()) === null) {
          event.preventDefault();
          requestRewrite();
        }
      } else if (event.shiftKey && event.key.toLowerCase() === 'c') {
        const memo = activeMemo(latestWorkspace());
        const out = activeOutput(memo);
        const eligibility = copyEligibility(latest());
        const ownedSessionHandle = draftOwnerMemoId === memo.id && eligibility.allowed ? eligibility.draftHandle : null;
        const handle = out?.draftHandle ?? ownedSessionHandle;
        if (handle !== null && api !== null) {
          event.preventDefault();
          void copy(handle);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, api, confirmingSend, copy, draftOwnerMemoId, latest, latestWorkspace, requestRewrite]);

  const route = state.route;
  const atSmallest = scaleIndex === 0;
  const atLargest = scaleIndex === TEXT_SCALES.length - 1;
  return (
    <div className="app">
      <header className="toolbar">
        <div className="brand-group">
          <AnvilMark />
          <div className="brand-title">
            <h1>Anvil Scribe</h1>
            <p className="route-summary" data-mode={route === null ? 'none' : route.mode}>
              <span className="route-dot" aria-hidden="true" />
              {route === null ? 'No processing route' : (session.routeLabel ?? modeLabel(route.mode))}
            </p>
          </div>
        </div>

        <nav className="nav-tabs" role="tablist" aria-label="Workspace views">
          <button
            type="button"
            role="tab"
            className="nav-tab"
            aria-selected={activeTab === 'compose'}
            onClick={() => setActiveTab('compose')}
          >
            Compose
          </button>
          <button
            type="button"
            role="tab"
            className="nav-tab"
            aria-selected={activeTab === 'history'}
            onClick={() => setActiveTab('history')}
          >
            {`History (${workspace.memos.length})`}
          </button>
          <button
            type="button"
            role="tab"
            className="nav-tab"
            aria-selected={activeTab === 'profiles'}
            onClick={() => setActiveTab('profiles')}
          >
            {`Profiles (${profiles.length})`}
          </button>
        </nav>

        <div className="toolbar-controls">
          <button
            type="button"
            className={activeTab === 'settings' ? 'compact settings-trigger active' : 'compact settings-trigger'}
            aria-pressed={activeTab === 'settings'}
            onClick={() => setActiveTab((prev) => (prev === 'settings' ? 'compose' : 'settings'))}
          >
            <SettingsIcon />
            Settings
          </button>
        </div>
      </header>

      {activeTab === 'compose' ? (
        <main className="panes">
          <TranscriptPane
            state={state}
            kind={kind}
            filled={filled}
            origin={currentMemo.origin}
            trainingExcluded={isTrainingExcluded(currentMemo)}
            profiles={profiles}
            selectedProfileId={currentMemo.selectedProfileId}
            targets={targets}
            selectedTargetId={workspace.settings.selectedTargetId}
            userSteering={currentMemo.steering}
            onSelectProfile={selectProfile}
            onSelectTarget={handleSelectTarget}
            audio={{
              canImport: api !== null && offered.has('chooseAudio'),
              canTranscribe: api !== null && offered.has('transcribe') && state.transcribeRoute !== null,
              summary: audio?.token === state.selectedAsset ? audio.summary : null,
              note: audioNote,
              recorder: capture
                ? {
                    state: rec,
                    onRecord: () => void record(),
                    onContinue: continueRecording,
                    onDismiss: () => send({ type: 'explain.dismiss' }),
                    onStop: () => void stopRecording(),
                    onDiscard: () => void discardRecording(),
                    onRecheck: recheckMicrophone,
                    onConfirm: confirmTranscription,
                    onDecline: () => send({ type: 'confirm.dismiss' }),
                    confirmTarget: state.transcribeRoute === null ? '' : `${modeLabel(state.transcribeRoute.mode)} · ${state.transcribeRoute.identity}`,
                    confirmBlocker: rec.phase === 'confirming' ? transcribeBlocker(state) : null,
                  }
                : null,
              recording: recorderBusy(rec),
              onImport: () => void importAudio(),
              onTranscribe: transcribe,
              onReplace: () => apply({ type: 'candidate.replace' }),
              onKeep: () => apply({ type: 'candidate.keep' }),
            }}
            onTranscript={editTranscript}
            onSteering={editSteering}
            onRewrite={requestRewrite}
            onCancel={cancel}
            draftBelow={draftBelow}
            sendConfirm={
              confirmingSend && state.route !== null
                ? {
                    label: session.routeLabel ?? modeLabel(state.route.mode),
                    identity: state.route.identity,
                    destination: destinationText(session.routeLocationClass),
                    blocker: rewriteBlocker(state),
                    onSend: confirmSend,
                    onDecline: declineSend,
                  }
                : null
            }
            inspect={
              gated
                ? {
                    open: inspectOpen,
                    onOpen: openInspect,
                    onClose: closeInspect,
                    entries: state.outcomes.map((o) => inspectFacts(o, inspectRoutes, Date.now())),
                    missing: state.unresolved.some((ref) => ref.jobId === null || !reported.has(`${ref.kind}:${ref.jobId}`)),
                    status: ackStatus,
                    onAcknowledge: (jobId) => void acknowledge(jobId),
                  }
                : null
            }
          />
          <DraftPane
            state={state}
            outputs={currentMemo.outputs}
            selectedOutput={selectedOut}
            sessionDraftOwned={sessionDraftOwned}
            copyFeedback={copyFeedback}
            onSelectOutput={(outputId) => dispatch({ type: 'memo.selectOutput', outputId })}
            onCopy={api === null ? null : copy}
          />
        </main>
      ) : activeTab === 'history' ? (
        <main>
          <HistoryView
            workspace={workspace}
            locked={workspaceLocked}
            onNewMemo={handleNewMemo}
            onOpenMemo={handleOpenMemo}
            onDeleteMemo={handleDeleteMemo}
            onSearch={(query) => dispatch({ type: 'search.set', query })}
          />
        </main>
      ) : activeTab === 'profiles' ? (
        <main>
          <ProfilesView
            workspace={workspace}
            selectedProfileId={currentMemo.selectedProfileId}
            onUseProfile={(profileId) => {
              selectProfile(profileId);
              setActiveTab('compose');
            }}
            onCreateProfile={handleCreateProfile}
            onUpdateProfile={handleUpdateProfile}
            onDeleteProfile={handleDeleteProfile}
            onDuplicateProfile={handleDuplicateProfile}
            onClearError={() => dispatch({ type: 'error.clear' })}
          />
        </main>
      ) : (
        <main>
          <SettingsView
            workspace={workspace}
            textScalePercent={Math.round((TEXT_SCALES[scaleIndex] ?? 1) * 100)}
            atSmallest={atSmallest}
            atLargest={atLargest}
            onDecreaseText={() => setScaleIndex((i) => Math.max(0, i - 1))}
            onIncreaseText={() => setScaleIndex((i) => Math.min(TEXT_SCALES.length - 1, i + 1))}
            onSaveConnection={handleSaveConnection}
            onSelectTarget={handleSelectTarget}
            onAddTarget={handleAddTarget}
            onDeleteTarget={handleDeleteTarget}
            onClearError={() => dispatch({ type: 'error.clear' })}
            onDone={() => setActiveTab('compose')}
          />
        </main>
      )}
    </div>
  );
}
