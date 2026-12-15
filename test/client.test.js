/**
 * 客户端 bundle 的冒烟测试：用一个最小 DOM 桩把 client.js 跑起来，
 * 验证「渲染不炸」和「Enter 闸门按分层判定」。真实浏览器里的表现
 * 仍需 DSH 里手动确认，这里只挡低级错误和回归。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/* ----------------------------- DOM 桩 ----------------------------- */

class StubNode {}

class StubElement extends StubNode {
  constructor(tagName = 'div') {
    super();
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.textContent = '';
    this.disabled = false;
    this.card = null;
    this.editor = null;
    this.controls = [];
    this.ownUi = false;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  addEventListener(type, handler) {
    this.listeners.set(type, handler);
  }
  removeEventListener(type) {
    this.listeners.delete(type);
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  remove() {}
  contains(node) {
    return node === this || this.children.includes(node);
  }
  closest(selector) {
    if (selector === '[data-composer-card]') return this.card;
    if (selector === '[contenteditable]') return this.editor;
    if (selector === '[contenteditable]:not([contenteditable="false"])') return this.editor;
    if (selector === '[data-proof-check-ui]') {
      for (let node = this; node; node = node.card === node ? null : node.card) {
        if (node.ownUi) return node;
      }
      return null;
    }
    if (this.matchesSendControl(selector)) return this;
    return this.card && this.card !== this ? this.card.closest(selector) : null;
  }
  matchesSendControl(selector) {
    if (selector === 'button') return this.tagName === 'BUTTON';
    if (selector === '[role="button"]') return this.getAttribute('role') === 'button';
    if (selector === '[type="submit"]') return this.getAttribute('type') === 'submit';
    if (selector.includes('button') && selector.includes('submit')) {
      return this.tagName === 'BUTTON'
        || this.getAttribute('role') === 'button'
        || this.getAttribute('type') === 'submit';
    }
    return null;
  }
  querySelector(selector) {
    if (selector === '[contenteditable]:not([contenteditable="false"])') return this.editor;
    return null;
  }
  querySelectorAll(selector) {
    if (selector.includes('button') && selector.includes('submit')) return this.controls;
    return [];
  }
  getBoundingClientRect() {
    return { left: 100, right: 700, top: 500, bottom: 600, width: 600, height: 100 };
  }
  focus() {}
}

function makeDom() {
  const document = {
    body: new StubElement('body'),
    head: new StubElement('head'),
    listeners: new Map(),
    createElement: tagName => new StubElement(tagName),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(type, handler) {
      const list = this.listeners.get(type) ?? [];
      list.push(handler);
      this.listeners.set(type, list);
    },
    removeEventListener(type, handler) {
      const list = this.listeners.get(type) ?? [];
      this.listeners.set(type, list.filter(item => item !== handler));
    },
  };
  const window = {
    localStorage: {
      store: new Map(),
      getItem(key) {
        return this.store.has(key) ? this.store.get(key) : null;
      },
      setItem(key, value) {
        this.store.set(key, value);
      },
    },
    addEventListener() {},
    removeEventListener() {},
    innerWidth: 1440,
    innerHeight: 900,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
  };
  return { document, window };
}

/* ---------------------------- React 桩 ---------------------------- */

function makeReact(document) {
  const state = [];
  let cursor = 0;
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useRef: initial => {
      const index = cursor++;
      state[index] ??= { current: initial };
      return state[index];
    },
    useState: initial => {
      const index = cursor++;
      state[index] ??= [initial, () => {}];
      return state[index];
    },
    useEffect: () => {
      cursor++;
    },
    useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
    __render() {
      cursor = 0;
    },
  };
  const reactDom = { createPortal: node => node };
  return { React, reactDom, document };
}

/* ----------------------------- 加载器 ----------------------------- */

async function loadPlugin() {
  const { document, window } = makeDom();
  const { React, reactDom } = makeReact(document);
  let registered = null;
  let slot = null;
  let locale = null;
  window.__ModuleLoader__ = {
    load(entry) {
      registered = entry;
    },
  };

  const source = await readFile(join(root, 'client.js'), 'utf8');
  const factory = new Function('window', 'document', 'Element', 'Node', 'NodeFilter', 'HTMLButtonElement', source);
  factory(window, document, StubElement, StubNode, { SHOW_TEXT: 4 }, StubElement);
  assert.ok(registered, 'client.js 没有调用 __ModuleLoader__.load');

  const require = name => {
    if (name === 'react') return React;
    if (name === 'react-dom') return reactDom;
    throw new Error(`unexpected require: ${name}`);
  };

  const module = registered.factory(require);
  assert.equal(typeof module.apply, 'function', '模块没有导出 apply');
  assert.deepEqual(module.inject, ['slots', 'locale']);
  const ctx = {
    effect: fn => fn(),
    locale: {
      register(name, dictionaries) {
        locale = { name, dictionaries };
        return () => {};
      },
    },
    slots: {
      inject(name, callback) {
        return callback();
      },
      register(options, component) {
        slot = { ...options, component };
        return () => {};
      },
    },
  };
  module.apply(ctx);
  return { document, window, module, slot, locale, React };
}

/* ------------------------------ 用例 ------------------------------ */

function mountComposer(document, text) {
  const card = new StubElement('div');
  const editor = new StubElement('div');
  editor.editor = editor;
  editor.card = card;
  editor.textContent = text;
  card.card = card;
  card.editor = editor;
  document.querySelector = selector => (selector === '[data-composer-card]' ? card : null);
  return { card, editor };
}

function keydown(document, editor, key = 'Enter') {
  const event = {
    key,
    target: editor,
    isComposing: false,
    keyCode: 13,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    prevented: false,
    stopped: false,
    preventDefault() {
      this.prevented = true;
    },
    stopImmediatePropagation() {
      this.stopped = true;
    },
  };
  for (const handler of document.listeners.get('keydown') ?? []) handler(event);
  return event;
}

function click(document, target) {
  const event = {
    target,
    prevented: false,
    stopped: false,
    preventDefault() {
      this.prevented = true;
    },
    stopImmediatePropagation() {
      this.stopped = true;
    },
  };
  for (const handler of document.listeners.get('click') ?? []) handler(event);
  return event;
}

function sendControl(card, { tag = 'button', role = null, label = '发送消息' } = {}) {
  const control = new StubElement(tag);
  control.card = card;
  if (role) control.setAttribute('role', role);
  control.setAttribute('aria-label', label);
  card.controls = [control];
  return control;
}

test('client.js 能加载、能渲染、样式注入一次', async () => {
  const { document, slot, locale, React } = await loadPlugin();
  assert.equal(document.head.children.length, 1, '样式没有注入');
  assert.equal(document.body.children.length, 0, 'UI 不应该再直接挂到 body');
  assert.equal(slot.name, 'conversation.input.right');
  assert.equal(slot.id, 'proof-check');
  assert.equal(slot.locale, 'proofCheck');
  assert.ok(locale.dictionaries.zh['trigger.label']);

  const t = (key, values = {}) =>
    String(locale.dictionaries.zh[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? `{${name}}`));
  React.__render();
  const tree = slot.component({ t });
  assert.equal(tree.type, 'div');
});

test('确定错误会被拦下', async () => {
  const { document } = await loadPlugin();
  const { editor } = mountComposer(document, '在接再厉');
  const event = keydown(document, editor);
  assert.equal(event.prevented, true);
  assert.equal(event.stopped, true);
});

test('两字词只提示，Enter 照常放行', async () => {
  const { document } = await loadPlugin();
  const { editor } = mountComposer(document, '我己经做完了');
  const event = keydown(document, editor);
  assert.equal(event.prevented, false);
});

test('英文错拼只提示，Enter 照常放行', async () => {
  const { document } = await loadPlugin();
  const { editor } = mountComposer(document, 'I recieve teh email.');
  const event = keydown(document, editor);
  assert.equal(event.prevented, false);
});

test('Shift+Enter 换行不拦', async () => {
  const { document } = await loadPlugin();
  const { editor } = mountComposer(document, '在接再厉');
  const event = keydown(document, editor);
  event.shiftKey = true;
  const shifted = { ...event, prevented: false, stopped: false };
  for (const handler of document.listeners.get('keydown') ?? []) handler(shifted);
  assert.equal(shifted.prevented, false);
});

test('非 Enter 键不触发校验', async () => {
  const { document } = await loadPlugin();
  const { editor } = mountComposer(document, '在接再厉');
  const event = keydown(document, editor, 'a');
  assert.equal(event.prevented, false);
});

test('role=button 的发送键也会被拦', async () => {
  const { document } = await loadPlugin();
  const { card } = mountComposer(document, '在接再厉');
  const control = sendControl(card, { tag: 'div', role: 'button' });
  const event = click(document, control);
  assert.equal(event.prevented, true);
  assert.equal(event.stopped, true);
});

test('卡片内按钮上的 Enter 不触发发送闸门', async () => {
  const { document } = await loadPlugin();
  const { card } = mountComposer(document, '在接再厉');
  const control = sendControl(card, { label: '更多操作' });
  const event = keydown(document, control);
  assert.equal(event.prevented, false);
});

test('非发送按钮的点击不触发发送闸门', async () => {
  const { document } = await loadPlugin();
  const { card } = mountComposer(document, '在接再厉');
  const control = sendControl(card, { label: '设置' });
  const event = click(document, control);
  assert.equal(event.prevented, false);
});

test('插槽里的校对按钮不会被误判成发送键', async () => {
  const { document } = await loadPlugin();
  const { card } = mountComposer(document, '在接再厉');
  const trigger = new StubElement('button');
  trigger.card = card;
  trigger.ownUi = true;
  trigger.setAttribute('title', '发送前校对');
  const control = sendControl(card, { label: '发送消息' });
  card.controls = [trigger, control];

  const triggerClick = click(document, trigger);
  assert.equal(triggerClick.prevented, false, '校对按钮自己的点击不应该被拦截');
  const sendClick = click(document, control);
  assert.equal(sendClick.prevented, true, '真正的发送按钮仍然应该被拦截');
  assert.equal(sendClick.stopped, true);
});
