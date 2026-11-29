import type { SessionState } from './session.ts';
import type { RouteMode } from '../contracts/session.ts';
import type { MemoOutput } from '../contracts/scribe.ts';
import { statusKind } from './statusKind.ts';

/** Fixture output is always labelled synthetic, never "local AI". */
export function modeLabel(mode: RouteMode): string {
  if (mode === 'fixture') return 'Synthetic fixture';
  if (mode === 'base') return 'Base model';
  return 'Personalized model';
}

export type CopyOutcome = 'copied' | 'expired' | 'failed';

export interface CopyFeedback {
  readonly handle: string;
  readonly outcome: CopyOutcome;
}

/** Read-only preview. Text is rendered as text, never as HTML. */
export function DraftPane({
  state,
  outputs,
  selectedOutput,
  sessionDraftOwned,
  copyFeedback,
  onSelectOutput,
  onCopy,
}: {
  readonly state: SessionState;
  readonly outputs: readonly MemoOutput[];
  readonly selectedOutput: MemoOutput | null;
  /** True only when state.draft belongs to the currently active memo. */
  readonly sessionDraftOwned: boolean;
  readonly copyFeedback: CopyFeedback | null;
  readonly onSelectOutput: (outputId: string) => void;
  readonly onCopy: ((draftHandle: string) => Promise<CopyOutcome>) | null;
}) {
  const sessionDraft = sessionDraftOwned ? state.draft : null;
  const shownText = selectedOutput !== null ? selectedOutput.text : sessionDraft !== null ? sessionDraft.text : null;
  const shownHandle = selectedOutput !== null ? selectedOutput.draftHandle : sessionDraft !== null ? sessionDraft.draftHandle : null;

  const isStale =
    shownHandle === null
      ? false
      : state.pending !== null
        ? true
        : selectedOutput !== null
          ? selectedOutput.transcriptSnapshot !== state.transcript || selectedOutput.steeringSnapshot !== state.steering
          : sessionDraft !== null && (sessionDraft.sourceRevision !== state.sourceRevision || sessionDraft.steeringRevision !== state.steeringRevision);
  const status = shownHandle === null ? 'none' : isStale ? 'previous' : 'current';
  const canCopy = onCopy !== null && shownHandle !== null;
  const copyNote = copyFeedback !== null && copyFeedback.handle === shownHandle ? copyFeedback : null;

  const copy = async () => {
    if (!canCopy || shownHandle === null) return;
    await onCopy(shownHandle);
  };

  const source = selectedOutput ?? sessionDraft ?? state.route;
  const model =
    source === null
      ? null
      : source.mode === 'fixture'
        ? `Model: ${source.identity} (synthetic)`
        : `Model: ${source.identity}`;

  return (
    <section className="pane draft notebook-sheet" aria-labelledby="draft-heading">
      <div className="pane-head">
        <h2 id="draft-heading">Draft</h2>
        {model === null ? null : <p className="identity">{model}</p>}
      </div>

      {outputs.length > 1 ? (
        <div className="output-tabs" role="tablist" aria-label="Saved drafts for this memo">
          {outputs.map((output, index) => {
            const isSelected = selectedOutput?.id === output.id;
            return (
              <button
                key={output.id}
                type="button"
                role="tab"
                className="output-tab"
                aria-selected={isSelected}
                onClick={() => onSelectOutput(output.id)}
              >
                {`${output.profileLabel} #${index + 1}`}
              </button>
            );
          })}
        </div>
      ) : null}

      <p id="preview-label" className="preview-label field-label-row" data-empty={status === 'none' ? 'true' : undefined}>
        <span>{status === 'previous' ? 'Previous draft' : status === 'current' ? 'Current draft' : 'Notebook'}</span>
        {selectedOutput !== null ? (
          <span className="pill" aria-hidden="true" data-tone={status === 'previous' ? 'warn' : 'brand'}>
            {status === 'previous' ? `${selectedOutput.profileLabel} · Outdated` : selectedOutput.profileLabel}
          </span>
        ) : null}
      </p>

      <div
        className="preview"
        role="textbox"
        aria-readonly="true"
        aria-multiline="true"
        aria-labelledby="preview-label"
        tabIndex={0}
      >
        {shownText === null ? <span className="empty">Nothing generated yet</span> : shownText}
      </div>

      <div className="actions">
        <button id="copy-draft" type="button" className="primary" aria-disabled={!canCopy} aria-describedby="copy-status" onClick={() => void copy()}>
          {status === 'previous' ? 'Copy previous draft' : 'Copy draft'}
          <span className="kbd" aria-hidden="true">
            ⌘⇧C
          </span>
        </button>
      </div>
      <p id="copy-status" className="status" role="status" data-kind={copyNote === null ? undefined : statusKind(copyNote.outcome === 'copied' ? '✓' : '⚠')}>
        {copyNote === null ? '' : copyNote.outcome === 'copied' ? (
          <>
            <span aria-hidden="true">✓ </span>Draft copied to the clipboard.
          </>
        ) : copyNote.outcome === 'expired' ? (
          <>
            <span aria-hidden="true">⚠ </span>This draft can no longer be copied. Rewrite to get a new one.
          </>
        ) : (
          <>
            <span aria-hidden="true">⚠ </span>Couldn’t copy the draft. It is still shown here. Try copying again.
          </>
        )}
      </p>
    </section>
  );
}
