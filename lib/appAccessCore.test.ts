import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInviteEmail,
  buildInviteSms,
  formatNameList,
  generateTempPassword,
  normalizeContact,
  parseKind,
  TEMP_PASSWORD_ALPHABET,
  TEMP_PASSWORD_LENGTH,
} from './appAccessCore';

test('temp password has the right length and only unambiguous characters', () => {
  for (let i = 0; i < 200; i++) {
    const pw = generateTempPassword();
    assert.equal(pw.length, TEMP_PASSWORD_LENGTH);
    for (const ch of pw) assert.ok(TEMP_PASSWORD_ALPHABET.includes(ch), `unexpected ${ch}`);
    assert.doesNotMatch(pw, /[0O1lIio]/);
  }
});

test('temp passwords are not repeated', () => {
  const seen = new Set(Array.from({ length: 500 }, generateTempPassword));
  assert.equal(seen.size, 500);
});

test('parseKind accepts only parent and staff', () => {
  assert.equal(parseKind('parent'), 'parent');
  assert.equal(parseKind('staff'), 'staff');
  assert.equal(parseKind('admin'), null);
  assert.equal(parseKind(''), null);
});

test('formatNameList joins names in plain English', () => {
  assert.equal(formatNameList([]), '');
  assert.equal(formatNameList(['Ava']), 'Ava');
  assert.equal(formatNameList(['Ava', 'Ben']), 'Ava and Ben');
  assert.equal(formatNameList(['Ava', 'Ben', 'Cal']), 'Ava, Ben and Cal');
});

test('parent invite email carries login link, email, temp password and kids', () => {
  const mail = buildInviteEmail({
    kind: 'parent',
    name: 'Jamie Rivera',
    email: 'jamie@example.test',
    tempPassword: 'Abc234defG',
    playerNames: ['Ava', 'Ben'],
    loginUrl: 'https://app.example.test/login',
  });
  assert.equal(mail.subject, "Your David's Soccer Training app account");
  for (const part of [mail.text, mail.html]) {
    assert.match(part, /Hi Jamie,/);
    assert.match(part, /https:\/\/app\.example\.test\/login/);
    assert.match(part, /jamie@example\.test/);
    assert.match(part, /Abc234defG/);
    assert.match(part, /7 days/);
    assert.match(part, /Ava and Ben/);
  }
});

test('staff invite email skips the kids sentence', () => {
  const mail = buildInviteEmail({
    kind: 'staff',
    name: 'Coach Sam',
    email: 'sam@example.test',
    tempPassword: 'Abc234defG',
    playerNames: [],
    loginUrl: 'https://app.example.test/login',
  });
  assert.doesNotMatch(mail.text, /details about/);
  assert.match(mail.text, /coach/i);
});

test('names are HTML-escaped in the html body', () => {
  const mail = buildInviteEmail({
    kind: 'parent',
    name: '<b>Eve</b>',
    email: 'eve@example.test',
    tempPassword: 'Abc234defG',
    playerNames: ['<script>x</script>'],
    loginUrl: 'https://app.example.test/login',
  });
  assert.doesNotMatch(mail.html, /<script>/);
  assert.match(mail.html, /&lt;script&gt;/);
});

test('normalizeContact lowercases and trims email', () => {
  assert.equal(normalizeContact('  Foo@Bar.COM ', null).email, 'foo@bar.com');
  assert.equal(normalizeContact('', null).email, null);
  assert.equal(normalizeContact(null, null).email, null);
});

test('normalizeContact reduces phone to its last 10 digits or null', () => {
  assert.equal(normalizeContact(null, '+1 (720) 612-2980').phone, '7206122980');
  assert.equal(normalizeContact(null, '612-2980').phone, null);
  assert.equal(normalizeContact(null, null).phone, null);
});

test('parent invite text carries login link, email, temp password and kids', () => {
  const sms = buildInviteSms({
    kind: 'parent',
    name: 'Jamie Rivera',
    email: 'jamie@example.test',
    tempPassword: 'Abc234defG',
    playerNames: ['Ava', 'Ben'],
    loginUrl: 'https://app.example.test/login',
  });
  assert.match(sms, /^⚽ David's Soccer Training\n/);
  assert.match(sms, /Hi Jamie!/);
  assert.match(sms, /Log in: https:\/\/app\.example\.test\/login\n/);
  assert.match(sms, /Email: jamie@example\.test\n/);
  assert.match(sms, /Temporary password: Abc234defG \(works for 7 days\)/);
  assert.match(sms, /Ava and Ben/);
  assert.match(sms, /Text or call Coach David at 720-612-2979/);
});

test('staff invite text says coach login and skips the kids sentence', () => {
  const sms = buildInviteSms({
    kind: 'staff',
    name: 'Coach Sam',
    email: 'sam@example.test',
    tempPassword: 'Abc234defG',
    playerNames: [],
    loginUrl: 'https://app.example.test/login',
  });
  assert.match(sms, /coach login/);
  assert.doesNotMatch(sms, /details about/);
});
