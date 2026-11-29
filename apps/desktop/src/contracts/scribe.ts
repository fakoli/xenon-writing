/**
 * Pure Scribe workspace contracts shared across the desktop shell.
 *
 * Models built-in and custom rewrite profiles, memo provenance, multi-output
 * memo history, and profile + steering composition. Contains only pure data
 * shapes and helpers: no Electron, Node, DOM, filesystem, or network objects.
 */
import type { RouteMode } from './session.ts';
import { utf8ByteLength } from './session.ts';

/** How a memo entered the workspace. Glasses memos are permanently non-training. */
export const MEMO_ORIGINS = ['desktop_typed', 'desktop_mic', 'desktop_import', 'glasses'] as const;
export type MemoOrigin = (typeof MEMO_ORIGINS)[number];

/** Training and evaluation boundary attached to every memo. */
export const TRAINING_POLICIES = ['excluded_device_terms', 'non_training_default'] as const;
export type TrainingPolicy = (typeof TRAINING_POLICIES)[number];

/** Fail-closed policy derivation: glasses memos are always excluded by device terms. */
export function trainingPolicyForOrigin(origin: MemoOrigin): TrainingPolicy {
  return origin === 'glasses' ? 'excluded_device_terms' : 'non_training_default';
}

/** Selected profile ID when no preset is active and steering is sent verbatim. */
export const FREEFORM_PROFILE_ID = 'freeform' as const;

/** Maximum custom profiles held in a workspace, matching the Scribe server cap. */
export const MAX_CUSTOM_PROFILES = 64;

/** Maximum custom model targets held in a workspace session. */
export const MAX_CUSTOM_TARGETS = 16;

/** Maximum in-session memos kept in memory while offline. */
export const MAX_SESSION_MEMOS = 64;

/** Slug pattern for profile and target identifiers. */
export const PROFILE_SLUG = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** Connection mode configured in Settings. Phase 1 keeps all network I/O off. */
export const CONNECTION_MODES = ['offline', 'scribe'] as const;
export type ConnectionMode = (typeof CONNECTION_MODES)[number];

/** One selectable rewrite model target (Anvil Serving alias or custom provider). */
export interface ModelTarget {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  /** Exact alias or model identifier, e.g. "llm.voice", "llm.primary", "llm.secondary". */
  readonly model: string;
  readonly provider: 'anvil-serving' | 'custom';
  readonly endpointUrl: string;
  /** Non-secret credential reference name (e.g. keychain label or env var); never a raw secret. */
  readonly credentialRef: string;
  readonly builtin: boolean;
}

/** Built-in Anvil Serving rewrite targets matching Scribe's router aliases. */
export const BUILTIN_TARGETS: readonly ModelTarget[] = Object.freeze([
  Object.freeze({
    id: 'voice',
    label: 'Voice LLM',
    detail: 'Fast instruct model on Anvil Serving',
    model: 'llm.voice',
    provider: 'anvil-serving',
    endpointUrl: '',
    credentialRef: '',
    builtin: true,
  }),
  Object.freeze({
    id: 'primary',
    label: 'Primary',
    detail: 'Largest local model on Anvil Serving',
    model: 'llm.primary',
    provider: 'anvil-serving',
    endpointUrl: '',
    credentialRef: '',
    builtin: true,
  }),
  Object.freeze({
    id: 'secondary',
    label: 'Secondary',
    detail: 'Secondary local model on Anvil Serving',
    model: 'llm.secondary',
    provider: 'anvil-serving',
    endpointUrl: '',
    credentialRef: '',
    builtin: true,
  }),
]);

export const BUILTIN_TARGET_IDS: ReadonlySet<string> = new Set(BUILTIN_TARGETS.map((t) => t.id));
export const DEFAULT_TARGET_ID = 'voice' as const;

/** Session-local Anvil Scribe connection & target preferences. */
export interface ScribeSettings {
  readonly connectionMode: ConnectionMode;
  readonly serverUrl: string;
  readonly selectedTargetId: string;
  readonly customTargets: readonly ModelTarget[];
}

/** One read-only built-in or user-authored rewrite profile. */
export interface ScribeProfile {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly prompt: string;
  readonly builtin: boolean;
}

const SHARED_RULES =
  'Output only the rewritten text, with no preamble or commentary. Keep the speaker’s meaning, ' +
  'facts, names and numbers exactly. Do not invent details. The input is a speech-to-text ' +
  'transcript, so fix obvious recognition errors from context.';

/**
 * Eight read-only built-in Scribe profiles, matching the Anvil Scribe server
 * catalog so desktop and companion clients behave consistently.
 */
export const BUILTIN_PROFILES: readonly ScribeProfile[] = Object.freeze([
  Object.freeze({
    id: 'note',
    label: 'Clean note',
    description: 'Filler removed, punctuation fixed, meaning unchanged.',
    prompt:
      'Clean up the transcript into a readable note: remove filler words and false starts, fix punctuation ' +
      'and paragraph breaks, and keep the speaker’s exact wording and tone. ' +
      SHARED_RULES,
    builtin: true,
  }),
  Object.freeze({
    id: 'email',
    label: 'Email',
    description: 'A polished email in your voice.',
    prompt:
      'Rewrite the transcript as a clear, friendly professional email. Use exactly this layout:\n' +
      'Subject: <short subject>\n\n<greeting>\n\n<body in short paragraphs>\n\n<sign-off>\n\n' +
      'The greeting is “Hi <name>,” only when the speaker names the recipient; otherwise it is “Hi,”. ' +
      'The sign-off is one line: “Thanks,” if the speaker thanked the recipient, otherwise “Best,”. ' +
      'Nothing comes after the sign-off: no name, team, signature or placeholder. ' +
      SHARED_RULES,
    builtin: true,
  }),
  Object.freeze({
    id: 'message',
    label: 'Message',
    description: 'A short, ready-to-send message.',
    prompt:
      'Rewrite the transcript as a concise, natural message ready to send in chat or SMS. ' +
      'Keep it brief, direct and conversational without adding greetings or sign-offs that were not spoken. ' +
      SHARED_RULES,
    builtin: true,
  }),
  Object.freeze({
    id: 'technical-doc',
    label: 'Technical doc',
    description: 'A structured technical write-up.',
    prompt:
      'Rewrite the transcript as a structured technical document in Markdown: a title, a short overview, then ' +
      'sections with headings, numbered steps where there is a procedure, and code identifiers in backticks ' +
      'exactly as said. ' +
      SHARED_RULES,
    builtin: true,
  }),
  Object.freeze({
    id: 'minutes',
    label: 'Meeting minutes',
    description: 'Decisions, discussion and next steps.',
    prompt:
      'Turn the transcript into concise meeting minutes with headings for Summary, Key decisions, ' +
      'Discussion points and Next steps. Omit any heading that has no content in the transcript. ' +
      SHARED_RULES,
    builtin: true,
  }),
  Object.freeze({
    id: 'tasks',
    label: 'Task list',
    description: 'Action items as a checklist.',
    prompt:
      'Extract every concrete task from the transcript as a Markdown checklist. Start every line with ' +
      '“- [ ] ” followed by the task, imperative and concise. ' +
      SHARED_RULES,
    builtin: true,
  }),
  Object.freeze({
    id: 'clarify',
    label: 'Say it better',
    description: 'A clearer, tighter version of what you meant.',
    prompt:
      'Rewrite the transcript to say the same thing more clearly and concisely, in the first person, keeping ' +
      'the tone. ' +
      SHARED_RULES,
    builtin: true,
  }),
  Object.freeze({
    id: 'summary',
    label: 'Summary',
    description: 'A two- or three-sentence TL;DR.',
    prompt: 'Summarise the transcript in two or three sentences. ' + SHARED_RULES,
    builtin: true,
  }),
]);

export const BUILTIN_PROFILE_IDS: ReadonlySet<string> = new Set(BUILTIN_PROFILES.map((p) => p.id));

/** One completed rewrite attached to a memo. Multiple outputs coexist beside the transcript. */
export interface MemoOutput {
  readonly id: string;
  readonly jobId: string;
  readonly draftHandle: string;
  readonly profileId: string;
  readonly profileLabel: string;
  readonly steering: string;
  /** Exact transcript and composed steering snapshots used to generate this output. */
  readonly transcriptSnapshot: string;
  readonly steeringSnapshot: string;
  readonly mode: RouteMode;
  readonly identity: string;
  readonly text: string;
  readonly sourceRevision: number;
  readonly steeringRevision: number;
  readonly createdAt: number;
}

/** One memo in the desktop workspace. */
export interface MemoRecord {
  readonly id: string;
  readonly origin: MemoOrigin;
  readonly trainingPolicy: TrainingPolicy;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** First captured transcript (preserved beside edits). */
  readonly rawTranscript: string;
  /** Editable working transcript. */
  readonly transcript: string;
  /** Optional freeform steering entered by the user. */
  readonly steering: string;
  /** Selected profile ID, or FREEFORM_PROFILE_ID when sending steering verbatim. */
  readonly selectedProfileId: string;
  readonly outputs: readonly MemoOutput[];
  readonly activeOutputId: string | null;
}

/**
 * Composes the effective steering string sent to a rewrite route.
 *
 * In freeform mode (no profile selected), steering is returned verbatim so
 * routes and existing tests receive the exact user input unchanged.
 */
export function composeRewriteSteering(profile: ScribeProfile | null, freeformSteering: string): string {
  if (profile === null) return freeformSteering;
  const extra = freeformSteering.trim();
  if (extra === '') return profile.prompt;
  return `${profile.prompt}\n\nAdditional steering:\n${extra}`;
}

/** Exact UTF-8 byte length of the composed steering that will be sent. */
export function effectiveSteeringBytes(profile: ScribeProfile | null, freeformSteering: string): number {
  return utf8ByteLength(composeRewriteSteering(profile, freeformSteering));
}

/** Human-readable origin label for badges in History and the workspace header. */
export function originLabel(origin: MemoOrigin): string {
  switch (origin) {
    case 'desktop_typed':
      return 'Typed';
    case 'desktop_mic':
      return 'Mic';
    case 'desktop_import':
      return 'WAV';
    case 'glasses':
      return 'Glasses';
  }
}

/** Turns a display label into a valid Scribe profile slug, or a fallback. */
export function slugifyProfileLabel(label: string): string {
  const cleaned = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+/g, '-')
    .replace(/[-_]+$/, '')
    .slice(0, 32);
  return PROFILE_SLUG.test(cleaned) ? cleaned : 'custom-profile';
}
