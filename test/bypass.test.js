import test from 'node:test';
import assert from 'node:assert/strict';
import { createBypass } from '../src/bypass.js';

test('仍要发送只匹配同一个输入框和同一段文本', () => {
  const bypass = createBypass();
  const editor = {};
  const otherEditor = {};
  bypass.arm(editor, '在接再厉');
  assert.equal(bypass.matches(editor, '在接再厉'), true);
  assert.equal(bypass.matches(otherEditor, '在接再厉'), false);
  assert.equal(bypass.matches(editor, '在接再厉。'), false);
});

test('清掉或重新绑定后，旧放行立即失效', () => {
  const bypass = createBypass();
  const editor = {};
  bypass.arm(editor, '在接再厉');
  bypass.clear();
  assert.equal(bypass.matches(editor, '在接再厉'), false);
  bypass.arm(editor, '迫在眉捷');
  assert.equal(bypass.matches(editor, '在接再厉'), false);
  assert.equal(bypass.matches(editor, '迫在眉捷'), true);
});
