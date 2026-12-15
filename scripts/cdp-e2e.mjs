/**
 * 浏览器端到端验证。需要两个东西同时在跑：
 *   1. 一个带 web/desktop profile、已安装本插件的 DSH（DSH_TEST_URL）
 *   2. 一个开了远程调试的 Chrome（CDP_URL，默认 127.0.0.1:9222）
 *
 *   DSH_TEST_URL="http://127.0.0.1:61234/?token=..." node scripts/cdp-e2e.mjs
 *
 * 覆盖：插件加载、拦截级 Enter 被拦、误报解拦、提示级放行、
 * 「仍要发送」只放行同一输入框同一段文字、role=button 发送控件、
 * 新 UI 的插槽位置/主题色/面板/设置/总开关/点外关闭/输入收起。
 *
 * 测试探针在 document 捕获阶段登记在插件之后：
 *   - 插件拦截时已经 stopImmediatePropagation，探针不会运行；
 *   - 插件放行时探针记录 defaultPrevented = false 并截断事件，避免真的给测试
 *     profile 发消息。所以“允许发送”由探针记录证明，不靠输入框是否被清空判断。
 *
 * 测试 profile 需要已配置可用模型（发送键才会启用）。脚本会关闭“预览版说明”，
 * 遇到“添加 API Key”引导会直接失败。
 * 产物：.artifacts/blocked.png
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CDP = process.env.CDP_URL ?? 'http://127.0.0.1:9222';
const APP = process.env.DSH_TEST_URL;
if (!APP) throw new Error('DSH_TEST_URL is required');
const artifactsDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '.artifacts');
const SETTINGS_KEY = 'dsh-proof-check.settings.v2';

const version = await fetch(`${CDP}/json/version`).then(r => r.json());
const browser = new WebSocket(version.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();

browser.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  if (message.id) {
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
    else waiter.resolve(message.result);
    return;
  }
  if (message.method === 'Runtime.exceptionThrown') {
    console.error('PAGE EXCEPTION:', message.params.exceptionDetails?.text, message.params.exceptionDetails?.exception?.description);
  }
  if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
    console.error('PAGE LOG:', message.params.entry.text);
  }
});

await new Promise((resolvePromise, reject) => {
  browser.addEventListener('open', resolvePromise, { once: true });
  browser.addEventListener('error', reject, { once: true });
});

function send(method, params = {}, sessionId) {
  const id = nextId++;
  return new Promise((resolvePromise, reject) => {
    pending.set(id, { resolve: resolvePromise, reject });
    browser.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    setTimeout(() => {
      if (pending.delete(id)) reject(new Error(`CDP timeout: ${method}`));
    }, 15000);
  });
}

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Page.enable', {}, sessionId);
await send('Runtime.enable', {}, sessionId);
await send('Log.enable', {}, sessionId);

const sleep = ms => new Promise(resolvePromise => setTimeout(resolvePromise, ms));

function fail(message) {
  console.error('E2E FAIL:', message);
  process.exit(1);
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    userGesture: true,
  }, sessionId);
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  }
  return result.result.value;
}

async function waitForComposer() {
  for (let i = 0; i < 80; i += 1) {
    await sleep(250);
    const ready = await evaluate(
      `document.readyState === 'complete' && !!document.querySelector('[data-composer-card] [contenteditable="true"]')`,
    ).catch(() => false);
    if (ready) return true;
  }
  return false;
}

async function waitForPlugin() {
  for (let i = 0; i < 50; i += 1) {
    await sleep(200);
    const ready = await evaluate(
      `!!document.querySelector('.proof-check-trigger') && !!document.querySelector('style[data-plugin="dsh-proof-check"]')`,
    ).catch(() => false);
    if (ready) return true;
  }
  return false;
}

async function settleStartup() {
  const clicked = await evaluate(`(() => {
    const modal = [...document.querySelectorAll('[role="dialog"]')]
      .find(element => element.innerText.includes('预览版说明'));
    const button = modal && [...modal.querySelectorAll('button')]
      .find(element => element.textContent?.trim() === '继续');
    if (!button) return false;
    button.click();
    return true;
  })()`).catch(() => false);
  if (clicked) await sleep(500);
  const onboarding = await evaluate(`!![...document.querySelectorAll('[role="dialog"]')]
    .find(element => element.innerText.includes('添加 API Key'))`).catch(() => false);
  if (onboarding) fail('测试 profile 没有配置可用模型/登录，页面停在“添加 API Key”引导');
}

/** 在插件监听器之后登记测试探针，只截断发送控件的事件，不碰面板里的按钮。 */
async function installProbe() {
  const installed = await evaluate(`(() => {
    const SELECTOR = 'button, [role="button"], [type="submit"]';
    const cardOf = element => element && element.closest ? element.closest('[data-composer-card]') : null;
    const sendControlOf = element => {
      const control = element && element.closest ? element.closest(SELECTOR) : null;
      if (!control || !cardOf(control)) return null;
      if (control.closest('[data-proof-check-ui]')) return null;
      const label = [
        control.getAttribute('aria-label') ?? '',
        control.title ?? '',
        control.textContent ?? '',
      ].join(' ');
      if (!/发送|send/i.test(label) || /停止|stop|取消|cancel|中止|abort/i.test(label)) return null;
      return control;
    };
    const gate = window.__typoGate = { keydown: [], click: [] };
    document.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      const editor = event.target && event.target.closest ? event.target.closest('[contenteditable]') : null;
      if (!editor || !cardOf(editor)) return;
      gate.keydown.push({ prevented: event.defaultPrevented });
      if (!event.defaultPrevented) {
        event.stopImmediatePropagation();
        event.preventDefault();
      }
    }, true);
    document.addEventListener('click', event => {
      if (!sendControlOf(event.target)) return;
      gate.click.push({ prevented: event.defaultPrevented });
      if (!event.defaultPrevented) {
        event.stopImmediatePropagation();
        event.preventDefault();
      }
    }, true);
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
      document.addEventListener(type, event => {
        if (sendControlOf(event.target)) event.stopImmediatePropagation();
      }, true);
    }
    return true;
  })()`);
  if (!installed) fail('测试探针安装失败');
}

async function reloadReset() {
  await evaluate(`localStorage.removeItem(${JSON.stringify(SETTINGS_KEY)})`).catch(() => {});
  await evaluate(`location.reload()`).catch(() => {});
  if (!(await waitForComposer())) fail('刷新后没有出现输入框');
  if (!(await waitForPlugin())) fail('刷新后插件没有加载');
  await settleStartup();
  await sleep(700);
  await installProbe();
}

async function pressKey(key, code, keyCode, modifiers = 0) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers }, sessionId);
}

async function clearComposer() {
  await evaluate(`document.querySelector('[data-composer-card] [contenteditable="true"]').focus()`);
  await pressKey('a', 'KeyA', 65, 2);
  await pressKey('Backspace', 'Backspace', 8);
  await sleep(150);
}

/** 通过编辑命令输入文本；会触发编辑器的 beforeinput/input 流程。 */
async function typeText(text) {
  const inserted = await evaluate(`(() => {
    const editor = document.querySelector('[data-composer-card] [contenteditable="true"]');
    editor.focus();
    return document.execCommand('insertText', false, ${JSON.stringify(text)});
  })()`);
  if (!inserted) fail(`输入文本失败：${text}`);
  await sleep(900);
}

async function appendText(text) {
  const inserted = await evaluate(`(() => {
    const editor = document.querySelector('[data-composer-card] [contenteditable="true"]');
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return document.execCommand('insertText', false, ${JSON.stringify(text)});
  })()`);
  if (!inserted) fail(`追加文本失败：${text}`);
  await sleep(900);
}

async function closePanel() {
  await evaluate(`document.body.dispatchEvent(new PointerEvent('pointerdown', {
    bubbles: true, cancelable: true, composed: true,
  }))`).catch(() => {});
  await sleep(250);
}

await send('Page.navigate', { url: APP }, sessionId);
if (!(await waitForComposer())) fail('页面没有出现输入框');
if (!(await waitForPlugin())) fail('插件没有加载');
await settleStartup();
await sleep(500);
await installProbe();

const diagnostics = await evaluate(`(() => ({
  title: document.title,
  composerCards: document.querySelectorAll('[data-composer-card]').length,
  pluginStyle: !!document.querySelector('style[data-plugin="dsh-proof-check"]'),
  pluginHost: !!document.querySelector('.proof-check-host'),
  triggerInComposer: !!document.querySelector('[data-composer-card] .proof-check-trigger'),
  slotBar: !!document.querySelector('[data-composer-card] .proof-check-bar'),
  trigger: document.querySelector('.proof-check-trigger')?.textContent ?? null,
  highlights: window.CSS?.highlights ? [...window.CSS.highlights.keys()] : null,
  sendControl: (() => {
    const control = [...document.querySelectorAll('[data-composer-card] button, [data-composer-card] [role="button"], [data-composer-card] [type="submit"]')]
      .find(element => /发送|send/i.test(element.getAttribute('aria-label') ?? ''));
    return control ? { tag: control.tagName, role: control.getAttribute('role'), label: control.getAttribute('aria-label'), disabled: control.disabled } : null;
  })(),
}))()`);
console.log('DIAGNOSTICS', JSON.stringify(diagnostics, null, 2));
if (!diagnostics.pluginStyle || !diagnostics.trigger) fail('插件没加载（没有样式或触发器）');
if (!diagnostics.sendControl) fail('没找到发送控件');
if (!diagnostics.triggerInComposer || !diagnostics.slotBar || diagnostics.pluginHost) {
  fail('插件没有挂在输入区插槽里');
}

await reloadReset();

/* ---------------- 1. 拦截级错误：Enter 应被拦 ---------------- */

await clearComposer();
await typeText('这件事我们得在接再厉。');

const afterInput = await evaluate(`(() => ({
  text: document.querySelector('[data-composer-card] [contenteditable="true"]')?.textContent ?? null,
  blockHighlight: window.CSS?.highlights?.get('dsh-proof-check-block')?.size ?? null,
  trigger: document.querySelector('.proof-check-trigger')?.textContent ?? null,
}))()`);
console.log('AFTER_INPUT', JSON.stringify(afterInput, null, 2));
if (!afterInput.text?.includes('在接再厉') || !((afterInput.blockHighlight ?? 0) > 0)) {
  fail('输入或拦截级画线缺失');
}

await evaluate(`document.querySelector('[data-composer-card] [contenteditable="true"]').focus()`);
await pressKey('Enter', 'Enter', 13);
await sleep(600);

const afterEnter = await evaluate(`(() => {
  const card = document.querySelector('[data-composer-card]');
  const panel = document.querySelector('.proof-check-panel');
  return {
    text: document.querySelector('[data-composer-card] [contenteditable="true"]')?.textContent ?? null,
    blockedAttr: card?.getAttribute('data-proof-check-blocked') ?? null,
    panel: !!panel,
    panelTitle: panel?.querySelector('.proof-check-title')?.textContent ?? null,
    panelText: panel?.innerText?.slice(0, 400) ?? null,
    buttons: [...document.querySelectorAll('.proof-check-panel button')].map(button => button.textContent?.trim()).slice(0, 12),
    allowedKeydowns: window.__typoGate.keydown.length,
  };
})()`);
console.log('AFTER_ENTER', JSON.stringify(afterEnter, null, 2));
if (!afterEnter.text?.includes('在接再厉') || afterEnter.blockedAttr === null || !afterEnter.panel) {
  fail('Enter 没有被拦住，或面板没有打开');
}
if (afterEnter.allowedKeydowns !== 0) fail('拦截级 Enter 不应该到达放行探针');

const screenshot = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
await mkdir(artifactsDir, { recursive: true });
await writeFile(resolve(artifactsDir, 'blocked.png'), Buffer.from(screenshot.data, 'base64'));

/* ---------------- 2. 点「误报」应该立刻解拦 ---------------- */

const clickedIgnore = await evaluate(`(() => {
  const button = [...document.querySelectorAll('.proof-check-panel button')]
    .find(element => element.textContent?.trim() === '误报');
  if (!button) return false;
  button.click();
  return true;
})()`);
console.log('CLICK_IGNORE', clickedIgnore);
await sleep(900);

const afterIgnore = await evaluate(`(() => ({
  blockedAttr: document.querySelector('[data-composer-card]')?.getAttribute('data-proof-check-blocked') ?? null,
  blockHighlight: window.CSS?.highlights?.get('dsh-proof-check-block')?.size ?? null,
  trigger: document.querySelector('.proof-check-trigger')?.textContent ?? null,
  ignored: JSON.parse(localStorage.getItem(${JSON.stringify(SETTINGS_KEY)}) ?? '{}').ignored ?? null,
}))()`);
console.log('AFTER_IGNORE', JSON.stringify(afterIgnore, null, 2));
if (!clickedIgnore || afterIgnore.blockedAttr !== null || (afterIgnore.blockHighlight ?? 0) > 0) {
  fail('标为误报后没有解除拦截');
}
await closePanel();

/* ---------------- 3. 两字词只提示，Enter 放行 ---------------- */

await clearComposer();
await typeText('我己经做完了。');

const hintState = await evaluate(`(() => ({
  text: document.querySelector('[data-composer-card] [contenteditable="true"]')?.textContent ?? null,
  blockHighlight: window.CSS?.highlights?.get('dsh-proof-check-block')?.size ?? null,
  hintHighlight: window.CSS?.highlights?.get('dsh-proof-check-hint')?.size ?? null,
  trigger: document.querySelector('.proof-check-trigger')?.textContent ?? null,
}))()`);
console.log('HINT_STATE', JSON.stringify(hintState, null, 2));
if (!((hintState.hintHighlight ?? 0) > 0) || (hintState.blockHighlight ?? 0) > 0) {
  fail('两字词没有落在提示级');
}

const beforeHintEnter = await evaluate(`window.__typoGate.keydown.length`);
await pressKey('Enter', 'Enter', 13);
await sleep(500);

const afterHintEnter = await evaluate(`(() => ({
  keydowns: window.__typoGate.keydown.length,
  last: window.__typoGate.keydown.at(-1) ?? null,
  text: document.querySelector('[data-composer-card] [contenteditable="true"]')?.textContent ?? null,
  blockedAttr: document.querySelector('[data-composer-card]')?.getAttribute('data-proof-check-blocked') ?? null,
}))()`);
console.log('AFTER_HINT_ENTER', JSON.stringify(afterHintEnter, null, 2));
if (afterHintEnter.keydowns !== beforeHintEnter + 1 || afterHintEnter.last?.prevented !== false || afterHintEnter.blockedAttr !== null) {
  fail('提示级文本被拦了');
}
await closePanel();

/* ---------------- 4. 「仍要发送」只放行当前输入框的当前文本 ---------------- */

await reloadReset();
await clearComposer();
await typeText('在接再厉。');
await pressKey('Enter', 'Enter', 13);
await sleep(600);

const beforeStillSend = await evaluate(`(() => ({
  panel: !!document.querySelector('.proof-check-panel'),
  blockedAttr: document.querySelector('[data-composer-card]')?.getAttribute('data-proof-check-blocked') ?? null,
  clicks: window.__typoGate.click.length,
  keydowns: window.__typoGate.keydown.length,
}))()`);
if (!beforeStillSend.panel || beforeStillSend.blockedAttr === null) fail('“仍要发送”测试前没有进入拦截状态');

const clickedStillSend = await evaluate(`(() => {
  const button = [...document.querySelectorAll('.proof-check-panel button')]
    .find(element => element.textContent?.trim() === '仍要发送');
  if (!button) return false;
  button.click();
  return true;
})()`);
if (!clickedStillSend) fail('面板里没有“仍要发送”按钮');
await sleep(800);

const afterStillSend = await evaluate(`(() => ({
  text: document.querySelector('[data-composer-card] [contenteditable="true"]')?.textContent ?? null,
  blockedAttr: document.querySelector('[data-composer-card]')?.getAttribute('data-proof-check-blocked') ?? null,
  panel: !!document.querySelector('.proof-check-panel'),
  trigger: document.querySelector('.proof-check-trigger')?.textContent ?? null,
  clicks: window.__typoGate.click,
  keydowns: window.__typoGate.keydown.length,
}))()`);
console.log('AFTER_STILL_SEND_CLICK', JSON.stringify(afterStillSend, null, 2));
if (!afterStillSend.text?.includes('在接再厉')) fail('点“仍要发送”后输入框内容异常');
if (afterStillSend.panel) fail('点“仍要发送”后气泡应立即收起');
if (afterStillSend.blockedAttr !== null) fail('点“仍要发送”后没有解除拦截标记');
if (afterStillSend.clicks.length <= beforeStillSend.clicks || afterStillSend.clicks.at(-1)?.prevented !== false) {
  fail('“仍要发送”没有触发发送键，或发送键仍被插件拦截');
}

const sameTextKeydowns = afterStillSend.keydowns;
await pressKey('Enter', 'Enter', 13);
await sleep(500);
const afterSameTextEnter = await evaluate(`(() => ({
  keydowns: window.__typoGate.keydown.length,
  last: window.__typoGate.keydown.at(-1) ?? null,
  text: document.querySelector('[data-composer-card] [contenteditable="true"]')?.textContent ?? null,
  blockedAttr: document.querySelector('[data-composer-card]')?.getAttribute('data-proof-check-blocked') ?? null,
}))()`);
console.log('AFTER_SAME_TEXT_ENTER', JSON.stringify(afterSameTextEnter, null, 2));
if (afterSameTextEnter.keydowns !== sameTextKeydowns + 1 || afterSameTextEnter.last?.prevented !== false || afterSameTextEnter.blockedAttr !== null) {
  fail('同一段文字按 Enter 应该被放行');
}

await appendText('！');
const changedState = await evaluate(`(() => ({
  text: document.querySelector('[data-composer-card] [contenteditable="true"]')?.textContent ?? null,
  keydowns: window.__typoGate.keydown.length,
}))()`);
if (!changedState.text?.includes('！')) fail('追加文字没有进入输入框');

await pressKey('Enter', 'Enter', 13);
await sleep(500);
const afterChangedEnter = await evaluate(`(() => ({
  keydowns: window.__typoGate.keydown.length,
  text: document.querySelector('[data-composer-card] [contenteditable="true"]')?.textContent ?? null,
  blockedAttr: document.querySelector('[data-composer-card]')?.getAttribute('data-proof-check-blocked') ?? null,
  panel: !!document.querySelector('.proof-check-panel'),
}))()`);
console.log('AFTER_CHANGED_ENTER', JSON.stringify(afterChangedEnter, null, 2));
if (afterChangedEnter.keydowns !== changedState.keydowns || afterChangedEnter.blockedAttr === null || !afterChangedEnter.panel || !afterChangedEnter.text?.includes('！')) {
  fail('改动文字后没有重新拦截（6 秒全局放行仍在）');
}

/* ---------------- 5. role=button 发送控件也要拦 ---------------- */

await reloadReset();
await clearComposer();
await typeText('迫在眉捷。');
const roleInput = await evaluate(`(() => ({
  text: document.querySelector('[data-composer-card] [contenteditable="true"]')?.textContent ?? null,
  blockHighlight: window.CSS?.highlights?.get('dsh-proof-check-block')?.size ?? null,
}))()`);
if (!roleInput.text?.includes('迫在眉捷') || !((roleInput.blockHighlight ?? 0) > 0)) fail('role 控件测试的输入没有进入拦截级');

const roleClick = await evaluate(`(() => {
  const card = document.querySelector('[data-composer-card]');
  const real = document.querySelector('[data-composer-card] [aria-label="发送消息"]');
  if (real) {
    real.disabled = true;
    real.setAttribute('aria-disabled', 'true');
  }
  const control = document.createElement('div');
  control.id = 'proof-check-e2e-role-send';
  control.setAttribute('role', 'button');
  control.setAttribute('aria-label', '发送消息');
  card.appendChild(control);
  window.__roleTest = { control, real };
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, composed: true });
  control.dispatchEvent(event);
  return { prevented: event.defaultPrevented };
})()`);
await sleep(400);

const roleAfter = await evaluate(`(() => ({
  blockedAttr: document.querySelector('[data-composer-card]')?.getAttribute('data-proof-check-blocked') ?? null,
  panel: !!document.querySelector('.proof-check-panel'),
  probes: window.__typoGate.click.length,
}))()`);
console.log('ROLE_BUTTON_SEND', JSON.stringify({ click: roleClick, after: roleAfter }, null, 2));
if (!roleClick.prevented || roleAfter.blockedAttr === null || !roleAfter.panel || roleAfter.probes !== 0) {
  fail('role=button 发送控件没有被拦截');
}
await evaluate(`(() => {
  const state = window.__roleTest;
  state.control.remove();
  if (state.real) state.real.disabled = false;
  return true;
})()`);

/* ---------------- 6. 新 UI：面板、设置、点外关闭、总开关 ---------------- */

await reloadReset();
await clearComposer();
await typeText('我己经做完了。');

const uiInitial = await evaluate(`(() => ({
  text: document.querySelector('[data-composer-card] [contenteditable="true"]')?.textContent ?? null,
  trigger: document.querySelector('.proof-check-trigger')?.textContent ?? null,
  blockHighlight: window.CSS?.highlights?.get('dsh-proof-check-block')?.size ?? 0,
  hintHighlight: window.CSS?.highlights?.get('dsh-proof-check-hint')?.size ?? 0,
  panel: !!document.querySelector('.proof-check-panel'),
}))()`);
console.log('UI_INITIAL', JSON.stringify(uiInitial, null, 2));
if (uiInitial.trigger !== '1 条建议' || !((uiInitial.hintHighlight ?? 0) > 0) || (uiInitial.blockHighlight ?? 0) > 0 || uiInitial.panel) {
  fail('新 UI 初始状态不对');
}

const placement = await evaluate(`(() => {
  const trigger = document.querySelector('.proof-check-trigger');
  const card = document.querySelector('[data-composer-card]');
  const model = card.querySelector('[aria-label^="选择模型"]');
  const send = [...card.querySelectorAll('button')]
    .find(element => /发送消息|send message/i.test(element.getAttribute('aria-label') ?? ''));
  const rect = element => element ? element.getBoundingClientRect() : null;
  const tr = rect(trigger);
  const mr = rect(model);
  const sr = rect(send);
  const cr = rect(card);
  const overlap = (a, b) => !!a && !!b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const probe = document.createElement('span');
  probe.style.color = 'var(--dsw-alias-link)';
  document.body.appendChild(probe);
  const expected = getComputedStyle(probe).color;
  probe.remove();
  return {
    inCard: card.contains(trigger),
    trigger: tr && { left: tr.left, right: tr.right, top: tr.top, bottom: tr.bottom, width: tr.width, height: tr.height },
    modelOverlap: overlap(tr, mr),
    sendOverlap: overlap(tr, sr),
    insideCard: cr ? tr.left >= cr.left - 1 && tr.top >= cr.top - 1 && tr.right <= cr.right + 1 && tr.bottom <= cr.bottom + 1 : false,
    color: getComputedStyle(trigger).color,
    expectedColor: expected,
  };
})()`);
console.log('PLACEMENT', JSON.stringify(placement, null, 2));
if (!placement.inCard || !placement.insideCard || placement.modelOverlap || placement.sendOverlap
  || !placement.trigger || placement.trigger.height < 24 || placement.trigger.height > 32
  || placement.color !== placement.expectedColor) {
  fail('校对按钮没有在输入区插槽里，或位置/主题色不对');
}

const openedPanel = await evaluate(`(() => {
  const trigger = document.querySelector('.proof-check-trigger');
  if (!trigger) return false;
  trigger.click();
  return true;
})()`);
await sleep(250);
const panelState = await evaluate(`(() => ({
  panel: !!document.querySelector('.proof-check-panel'),
  title: document.querySelector('.proof-check-panel .proof-check-title')?.textContent ?? null,
  closeButton: !!document.querySelector('.proof-check-close'),
  issueRow: !!document.querySelector('.proof-check-panel .proof-check-issue-row'),
}))()`);
console.log('PANEL_OPEN', JSON.stringify(panelState, null, 2));
if (!openedPanel || !panelState.panel || panelState.title !== '校对' || panelState.closeButton || !panelState.issueRow) {
  fail('点触发按钮没有打开新的精简面板');
}

await appendText('！');
await sleep(300);
if (await evaluate(`!!document.querySelector('.proof-check-panel')`)) fail('在输入框输入时面板没有自动收起');

await evaluate(`document.querySelector('.proof-check-trigger')?.click()`);
await sleep(250);
const gearOpened = await evaluate(`(() => {
  const button = document.querySelector('.proof-check-panel button[aria-label="设置"]');
  if (!button) return false;
  button.click();
  return true;
})()`);
await sleep(200);
const settingsState = await evaluate(`(() => ({
  title: document.querySelector('.proof-check-panel .proof-check-title')?.textContent ?? null,
  back: !!document.querySelector('.proof-check-panel button[aria-label="返回"]'),
  gear: !!document.querySelector('.proof-check-panel button[aria-label="设置"]'),
  enabled: document.querySelector('.proof-check-panel input[data-setting="enabled"]')?.checked ?? null,
  strict: document.querySelector('.proof-check-panel input[data-setting="strict"]')?.checked ?? null,
  showHints: document.querySelector('.proof-check-panel input[data-setting="showHints"]')?.checked ?? null,
}))()`);
console.log('SETTINGS_VIEW', JSON.stringify(settingsState, null, 2));
if (!gearOpened || settingsState.title !== '校对设置' || !settingsState.back || settingsState.gear
  || settingsState.enabled !== true || settingsState.strict !== false || settingsState.showHints !== true) {
  fail('设置页状态不对');
}

const hideHints = await evaluate(`(() => {
  const input = document.querySelector('.proof-check-panel input[data-setting="showHints"]');
  if (!input) return false;
  input.click();
  return true;
})()`);
await sleep(400);
const afterHideHints = await evaluate(`(() => ({
  checked: document.querySelector('.proof-check-panel input[data-setting="showHints"]')?.checked ?? null,
  hintHighlight: window.CSS?.highlights?.get('dsh-proof-check-hint')?.size ?? 0,
  stored: JSON.parse(localStorage.getItem(${JSON.stringify(SETTINGS_KEY)}) ?? '{}').showHints ?? null,
  panel: !!document.querySelector('.proof-check-panel'),
}))()`);
console.log('HIDE_HINTS', JSON.stringify(afterHideHints, null, 2));
if (!hideHints || afterHideHints.checked !== false || (afterHideHints.hintHighlight ?? 0) > 0
  || afterHideHints.stored !== false || !afterHideHints.panel) {
  fail('关闭“在输入框标出建议”无效');
}

const showHintsAgain = await evaluate(`(() => {
  const input = document.querySelector('.proof-check-panel input[data-setting="showHints"]');
  if (!input) return false;
  input.click();
  return true;
})()`);
await sleep(400);
const afterShowHints = await evaluate(`(() => ({
  checked: document.querySelector('.proof-check-panel input[data-setting="showHints"]')?.checked ?? null,
  hintHighlight: window.CSS?.highlights?.get('dsh-proof-check-hint')?.size ?? 0,
  stored: JSON.parse(localStorage.getItem(${JSON.stringify(SETTINGS_KEY)}) ?? '{}').showHints ?? null,
}))()`);
console.log('SHOW_HINTS_AGAIN', JSON.stringify(afterShowHints, null, 2));
if (!showHintsAgain || afterShowHints.checked !== true || !((afterShowHints.hintHighlight ?? 0) > 0)
  || afterShowHints.stored !== true) {
  fail('重新开启“在输入框标出建议”无效');
}

await evaluate(`document.body.dispatchEvent(new PointerEvent('pointerdown', {
  bubbles: true, cancelable: true, composed: true,
}))`);
await sleep(250);
if (await evaluate(`!!document.querySelector('.proof-check-panel')`)) fail('点框外没有收起面板');

await evaluate(`document.querySelector('.proof-check-trigger')?.click()`);
await sleep(200);
await evaluate(`document.querySelector('.proof-check-panel button[aria-label="设置"]')?.click()`);
await sleep(200);
const disabledToggle = await evaluate(`(() => {
  const input = document.querySelector('.proof-check-panel .proof-check-top-switch input');
  if (!input) return false;
  input.click();
  return true;
})()`);
await sleep(500);
const afterDisable = await evaluate(`(() => ({
  trigger: document.querySelector('.proof-check-trigger')?.textContent ?? null,
  enabled: document.querySelector('.proof-check-panel .proof-check-top-switch input')?.checked ?? null,
  hintHighlight: window.CSS?.highlights?.get('dsh-proof-check-hint')?.size ?? 0,
  blockHighlight: window.CSS?.highlights?.get('dsh-proof-check-block')?.size ?? 0,
  stored: JSON.parse(localStorage.getItem(${JSON.stringify(SETTINGS_KEY)}) ?? '{}').enabled ?? null,
}))()`);
console.log('DISABLED_BY_TOP_SWITCH', JSON.stringify(afterDisable, null, 2));
if (!disabledToggle || afterDisable.trigger !== '校对已关' || afterDisable.enabled !== false
  || afterDisable.stored !== false || (afterDisable.hintHighlight ?? 0) > 0 || (afterDisable.blockHighlight ?? 0) > 0) {
  fail('顶部开关关闭后仍在检查');
}

await clearComposer();
await typeText('迫在眉捷。');
const offInput = await evaluate(`(() => ({
  trigger: document.querySelector('.proof-check-trigger')?.textContent ?? null,
  blockHighlight: window.CSS?.highlights?.get('dsh-proof-check-block')?.size ?? 0,
  hintHighlight: window.CSS?.highlights?.get('dsh-proof-check-hint')?.size ?? 0,
  panel: !!document.querySelector('.proof-check-panel'),
}))()`);
console.log('OFF_INPUT', JSON.stringify(offInput, null, 2));
if (offInput.trigger !== '校对已关' || (offInput.blockHighlight ?? 0) > 0 || (offInput.hintHighlight ?? 0) > 0) {
  fail('关闭校对后输入仍被标出');
}

const beforeOffEnter = await evaluate(`window.__typoGate.keydown.length`);
await pressKey('Enter', 'Enter', 13);
await sleep(300);
const afterOffEnter = await evaluate(`(() => ({
  keydowns: window.__typoGate.keydown.length,
  last: window.__typoGate.keydown.at(-1) ?? null,
  blockedAttr: document.querySelector('[data-composer-card]')?.getAttribute('data-proof-check-blocked') ?? null,
  panel: !!document.querySelector('.proof-check-panel'),
}))()`);
console.log('OFF_ENTER', JSON.stringify(afterOffEnter, null, 2));
if (afterOffEnter.keydowns !== beforeOffEnter + 1 || afterOffEnter.last?.prevented !== false
  || afterOffEnter.blockedAttr !== null || afterOffEnter.panel) {
  fail('关闭校对后 Enter 仍被拦或面板弹出');
}

await evaluate(`document.querySelector('.proof-check-trigger')?.click()`);
await sleep(250);
await evaluate(`document.querySelector('.proof-check-panel button[aria-label="设置"]')?.click()`);
await sleep(200);
const enabledAgain = await evaluate(`(() => {
  const input = document.querySelector('.proof-check-panel .proof-check-top-switch input');
  if (!input) return false;
  input.click();
  return true;
})()`);
await sleep(500);
const afterEnable = await evaluate(`(() => ({
  trigger: document.querySelector('.proof-check-trigger')?.textContent ?? null,
  enabled: document.querySelector('.proof-check-panel .proof-check-top-switch input')?.checked ?? null,
  blockHighlight: window.CSS?.highlights?.get('dsh-proof-check-block')?.size ?? 0,
}))()`);
console.log('ENABLED_AGAIN', JSON.stringify(afterEnable, null, 2));
if (!enabledAgain || afterEnable.trigger !== '1 处错字' || afterEnable.enabled !== true
  || !((afterEnable.blockHighlight ?? 0) > 0)) {
  fail('顶部开关重新开启后没有恢复检查');
}

await pressKey('Escape', 'Escape', 27);
await sleep(250);
if (await evaluate(`!!document.querySelector('.proof-check-panel')`)) fail('Esc 没有收起面板');

browser.close();
console.log('E2E OK');
