import test from 'node:test';
import assert from 'node:assert/strict';
import { uid, normHost, hostFromUrl, splitIdentifier, norm, truncate, clampInt } from '../../src/lib/util.js';

test('util: uid generates unique prefixed identifiers', () => {
  const a = uid('p');
  const b = uid('p');
  assert.match(a, /^p_[0-9a-f]{12}$/);
  assert.notEqual(a, b);
});

test('util: normHost and hostFromUrl normalize www, ports, and trailing dots', () => {
  assert.equal(normHost('  WWW.Example.COM.  '), 'example.com');
  assert.equal(normHost('localhost:3000'), 'localhost');
  assert.equal(normHost('[::1]:8080'), '[::1]');
  assert.equal(hostFromUrl('https://www.example.com:8443/careers?a=1'), 'example.com');
  assert.equal(hostFromUrl('not a url'), '');
});

test('util: splitIdentifier and norm handle camelCase, separators, and quotes', () => {
  assert.equal(norm('ctl00$MainContent$txtFirstName'), 'ctl00 main content txt first name');
  assert.equal(norm("Driver's_license-number"), 'drivers license number');
  assert.equal(splitIdentifier('firstName_1').trim(), 'first Name 1');
});

test('util: truncate handles short limits safely', () => {
  assert.equal(truncate('hello', 10), 'hello');
  assert.equal(truncate('hello', 4), 'hel…');
  assert.equal(truncate('hello', 1), 'h');
  assert.equal(truncate('hello', 0), '');
});

test('util: clampInt clamps bounds and falls back on non-integers', () => {
  assert.equal(clampInt('120', 0, 60, 15), 60);
  assert.equal(clampInt('-5', 0, 60, 15), 0);
  assert.equal(clampInt('abc', 0, 60, 15), 15);
});
