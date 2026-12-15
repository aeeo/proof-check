/**
 * 把 src/ 下的源文件拼成 client.js。
 *
 * 拼接方式是把三个文件按顺序塞进 DSH 的客户端模块工厂里，所以源文件里不能有
 * 运行时的 import / export —— rules.js 和 detector.js 只允许用 ESM 语法给自己
 * 做单测（末尾的 export 会被这里剥掉），ui.js 是纯函数体片段。
 * 任何漏网的模块语法都会直接抛错，不会产出坏包。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const SOURCES = [
  'src/rules.js',
  'src/generated.js',
  'src/context.js',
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
  ' * 源码：src/rules.js + src/generated.js + src/context.js + src/detector.js + src/bypass.js + src/ui.js',
  ' */',
].join('\n');

const bundle = `${banner}
window.__ModuleLoader__.load({
  id: 'dsh-proof-check',
  factory(require) {
    const React = require('react');
    const { createPortal } = require('react-dom');
    const { createRoot } = require('react-dom/client');
    const { useEffect, useRef, useState, useSyncExternalStore } = React;

${fragments.map(indent).join('\n\n')}

    // Cordis 插件的模块契约：没有要注入的服务，只提供 apply。
    return { inject: [], apply };
  },
});
`;

await writeFile(join(root, 'client.js'), bundle, 'utf8');
console.log(`built client.js (${Buffer.byteLength(bundle, 'utf8')} bytes, ${bundle.split('\n').length} lines)`);
