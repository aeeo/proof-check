/**
 * 语料统计：把词表里的每一条拿去真实中文里跑一遍，看它会不会撞上正常用法。
 *
 * 用途：EXCEPTIONS 表就是靠这个工具挑出来的——凡是能在正常句子里出现的错词，
 * 说明它更像是「两个正常词的交界」而不是错别字，必须给相邻字加例外，或者降级。
 *
 *   node scripts/mine-corpus.mjs                     # 只扫 ~/.dsh/sessions 里的历史消息
 *   node scripts/mine-corpus.mjs --dir <语料目录>     # 再加一个目录（.md/.txt/.html）
 *   node scripts/mine-corpus.mjs --json out.json      # 落盘报告
 *
 * 报告里每条命中都带前后各一个字和几个上下文样本，人工过一遍就能判断。
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { BLOCK_RULES, HINT_RULES, DOUBLES } from '../src/rules.js';

const args = process.argv.slice(2);
const dirs = [];
let jsonPath = null;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--dir' && args[i + 1]) dirs.push(args[++i]);
  else if (args[i] === '--json' && args[i + 1]) jsonPath = args[++i];
}

const SESSION_ROOT = join(homedir(), '.dsh', 'sessions');
const TEXT_EXT = /\.(md|txt|html)$/iu;
const SAMPLES = 6;

const rules = [
  ...BLOCK_RULES.map(([wrong, right]) => ({ wrong, right })),
  ...HINT_RULES.map(([wrong, right]) => ({ wrong, right })),
  ...DOUBLES.map(wrong => ({ wrong, right: wrong[0] })),
];

const stats = new Map(rules.map(rule => [rule.wrong, { wrong: rule.wrong, right: rule.right, hits: 0, prev: new Map(), next: new Map(), samples: [] }]));

/** @param {string} text */
function feed(text) {
  for (const rule of rules) {
    const entry = stats.get(rule.wrong);
    let from = 0;
    for (;;) {
      const at = text.indexOf(rule.wrong, from);
      if (at < 0) break;
      entry.hits += 1;
      const prev = at > 0 ? text[at - 1] : '·';
      const next = text[at + rule.wrong.length] ?? '·';
      entry.prev.set(prev, (entry.prev.get(prev) ?? 0) + 1);
      entry.next.set(next, (entry.next.get(next) ?? 0) + 1);
      if (entry.samples.length < SAMPLES) {
        entry.samples.push(text.slice(Math.max(0, at - 12), at + rule.wrong.length + 12).replace(/\n/gu, '⏎'));
      }
      from = at + rule.wrong.length;
    }
  }
}

async function walkSessions(dir, out = []) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walkSessions(path, out);
    else if (entry.name.endsWith('.jsonl.zstd')) out.push(path);
  }
  return out;
}

async function walkText(dir, out = []) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walkText(path, out);
    else if (TEXT_EXT.test(entry.name)) out.push(path);
  }
  return out;
}

let corpusBytes = 0;
let parts = 0;

for (const file of await walkSessions(SESSION_ROOT)) {
  let buffer;
  try {
    buffer = zstdDecompressSync(await readFile(file));
  } catch {
    continue;
  }
  corpusBytes += buffer.length;
  for (const line of buffer.toString('utf8').split('\n')) {
    if (!line.includes('/message')) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type !== 'user/message' && event.type !== 'assistant/message') continue;
    for (const part of event.data?.content ?? []) {
      if (part?.type === 'text' && typeof part.text === 'string') {
        parts += 1;
        feed(part.text);
      }
    }
  }
}

for (const dir of dirs) {
  for (const file of await walkText(dir)) {
    if (file.includes('dsh-proof-check')) continue;
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    corpusBytes += text.length;
    feed(text);
  }
}

const hits = [...stats.values()].filter(entry => entry.hits > 0).sort((a, b) => b.hits - a.hits);
const report = {
  corpusBytes,
  parts,
  rules: rules.length,
  hits: hits.map(entry => ({
    wrong: entry.wrong,
    right: entry.right,
    hits: entry.hits,
    prev: [...entry.prev].sort((a, b) => b[1] - a[1]).slice(0, 8),
    next: [...entry.next].sort((a, b) => b[1] - a[1]).slice(0, 8),
    samples: entry.samples,
  })),
};

console.log(`语料 ${(corpusBytes / 1048576).toFixed(1)} MB / ${parts} 段消息 / ${rules.length} 条规则`);
console.log(`有命中的规则：${hits.length} 条\n`);
for (const entry of report.hits) {
  const prev = entry.prev.map(([char, count]) => `${char}${count}`).join(' ');
  const next = entry.next.map(([char, count]) => `${char}${count}`).join(' ');
  console.log(`${entry.wrong} → ${entry.right}  ×${entry.hits}`);
  console.log(`  前字 ${prev}`);
  console.log(`  后字 ${next}`);
  for (const sample of entry.samples.slice(0, 2)) console.log(`  · ${sample}`);
  console.log('');
}

if (jsonPath) {
  await writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`报告已写入 ${jsonPath}`);
}
