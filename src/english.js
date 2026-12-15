/**
 * 英文拼写检查：纯函数，不依赖 DOM，也不联网。
 *
 * 精度优先的取舍：
 * - 英文只产生提示级问题，不参与发送拦截。技术聊天里专有名词、缩写、命令行参数太多，
 *   误拦的代价比漏一个拼写错误大。
 * - 只报两类：常见错拼表里的词（recieve → receive）；整段小写、且与一个高频常用词
 *   只差一个字符的未知词；其余未知词一律放过。
 * - 全大写（API/DSH）、驼峰（useState）、带撇号（don't、user's）的词直接跳过。
 * - URL、代码、邮箱、@提及由 detector.js 的 maskText 先掩掉，这里只处理等长掩码后的文本。
 */
import { ENGLISH_WORDS, ENGLISH_ALLOWLIST, ENGLISH_TYPOS } from './english-data.js';

const WORDS = ENGLISH_WORDS.split('\n').filter(Boolean);
const RANK = new Map();
for (let i = 0; i < WORDS.length; i += 1) RANK.set(WORDS[i], i);

/**
 * 20,000 词表偏通用英语，缺常见开发/DSH 术语。这里补一批已知词，避免把
 * configs、cordis、tokenizer 这类日常用词当成拼错。
 */
const EXTRA_WORDS = new Set([
  'api', 'apis', 'cli', 'clis', 'json', 'yaml', 'yml', 'html', 'css', 'url', 'urls',
  'http', 'https', 'sse', 'mcp', 'llm', 'llms', 'gpt', 'deepseek', 'plugin', 'plugins',
  'email', 'emails', 'emailing', 'emailed', 'online', 'website', 'websites',
  'username', 'usernames', 'login', 'logins', 'logout', 'signup', 'signups', 'signin',
  'dataset', 'datasets', 'inference', 'embedding', 'embeddings', 'transformer', 'transformers',
  'quantize', 'quantized', 'quantization', 'tokenization', 'tokenizing', 'docs', 'doc',
  'config', 'configs', 'configuration', 'configurations', 'configure', 'configured',
  'token', 'tokens', 'tokenizer', 'tokenizers', 'tokenize', 'tokenized', 'prompt', 'prompts',
  'runtime', 'runtimes', 'frontend', 'backend', 'fullstack', 'devops', 'repo', 'repos',
  'commit', 'commits', 'committed', 'branch', 'branches', 'merge', 'merged', 'diff', 'diffs',
  'regex', 'regexp', 'async', 'await', 'hook', 'hooks', 'slot', 'slots', 'locale', 'locales',
  'readme', 'page', 'pages', 'npm', 'npmjs', 'pnpm', 'npx', 'nodejs', 'node', 'react',
  'vue', 'svelte', 'tailwind', 'vite', 'webpack', 'esbuild', 'eslint', 'prettier',
  'markdown', 'screenshot', 'screenshots', 'changelog', 'todo', 'todos', 'tmp', 'temp',
  'dsh', 'cordis', 'lexical', 'typescript', 'javascript', 'proofcheck', 'proofread',
  'proofreading', 'typo', 'typos', 'autocorrect', 'autocomplete', 'composer', 'popover',
  'tooltip', 'dropdown', 'checkbox', 'toolbar', 'sidebar', 'modal', 'keymap', 'hotkey',
  'hotkeys', 'shortcut', 'shortcuts', 'debounce', 'debounced', 'onboarding', 'workflow',
  'workflows', 'worktree', 'worktrees', 'subagent', 'subagents', 'webgui', 'ui', 'ux',
  'css', 'dom', 'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'csv', 'tsv', 'xml',
  'sql', 'wasm', 'onnx', 'quantized', 'int8', 'fp16', 'gguf', 'safetensors', 'pytorch',
  'tensorflow', 'huggingface', 'github', 'gitlab', 'gitignore', 'readme', 'license',
  'licenses', 'mit', 'apache', 'unlicense', 'offline', 'local', 'localhost', 'localhost',
  'renderer', 'render', 'rendered', 'rendering', 'refactor', 'refactored', 'refactoring',
  'middleware', 'endpoint', 'endpoints', 'request', 'requests', 'response', 'responses',
  'timeout', 'timeouts', 'websocket', 'websockets', 'cors', 'csrf', 'oauth', 'jwt',
  'metadata', 'schema', 'schemas', 'manifest', 'manifests', 'bundle', 'bundles', 'bundled',
  'sandbox', 'filesystem', 'dirname', 'filename', 'pathname', 'path', 'paths', 'stdout',
  'stderr', 'stdin', 'argv', 'env', 'boolean', 'booleans', 'string', 'strings', 'integer',
  'array', 'arrays', 'object', 'objects', 'function', 'functions', 'callback', 'callbacks',
  'promise', 'promises', 'module', 'modules', 'export', 'exports', 'import', 'imports',
  'require', 'requires', 'markdown', 'blob', 'blobs', 'clipboard', 'editable', 'contenteditable',
  'preload', 'preloaded', 'plugin', 'plugins', 'install', 'installed', 'installer',
  'uninstall', 'uninstalled', 'upgrade', 'upgraded', 'downgrade', 'enable', 'enabled',
  'disable', 'disabled', 'toggle', 'toggled', 'toggling', 'setting', 'settings',
  // FrequencyWords 5 万词表仍缺的高频技术/派生词（实测 DSH 文档零误报需要这批）。
  'preset', 'presets', 'bytes', 'answerer', 'assembler', 'seqs', 'pwsh', 'util', 'otel',
  'args', 'auth', 'parse', 'parses', 'parser', 'stdio', 'decodes', 'retried', 'chooser',
  'ctime', 'mtime', 'dict', 'disposer', 'dist', 'footer', 'globs', 'grep', 'identifier',
  'maintainer', 'replayed', 'requester', 'resolver', 'restate', 'tunable',
]);

const KNOWN = new Set(RANK.keys());
for (const word of ENGLISH_ALLOWLIST.split('\n')) if (word) KNOWN.add(word);
for (const word of EXTRA_WORDS) if (!RANK.has(word)) KNOWN.add(word);

const TOKEN = /[A-Za-z]+(?:['’][A-Za-z]+)*/g;
const MIN_WORD = 3;
const MIN_UNKNOWN_SUGGEST = 4;
const MAX_SUGGESTION_RANK = 5000;
const SUGGEST_CACHE = new Map();
const SUGGEST_CACHE_LIMIT = 2000;
// 这些键本身也是合法英文或常见缩写，按提示处理会产生确定的误报，运行时不用错拼表。
const AMBIGUOUS_TYPOS = new Set(['fro', 'ned', 'pah', 'pleas', 'usd']);

function hasKnownStem(word) {
  const candidates = [];
  if (word.endsWith('ies')) candidates.push(`${word.slice(0, -3)}y`);
  if (word.endsWith('es')) candidates.push(word.slice(0, -2));
  if (word.endsWith('s')) candidates.push(word.slice(0, -1));
  if (word.endsWith('ed')) {
    const base = word.slice(0, -2);
    candidates.push(base, `${base}e`, base.slice(0, -1));
  }
  if (word.endsWith('ing')) {
    const base = word.slice(0, -3);
    candidates.push(base, `${base}e`, base.slice(0, -1));
  }
  if (word.endsWith('ly')) candidates.push(word.slice(0, -2));
  return candidates.some(candidate => candidate.length >= 2 && KNOWN.has(candidate));
}

function isKnown(word) {
  return KNOWN.has(word) || hasKnownStem(word);
}

/** 与词表里某个高频词只差一次编辑（增加/删除/替换/相邻换位）时，给出最常用的候选。 */
function suggestOneEdit(word) {
  if (SUGGEST_CACHE.has(word)) return SUGGEST_CACHE.get(word);
  let best = null;
  const consider = candidate => {
    const rank = RANK.get(candidate);
    if (rank === undefined || rank > MAX_SUGGESTION_RANK) return;
    if (best === null || rank < best.rank) best = { word: candidate, rank };
  };

  for (let i = 0; i < word.length; i += 1) {
    consider(word.slice(0, i) + word.slice(i + 1));
    if (i + 1 < word.length && word[i] !== word[i + 1]) {
      consider(word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2));
    }
    for (let code = 97; code <= 122; code += 1) {
      const char = String.fromCharCode(code);
      if (char === word[i]) continue;
      consider(word.slice(0, i) + char + word.slice(i + 1));
    }
  }
  for (let i = 0; i <= word.length; i += 1) {
    for (let code = 97; code <= 122; code += 1) {
      consider(word.slice(0, i) + String.fromCharCode(code) + word.slice(i));
    }
  }

  const result = best?.word ?? null;
  if (SUGGEST_CACHE.size >= SUGGEST_CACHE_LIMIT) SUGGEST_CACHE.clear();
  SUGGEST_CACHE.set(word, result);
  return result;
}

function matchCase(original, replacement) {
  const first = original[0];
  if (!first || first !== first.toUpperCase() || first === first.toLowerCase()) return replacement;
  return replacement[0].toUpperCase() + replacement.slice(1);
}

/**
 * @param {string} masked 与原文等长的掩码文本
 * @param {Set<string>} ignored 忽略的 `wrong|right` 集合
 * @returns {{ start: number, end: number, wrong: string, right: string, kind: 'english', level: 'hint', key: string }[]}
 */
export function findEnglishIssues(masked, ignored = new Set()) {
  const issues = [];
  TOKEN.lastIndex = 0;
  let match;
  while ((match = TOKEN.exec(masked)) !== null) {
    const raw = match[0];
    if (raw.length < MIN_WORD) continue;
    if (raw.includes("'") || raw.includes('’')) continue;
    if (raw.length > 1 && raw === raw.toUpperCase()) continue;
    if (/[a-z][A-Z]/.test(raw)) continue;

    const lower = raw.toLowerCase();
    const direct = AMBIGUOUS_TYPOS.has(lower) ? undefined : ENGLISH_TYPOS[lower];
    let right = null;
    if (typeof direct === 'string') {
      right = matchCase(raw, direct);
    } else if (isKnown(lower)) {
      continue;
    } else if (raw[0] === raw[0].toUpperCase()) {
      // 首字母大写但不在错拼表里：当专有名词或句首未知词，宁可不报。
      continue;
    } else if (lower.length >= MIN_UNKNOWN_SUGGEST) {
      right = suggestOneEdit(lower);
    }
    if (!right) continue;

    const start = match.index;
    const end = start + raw.length;
    const key = `${raw}|${right}`;
    if (ignored.has(key)) continue;
    issues.push({ start, end, wrong: raw, right, kind: 'english', level: 'hint', key });
  }
  return issues;
}
