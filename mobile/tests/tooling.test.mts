import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

// Both patched parsers ship as ES modules. Exercise their CommonJS callers on Node.
const require = createRequire(import.meta.url);

test('the Xcode tooling can read and write a property list', () => {
  const fromXcode = createRequire(require.resolve('xcode'));
  const plist = fromXcode('simple-plist');
  const model = { _XCCurrentVersionName: 'Clear.xcdatamodel' };
  assert.deepEqual(plist.parse(Buffer.from(plist.stringify(model))), model);
});

test('the Jest DOM environment can parse and serialize HTML', () => {
  const fromJest = createRequire(require.resolve('jest-environment-jsdom'));
  const { JSDOM } = fromJest('jsdom');
  const dom = new JSDOM('<p>A &amp; B</p>');
  try {
    assert.equal(dom.window.document.body.textContent, 'A & B');
    dom.window.document.body.innerHTML = '<i>ok</i>';
    assert.match(dom.serialize(), /<i>ok<\/i>/);
  } finally {
    dom.window.close();
  }
});
