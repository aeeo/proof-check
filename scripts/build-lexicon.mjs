/**
 * 生成 src/generated.js：常用词 × 同音/形近替换 = 「错形 → 正确写法」。
 *
 *   node scripts/build-lexicon.mjs --dict dict.txt --pinyin pinyin.txt \
 *        [--sessions ~/.dsh/sessions] [--repo <语料目录>] [--cap 6000]
 *
 * 数据来源（两条 curl 就能拿到）：
 *   jieba 词频表   https://raw.githubusercontent.com/fxsjy/jieba/master/jieba/dict.txt
 *   pinyin-data    https://raw.githubusercontent.com/mozillazg/pinyin-data/master/pinyin.txt
 *
 * 只保留"换完不是词"的组合，再用真实语料筛掉三类误报来源：
 *   1. 换完其实是真词（词表里有，且不是低频垃圾）——不是错字；
 *   2. 在语料里高频出现——那是正常说法；
 *   3. 在语料里出现的位置大多跨着词边界（前一字+错形、或错形+后一字本身成词）
 *      ——那是"两个正常词挨在一起"，不是错字。
 *
 * 另外跳过含多音字的原字替换：重/长/行/了 这类字，按单一读音去换会造出大量
 * 假同音（重新 → 种新），而"种新"恰好是"这种新的"里的跨词片段。
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] ? argv[at + 1] : fallback;
};
const DICT = opt('dict', 'dict.txt');
const PINYIN = opt('pinyin', 'pinyin.txt');
const SESSIONS = opt('sessions', join(homedir(), '.dsh', 'sessions'));
const REPO = opt('repo', '');
const CAP = Number(opt('cap', '12000'));
// 输出路径固定落在插件目录里，跟当前工作目录无关
const OUTPUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'generated.js');

const CJK_WORD = /^[\u4e00-\u9fa5]{2,3}$/u;
const REAL_WORD_MIN = 500; // jieba 里 500 以下多是词表垃圾（自已、时侯、坐位…）
const BAD_POS = new Set(['nr', 'ns', 'nt', 'nz', 'nw', 'x', 'an', 'i', 'l']);
const SHAPE = ['己已巳', '未末', '戌戍', '天夭', '千干', '刀刁', '日曰', '木本', '人入', '用甩', '兔免', '鸟乌', '于干', '刺剌', '折拆', '拔拨', '籍藉'];

/* ------------------------------ 数据 ------------------------------ */

const words = new Map();
for (const line of (await readFile(DICT, 'utf8')).split('\n')) {
  const parts = line.trim().split(/\s+/u);
  if (parts.length !== 3 || !CJK_WORD.test(parts[0])) continue;
  const freq = Number(parts[1]);
  const prev = words.get(parts[0]);
  if (!prev || prev.freq < freq) words.set(parts[0], { freq, pos: parts[2] });
}

const charFreq = new Map();
for (const [word, { freq }] of words) {
  for (const char of word) charFreq.set(char, (charFreq.get(char) ?? 0) + freq);
}
const ranked = [...charFreq].sort((a, b) => b[1] - a[1]).map(([char]) => char);
const COMMON = new Set(ranked.slice(0, 3000));

const normalize = pinyin =>
  pinyin
    .replace(/ü/gu, 'v')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ng$/u, 'n'); // 前后鼻音算同音：应该 yin ≈ 因 yin

const readings = new Map();
for (const line of (await readFile(PINYIN, 'utf8')).split('\n')) {
  const match = /^U\+([0-9A-Fa-f]+):\s*([^#]+)/u.exec(line.trim());
  if (!match) continue;
  const char = String.fromCodePoint(Number.parseInt(match[1], 16));
  const list = match[2].split(',').map(item => normalize(item.trim())).filter(Boolean);
  if (list.length) readings.set(char, list);
}
const polyphonic = new Set([...readings].filter(([, list]) => new Set(list).size > 1).map(([char]) => char));

const byPinyin = new Map();
for (const char of COMMON) {
  const list = readings.get(char);
  if (!list) continue;
  const key = list[0];
  const bucket = byPinyin.get(key) ?? [];
  bucket.push(char);
  byPinyin.set(key, bucket);
}
const samePinyin = new Map();
for (const [char, list] of readings) {
  if (!COMMON.has(char)) continue;
  const bucket = (byPinyin.get(list[0]) ?? []).filter(other => other !== char).slice(0, 6);
  samePinyin.set(char, bucket);
}
const shape = new Map();
for (const group of SHAPE) {
  for (const char of group) {
    const set = shape.get(char) ?? new Set();
    for (const other of group) if (other !== char) set.add(other);
    shape.set(char, set);
  }
}

/* --------------------------- 候选错形 --------------------------- */

/** @type {Map<string, {right: string, freq: number}>} */
const candidates = new Map();
for (const [word, { freq, pos }] of words) {
  if (freq < 1500 || BAD_POS.has(pos)) continue;
  for (let i = 0; i < word.length; i += 1) {
    const char = word[i];
    if (!COMMON.has(char) || polyphonic.has(char)) continue;
    const alternatives = [...new Set([...(samePinyin.get(char) ?? []), ...(shape.get(char) ?? [])])];
    for (const alt of alternatives) {
      if (!COMMON.has(alt)) continue;
      const wrong = word.slice(0, i) + alt + word.slice(i + 1);
      if (wrong === word) continue;
      const real = words.get(wrong);
      if (real && real.freq >= REAL_WORD_MIN) continue;
      const prev = candidates.get(wrong);
      if (!prev || prev.freq < freq) candidates.set(wrong, { right: word, freq });
    }
  }
}
console.error(`候选错形 ${candidates.size}`);

/* --------------------------- 语料过滤 --------------------------- */

const wordSet = new Set([...words].filter(([, info]) => info.freq >= 200).map(([word]) => word));

async function* corpusChunks() {
  const walk = async (dir, out = []) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return out;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path, out);
      else if (entry.name.endsWith('.jsonl.zstd')) out.push(path);
      else if (/\.(md|txt)$/u.test(entry.name)) out.push(path);
    }
    return out;
  };
  const files = await walk(SESSIONS);
  for (const file of files) {
    try {
      yield zstdDecompressSync(await readFile(file)).toString('utf8');
    } catch {
      // 损坏或不是 zstd 的文件直接跳过。
    }
  }
  if (REPO) {
    for (const file of await walk(REPO)) {
      if (file.includes('dsh-proof-check')) continue;
      try {
        yield await readFile(file, 'utf8');
      } catch {
        // 忽略
      }
    }
  }
}

const stats = new Map();
const twoChar = new Set([...candidates.keys()].filter(key => key.length === 2));
const threeChar = new Set([...candidates.keys()].filter(key => key.length === 3));

for await (const text of corpusChunks()) {
  for (let i = 0; i < text.length - 3; i += 1) {
    const pair = text.slice(i, i + 2);
    let hit = null;
    if (twoChar.has(pair)) hit = pair;
    else {
      const triple = text.slice(i, i + 3);
      if (threeChar.has(triple)) hit = triple;
    }
    if (hit === null) continue;
    const stat = stats.get(hit) ?? { count: 0, straddle: 0 };
    stat.count += 1;
    if (stat.count <= 60) {
      // 跨词边界：前一字 + 错形首字 成词，或 错形末字 + 后一字 成词
      const left = text.slice(Math.max(0, i - 1), i + 1);
      const right = text.slice(i + hit.length - 1, i + hit.length + 1);
      if (wordSet.has(left) || wordSet.has(right)) stat.straddle += 1;
    }
    stats.set(hit, stat);
  }
}
console.error(`语料里出现过的错形 ${stats.size}`);

/* ---------------------------- 排序输出 ---------------------------- */

const kept = [];
for (const [wrong, info] of candidates) {
  const stat = stats.get(wrong);
  if (stat) {
    if (stat.count >= 20) continue;
    if (stat.straddle >= 1) continue;
  }
  kept.push({ wrong, right: info.right, freq: info.freq });
}
kept.sort((a, b) => b.freq - a.freq);

const lines = [];
const seen = new Set();
for (const { wrong, right } of kept) {
  if (seen.has(wrong)) continue;
  seen.add(wrong);
  lines.push(`${wrong}=${right}`);
  if (lines.length >= CAP) break;
}
lines.sort();

const header = `/**
 * 自动生成的「错形 → 正确写法」表。不要手改，改 scripts/build-lexicon.mjs 后重跑。
 *
 * 来源：jieba 词频表（词）+ pinyin-data（读音）。做法是拿常用词，把其中一个字换成
 * 同音字（前后鼻音算同音）或形近字，再丢掉三类结果：换完还是真词、在真实语料里
 * 高频出现、在语料里出现过跨词边界的位置。剩下 ${lines.length} 条。
 *
 * 所以这层只能"猜"：永远是提示级，不参与拦截，严格模式也不拦。
 * 一行一条，格式 错形=正确。
 */
const GENERATED_PAIRS = \`${lines.join('\n')}\`;

export { GENERATED_PAIRS };
`;
await writeFile(OUTPUT, header, 'utf8');
console.error(`写入 src/generated.js：${lines.length} 条`);
