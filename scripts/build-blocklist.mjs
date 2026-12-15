/**
 * 生成 src/block-generated.js：高频四字固定短语（成语/熟语）的单个同音错字。
 *
 *   node scripts/build-blocklist.mjs --dict dict.txt --pinyin pinyin.txt \
 *        [--mapull word.json] [--cap 4500] [--min-freq 10] [--common 3500]
 *
 * 数据来源：
 *   jieba 词频表   https://raw.githubusercontent.com/fxsjy/jieba/master/jieba/dict.txt
 *   pinyin-data    https://raw.githubusercontent.com/mozillazg/pinyin-data/master/pinyin.txt
 *   mapull 词典    https://github.com/mapull/chinese-dictionary（可选，只拿来排除真词）
 *
 * 规则：只取 jieba 词性为 i/l、频次 >= minFreq 的四字词；原字与替换字都必须是
 * 常见字且无多音，整字同音（去声调、保留前后鼻音）；替换后不是 jieba / mapull
 * 真词，也不能是 2+2 常见词拼接或 1+3 / 3+1 常见词拼接。输出只含错形和正形。
 * 生成结果会先落盘再人工过一遍误报样本。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLOCK_RULES, HINT_RULES } from '../src/rules.js';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] ? argv[at + 1] : fallback;
};
const DICT = opt('dict', 'dict.txt');
const PINYIN = opt('pinyin', 'pinyin.txt');
const MAPULL = opt('mapull', '');
const CAP = Number(opt('cap', '4500'));
const MIN_FREQ = Number(opt('min-freq', '10'));
const COMMON_COUNT = Number(opt('common', '3500'));
const OUTPUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'block-generated.js');

const normalize = pinyin =>
  pinyin
    .replace(/ü/gu, 'v')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();

const words = new Map();
const charFreq = new Map();
for (const line of (await readFile(DICT, 'utf8')).split('\n')) {
  const parts = line.trim().split(/\s+/u);
  if (parts.length !== 3) continue;
  const [word, rawFreq, pos] = parts;
  const freq = Number(rawFreq);
  if (!Number.isFinite(freq)) continue;
  const prev = words.get(word);
  if (!prev || prev.freq < freq) words.set(word, { freq, pos });
  for (const ch of word) charFreq.set(ch, (charFreq.get(ch) ?? 0) + freq);
}

const ranked = [...charFreq].sort((a, b) => b[1] - a[1]).map(([ch]) => ch);
const common = new Set(ranked.slice(0, COMMON_COUNT));
const charRank = new Map(ranked.map((ch, i) => [ch, i]));

const readings = new Map();
for (const line of (await readFile(PINYIN, 'utf8')).split('\n')) {
  const match = /^U\+([0-9A-Fa-f]+):\s*([^#]+)/u.exec(line.trim());
  if (!match) continue;
  const char = String.fromCodePoint(Number.parseInt(match[1], 16));
  const list = [...new Set(match[2].split(',').map(item => normalize(item.trim())).filter(Boolean))];
  if (list.length) readings.set(char, list);
}
const polyphonic = new Set([...readings].filter(([, list]) => list.length > 1).map(([char]) => char));

const byPinyin = new Map();
for (const char of common) {
  if (!readings.has(char) || polyphonic.has(char)) continue;
  const pinyin = readings.get(char)[0];
  const bucket = byPinyin.get(pinyin) ?? [];
  bucket.push(char);
  byPinyin.set(pinyin, bucket);
}
for (const list of byPinyin.values()) list.sort((a, b) => (charRank.get(a) ?? 1e9) - (charRank.get(b) ?? 1e9));

let mapullWords = new Set();
if (MAPULL) {
  const list = JSON.parse(await readFile(MAPULL, 'utf8'));
  mapullWords = new Set(list.map(item => item.word));
}

const existing = new Set([...BLOCK_RULES, ...HINT_RULES].map(([wrong]) => wrong));
const out = [];

/**
 * 正常文本里「两个词挨在一起」的片段不能当错字拦截。
 * 例如错形如果刚好能拆成两个各自常用的真词（1+3、2+2、3+1，如「在|进一步」），
 * 那更像是两个正常词挨在一起，不是错字；这种写法在新闻语料里真的会出现。
 * @param {string} text
 * @param {number} min
 * @returns {boolean}
 */
function segmentedAsWords(text, min = 100) {
  const chars = [...text];
  if (chars.length !== 4) return false;
  for (let cut = 1; cut <= 3; cut += 1) {
    const left = words.get(chars.slice(0, cut).join(''));
    const right = words.get(chars.slice(cut).join(''));
    if (left && right && left.freq >= min && right.freq >= min) return true;
  }
  return false;
}

for (const [word, info] of words) {
  const chars = [...word];
  if (chars.length !== 4 || !/^[\u3400-\u9fff]{4}$/u.test(word)) continue;
  if (!['i', 'l'].includes(info.pos) || info.freq < MIN_FREQ) continue;
  if (chars.some(ch => polyphonic.has(ch) || !common.has(ch))) continue;
  for (let i = 0; i < 4; i += 1) {
    const pinyin = readings.get(chars[i])?.[0];
    const alt = (byPinyin.get(pinyin) ?? []).find(ch => ch !== chars[i]);
    if (!alt) continue;
    const wrong = chars.slice(0, i).join('') + alt + chars.slice(i + 1).join('');
    if (words.has(wrong) || mapullWords.has(wrong) || existing.has(wrong)) continue;
    if (segmentedAsWords(wrong)) continue;
    out.push({ wrong, right: word, freq: info.freq });
  }
}

// 同一个错形可能由不同正形生成，保留词频更高的正形。
const deduped = new Map();
for (const item of out) {
  const prev = deduped.get(item.wrong);
  if (!prev || prev.freq < item.freq) deduped.set(item.wrong, item);
}
const picked = [...deduped.values()]
  .sort((a, b) => b.freq - a.freq || a.wrong.localeCompare(b.wrong, 'zh-Hans-CN'))
  .slice(0, CAP);

const lines = picked.map(({ wrong, right }) => `  ['${wrong}', '${right}'],`).join('\n');
const content = `/**
 * 代码生成文件，不要手改：node scripts/build-blocklist.mjs --dict dict.txt --pinyin pinyin.txt
 *
 * 四字固定短语的单字同音错形。由 jieba 词频表（MIT）和 pinyin-data（MIT）生成，
 * 生成后用 mapull/chinese-dictionary 词表与正常语料人工审查过；命中时默认按 block 拦截。
 * 共 ${picked.length} 条。
 */
export const GENERATED_BLOCK_PAIRS = [
${lines}
];
`;
await writeFile(OUTPUT, content, 'utf8');
console.log(`写入 ${OUTPUT}: ${picked.length} 条（${MIN_FREQ} <= 原词频次, cap=${CAP}）`);
