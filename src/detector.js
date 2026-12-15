/**
 * 确定性中文校验器。纯函数，不依赖 DOM，可以被单测直接调用。
 *
 * 设计要点：
 * - 精度优先。拦截级命中会让一条消息发不出去，所以只有「几乎不可能正常出现」
 *   的命中才参与拦截；两字词一律只提示（被非汉字完全包围时例外）。
 * - 偏移是 UTF-16 码元偏移，可以直接映射到 DOM 文本节点 / Range。
 * - 代码块、行内代码、URL、邮箱、HTML 标签、@提及 先被掩码；它们仍占偏移，
 *   但既不产生问题，也不计入有效字数。
 */
import { BLOCK_RULES, HINT_RULES, DOUBLES, EXCEPTIONS, NO_HINT } from './rules.js';
import { GENERATED_BLOCK_PAIRS } from './block-generated.js';
import { GENERATED_PAIRS } from './generated.js';
import { CONTEXT_RULES } from './context.js';
import { findEnglishIssues } from './english.js';

/** 不参与校验的片段。 */
const MASK_PATTERNS = [
  /```[\s\S]*?```/g,
  /~~~[\s\S]*?~~~/g,
  /`[^`\n]*`/g,
  /(?:https?:\/\/|www\.)[^\s<>"'）】]+/gi,
  /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g,
  /<[^>\n]{1,200}>/g,
  /(^|[\s(（])@[\w\u4e00-\u9fff.-]+/gm,
];

const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;

/** @param {string} char */
export function isChinese(char) {
  return typeof char === 'string' && CJK.test(char);
}

/**
 * 首字 -> 候选规则，命中时按长度从长到短试，保证最长优先。
 * 模块加载时建一次，输入时只做一次顺扫。
 */
const INDEX = new Map();

/**
 * @param {readonly (readonly [string, string])[]} rules
 * @param {'block' | 'hint'} tier
 */
function indexRules(rules, tier) {
  for (const [wrong, right] of rules) {
    const first = wrong[0];
    const bucket = INDEX.get(first) ?? [];
    bucket.push({ wrong, right, length: wrong.length, tier, key: `${wrong}|${right}` });
    INDEX.set(first, bucket);
  }
}

indexRules(BLOCK_RULES, 'block');
indexRules(GENERATED_BLOCK_PAIRS, 'block');
indexRules(HINT_RULES, 'hint');

// 自动生成的同音/形近错形：永远是提示级，只负责"看出哪里可疑"。
const generatedPairs = GENERATED_PAIRS.split('\n')
  .map(line => {
    const at = line.indexOf('=');
    return at > 0 ? [line.slice(0, at), line.slice(at + 1)] : null;
  })
  .filter(Boolean);
indexRules(generatedPairs, 'soft');

for (const bucket of INDEX.values()) {
  bucket.sort((a, b) => b.length - a.length);
}

const DOUBLES_SET = new Set(DOUBLES);

/**
 * @param {string} text
 * @returns {string} 与输入等长，被掩码的位置替换成 \u0000，换行保留。
 */
export function maskText(text) {
  const chars = text.split('');
  for (const pattern of MASK_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      for (let i = start; i < end; i += 1) {
        if (chars[i] !== '\n') chars[i] = '\u0000';
      }
      if (match[0].length === 0) pattern.lastIndex += 1;
    }
  }
  return chars.join('');
}

/** @param {string} wrong @param {string} right */
export function issueKey(wrong, right) {
  return `${wrong}|${right}`;
}

/** @param {string | undefined} set @param {string | undefined} char */
function allows(set, char) {
  return typeof set === 'string' && typeof char === 'string' && set.includes(char);
}

/**
 * 两字词被非汉字完全包围时，它不可能是跨词片段，升级为拦截级。
 * @param {string} masked
 * @param {number} start
 * @param {number} end
 */
function isIsolated(masked, start, end) {
  return !isChinese(masked[start - 1]) && !isChinese(masked[end]);
}

/**
 * tier 是词表本身的确定性：
 *   block 手写的高置信错词，命中即拦
 *   hint  手写但两字词，只能提示；严格模式或"整段只有它"时才拦
 *   soft  自动生成/按上下文猜的，永远只提示，不参与拦截
 * @param {'block' | 'hint' | 'soft'} tier
 */
function levelOf(tier, strict, masked, start, end) {
  if (tier === 'block') return 'block';
  if (tier === 'soft') return 'hint';
  if (strict) return 'block';
  return isIsolated(masked, start, end) ? 'block' : 'hint';
}

/**
 * @param {string} masked
 * @param {number} start
 * @param {Set<string>} ignored
 * @param {boolean} strict
 */
function matchRules(masked, start, ignored, strict) {
  const bucket = INDEX.get(masked[start]);
  if (!bucket) return [];
  const found = [];
  for (const rule of bucket) {
    const end = start + rule.length;
    if (end > masked.length) continue;
    if (!masked.startsWith(rule.wrong, start)) continue;
    if (ignored.has(rule.key)) continue;
    if (rule.tier === 'soft') {
      // 自动表只在「整段就是这两个/三个字」时提示。中文没有词边界，自动表
      // 在正常句子里大量命中跨词片段（新闻实测 5.8 万字出现 91 条假提示），
      // 手写词表（BLOCK_RULES / HINT_RULES）才负责连续文本里的提示。
      if (NO_HINT.has(rule.wrong) || !isIsolated(masked, start, end)) continue;
    }
    const exception = EXCEPTIONS[rule.wrong];
    if (
      exception &&
      (allows(exception.prev, masked[start - 1]) || allows(exception.next, masked[end]))
    ) {
      continue;
    }
    found.push({
      start,
      end,
      wrong: rule.wrong,
      right: rule.right,
      kind: 'word',
      level: levelOf(rule.tier, strict, masked, start, end),
      key: rule.key,
    });
  }
  return found;
}

const LEVEL_RANK = { block: 2, hint: 1 };

/**
 * 候选不按「先看到谁就选谁」淘汰，而是先收集全，再按
 * 拦截级 > 提示级、更长 > 更短、更靠前 > 更靠后的顺序贪心选择，
 * 最后丢掉与已选片段重叠的候选。否则像「了草」（提示）会先占住
 * 「草管人命」（拦截）的一个字，把真正的拦截挤掉。
 * @param {{ start: number, end: number, level: 'block' | 'hint', order: number }[]} candidates
 */
function resolveOverlaps(candidates) {
  const ordered = candidates.slice().sort((a, b) =>
    (LEVEL_RANK[b.level] - LEVEL_RANK[a.level])
    || ((b.end - b.start) - (a.end - a.start))
    || (a.start - b.start)
    || (a.order - b.order));
  const accepted = [];
  for (const candidate of ordered) {
    if (accepted.some(issue => candidate.start < issue.end && candidate.end > issue.start)) continue;
    accepted.push(candidate);
  }
  return accepted;
}

/**
 * @param {string} masked
 * @param {number} start
 * @param {Set<string>} ignored
 * @param {boolean} strict
 */
function matchDoubling(masked, start, ignored, strict) {
  const pair = masked.slice(start, start + 2);
  if (pair.length !== 2 || pair[0] !== pair[1]) return null;
  if (!DOUBLES_SET.has(pair)) return null;
  const key = issueKey(pair, pair[0]);
  if (ignored.has(key)) return null;
  const exception = EXCEPTIONS[pair];
  if (
    exception &&
    (allows(exception.prev, masked[start - 1]) || allows(exception.next, masked[start + 2]))
  ) {
    return null;
  }
  return {
    start,
    end: start + 2,
    wrong: pair,
    right: pair[0],
    kind: 'doubling',
    level: levelOf('hint', strict, masked, start, start + 2),
    key,
  };
}

/** @param {unknown} value */
export function clampTolerance(value) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(100, Math.max(0, number));
}

/**
 * 校验一段输入。
 *
 * @param {string} text
 * @param {{ tolerance?: number, ignored?: string[], strict?: boolean }} [options]
 */
export function analyzeText(text, options = {}) {
  const source = typeof text === 'string' ? text : '';
  const tolerance = clampTolerance(options.tolerance);
  const strict = options.strict === true;
  const ignored = new Set(Array.isArray(options.ignored) ? options.ignored : []);
  const masked = maskText(source);

  /** @type {{ start: number, end: number, wrong: string, right: string, kind: 'word' | 'doubling', level: 'block' | 'hint', key: string, order: number }[]} */
  const wordCandidates = [];
  for (let i = 0; i < masked.length; i += 1) {
    for (const rule of matchRules(masked, i, ignored, strict)) {
      wordCandidates.push({ ...rule, order: wordCandidates.length });
    }
    const doubling = matchDoubling(masked, i, ignored, strict);
    if (doubling) wordCandidates.push({ ...doubling, order: wordCandidates.length });
  }
  const issues = resolveOverlaps(wordCandidates);

  for (const rule of CONTEXT_RULES) {
    rule.re.lastIndex = 0;
    let match;
    while ((match = rule.re.exec(masked)) !== null) {
      if (match[0].length === 0) {
        rule.re.lastIndex += 1;
        continue;
      }
      const start = match.index;
      const end = start + match[0].length;
      if (issues.some(issue => start < issue.end && end > issue.start)) continue;
      const right = typeof rule.right === 'function' ? rule.right(match) : rule.right;
      if (ignored.has(`${match[0]}|${right}`)) continue;
      issues.push({
        start,
        end,
        wrong: match[0],
        right,
        kind: 'context',
        level: rule.level === 'block' ? 'block' : 'hint',
        key: `${match[0]}|${right}`,
      });
    }
  }
  issues.push(...findEnglishIssues(masked, ignored));
  issues.sort((a, b) => a.start - b.start || a.end - b.end);

  let effectiveChars = 0;
  for (let i = 0; i < masked.length; i += 1) {
    if (isChinese(masked[i])) effectiveChars += 1;
  }

  const blockingCount = issues.reduce((n, issue) => n + (issue.level === 'block' ? 1 : 0), 0);
  const hintCount = issues.length - blockingCount;
  const rateRaw = effectiveChars === 0 ? 0 : (blockingCount / effectiveChars) * 100;

  return {
    issues,
    issueCount: issues.length,
    blockingCount,
    hintCount,
    effectiveChars,
    rate: Math.round(rateRaw * 100) / 100,
    rateRaw,
    tolerance,
    blocked: blockingCount > 0 && rateRaw > tolerance + 1e-9,
    textLength: source.length,
  };
}
