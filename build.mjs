/**
 * 把 src/ 下的源文件拼成 client.js。
 *
 * 拼接方式是把 src/ 下的文件按依赖顺序塞进 DSH 的客户端模块工厂里，源文件里
 * 不能有运行时的 import / export —— 单测用的 ESM 语法会被这里剥掉，ui.js 是
 * 纯函数体片段。
 * 任何漏网的模块语法都会直接抛错，不会产出坏包。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const SOURCES = [
  'src/block-curated.js',
  'src/hint-curated.js',
  'src/block-generated.js',
  'src/rules.js',
  'src/generated.js',
  'src/context.js',
  'src/english-data.js',
  'src/english.js',
  'src/detector.js',
  'src/bypass.js',
  'src/ui.js',
];

/** @param {string} source @param {string} name */
function toFragment(source, name) {
  const body = source
    .replace(/^export \{[\s\S]*?\};[ \t]*$/gm, '')
    .replace(/^export /gm, '')
    .replace(/^import [^\n]*\n/gm, '');
  const leak = body.match(/^[ \t]*(?:import|export)\b/m);
  if (leak) throw new Error(`${name} 里还有未处理的模块语法：${leak[0].trim()}`);
  return body.trim();
}

const fragments = [];
for (const file of SOURCES) {
  const source = await readFile(join(root, file), 'utf8');
  fragments.push(toFragment(source, file));
}

const indent = body => body.split('\n').map(line => (line ? `    ${line}` : '')).join('\n');

const banner = [
  '/*',
  ' * 由 build.mjs 生成，不要直接改这个文件。',
  ' * 源码：src/ 下的词表、上下文、检测器、放行状态与界面文件',
  ' */',
].join('\n');

const bundle = `${banner}
window.__ModuleLoader__.load({
  id: 'dsh-proof-check',
  factory(require) {
    const React = require('react');
    const { createPortal } = require('react-dom');
    const { useEffect, useRef, useState, useSyncExternalStore } = React;

${fragments.map(indent).join('\n\n')}

    // Cordis 插件的模块契约：通过插槽挂到 DSH 输入区，文案走客户端 locale。
    return { inject: ['slots', 'locale'], apply };
  },
});
`;

await writeFile(join(root, 'client.js'), bundle, 'utf8');
console.log(`built client.js (${Buffer.byteLength(bundle, 'utf8')} bytes, ${bundle.split('\n').length} lines)`);
