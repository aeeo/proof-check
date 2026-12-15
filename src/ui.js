/* ------------------------------------------------------------------ *
 * 客户端半区：一个插在 DSH 工具条里的 UI + document 级事件闸门。
 *
 * 这个文件是「函数体片段」，会被 build.mjs 拼进 client.js 里的
 * window.__ModuleLoader__.load({ factory(require) { ... } }) 内，
 * 所以不能有顶层 import / export。
 * ------------------------------------------------------------------ */

const SETTINGS_KEY = 'dsh-proof-check.settings.v2';
const LEGACY_SETTINGS_KEYS = [
  'dsh-proof-check.settings.v1',
  'dsh-typo-guard.settings.v2',
  'dsh-typo-guard.settings.v1',
];
const CARD_SELECTOR = '[data-composer-card]';
const EDITOR_SELECTOR = '[contenteditable]:not([contenteditable="false"])';
const BLOCKED_ATTR = 'data-proof-check-blocked';
const STYLE_ATTR = 'data-plugin="dsh-proof-check"';
const HL_BLOCK = 'dsh-proof-check-block';
const HL_HINT = 'dsh-proof-check-hint';
const SEND_CONTROL_SELECTOR = 'button, [role="button"], [type="submit"]';

const h = React.createElement;

const NS = 'proofCheck';
const zh = {
  'trigger.off': '校对已关',
  'trigger.label': '校对',
  'trigger.blocked': '{count} 处错字',
  'trigger.hints.one': '{count} 条建议',
  'trigger.hints.many': '{count} 条建议',
  'trigger.title.on': '校对 · 点击查看建议与设置',
  'trigger.title.off': '校对已关闭',
  'panel.title': '校对',
  'panel.offTitle': '校对已关',
  'panel.offBody': '输入时不再检查，也不会拦截发送。',
  'panel.empty': '没有发现需要修正的问题。',
  'panel.suggestions': '建议',
  'panel.blockedTitle': '发现 {count} 处错字',
  'panel.aria': '校对',
  'panel.disclosureBlocked': '{count} 条建议，不影响发送',
  'panel.disclosure': '{count} 条建议',
  'panel.collapseHints': '收起建议',
  'panel.sendAnyway': '仍要发送',
  'panel.sendAnyway.title': '只放行这一次；改字后会重新校验',
  'note.enter': '已放行：直接按 Enter 发送这一条（改动文字后会重新校验）。',
  'issue.locate': '点击在输入框里定位',
  'issue.falsePositive': '误报',
  'issue.falsePositive.title': '这是误报，以后不再提示',
  'head.back': '返回',
  'head.settings': '设置',
  'head.enable': '开启校对',
  'head.disable': '关闭校对',
  'settings.title': '校对设置',
  'settings.strict': '严格模式',
  'settings.strict.sub': '两字词也拦截，误报会更多',
  'settings.showHints': '在输入框标出建议',
  'settings.showHints.sub': '关闭时，建议只出现在面板里',
  'settings.ignored': '忽略的词',
  'settings.ignoredCount': '{count} 个',
  'settings.restoreAll': '全部恢复',
  'settings.advanced': '高级',
  'settings.tolerance': '容错率',
  'settings.rate': '当前 {rate}%',
  'settings.help': '0% 表示一处需修正就不让发送；填 100 就只提示、不拦截。',
  'diag.input.ok': '输入框 已识别',
  'diag.input.missing': '输入框 没找到',
  'diag.paint.ok': '画线 可用',
  'diag.paint.unsupported': '画线 不支持',
  'diag.send.ok': '发送键 已识别',
  'diag.send.okLabel': '发送键 已识别（{label}）',
  'diag.send.missing': '发送键 没认出',
};
const en = {
  'trigger.off': 'Proof Check off',
  'trigger.label': 'Proof Check',
  'trigger.blocked': '{count} to fix',
  'trigger.hints.one': '{count} hint',
  'trigger.hints.many': '{count} hints',
  'trigger.title.on': 'Proof Check · click for suggestions and settings',
  'trigger.title.off': 'Proof Check is off',
  'panel.title': 'Proof Check',
  'panel.offTitle': 'Proof Check is off',
  'panel.offBody': 'Typing is no longer checked, and sending is not blocked.',
  'panel.empty': 'Nothing to fix.',
  'panel.suggestions': 'Suggestions',
  'panel.blockedTitle': 'Fix {count} before sending',
  'panel.aria': 'Proof Check',
  'panel.disclosureBlocked': 'Hints ({count}) · not blocking',
  'panel.disclosure': 'Hints ({count})',
  'panel.collapseHints': 'Hide hints',
  'panel.sendAnyway': 'Send anyway',
  'panel.sendAnyway.title': 'Allow this send only; edits are checked again.',
  'note.enter': 'Allowed once: press Enter to send this message (editing the text will check it again).',
  'issue.locate': 'Click to locate in the input',
  'issue.falsePositive': 'False positive',
  'issue.falsePositive.title': 'Not a typo; never suggest this again',
  'head.back': 'Back',
  'head.settings': 'Settings',
  'head.enable': 'Turn on Proof Check',
  'head.disable': 'Turn off Proof Check',
  'settings.title': 'Proof Check settings',
  'settings.strict': 'Strict mode',
  'settings.strict.sub': 'Blocks two-character words too; more false positives',
  'settings.showHints': 'Mark hints in the input',
  'settings.showHints.sub': 'When off, suggestions appear only in the panel',
  'settings.ignored': 'Ignored words',
  'settings.ignoredCount': '{count} saved',
  'settings.restoreAll': 'Restore all',
  'settings.advanced': 'Advanced',
  'settings.tolerance': 'Tolerance',
  'settings.rate': 'Now {rate}%',
  'settings.help': '0% blocks the first required fix; 100% only warns and never blocks.',
  'diag.input.ok': 'Editor detected',
  'diag.input.missing': 'Editor not found',
  'diag.paint.ok': 'Highlights available',
  'diag.paint.unsupported': 'Highlights unavailable',
  'diag.send.ok': 'Send button detected',
  'diag.send.okLabel': 'Send button detected ({label})',
  'diag.send.missing': 'Send button not found',
};

function fillTemplate(template, params) {
  return String(template).replace(/\{(\w+)\}/g, (match, name) =>
    params && Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match,
  );
}

function fallbackT(key, params) {
  return fillTemplate(zh[key] ?? key, params);
}

const EMPTY_ANALYSIS = Object.freeze({
  issues: [],
  issueCount: 0,
  blockingCount: 0,
  hintCount: 0,
  effectiveChars: 0,
  rate: 0,
  rateRaw: 0,
  tolerance: 0,
  blocked: false,
  textLength: 0,
});

const EMPTY_DRAFT = Object.freeze({
  text: '',
  analysis: EMPTY_ANALYSIS,
  analyzing: false,
  blocked: false,
  blockedAt: 0,
  note: '',
});

/* ----------------------------- 设置 ----------------------------- */

function createStore(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => value,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

/** @param {unknown} raw */
function readSettings(raw) {
  const parsed = JSON.parse(raw);
  const ignored = Array.isArray(parsed?.ignored)
    ? parsed.ignored.filter(value => typeof value === 'string')
    : [];
  return {
    enabled: parsed?.enabled !== false,
    strict: parsed?.strict === true,
    showHints: parsed?.showHints !== false,
    tolerance: clampTolerance(parsed?.tolerance),
    ignored: [...new Set(ignored)],
    revision: 0,
  };
}

function loadSettings() {
  for (const key of [SETTINGS_KEY, ...LEGACY_SETTINGS_KEYS]) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      return readSettings(raw);
    } catch (_error) {
      // 存储不可用时按默认值继续，绝不阻塞输入。
    }
  }
  return { enabled: true, strict: false, showHints: true, tolerance: 0, ignored: [], revision: 0 };
}

/** @param {{ enabled: boolean, strict: boolean, showHints: boolean, tolerance: number, ignored: string[] }} value */
function persistSettings(value) {
  try {
    window.localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        enabled: value.enabled,
        strict: value.strict,
        showHints: value.showHints,
        tolerance: value.tolerance,
        ignored: value.ignored,
      }),
    );
  } catch (_error) {
    // 忽略：本地存储被禁用时不影响校验。
  }
}

const settings = createStore(loadSettings());
const draft = createStore(EMPTY_DRAFT);

let active = { editor: null, card: null, text: '', analysis: EMPTY_ANALYSIS, revision: -1 };
let debounceTimer = 0;
let dismissPanel = null;
const bypass = createBypass();
const composing = new WeakMap();

/* --------------------------- DOM 小工具 --------------------------- */

/** @param {EventTarget | null} target */
function elementOf(target) {
  if (target instanceof Element) return target;
  return target instanceof Node ? target.parentElement : null;
}

/** @param {EventTarget | null} node */
function cardOf(node) {
  const element = elementOf(node);
  return element ? element.closest(CARD_SELECTOR) : null;
}

/** @param {Element | null} card */
function editorOf(card) {
  return card ? card.querySelector(EDITOR_SELECTOR) : null;
}

/** @param {Element | null} editor */
function readText(editor) {
  return editor ? editor.textContent ?? '' : '';
}

/** 正在输入法组合中：此时既不该检测，也不该拦。 */
function isComposing(editor) {
  return composing.get(editor) === true;
}

/* ----------------------------- 刷新 ----------------------------- */

/**
 * 重新读取草稿并校验。force=false 时命中缓存直接返回。
 * @param {Element | null} editor
 * @param {boolean} force
 */
function refresh(editor, force) {
  if (!editor) return EMPTY_ANALYSIS;
  const current = settings.getSnapshot();
  const text = readText(editor);

  if (!force && active.editor === editor && active.text === text && active.revision === current.revision) {
    return active.analysis;
  }

  let analysis = EMPTY_ANALYSIS;
  if (current.enabled && !text.trimStart().startsWith('/')) {
    try {
      analysis = analyzeText(text, {
        tolerance: current.tolerance,
        ignored: current.ignored,
        strict: current.strict,
      });
    } catch (_error) {
      analysis = EMPTY_ANALYSIS;
    }
  }

  const card = cardOf(editor);
  active = { editor, card, text, analysis, revision: current.revision };
  if (!analysis.blocked && card) card.removeAttribute(BLOCKED_ATTR);
  paint(editor, analysis);
  draft.set({
    ...draft.getSnapshot(),
    text,
    analysis,
    analyzing: false,
    blocked: analysis.blocked ? draft.getSnapshot().blocked : false,
    blockedAt: analysis.blocked ? draft.getSnapshot().blockedAt : 0,
    note: '',
  });
  return analysis;
}

/** @param {Element} editor */
function scheduleRefresh(editor) {
  clearTimeout(debounceTimer);
  draft.set({ ...draft.getSnapshot(), analyzing: true });
  debounceTimer = window.setTimeout(() => {
    try {
      refresh(editor, true);
    } catch (_error) {
      /* 校验失败不影响输入 */
    }
  }, 240);
}

/* ----------------------------- 画线 ----------------------------- */

function textNodes(root) {
  const nodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (;;) {
    const node = walker.nextNode();
    if (!node) break;
    const parent = node.parentElement;
    if (parent && /^(SCRIPT|STYLE)$/u.test(parent.tagName)) continue;
    if ((node.nodeValue ?? '').length === 0) continue;
    nodes.push(node);
  }
  return nodes;
}

/** @param {Element} root @param {number} start @param {number} end */
function rangeFor(root, start, end) {
  const nodes = textNodes(root);
  let offset = 0;
  let startNode = null;
  let startOffset = 0;
  let endNode = null;
  let endOffset = 0;
  for (const node of nodes) {
    const length = node.nodeValue?.length ?? 0;
    if (!startNode && start >= offset && start < offset + length) {
      startNode = node;
      startOffset = start - offset;
    }
    if (!endNode && end > offset && end <= offset + length) {
      endNode = node;
      endOffset = end - offset;
    }
    if (startNode && endNode) break;
    offset += length;
  }
  if (!startNode || !endNode) return null;
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  return range;
}

/** @param {Element} editor @param {{ issues: { start: number, end: number, level: string }[] }} analysis */
function paint(editor, analysis) {
  const css = window.CSS;
  if (!css?.highlights || typeof window.Highlight !== 'function') return;
  css.highlights.delete(HL_BLOCK);
  css.highlights.delete(HL_HINT);
  if (!analysis.issues.length) return;
  const groups = { block: [], hint: [] };
  const showHints = settings.getSnapshot().showHints;
  for (const issue of analysis.issues) {
    if (issue.level === 'hint' && !showHints) continue;
    try {
      const range = rangeFor(editor, issue.start, issue.end);
      if (range) groups[issue.level].push(range);
    } catch (_error) {
      // 单个 Range 失败不值得打断输入。
    }
  }
  if (groups.block.length) css.highlights.set(HL_BLOCK, new window.Highlight(...groups.block));
  if (groups.hint.length) css.highlights.set(HL_HINT, new window.Highlight(...groups.hint));
}

/** @param {Element | null} editor @param {{ start: number, end: number }} issue */
function selectIssue(editor, issue) {
  if (!editor) return;
  try {
    const range = rangeFor(editor, issue.start, issue.end);
    if (!range) return;
    const selection = window.getSelection();
    if (!selection) return;
    selection.removeAllRanges();
    selection.addRange(range);
    editor.focus({ preventScroll: true });
    const rect = range.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      range.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  } catch (_error) {
    // 面板保持可用即可。
  }
}

/* ----------------------------- 闸门 ----------------------------- */

function findSendControl(card) {
  if (!card) return null;
  const controls = Array.from(card.querySelectorAll(SEND_CONTROL_SELECTOR))
    .filter(control => !control.closest('[data-proof-check-ui]'));
  const labelOf = control =>
    `${control.getAttribute?.('aria-label') ?? ''} ${control.title ?? ''} ${control.textContent ?? ''}`;
  const disabled = control => Boolean(control.disabled || control.getAttribute?.('aria-disabled') === 'true');
  return (
    controls.find(control => {
      if (disabled(control)) return false;
      const label = labelOf(control);
      return /发送|send/i.test(label) && !/停止|stop|取消|cancel|中止|abort/i.test(label);
    }) ??
    controls.find(control => !disabled(control) && (control.type === 'submit' || control.getAttribute?.('type') === 'submit')) ??
    null
  );
}

/** 真实用户点按钮会发这么一串事件；只 .click() 的话，监听 pointerdown 的 UI 收不到。 */
function pressControl(control) {
  const base = { bubbles: true, cancelable: true, composed: true, view: window, button: 0 };
  const down = { ...base, buttons: 1 };
  const up = { ...base, buttons: 0 };
  try {
    control.dispatchEvent(new PointerEvent('pointerdown', down));
    control.dispatchEvent(new MouseEvent('mousedown', down));
    control.dispatchEvent(new PointerEvent('pointerup', up));
    control.dispatchEvent(new MouseEvent('mouseup', up));
    control.dispatchEvent(new MouseEvent('click', up));
  } catch (_error) {
    try {
      control.click();
    } catch (_ignored) {
      /* 认不出控件时下面还有 Enter 兜底 */
    }
  }
}

/** @param {Element | null} card @param {object} analysis */
function markBlocked(card, analysis) {
  if (card) card.setAttribute(BLOCKED_ATTR, '');
  draft.set({ ...draft.getSnapshot(), analysis, blocked: true, blockedAt: Date.now(), note: '' });
}

function clearBlocked() {
  document.querySelectorAll(`[${BLOCKED_ATTR}]`).forEach(card => card.removeAttribute(BLOCKED_ATTR));
  const state = draft.getSnapshot();
  if (state.blocked) draft.set({ ...state, blocked: false, blockedAt: 0 });
}

/**
 * 发送动作的统一判定。返回 true 表示放行。
 * @param {Element | null} card
 * @param {Element | null} editor
 */
function allowSend(card, editor) {
  if (!editor) return true;
  if (!settings.getSnapshot().enabled) {
    bypass.clear();
    return true;
  }
  const analysis = refresh(editor, true);
  if (!analysis.blocked) {
    bypass.clear();
    clearBlocked();
    return true;
  }
  if (bypass.matches(editor, readText(editor))) {
    clearBlocked();
    return true;
  }
  bypass.clear();
  markBlocked(card, analysis);
  return false;
}

function onKeyDown(event) {
  if (event.key !== 'Enter') return;
  if (event.shiftKey || event.altKey) return;
  if (event.isComposing || event.keyCode === 229) return;
  const targetEditor = elementOf(event.target)?.closest(EDITOR_SELECTOR);
  if (!targetEditor) return;
  const card = cardOf(targetEditor);
  const editor = editorOf(card);
  if (!editor || editor !== targetEditor || isComposing(editor)) return;
  if (allowSend(card, editor)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

function onClick(event) {
  const control = elementOf(event.target)?.closest(SEND_CONTROL_SELECTOR);
  if (!control || control.disabled) return;
  const card = cardOf(control);
  if (!card) return;
  if (findSendControl(card) !== control) return;
  const editor = editorOf(card);
  if (!editor) return;
  if (allowSend(card, editor)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

function onInput(event) {
  const editor = elementOf(event.target)?.closest('[contenteditable]');
  if (!editor) return;
  bypass.clear();
  clearBlocked();
  dismissPanel?.();
  if (isComposing(editor)) return;
  scheduleRefresh(editor);
}

function onFocusIn(event) {
  const editor = elementOf(event.target)?.closest('[contenteditable]');
  if (!editor) return;
  try {
    refresh(editor, false);
  } catch (_error) {
    /* 忽略 */
  }
}

function onCompositionStart(event) {
  const editor = elementOf(event.target)?.closest('[contenteditable]');
  if (editor) composing.set(editor, true);
}

function onCompositionEnd(event) {
  const editor = elementOf(event.target)?.closest('[contenteditable]');
  if (!editor) return;
  composing.set(editor, false);
  scheduleRefresh(editor);
}

/* ------------------------------ 样式 ------------------------------ */

const STYLE = `
  ::highlight(${HL_BLOCK}) {
    text-decoration-line: underline;
    text-decoration-style: wavy;
    text-decoration-color: var(--dsw-alias-state-warn-primary, #f59e0b);
    text-decoration-thickness: 1.5px;
    text-underline-offset: 4px;
  }
  ::highlight(${HL_HINT}) {
    text-decoration-line: underline;
    text-decoration-style: dotted;
    text-decoration-color: var(--dsw-alias-state-warn-primary, #f59e0b);
    text-decoration-thickness: 1.2px;
    text-underline-offset: 4px;
  }
  [${BLOCKED_ATTR}] {
    outline: 2px solid var(--dsw-alias-state-warn-primary, #f59e0b);
    outline-offset: -3px;
    border-radius: var(--dsw-radius-md, 12px);
  }
  .proof-check-bar {
    display: inline-flex;
    align-items: center;
    flex: none;
  }
  .proof-check-trigger {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 28px;
    padding: 0 7px;
    border: 0;
    border-radius: var(--dsw-radius-sm, 8px);
    background: transparent;
    color: var(--dsw-alias-label-secondary, #61666b);
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    line-height: 20px;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .proof-check-trigger:hover,
  .proof-check-trigger[aria-expanded="true"] {
    background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
    color: var(--dsw-alias-label-primary, #0f1115);
  }
  .proof-check-trigger[data-tone="block"],
  .proof-check-trigger[data-tone="hint"] {
    color: var(--dsw-alias-link, #4176e6);
  }
  .proof-check-trigger[data-tone="off"] {
    color: var(--dsw-alias-label-caption, #adb2b8);
  }
  .proof-check-trigger:focus-visible {
    outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4176e6));
    outline-offset: 1px;
  }
  .proof-check-trigger-icon {
    display: block;
    flex: none;
    width: 14px;
    height: 14px;
    color: var(--dsw-alias-link, #4176e6);
  }
  .proof-check-trigger[data-tone="off"] .proof-check-trigger-icon {
    color: currentColor;
  }
  .proof-check-panel {
    position: fixed;
    box-sizing: border-box;
    z-index: 1100;
    width: min(352px, calc(100vw - 16px));
    max-height: min(64vh, 560px);
    overflow: auto;
    overscroll-behavior: contain;
    padding: 4px;
    border: 0;
    border-radius: var(--dsw-radius-lg, 16px);
    background-color: var(--dsw-alias-bg-layer-2, #ffffff);
    background-color: var(--dsw-menu-surface-fill, var(--dsw-alias-bg-layer-2, #ffffff));
    -webkit-backdrop-filter: var(--dsw-menu-backdrop-filter, blur(20px));
    backdrop-filter: var(--dsw-menu-backdrop-filter, blur(20px));
    color: var(--dsw-alias-label-primary, #0f1115);
    font-family: var(--dsh-font-family-text, inherit);
    font-size: 13px;
    line-height: 20px;
    text-align: left;
    --dsw-elevation-stroke-color: var(--dsw-alias-border-l1, rgba(0, 0, 0, 0.06));
    box-shadow: var(--dsw-elevation-prominent, 0 3px 8px rgba(0, 0, 0, 0.06), 0 0 20px rgba(0, 0, 0, 0.06));
    transform-origin: bottom right;
    animation: proof-check-pop 0.14s ease-out;
  }
  .proof-check-panel *,
  .proof-check-panel *::before,
  .proof-check-panel *::after {
    box-sizing: border-box;
  }
  @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
    .proof-check-panel { background: var(--dsw-alias-bg-layer-2, #ffffff); }
  }
  @keyframes proof-check-pop {
    from { opacity: 0; transform: translateY(4px) scale(0.98); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }
  .proof-check-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 36px;
    padding: 2px 4px 2px 8px;
  }
  .proof-check-title-wrap {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
  }
  .proof-check-title {
    overflow: hidden;
    color: var(--dsw-alias-label-primary, #0f1115);
    font-size: 13px;
    font-weight: 600;
    line-height: 20px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .proof-check-tools {
    display: flex;
    flex: none;
    align-items: center;
    gap: 2px;
  }
  .proof-check-icon-btn {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--dsw-radius-sm, 8px);
    background: transparent;
    color: var(--dsw-alias-label-secondary, #61666b);
    cursor: pointer;
  }
  .proof-check-icon-btn:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
    color: var(--dsw-alias-label-primary, #0f1115);
  }
  .proof-check-icon-btn:focus-visible {
    outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4176e6));
    outline-offset: -2px;
  }
  .proof-check-icon-btn svg {
    display: block;
    width: 16px;
    height: 16px;
  }
  .proof-check-top-switch {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 28px;
    border-radius: var(--dsw-radius-sm, 8px);
    cursor: pointer;
  }
  .proof-check-top-switch:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
  }
  .proof-check-switch-row input,
  .proof-check-top-switch input {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: 0;
    opacity: 0;
    pointer-events: none;
  }
  .proof-check-switch {
    position: relative;
    display: block;
    flex: none;
    width: 36px;
    height: 20px;
    border-radius: 999px;
    background: var(--dsw-alias-border-l3, rgba(0, 0, 0, 0.12));
    transition: background-color 0.12s ease;
  }
  .proof-check-switch::after {
    content: "";
    position: absolute;
    top: 2px;
    left: 2px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--dsw-alias-switch-thumb, #ffffff);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
    transition: transform 0.12s ease, background-color 0.12s ease;
  }
  .proof-check-switch-row input:checked + .proof-check-switch,
  .proof-check-top-switch input:checked + .proof-check-switch {
    background: var(--dsw-alias-button-info-fill, #4176e6);
  }
  .proof-check-switch-row input:checked + .proof-check-switch::after,
  .proof-check-top-switch input:checked + .proof-check-switch::after {
    transform: translateX(16px);
    background: var(--dsw-alias-label-primary-foreground, #ffffff);
  }
  .proof-check-switch-row input:focus-visible + .proof-check-switch,
  .proof-check-top-switch input:focus-visible + .proof-check-switch {
    outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4176e6));
    outline-offset: 2px;
  }
  .proof-check-issue-list {
    display: flex;
    flex-direction: column;
  }
  .proof-check-hint-list {
    margin-top: 1px;
  }
  .proof-check-issue-row {
    display: flex;
    align-items: center;
    gap: 2px;
    padding-right: 2px;
    border-radius: var(--dsw-radius-md, 12px);
  }
  .proof-check-issue-row:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
  }
  .proof-check-issue-main {
    box-sizing: border-box;
    display: flex;
    flex: 1;
    align-items: baseline;
    gap: 7px;
    min-width: 0;
    min-height: 34px;
    padding: 6px 4px 6px 8px;
    border: 0;
    border-radius: var(--dsw-radius-md, 12px);
    background: transparent;
    color: var(--dsw-alias-label-primary, #0f1115);
    font: inherit;
    font-size: 13px;
    line-height: 20px;
    text-align: left;
    cursor: pointer;
  }
  .proof-check-issue-main:focus-visible {
    outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4176e6));
    outline-offset: -2px;
  }
  .proof-check-issue-wrong {
    flex: none;
    font-weight: 600;
    text-decoration-line: underline;
    text-decoration-style: wavy;
    text-decoration-color: var(--dsw-alias-state-warn-primary, #f59e0b);
    text-decoration-thickness: 1.3px;
    text-underline-offset: 4px;
  }
  .proof-check-issue-wrong.hint {
    color: var(--dsw-alias-label-secondary, #61666b);
    font-weight: 500;
    text-decoration-style: dotted;
    text-decoration-thickness: 1.2px;
  }
  .proof-check-issue-arrow {
    flex: none;
    color: var(--dsw-alias-label-caption, #adb2b8);
  }
  .proof-check-issue-right {
    overflow: hidden;
    color: var(--dsw-alias-state-success-primary, #22c55e);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .proof-check-fp-btn {
    box-sizing: border-box;
    flex: none;
    padding: 4px 6px;
    border: 0;
    border-radius: var(--dsw-radius-sm, 8px);
    background: transparent;
    color: var(--dsw-alias-label-caption, #adb2b8);
    font: inherit;
    font-size: 11px;
    line-height: 16px;
    cursor: pointer;
    opacity: 0;
  }
  .proof-check-issue-row:hover .proof-check-fp-btn,
  .proof-check-fp-btn:focus-visible {
    opacity: 1;
  }
  .proof-check-fp-btn:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
    color: var(--dsw-alias-label-primary, #0f1115);
  }
  .proof-check-fp-btn:focus-visible {
    outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4176e6));
    outline-offset: -2px;
  }
  @media (hover: none) {
    .proof-check-fp-btn { opacity: 1; }
  }
  .proof-check-section-label {
    padding: 8px 8px 4px;
    color: var(--dsw-alias-label-caption, #adb2b8);
    font-size: 12px;
    line-height: 18px;
  }
  .proof-check-disclosure {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    min-height: 34px;
    margin-top: 2px;
    padding: 6px 8px;
    border: 0;
    border-radius: var(--dsw-radius-md, 12px);
    background: transparent;
    color: var(--dsw-alias-label-secondary, #61666b);
    font: inherit;
    font-size: 12px;
    line-height: 18px;
    text-align: left;
    cursor: pointer;
  }
  .proof-check-disclosure:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
    color: var(--dsw-alias-label-primary, #0f1115);
  }
  .proof-check-disclosure:focus-visible {
    outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4176e6));
    outline-offset: -2px;
  }
  .proof-check-disclosure-mark {
    flex: none;
    color: var(--dsw-alias-label-caption, #adb2b8);
  }
  .proof-check-pop-foot {
    display: flex;
    justify-content: flex-end;
    margin-top: 4px;
    padding-top: 4px;
    border-top: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  }
  .proof-check-btn-ghost {
    box-sizing: border-box;
    height: 32px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--dsw-radius-sm, 8px);
    background: transparent;
    color: var(--dsw-alias-label-secondary, #61666b);
    font: inherit;
    font-size: 13px;
    line-height: 20px;
    cursor: pointer;
  }
  .proof-check-btn-ghost:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
    color: var(--dsw-alias-label-primary, #0f1115);
  }
  .proof-check-btn-ghost:focus-visible {
    outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4176e6));
    outline-offset: -2px;
  }
  .proof-check-empty {
    padding: 10px 8px;
    color: var(--dsw-alias-label-secondary, #61666b);
    font-size: 13px;
    line-height: 20px;
  }
  .proof-check-link-btn {
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--dsw-alias-link, #4176e6);
    font: inherit;
    font-size: 12px;
    line-height: 18px;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .proof-check-link-btn:hover {
    color: var(--dsw-alias-button-info-hover, #7aaaff);
  }
  .proof-check-link-btn:focus-visible {
    outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4176e6));
    outline-offset: 2px;
  }
  .proof-check-settings {
    display: flex;
    flex-direction: column;
  }
  .proof-check-switch-row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 40px;
    padding: 8px;
    border-radius: var(--dsw-radius-md, 12px);
    cursor: pointer;
  }
  .proof-check-switch-row:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
  }
  .proof-check-switch-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .proof-check-switch-title {
    color: var(--dsw-alias-label-primary, #0f1115);
    font-size: 13px;
    line-height: 20px;
  }
  .proof-check-switch-sub {
    color: var(--dsw-alias-label-caption, #adb2b8);
    font-size: 12px;
    line-height: 18px;
  }
  .proof-check-row-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 4px;
    padding: 10px 8px 4px;
    border-top: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
    color: var(--dsw-alias-label-secondary, #61666b);
    font-size: 12px;
    line-height: 18px;
  }
  .proof-check-row-right {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--dsw-alias-label-caption, #adb2b8);
  }
  .proof-check-advanced {
    margin-top: 2px;
    padding-top: 2px;
    border-top: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  }
  .proof-check-advanced > summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 34px;
    padding: 6px 8px;
    border-radius: var(--dsw-radius-md, 12px);
    color: var(--dsw-alias-label-secondary, #61666b);
    font-size: 12px;
    line-height: 18px;
    cursor: pointer;
    list-style: none;
  }
  .proof-check-advanced > summary::-webkit-details-marker {
    display: none;
  }
  .proof-check-advanced > summary::after {
    content: "▸";
    color: var(--dsw-alias-label-caption, #adb2b8);
  }
  .proof-check-advanced[open] > summary::after {
    content: "▴";
  }
  .proof-check-advanced > summary:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
    color: var(--dsw-alias-label-primary, #0f1115);
  }
  .proof-check-advanced > summary:focus-visible {
    outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4176e6));
    outline-offset: -2px;
  }
  .proof-check-adv-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 4px 8px 8px;
  }
  .proof-check-adv-row {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--dsw-alias-label-secondary, #61666b);
    font-size: 12px;
    line-height: 18px;
  }
  .proof-check-adv-row input {
    box-sizing: border-box;
    width: 56px;
    height: 28px;
    padding: 3px 6px;
    border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
    border-radius: var(--dsw-radius-sm, 8px);
    background: var(--dsw-alias-bg-layer-1, #ffffff);
    color: var(--dsw-alias-label-primary, #0f1115);
    font: inherit;
    font-size: 12px;
    text-align: right;
  }
  .proof-check-adv-row input:focus-visible {
    outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4176e6));
    outline-offset: 1px;
  }
  .proof-check-adv-rate {
    margin-left: auto;
    color: var(--dsw-alias-label-caption, #adb2b8);
    white-space: nowrap;
  }
  .proof-check-adv-help {
    color: var(--dsw-alias-label-caption, #adb2b8);
    font-size: 11px;
    line-height: 1.5;
  }
  @media (prefers-reduced-motion: reduce) {
    .proof-check-panel { animation: none; }
    .proof-check-switch,
    .proof-check-switch::after,
    .proof-check-trigger { transition: none; }
  }
`;

function installStyle() {
  const existing = document.querySelector(`style[${STYLE_ATTR}]`);
  if (existing) return existing;
  const style = document.createElement('style');
  style.setAttribute('data-plugin', 'dsh-proof-check');
  style.textContent = STYLE;
  document.head.appendChild(style);
  return style;
}

/* ------------------------------ 面板 ------------------------------ */

const fmt = value => {
  const number = Number.isFinite(value) ? value : 0;
  return Number.isInteger(number) ? String(number) : number.toFixed(1);
};

function useDraft() {
  return useSyncExternalStore(draft.subscribe, draft.getSnapshot, draft.getSnapshot);
}

function useSettings() {
  return useSyncExternalStore(settings.subscribe, settings.getSnapshot, settings.getSnapshot);
}

function updateSettings(patch) {
  const current = settings.getSnapshot();
  bypass.clear();
  const next = {
    ...current,
    ...patch,
    tolerance: clampTolerance(patch.tolerance ?? current.tolerance),
    ignored: patch.ignored ? [...new Set(patch.ignored)] : current.ignored,
    revision: current.revision + 1,
  };
  settings.set(next);
  persistSettings(next);
  if (active.editor) refresh(active.editor, true);
  return next;
}

function Dock(props) {
  const t = typeof props?.t === 'function' ? props.t : fallbackT;
  const rootRef = useRef(null);
  const panelRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState(null);
  const [mode, setMode] = useState('manual');
  const [view, setView] = useState('list');
  const [hintsOpen, setHintsOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const state = useDraft();
  const preference = useSettings();
  const [toleranceText, setToleranceText] = useState(String(preference.tolerance));

  const card = (active.card?.isConnected ? active.card : null) ?? document.querySelector(CARD_SELECTOR);
  const editor = editorOf(card);

  const showPanel = nextMode => {
    const trigger = rootRef.current?.querySelector('.proof-check-trigger');
    if (trigger) setAnchor(trigger.getBoundingClientRect());
    setMode(nextMode);
    setView('list');
    setHintsOpen(false);
    setAdvancedOpen(false);
    setOpen(true);
  };

  useEffect(() => {
    dismissPanel = () => setOpen(false);
    return () => {
      if (dismissPanel) dismissPanel = null;
    };
  }, []);

  // 被拦一次就自动展开列表，让用户马上看到原因和出口。
  useEffect(() => {
    if (state.blockedAt > 0) showPanel('blocked');
  }, [state.blockedAt]);

  useEffect(() => {
    if (!open) return undefined;
    const syncAnchor = () => {
      const trigger = rootRef.current?.querySelector('.proof-check-trigger');
      if (trigger) setAnchor(trigger.getBoundingClientRect());
    };
    const onPointerDown = event => {
      if (panelRef.current?.contains(event.target)) return;
      if (rootRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onEscape = event => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', syncAnchor);
    window.addEventListener('scroll', syncAnchor, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onEscape, true);
    return () => {
      window.removeEventListener('resize', syncAnchor);
      window.removeEventListener('scroll', syncAnchor, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onEscape, true);
    };
  }, [open]);

  useEffect(() => {
    if (editor) refresh(editor, true);
    // 设置变化（容错率、严格模式、显示建议、白名单）后立即重算当前草稿。
  }, [preference.revision]);

  const sendControl = findSendControl(card);
  const sendLabel = sendControl
    ? `${sendControl.getAttribute?.('aria-label') ?? sendControl.title ?? sendControl.textContent ?? ''}`.trim().slice(0, 10)
    : '';
  const diagnostics = [
    editor ? t('diag.input.ok') : t('diag.input.missing'),
    window.CSS?.highlights ? t('diag.paint.ok') : t('diag.paint.unsupported'),
    sendControl
      ? sendLabel
        ? t('diag.send.okLabel', { label: sendLabel })
        : t('diag.send.ok')
      : t('diag.send.missing'),
  ].join(' · ');

  const analysis = state.analysis;
  const blocking = analysis.blockingCount;
  const hints = analysis.hintCount;
  const issues = analysis.issues;
  const hintLabel = hints === 1
    ? t('trigger.hints.one', { count: hints })
    : t('trigger.hints.many', { count: hints });
  const triggerLabel = !preference.enabled
    ? t('trigger.off')
    : state.analyzing
      ? t('trigger.label')
      : blocking > 0
        ? t('trigger.blocked', { count: blocking })
        : hints > 0
          ? hintLabel
          : t('trigger.label');
  const tone = !preference.enabled
    ? 'off'
    : state.analyzing
      ? 'idle'
      : blocking > 0
        ? 'block'
        : hints > 0
          ? 'hint'
          : 'idle';

  const toggle = () => {
    if (open) setOpen(false);
    else showPanel('manual');
  };

  const onToggleEnabled = event => {
    updateSettings({ enabled: event.target.checked });
    if (open) {
      setMode('manual');
      setHintsOpen(false);
    }
  };

  const sendAnyway = () => {
    const reuseCard = active.card?.isConnected ? active.card : cardOf(active.editor);
    const reuseEditor = editorOf(reuseCard);
    if (!reuseEditor) return;
    bypass.arm(reuseEditor, readText(reuseEditor));
    setOpen(false);
    const control = findSendControl(reuseCard);
    if (!control) {
      draft.set({ ...draft.getSnapshot(), note: 'note.enter' });
      return;
    }
    pressControl(control);
    window.setTimeout(() => {
      const left = readText(editorOf(reuseCard)) ?? '';
      if (left.trim().length > 0) {
        draft.set({ ...draft.getSnapshot(), note: 'note.enter' });
      }
    }, 400);
  };

  const ignoreIssue = issue => {
    updateSettings({ ignored: [...settings.getSnapshot().ignored, issue.key] });
    const after = editor ? refresh(editor, true) : EMPTY_ANALYSIS;
    if (mode === 'blocked' && !after.blocked) setOpen(false);
  };

  const svgProps = {
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
  };
  const checkIcon = h(
    'svg',
    { ...svgProps, className: 'proof-check-trigger-icon' },
    h('path', { d: 'M5 12.5l4.1 4.1L19 6.8' }),
  );
  const gearIcon = h(
    'svg',
    svgProps,
    h('circle', { cx: 12, cy: 12, r: 3 }),
    h('path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09A1.65 1.65 0 0 0 15 4.6a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }),
  );
  const backIcon = h('svg', svgProps, h('path', { d: 'M15 18l-6-6 6-6' }));

  const head = (title, settingsView) =>
    h(
      'div',
      { key: 'head', className: 'proof-check-head' },
      h(
        'div',
        { className: 'proof-check-title-wrap' },
        settingsView
          ? h(
              'button',
              {
                type: 'button', className: 'proof-check-icon-btn', 'aria-label': t('head.back'), title: t('head.back'),
                onClick: () => setView('list'),
              },
              backIcon,
            )
          : null,
        h('span', { className: 'proof-check-title' }, title),
      ),
      h(
        'div',
        { className: 'proof-check-tools' },
        settingsView
          ? null
          : h(
              'button',
              {
                type: 'button', className: 'proof-check-icon-btn', 'aria-label': t('head.settings'), title: t('head.settings'),
                onClick: () => {
                  setView('settings');
                  setAdvancedOpen(false);
                },
              },
              gearIcon,
            ),
        h(
          'label',
          { className: 'proof-check-top-switch', title: preference.enabled ? t('head.disable') : t('head.enable') },
          h('input', {
            type: 'checkbox', 'data-setting': 'enabled', 'aria-label': t('head.enable'),
            checked: preference.enabled, onChange: onToggleEnabled,
          }),
          h('span', { className: 'proof-check-switch', 'aria-hidden': 'true' }),
        ),
      ),
    );

  const issueRow = issue =>
    h(
      'div',
      { className: 'proof-check-issue-row', key: `${issue.key}:${issue.start}` },
      h(
        'button',
        {
          type: 'button', className: 'proof-check-issue-main', title: t('issue.locate'),
          onClick: () => {
            selectIssue(editor, issue);
            setOpen(false);
          },
        },
        h(
          'span',
          { className: `proof-check-issue-wrong${issue.level === 'hint' ? ' hint' : ''}` },
          issue.wrong,
        ),
        h('span', { className: 'proof-check-issue-arrow' }, '→'),
        h('span', { className: 'proof-check-issue-right' }, issue.right),
      ),
      h(
        'button',
        {
          type: 'button', className: 'proof-check-fp-btn', title: t('issue.falsePositive.title'),
          onClick: () => ignoreIssue(issue),
        },
        t('issue.falsePositive'),
      ),
    );

  const switchRow = (title, sub, setting, checked, onChange) =>
    h(
      'label',
      { className: 'proof-check-switch-row', key: setting },
      h(
        'span',
        { className: 'proof-check-switch-text' },
        h('span', { className: 'proof-check-switch-title' }, title),
        sub ? h('span', { className: 'proof-check-switch-sub' }, sub) : null,
      ),
      h('input', { type: 'checkbox', 'data-setting': setting, checked, onChange }),
      h('span', { className: 'proof-check-switch', 'aria-hidden': 'true' }),
    );

  const disclosure = (text, key) =>
    h(
      'button',
      {
        key, type: 'button', className: 'proof-check-disclosure', 'aria-expanded': hintsOpen,
        onClick: () => setHintsOpen(value => !value),
      },
      h('span', null, hintsOpen ? t('panel.collapseHints') : text),
      h('span', { className: 'proof-check-disclosure-mark', 'aria-hidden': 'true' }, hintsOpen ? '▴' : '▸'),
    );

  let panelBody = null;
  if (view === 'settings') {
    panelBody = [
      head(t('settings.title'), true),
      h(
        'div',
        { key: 'settings', className: 'proof-check-settings' },
        switchRow(t('settings.strict'), t('settings.strict.sub'), 'strict', preference.strict, event =>
          updateSettings({ strict: event.target.checked }),
        ),
        switchRow(t('settings.showHints'), t('settings.showHints.sub'), 'showHints', preference.showHints, event =>
          updateSettings({ showHints: event.target.checked }),
        ),
        h(
          'div',
          { className: 'proof-check-row-line' },
          h('span', null, t('settings.ignored')),
          h(
            'span',
            { className: 'proof-check-row-right' },
            t('settings.ignoredCount', { count: preference.ignored.length }),
            preference.ignored.length > 0
              ? h(
                  'button',
                  {
                    type: 'button', className: 'proof-check-link-btn',
                    onClick: () => {
                      updateSettings({ ignored: [] });
                      if (editor) refresh(editor, true);
                    },
                  },
                  t('settings.restoreAll'),
                )
              : null,
          ),
        ),
        h(
          'details',
          {
            className: 'proof-check-advanced',
            open: advancedOpen,
            onToggle: event => setAdvancedOpen(event.currentTarget.open),
          },
          h('summary', null, t('settings.advanced')),
          h(
            'div',
            { className: 'proof-check-adv-body' },
            h(
              'label',
              { className: 'proof-check-adv-row' },
              h('span', null, t('settings.tolerance')),
              h('input', {
                type: 'number', inputMode: 'decimal', min: 0, max: 100, step: 1,
                'aria-label': t('settings.tolerance'),
                value: toleranceText,
                onChange: event => {
                  const text = event.target.value;
                  setToleranceText(text);
                  if (text.trim() !== '' && Number.isFinite(Number(text))) {
                    updateSettings({ tolerance: Number(text) });
                  }
                },
                onBlur: () => {
                  const next = clampTolerance(toleranceText);
                  updateSettings({ tolerance: next });
                  setToleranceText(String(next));
                },
                onKeyDown: event => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                },
              }),
              h('span', null, '%'),
              h('span', { className: 'proof-check-adv-rate' }, t('settings.rate', { rate: fmt(analysis.rate) })),
            ),
            h('div', { className: 'proof-check-adv-help' }, t('settings.help')),
            h('div', { className: 'proof-check-adv-help' }, diagnostics),
          ),
        ),
      ),
    ];
  } else if (!preference.enabled) {
    panelBody = [
      head(t('panel.offTitle'), false),
      h('div', { key: 'empty', className: 'proof-check-empty' }, t('panel.offBody')),
    ];
  } else {
    const blocks = issues.filter(issue => issue.level !== 'hint');
    const hintIssues = issues.filter(issue => issue.level === 'hint');
    const blockedMode = mode === 'blocked' && state.blocked && analysis.blocked;
    const parts = [];
    if (state.note) parts.push(h('div', { key: 'note', className: 'proof-check-empty' }, t(state.note)));
    if (issues.length === 0) {
      parts.push(
        h('div', { key: 'empty', className: 'proof-check-empty' }, t('panel.empty')),
      );
      panelBody = [head(t('panel.title'), false), ...parts];
    } else if (blockedMode) {
      if (blocks.length) {
        parts.push(h('div', { key: 'blocks', className: 'proof-check-issue-list' }, blocks.map(issueRow)));
      }
      if (hintIssues.length) {
        parts.push(disclosure(t('panel.disclosureBlocked', { count: hintIssues.length }), 'disclosure'));
        if (hintsOpen) {
          parts.push(
            h(
              'div',
              { key: 'hints', className: 'proof-check-issue-list proof-check-hint-list' },
              hintIssues.map(issueRow),
            ),
          );
        }
      }
      parts.push(
        h(
          'div',
          { key: 'foot', className: 'proof-check-pop-foot' },
          h(
            'button',
            {
              type: 'button', className: 'proof-check-btn-ghost',
              title: t('panel.sendAnyway.title'), onClick: sendAnyway,
            },
            t('panel.sendAnyway'),
          ),
        ),
      );
      panelBody = [head(t('panel.blockedTitle', { count: blocking }), false), ...parts];
    } else {
      if (blocks.length) {
        parts.push(h('div', { key: 'blocks', className: 'proof-check-issue-list' }, blocks.map(issueRow)));
        if (hintIssues.length) {
          parts.push(disclosure(t('panel.disclosure', { count: hintIssues.length }), 'disclosure'));
          if (hintsOpen) {
            parts.push(
              h(
                'div',
                { key: 'hints', className: 'proof-check-issue-list proof-check-hint-list' },
                hintIssues.map(issueRow),
              ),
            );
          }
        }
      } else {
        parts.push(h('div', { key: 'label', className: 'proof-check-section-label' }, t('panel.suggestions')));
        parts.push(h('div', { key: 'hints', className: 'proof-check-issue-list' }, hintIssues.map(issueRow)));
      }
      panelBody = [head(t('panel.title'), false), ...parts];
    }
  }

  const panelWidth = Math.min(352, window.innerWidth - 16);
  const panel = open && anchor
    ? createPortal(
        h(
          'div',
          {
            ref: panelRef,
            className: 'proof-check-panel',
            role: 'dialog',
            'aria-label': t('panel.aria'),
            'data-proof-check-ui': 'true',
            style: {
              left: Math.max(8, Math.min(anchor.right - panelWidth, window.innerWidth - panelWidth - 8)),
              bottom: Math.max(8, window.innerHeight - anchor.top + 8),
            },
          },
          ...panelBody,
        ),
        document.body,
      )
    : null;

  return h(
    'div',
    { ref: rootRef, className: 'proof-check-bar', 'data-proof-check-ui': 'true' },
    h(
      'button',
      {
        type: 'button',
        className: 'proof-check-trigger',
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        'data-tone': tone,
        title: preference.enabled ? t('trigger.title.on') : t('trigger.title.off'),
        onClick: toggle,
      },
      checkIcon,
      triggerLabel,
    ),
    panel,
  );
}

/* ------------------------------ 安装 ------------------------------ */

function apply(ctx) {
  installStyle();

  const listeners = [
    ['keydown', onKeyDown],
    ['click', onClick],
    ['input', onInput],
    ['focusin', onFocusIn],
    ['compositionstart', onCompositionStart],
    ['compositionend', onCompositionEnd],
  ];
  for (const [type, handler] of listeners) document.addEventListener(type, handler, true);

  ctx.effect(
    () => {
      return () => {
        clearTimeout(debounceTimer);
        bypass.clear();
        dismissPanel = null;
        for (const [type, handler] of listeners) document.removeEventListener(type, handler, true);
        document.querySelector(`style[${STYLE_ATTR}]`)?.remove();
        window.CSS?.highlights?.delete(HL_BLOCK);
        window.CSS?.highlights?.delete(HL_HINT);
      };
    },
    'proof-check: document listeners',
  );

  ctx.effect(
    () => ctx.locale.register(NS, { zh, en }),
    'proof-check: locale dictionaries',
  );

  ctx.slots.inject('conversation.input.right', () =>
    ctx.slots.register(
      {
        name: 'conversation.input.right',
        id: 'proof-check',
        order: 0,
        locale: NS,
      },
      Dock,
    ),
  );
}
