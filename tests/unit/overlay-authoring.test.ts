import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  replaceOverlayDraft, appendOverlayDraft,
  isOverlayEntry, overlayInfo, describeOverlay, isDestructiveOverlay,
} from '../../packages/client/src/utils/overlayAuthoring.ts';
import {
  registerOverlayEntries, applyHomebrewOverlays, __clearHomebrewCache,
} from '../../packages/client/src/utils/homebrewResolve.ts';

/**
 * UI-authored overlays (Discord #homebrew-workshop: "a personal
 * over-ride of ones the compendium has … adjustments to classes like adding
 * a feature to the Warlord … And a full rewrite of the Monk class so that
 * it is considered martial").
 *
 * The .part importer has made these shapes for a while. What these tests
 * hold is that a draft built from the UI is INDISTINGUISHABLE to the
 * resolution layer from one built from XML — same bookkeeping keys, same
 * sourceInternalId, same path through applyHomebrewOverlays. Two of them go
 * end to end on a user's own two examples.
 */

// The live Monk, trimmed: /api/interpreter/entry-bundle/ID_FMP_CLASS_362.
const MONK = {
  internalId: 'ID_FMP_CLASS_362',
  name: 'Monk',
  elementType: 'Class',
  rules: [
    { tag: 'grant', attrs: { name: 'ID_INTERNAL_GRANTS_MONK', type: 'Grants' } },
    { tag: 'statadd', attrs: { name: 'Healing Surges', value: '+7' } },
  ],
  specifics: {
    'Power Source': 'Psionic',
    'Role': 'Striker.',
    'Key Abilities': 'Dexterity, Strength, Wisdom',
  },
  description: 'A monk description.',
  flavor: 'Mind and body as one.',
};

/** "add a class feature to the Warlord" is one grant node. */
const GRANT_MARTIAL_PRACTICES = {
  tag: 'grant', attrs: { name: 'ID_HOMEBREW_CF_MARTIAL_PRACTICES', type: 'Class Feature' },
} as never;

const WARLORD = {
  internalId: 'ID_FMP_CLASS_11',
  name: 'Warlord',
  elementType: 'Class',
  rules: [{ tag: 'statadd', attrs: { name: 'Healing Surges', value: '+6' } }],
  specifics: { 'Power Source': 'Martial' },
};

test('a replace draft carries the official rules and specifics', () => {
  // The whole reason it is pre-filled: empty rules are MEANINGFUL for
  // replace, so a blank draft would inert the class the user wanted to edit.
  const d = replaceOverlayDraft(MONK);
  assert.equal(d.category, 'overlay');
  assert.equal(d.sourceInternalId, 'ID_FMP_CLASS_362');
  assert.equal(d.fields['_Overlay Target'], 'ID_FMP_CLASS_362');
  assert.equal(d.fields['_Overlay Kind'], 'replace');
  assert.equal(d.fields['_Replaces Name'], 'Monk');
  assert.equal(d.fields['_Replaces Type'], 'Class');
  assert.equal(d.fields['Power Source'], 'Psionic');
  assert.deepEqual(d.rules, MONK.rules);
  assert.equal(d.description, 'A monk description.');
  assert.equal(d.flavor, 'Mind and body as one.');
  // A copy, not the caller's array — editing the draft must not touch the
  // cached bundle the copy came from.
  assert.notEqual(d.rules, MONK.rules);
});

test('a replace draft drops the source\'s own bookkeeping keys', () => {
  const d = replaceOverlayDraft({
    ...MONK,
    specifics: { 'Power Source': 'Psionic', '_Overlay Target': 'ID_SOMETHING_ELSE', '_Source': 'PHB3' },
  });
  assert.equal(d.fields['_Overlay Target'], 'ID_FMP_CLASS_362');
  assert.equal(d.fields['_Source'], undefined);
});

test('an append draft starts empty — it is additive', () => {
  const d = appendOverlayDraft(WARLORD);
  assert.equal(d.fields['_Overlay Kind'], 'append');
  assert.equal(d.sourceInternalId, 'ID_FMP_CLASS_11');
  // No rules key at all: an empty `rules: []` on an append is harmless but
  // an empty payload is what "nothing added yet" should look like.
  assert.equal(d.rules, undefined);
  assert.equal(d.description, '');
});

test('an append draft can be seeded with the grant the user picked', () => {
  const d = appendOverlayDraft(WARLORD, {
    rules: [GRANT_MARTIAL_PRACTICES],
  });
  assert.deepEqual(d.rules, [
    { tag: 'grant', attrs: { name: 'ID_HOMEBREW_CF_MARTIAL_PRACTICES', type: 'Class Feature' } },
  ]);
});

test('a draft carries no undefined value anywhere — Firestore rejects them', () => {
  // saveHomebrewEntry writes these drafts straight to Firestore, which
  // refuses a document containing `undefined` (the standing rule: spread-
  // omit or use null). A source missing its optional fields is the shape
  // that would catch it — the modal builds one whenever the official
  // element has no flavor, description or specifics.
  function undefinedPath(value: unknown, path = '$'): string | null {
    if (value === undefined) return path;
    if (value === null || typeof value !== 'object') return null;
    for (const [k, v] of Object.entries(value)) {
      const found = undefinedPath(v, `${path}.${k}`);
      if (found) return found;
    }
    return null;
  }
  const bare = { internalId: 'ID_FMP_CLASS_11', name: 'Warlord' };
  for (const [label, draft] of [
    ['replace, full source', replaceOverlayDraft(MONK)],
    ['replace, bare source', replaceOverlayDraft(bare)],
    ['append, full source', appendOverlayDraft(MONK)],
    ['append, bare source', appendOverlayDraft(bare)],
  ] as const) {
    assert.equal(undefinedPath(draft), null, `${label} carries an undefined value`);
    // JSON.stringify silently DROPS undefined-valued keys, so a draft that
    // round-trips unchanged is independently free of them.
    assert.equal(JSON.stringify(JSON.parse(JSON.stringify(draft))), JSON.stringify(draft),
      `${label} loses a key through a JSON round-trip`);
  }
});

test('reading an overlay back for the pack list', () => {
  const d = replaceOverlayDraft(MONK);
  assert.equal(isOverlayEntry(d), true);
  assert.deepEqual(overlayInfo(d), {
    kind: 'replace', targetId: 'ID_FMP_CLASS_362', targetName: 'Monk', targetType: 'Class',
  });
  assert.equal(describeOverlay(d), 'Replaces Monk (Class)');
  assert.equal(describeOverlay(appendOverlayDraft(WARLORD)), 'Modifies Warlord (Class)');
  assert.equal(isDestructiveOverlay(d), true);
  assert.equal(isDestructiveOverlay(appendOverlayDraft(WARLORD)), false);
});

test('an imported overlay with no recorded name falls back to the id', () => {
  // .part imports predate the name/type bookkeeping.
  const imported = {
    category: 'overlay' as const,
    fields: { '_Overlay Target': 'ID_FMP_CLASS_11', '_Overlay Kind': 'append' },
    sourceInternalId: 'ID_FMP_CLASS_11',
  };
  assert.equal(describeOverlay(imported), 'Modifies ID_FMP_CLASS_11');
  // An unknown kind reads as append — additive is the safe default.
  assert.equal(overlayInfo({ ...imported, fields: { ...imported.fields, '_Overlay Kind': 'nonsense' } })!.kind, 'append');
});

test('a non-overlay entry reads as nothing', () => {
  assert.equal(isOverlayEntry(null), false);
  assert.equal(isOverlayEntry({ category: 'power', fields: {} } as never), false);
  assert.equal(describeOverlay({ category: 'power', fields: {} } as never), null);
  // category 'overlay' with no target is not an overlay either.
  assert.equal(isOverlayEntry({ category: 'overlay', fields: {} } as never), false);
});

// ── End to end: a user's two asks ────────────────────────

function asFirestoreEntry(draft: ReturnType<typeof replaceOverlayDraft>, id: string, packId = 'p1') {
  return { ...draft, id, packId, createdAt: null, updatedAt: null } as never;
}

test('a UI-authored Monk replace reaches the sheet as Martial', () => {
  __clearHomebrewCache();
  // Exactly what the modal does: prefill from the official bundle, change
  // the one field the user came for, save.
  const draft = replaceOverlayDraft(MONK);
  draft.fields['Power Source'] = 'Martial';
  draft.rules = [
    ...(draft.rules ?? []),
    { tag: 'statadd', attrs: { name: '_MartialCharacter', value: '+1' } },
  ];
  registerOverlayEntries('p1', [asFirestoreEntry(draft, 'e1')]);

  const bundle = [{
    internalId: 'ID_FMP_CLASS_362', name: 'Monk', elementType: 'Class',
    rules: MONK.rules, specifics: MONK.specifics,
  }];
  const out = applyHomebrewOverlays(bundle as never) as unknown as typeof bundle;
  assert.equal(out[0].specifics['Power Source'], 'Martial');
  assert.equal(out[0].rules.length, 3);
  assert.equal(out[0].rules[2].attrs.name, '_MartialCharacter');
  // Bookkeeping never leaks into the element's own specifics.
  assert.equal((out[0].specifics as Record<string, string>)['_Overlay Target'], undefined);
  assert.equal((out[0].specifics as Record<string, string>)['_Replaces Name'], undefined);
  __clearHomebrewCache();
});

test('a UI-authored Warlord append adds the feature and keeps the official rules', () => {
  __clearHomebrewCache();
  const draft = appendOverlayDraft(WARLORD, {
    rules: [GRANT_MARTIAL_PRACTICES],
  });
  registerOverlayEntries('p1', [asFirestoreEntry(draft as never, 'e2')]);

  const bundle = [{
    internalId: 'ID_FMP_CLASS_11', name: 'Warlord', elementType: 'Class',
    rules: WARLORD.rules, specifics: WARLORD.specifics,
  }];
  const out = applyHomebrewOverlays(bundle as never) as unknown as typeof bundle;
  assert.equal(out[0].rules.length, 2, 'the official rule was lost');
  assert.equal(out[0].rules[0].attrs.name, 'Healing Surges');
  assert.equal(out[0].rules[1].attrs.name, 'ID_HOMEBREW_CF_MARTIAL_PRACTICES');
  assert.equal(out[0].specifics['Power Source'], 'Martial');
  __clearHomebrewCache();
});

test('a replace overlay with NO rules key keeps the official rules', () => {
  // The dangerous shape: a hand-edited or imported replace document that
  // simply omits `rules`. `rules: e.rules ?? []` used to coerce that to an
  // empty array and wipe the official element's rules — the user asked to
  // change a name and silently deleted the class's mechanics.
  __clearHomebrewCache();
  const draft = replaceOverlayDraft(MONK);
  delete (draft as { rules?: unknown }).rules;
  registerOverlayEntries('p1', [asFirestoreEntry(draft, 'e1')]);

  const bundle = [{
    internalId: 'ID_FMP_CLASS_362', name: 'Monk', elementType: 'Class',
    rules: MONK.rules, specifics: MONK.specifics,
  }];
  const out = applyHomebrewOverlays(bundle as never) as unknown as typeof bundle;
  assert.deepEqual(out[0].rules, MONK.rules, 'the official rules were wiped');
  __clearHomebrewCache();
});

test('a replace overlay with an EXPLICIT empty rules array does empty them', () => {
  // The other half of the same distinction: an author who cleared every
  // rule in the editor meant it.
  __clearHomebrewCache();
  const draft = replaceOverlayDraft(MONK);
  draft.rules = [];
  registerOverlayEntries('p1', [asFirestoreEntry(draft, 'e1')]);

  const bundle = [{
    internalId: 'ID_FMP_CLASS_362', name: 'Monk', elementType: 'Class',
    rules: MONK.rules, specifics: MONK.specifics,
  }];
  const out = applyHomebrewOverlays(bundle as never) as unknown as typeof bundle;
  assert.deepEqual(out[0].rules, []);
  __clearHomebrewCache();
});

test('the modal always writes a rules key, so this is the imported-data guard', () => {
  // Belt and braces: the UI path can't produce the missing-key shape.
  assert.ok(Array.isArray(replaceOverlayDraft(MONK).rules));
  assert.ok(Array.isArray(replaceOverlayDraft({ ...MONK, rules: null }).rules));
});

test('an untargeted bundle entry passes through by reference', () => {
  __clearHomebrewCache();
  registerOverlayEntries('p1', [asFirestoreEntry(replaceOverlayDraft(MONK), 'e1')]);
  const other = { internalId: 'ID_FMP_CLASS_11', name: 'Warlord', elementType: 'Class', rules: [], specifics: {} };
  const out = applyHomebrewOverlays([other] as never);
  assert.equal(out[0], other as never);
  __clearHomebrewCache();
});
