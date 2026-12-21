import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rules = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
  firestore: Record<string, unknown>;
};

test('firestore.rules enforces global default-deny and rules_version 2', () => {
  assert.match(rules, /rules_version\s*=\s*'2';/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('all blueprint collections have explicit match blocks in firestore.rules', () => {
  const expectedMatches = [
    'match /otpInvites/{inviteId}',
    'match /workshops/{ownerUid}',
    'match /karigars/{karigarId}',
    'match /dispatches/{dispatchId}',
    'match /returns/{returnId}',
    'match /demands/{demandId}',
    'match /notifications/{notifId}',
  ];
  assert.equal(Object.keys(blueprint.firestore).length, expectedMatches.length);
  for (const m of expectedMatches) {
    assert.ok(rules.includes(m), `Missing match block: ${m}`);
  }
});

test('Dirty Dozen #2 & #3: karigar profile updates strictly lock phone and owner photo', () => {
  assert.match(
    rules,
    /existing\(\)\.karigarUid == request\.auth\.uid &&\s*incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(\[\s*'address', 'whatsappNumber', 'emailId', 'updatedAt'\s*\]\)/,
  );
});

test('Dirty Dozen #5: otpInvites forbids list enumeration', () => {
  assert.match(rules, /match \/otpInvites\/\{inviteId\}\s*\{\s*allow list: if false;/);
});

test('Dirty Dozen #6: email_verified is strictly enforced on verified users and admin', () => {
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
  assert.match(rules, /function isBootstrappedAdmin\(\) \{\s*return isVerifiedUser\(\) &&/);
});

test('Dirty Dozen #12: allow list blocks never call get() or exists() and always filter by resource.data', () => {
  const listMatches = [...rules.matchAll(/allow list:\s*if\s*([^;]+);/g)].map((m) => m[1]);
  assert.ok(listMatches.length >= 6);
  for (const expr of listMatches) {
    if (expr.trim() === 'false') continue;
    assert.ok(expr.includes('resource.data.'), `allow list must filter resource.data: ${expr}`);
    assert.ok(!expr.includes('get('), `allow list must not call get(): ${expr}`);
    assert.ok(!expr.includes('exists('), `allow list must not call exists(): ${expr}`);
    assert.ok(!expr.includes('isAdmin('), `allow list must not call isAdmin() (uses exists): ${expr}`);
  }
});
