/**
 * 生成 src/english-data.js。
 *
 * 数据来源（MIT）：
 * - data/english-words.txt：2 万个按词频排序的英文词，来自
 *   https://github.com/adithyanraj03/dsh-spell-check
 * - data/english-typos.tsv：手工整理的常见拼写错误 → 正确写法
 * - data/english-allowlist.txt：4.6 万个额外合法英文词，来自
 *   https://github.com/hermitdave/FrequencyWords （en_50k，MIT）
 *
 * 修改词表或错拼表后运行：
 *   node scripts/build-english-data.mjs
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const words = (await readFile(join(root, 'data/english-words.txt'), 'utf8'))
  .split(/\r?\n/)
  .map(word => word.trim().toLowerCase())
  .filter(word => /^[a-z]+$/.test(word));
const uniqueWords = [...new Set(words)];
const allowList = (await readFile(join(root, 'data/english-allowlist.txt'), 'utf8'))
  .split(/\r?\n/)
  .map(word => word.trim().toLowerCase())
  .filter(word => /^[a-z]+$/.test(word));
const uniqueAllowList = [...new Set(allowList)];
const typoLines = (await readFile(join(root, 'data/english-typos.tsv'), 'utf8'))
  .split(/\r?\n/)
  .filter(line => line && !line.startsWith('#'));
const typos = new Map();
for (const line of typoLines) {
  const [wrong, right] = line.split('\t');
  if (!/^[a-z]{3,}$/.test(wrong ?? '') || !right) continue;
  if (wrong === right) continue;
  typos.set(wrong, right);
}

const body = `/**
 * 自动生成，不要手改。修改 data/english-*.txt|tsv 后运行
 * node scripts/build-english-data.mjs。
 *
 * 词表与错拼表来源：adithyanraj03/dsh-spell-check（MIT），
 * 合法词扩展来源：hermitdave/FrequencyWords（MIT），
 * 详见 THIRD_PARTY_NOTICES.md。
 */
export const ENGLISH_WORDS = ${JSON.stringify(uniqueWords.join('\n'))};
export const ENGLISH_ALLOWLIST = ${JSON.stringify(uniqueAllowList.join('\n'))};
export const ENGLISH_TYPOS = {
${[...typos.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([wrong, right]) => `  ${wrong}: ${JSON.stringify(right)},`).join('\n')}
};
`;
await writeFile(join(root, 'src/english-data.js'), body, 'utf8');
console.log(`built src/english-data.js (${uniqueWords.length} words, ${uniqueAllowList.length} allowlist, ${typos.size} typos)`);
