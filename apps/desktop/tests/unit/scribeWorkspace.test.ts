import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_PROFILES,
  BUILTIN_TARGETS,
  DEFAULT_TARGET_ID,
  FREEFORM_PROFILE_ID,
  MAX_CUSTOM_PROFILES,
  composeRewriteSteering,
  effectiveSteeringBytes,
  originLabel,
  slugifyProfileLabel,
  trainingPolicyForOrigin,
} from '../../src/contracts/scribe.ts';
import type { MemoOutput } from '../../src/contracts/scribe.ts';
import {
  activeMemo,
  activeOutput,
  activeTarget,
  allProfiles,
  allTargets,
  createWorkspace,
  filteredMemos,
  findProfile,
  isTrainingExcluded,
  memoTitle,
  reduceWorkspace,
} from '../../src/renderer/scribeWorkspace.ts';

function sampleOutput(overrides: Partial<MemoOutput> = {}): MemoOutput {
  return {
    id: 'out-1',
    jobId: 'j1',
    draftHandle: 'd1',
    profileId: 'email',
    profileLabel: 'Email',
    steering: '',
    transcriptSnapshot: 'Planning update for Thursday launch.\nSecond line.',
    steeringSnapshot: '',
    mode: 'fixture',
    identity: 'fixture-v1',
    text: 'Subject: Noon\n\nHi,\n\nMeet at noon.\n\nBest,',
    sourceRevision: 1,
    steeringRevision: 1,
    createdAt: 1_000,
    ...overrides,
  };
}

describe('Anvil Scribe profiles and steering composition', () => {
  test('ships all eight read-only built-in profiles', () => {
    assert.deepEqual(
      BUILTIN_PROFILES.map((p) => p.id),
      ['note', 'email', 'message', 'technical-doc', 'minutes', 'tasks', 'clarify', 'summary'],
    );
    assert.ok(BUILTIN_PROFILES.every((p) => p.builtin && p.prompt.trim() !== '' && p.description.trim() !== ''));
  });

  test('freeform mode preserves steering verbatim, while profiles compose cleanly', () => {
    assert.equal(composeRewriteSteering(null, 'Keep it short.'), 'Keep it short.');
    assert.equal(composeRewriteSteering(null, ''), '');

    const email = BUILTIN_PROFILES.find((p) => p.id === 'email')!;
    assert.equal(composeRewriteSteering(email, ''), email.prompt);
    assert.equal(
      composeRewriteSteering(email, '  Mention Friday.  '),
      `${email.prompt}\n\nAdditional steering:\nMention Friday.`,
    );
    assert.ok(effectiveSteeringBytes(email, 'Mention Friday.') > effectiveSteeringBytes(email, ''));
  });

  test('slugifies labels into valid Scribe profile identifiers', () => {
    assert.equal(slugifyProfileLabel('Standup Update!'), 'standup-update');
    assert.equal(slugifyProfileLabel('---'), 'custom-profile');
  });
});

describe('provenance and non-training firewall', () => {
  test('glasses memos are permanently excluded under device terms even after edits', () => {
    assert.equal(trainingPolicyForOrigin('glasses'), 'excluded_device_terms');
    assert.equal(trainingPolicyForOrigin('desktop_typed'), 'non_training_default');
    assert.equal(trainingPolicyForOrigin('desktop_mic'), 'non_training_default');
    assert.equal(trainingPolicyForOrigin('desktop_import'), 'non_training_default');
    assert.equal(originLabel('glasses'), 'Glasses');

    let state = createWorkspace({ initialMemoId: 'm1', now: 100 });
    state = reduceWorkspace(state, {
      type: 'memo.importExternal',
      id: 'g1',
      origin: 'glasses',
      rawTranscript: 'Captured on glasses.',
      createdAt: 200,
    });
    state = reduceWorkspace(state, { type: 'memo.select', memoId: 'g1' });
    // Attempting to reclassify a glasses memo as desktop must fail closed.
    state = reduceWorkspace(state, {
      type: 'memo.syncEditor',
      transcript: 'Edited locally.',
      origin: 'desktop_typed',
      now: 300,
    });
    const current = activeMemo(state);
    assert.equal(current.origin, 'glasses');
    assert.equal(current.trainingPolicy, 'excluded_device_terms');
    assert.equal(isTrainingExcluded(current), true);
    assert.equal(current.rawTranscript, 'Captured on glasses.');
    assert.equal(current.transcript, 'Edited locally.');
  });
});

describe('memo history and multi-output stacks', () => {
  test('records multiple outputs per memo and switches between them cleanly', () => {
    let state = createWorkspace({ initialMemoId: 'm1', now: 100 });
    state = reduceWorkspace(state, {
      type: 'memo.syncEditor',
      transcript: 'Planning update for Thursday launch.\nSecond line.',
      selectedProfileId: 'email',
      now: 150,
    });
    assert.equal(memoTitle(activeMemo(state)), 'Planning update for Thursday launch.');

    const emailOut = sampleOutput({ id: 'out-1', jobId: 'j1', profileId: 'email', profileLabel: 'Email' });
    const tasksOut = sampleOutput({
      id: 'out-2',
      jobId: 'j2',
      draftHandle: 'd2',
      profileId: 'tasks',
      profileLabel: 'Task list',
      text: '- [ ] Ship Thursday update',
    });
    state = reduceWorkspace(state, { type: 'memo.recordOutput', output: emailOut, now: 200 });
    state = reduceWorkspace(state, { type: 'memo.recordOutput', output: tasksOut, now: 250 });
    // Duplicate jobId is ignored idempotently.
    state = reduceWorkspace(state, { type: 'memo.recordOutput', output: tasksOut, now: 260 });

    assert.equal(activeMemo(state).outputs.length, 2);
    assert.equal(activeOutput(activeMemo(state))?.id, 'out-2');

    state = reduceWorkspace(state, { type: 'memo.selectOutput', outputId: 'out-1' });
    assert.equal(activeOutput(activeMemo(state))?.profileLabel, 'Email');
  });

  test('new memo avoids blank piles, search filters memos, and delete keeps a valid active memo', () => {
    let state = createWorkspace({ initialMemoId: 'm1', now: 100 });
    // Active memo is blank, so memo.new reuses it.
    assert.equal(reduceWorkspace(state, { type: 'memo.new', id: 'm2', now: 110 }), state);

    state = reduceWorkspace(state, { type: 'memo.syncEditor', transcript: 'Alpha launch memo', now: 120 });
    state = reduceWorkspace(state, { type: 'memo.new', id: 'm2', now: 130 });
    state = reduceWorkspace(state, { type: 'memo.syncEditor', transcript: 'Beta roadmap notes', now: 140 });
    assert.equal(state.memos.length, 2);
    assert.equal(activeMemo(state).id, 'm2');

    state = reduceWorkspace(state, { type: 'search.set', query: 'alpha' });
    assert.deepEqual(
      filteredMemos(state).map((m) => m.id),
      ['m1'],
    );

    state = reduceWorkspace(state, { type: 'memo.delete', memoId: 'm2', fallbackId: 'm3', now: 150 });
    assert.equal(activeMemo(state).id, 'm1');
    state = reduceWorkspace(state, { type: 'memo.delete', memoId: 'm1', fallbackId: 'm3', now: 160 });
    assert.equal(activeMemo(state).id, 'm3');
    assert.equal(activeMemo(state).transcript, '');
  });
});

describe('custom profiles CRUD', () => {
  test('creates, duplicates, edits and deletes custom profiles while protecting built-ins', () => {
    let state = createWorkspace({ initialMemoId: 'm1', now: 100 });
    state = reduceWorkspace(state, {
      type: 'profile.create',
      input: { label: 'Standup update', description: 'Yesterday, today, blockers.', prompt: 'Format as Yesterday, Today, Blockers.' },
    });
    assert.equal(state.lastError, null);
    assert.equal(findProfile(state, 'standup-update')?.builtin, false);
    assert.equal(allProfiles(state).length, BUILTIN_PROFILES.length + 1);

    // Built-in profiles cannot be modified or deleted.
    state = reduceWorkspace(state, { type: 'profile.update', id: 'email', label: 'Hacked', description: '', prompt: 'x' });
    assert.ok(state.lastError !== null);
    state = reduceWorkspace(state, { type: 'profile.delete', id: 'email' });
    assert.ok(state.lastError !== null);

    // Duplicate a built-in into an editable custom profile.
    state = reduceWorkspace(state, { type: 'profile.duplicate', sourceId: 'technical-doc' });
    assert.equal(state.lastError, null);
    const dup = state.customProfiles.find((p) => p.label.startsWith('Technical doc'));
    assert.ok(dup !== undefined);

    // Selecting then deleting a custom profile falls back to freeform.
    state = reduceWorkspace(state, { type: 'memo.syncEditor', selectedProfileId: 'standup-update', now: 200 });
    assert.equal(activeMemo(state).selectedProfileId, 'standup-update');
    state = reduceWorkspace(state, { type: 'profile.delete', id: 'standup-update' });
    assert.equal(activeMemo(state).selectedProfileId, FREEFORM_PROFILE_ID);
  });

  test('enforces the 64 custom-profile limit', () => {
    let state = createWorkspace({ initialMemoId: 'm1', now: 100 });
    for (let i = 0; i < MAX_CUSTOM_PROFILES; i += 1) {
      state = reduceWorkspace(state, {
        type: 'profile.create',
        input: { label: `Custom ${i}`, description: 'Desc', prompt: 'Rewrite concisely.' },
      });
    }
    assert.equal(state.customProfiles.length, MAX_CUSTOM_PROFILES);
    state = reduceWorkspace(state, {
      type: 'profile.create',
      input: { label: 'One too many', description: 'Desc', prompt: 'Rewrite concisely.' },
    });
    assert.equal(state.customProfiles.length, MAX_CUSTOM_PROFILES);
    assert.ok(state.lastError !== null);
  });
});

describe('Anvil Serving settings and model targets', () => {
  test('ships llm.voice, llm.primary and llm.secondary targets and allows custom models', () => {
    let state = createWorkspace({ initialMemoId: 'm1', now: 100 });
    assert.deepEqual(
      BUILTIN_TARGETS.map((t) => t.model),
      ['llm.voice', 'llm.primary', 'llm.secondary'],
    );
    assert.equal(activeTarget(state).id, DEFAULT_TARGET_ID);

    state = reduceWorkspace(state, { type: 'settings.selectTarget', targetId: 'primary' });
    assert.equal(activeTarget(state).model, 'llm.primary');

    state = reduceWorkspace(state, { type: 'settings.selectTarget', targetId: 'secondary' });
    assert.equal(activeTarget(state).model, 'llm.secondary');

    state = reduceWorkspace(state, {
      type: 'settings.connection',
      connectionMode: 'scribe',
      serverUrl: 'https://scribe.example.test',
    });
    assert.equal(state.lastError, null);
    assert.equal(state.settings.serverUrl, 'https://scribe.example.test');

    // Invalid URL is refused.
    state = reduceWorkspace(state, {
      type: 'settings.connection',
      connectionMode: 'scribe',
      serverUrl: 'not-a-url',
    });
    assert.ok(state.lastError !== null);

    // Custom model target accepts a non-secret key reference and rejects raw secret prefixes.
    state = reduceWorkspace(state, {
      type: 'settings.addTarget',
      input: {
        label: 'External Provider',
        detail: 'Custom OpenAI-compatible API',
        model: 'custom-model-v1',
        endpointUrl: 'https://api.example.test/v1',
        credentialRef: 'sk-raw-secret-rejected',
      },
    });
    assert.ok(state.lastError !== null);
    assert.equal(allTargets(state).length, 3);

    state = reduceWorkspace(state, {
      type: 'settings.addTarget',
      input: {
        label: 'External Provider',
        detail: 'Custom OpenAI-compatible API',
        model: 'custom-model-v1',
        endpointUrl: 'https://api.example.test/v1',
        credentialRef: 'keychain:external-writer',
      },
    });
    assert.equal(state.lastError, null);
    assert.equal(allTargets(state).length, 4);
    assert.equal(activeTarget(state).id, 'external-provider');
    assert.equal(activeTarget(state).credentialRef, 'keychain:external-writer');

    state = reduceWorkspace(state, { type: 'settings.deleteTarget', targetId: 'voice' });
    assert.ok(state.lastError !== null);

    state = reduceWorkspace(state, { type: 'settings.deleteTarget', targetId: 'external-provider' });
    assert.equal(state.lastError, null);
    assert.equal(activeTarget(state).id, DEFAULT_TARGET_ID);
  });

  test('typed rawTranscript stays synced until first rewrite and external import keeps activeMemoId valid', () => {
    let state = createWorkspace({ initialMemoId: 'm0', now: 100 });
    state = reduceWorkspace(state, { type: 'memo.syncEditor', transcript: 'H', now: 110 });
    state = reduceWorkspace(state, { type: 'memo.syncEditor', transcript: 'Hello world', now: 120 });
    assert.equal(activeMemo(state).rawTranscript, 'Hello world');

    for (let i = 1; i <= 70; i += 1) {
      state = reduceWorkspace(state, {
        type: 'memo.importExternal',
        id: `ext-${i}`,
        origin: 'glasses',
        rawTranscript: `Memo ${i}`,
        createdAt: 200 + i,
      });
    }
    assert.ok(state.memos.some((m) => m.id === state.activeMemoId));
  });
});
