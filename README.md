# Proof Check

DSH 输入框里的本地中英文校对。输入区工具行只留一枚轻量触发器：有确定错字时显示「N 处错字」，发送前先提醒；可疑用词和英文拼写只显示「N 条建议」，不挡你发送。

只支持 DeepSeek Harness（DSH）的 Web / Desktop 会话输入框。检测全部在浏览器本地完成，不联网、不调模型、不改写、不上传你的草稿。

## 安装

在 DSH 0.3.0-rc.2 上验证通过。

- **DSH Desktop**：打开「插件管理」，安装 `dsh-proof-check`；本地源码调试时在安装源里填本目录的绝对路径。Desktop profile 由应用托管，不要直接用 `dsh plugin --profile desktop` 修改。
- **DSH Web / CLI**：

  ```bash
  dsh plugin --profile <profile> add dsh-proof-check
  # 或从本地源码安装：
  dsh plugin --profile <profile> add "<插件目录绝对路径>"
  ```

装完刷新页面（或重启 DSH）。客户端 bundle 在页面加载时注入，输入框工具行（模型选择器左侧）出现「校对」触发器即安装成功。按钮和面板直接使用 DSH 的主题色与表面样式，随 DSH 蓝色主色和明暗主题同步。

从旧名 `dsh-typo-guard` 升级：原设置和忽略词会从旧的 `localStorage` key 自动迁移到 `dsh-proof-check`，不需要手动清理。

## 用起来是什么样

- **输入时**：命中确定错字 → 「N 处错字」；只有建议 → 「N 条建议」；没问题 → 「校对」；在设置里关掉 → 「校对已关」且不再检查。
- **发送前**：只对「确定错字」设闸。默认容错率 0%，有一处就拦；提示级（同音/形近、上下文猜测）永远不拦，严格模式除外。
- **英文拼写**：只在输入框和面板里提示，永远不拦发送；不会和中文错字共享容错率。
- **被拦后**：面板列出每一处「错 → 对」。点某行可定位；点「误报」把它加入本地忽略表；点「仍要发送」放行当前输入框的当前这段文字。
- **面板**：没有关闭按钮。点面板外或按 Esc 自动收起；右上角是设置入口和校对总开关，设置页用「返回」回到面板。
- **设置**：校对开关、严格模式、在输入框标出建议（关闭后只保留面板列表）、忽略的词（可一键全部恢复）、容错率。
- **不打扰**：打开面板不会自动替换文字；你继续输入时面板自动收起；代码块、行内代码、URL、邮箱、HTML 标签和 `@提及` 不参与检查。

## 中文检测分层

中文没有词边界，单靠词表一定会误伤「两个正常词的交界处」（`所以经过` → `以经`、`一键全部` → `键全`、`这种新的` → `种新`）。所以按确定性分层，而不是按「像不像错别字」：

| 层 | 来源 | 例子 | 画线 | 参与拦截 |
| --- | --- | --- | --- | --- |
| 确定 | 手写词表，≥3 字（421 条） | `在接再厉`、`迫在眉捷`、`走头无路` | 黄色波浪线 | **是** |
| 确定 | 生成的常用词错形（4,500 条） | `武装里量`、`升产资料`、`武状力量` | 黄色波浪线 | **是** |
| 确定 | 上下文规则里的地点误用（1 条） | `我再厕所` → `我在厕所` | 黄色波浪线 | **是** |
| 提示 | 手写两字词（234 条）+ 功能词叠字（36 条） | `己经`、`在见`、`因该`、`的的` | 黄色虚线 | 否（严格模式或孤立时除外） |
| 提示 | 其余上下文规则（19 条） | `好把` → `好吧`、`给我吧github pull一下` → `给我把…`、`我门` → `我们` | 黄色虚线 | 否 |
| 提示 | 自动生成的同音/形近表（12,000 条，仅整段孤立时提示） | `时侯`、`自已`、`一值`、`既将` | 黄色虚线 | 否 |

规则：

- 只有「确定」层能参与发送闸门。默认容错率 0%，一处就够。
- 两字提示词**左右都不是汉字**（行首行尾、空格、标点）时，按确定级处理：此时它不可能是跨词片段。例如只输入「己经」。
- 打开严格模式后，手写的两字词参与拦截；自动生成的提示表永远只提示，避免高频误拦。
- 上下文规则（在/再、把/吧、做/作、座/坐、门/们、的/得、登录/登陆、启事/启示 等）共 20 条。只有「再 + 地点」参与拦截，其余都只是建议。
- 误报的常见正常搭配记录在 `src/rules.js` 的 `EXCEPTIONS` 中（如 `所以经常`、`现在在`、`我的的确确`、`一键全部`），命中时直接跳过。

自动表不是手写的：`scripts/build-lexicon.mjs` 用 jieba 词频表和 pinyin-data，把常用词的一个字换成同音/形近字，丢掉仍是真词的组合、多音字、语料里高频出现或跨词边界的组合，最后得到只配做提示的候选表。拦截用的四字表由 `scripts/build-blocklist.mjs` 生成：从 jieba 的常用四字词出发，每次换一个字，只保留错形本身不是真词、错形的字都在常用字范围内、且没有被手写表覆盖的候选（上限 4,500 条）。数据与许可说明见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

## 英文拼写

英文只在本地提示，不参与发送拦截。它和中文词表并行运行：

- **常见错拼表**（724 条）：`recieve → receive`、`teh → the`、`dont → don't`、`definately → definitely`。
- **未知小写词的单编辑建议**：与 20,000 个高频英文词只差一个字母、换位或增删时给出最常用候选（如 `wrod → word`、`writting → writing`、`documnet → document`）。
- **合法词允许表**：20,000 高频词 + 46,717 个常见英文词 + 开发/DSH 术语（`config`、`tokenizer`、`cordis` 等），避免把技术词当错拼。
- **跳过**：全大写缩写（`API`、`TEH`）、驼峰（`useState`）、带撇号的词（`don't`，错拼表里的 `dont` 除外）、代码块、行内代码、URL、邮箱和 `@提及`。
- **合法词同形键**：`fro`、`pleas`、`pah`、`usd`、`ned` 这类本身也是合法英文或常见缩写的错拼表键，运行时直接跳过，避免误报。

词表与错拼表来自 [dsh-spell-check](https://github.com/adithyanraj03/dsh-spell-check)（MIT），合法词扩展来自 [FrequencyWords](https://github.com/hermitdave/FrequencyWords)（MIT）；生成脚本是 `scripts/build-english-data.mjs`，许可见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

## 容错率怎么算

```text
rate = 需修正处数 / max(1, 有效中文字数) * 100
拦截 = 需修正处数 > 0 且 rate > 容错率
```

- 只统计确定级；提示级不计入分子。
- 有效中文字数只数汉字：代码块、行内代码、URL、邮箱、HTML 标签、`@提及`、英文、数字、标点和 emoji 都不算。
- 默认 `0%`：一处确定错字就拦；`100%`：只提示、不拦截。
- 边界是严格大于：问题率正好等于容错率时放行。

| 文本 | 命中 | 级别 | 有效字数 | 问题率 | 0% | 20% |
| --- | --- | --- | ---: | ---: | --- | --- |
| `这件事得在接再厉。` | 在接再厉 | 确定 | 8 | 12.5% | 拦截 | 放行 |
| `我己经做完了` | 己经 | 提示 | 6 | 0% | 放行 | 放行 |
| `己经` | 己经（孤立） | 确定 | 2 | 50% | 拦截 | 拦截 |

## 隐私

- 运行时没有任何网络请求、遥测或账号依赖；没有外部字体/脚本，图标是随包携带的 SVG。
- 草稿文本只在当前页面的内存里处理，不写入 `localStorage`、不离开浏览器。
- 持久化仅保存设置与忽略词，key 为 `dsh-proof-check.settings.v2`；会只读迁移 `dsh-proof-check.settings.v1` 和旧包的 `dsh-typo-guard.settings.v2` / `v1`。
- `scripts/mine-corpus.mjs` 和 `scripts/build-lexicon.mjs` 是开发期脚本，会读取你本机的语料/词典，只在手动运行时执行，不会随插件运行，也不包含在 npm 运行时文件里。

## 已知限制

- 中文是词典 + 规则 + 上下文搭配的启发式校对，不是语法/语义/事实/风格检查；会漏报，也会误报。英文只做本地拼写提示（常见错拼表 + 高频词单编辑建议），不做语法、大小写和专有名词检查，也不拦截发送。
- 中文不管漏字/多字，也不自动改写。常见两字同音错（如 `己经`）默认只提示；要拦就开启严格模式。
- 只拦前端输入手势（Enter / 发送按钮）。DSH 本地 HTTP API、其他客户端、直接调 API 都不受约束；Host 侧目前是空 `apply()`，没有服务端硬闸。
- 触发器通过 DSH 客户端 `conversation.input.right` 插槽渲染，不覆盖输入框；发送按钮和输入框文本仍通过 `[data-composer-card]`、`contenteditable`、按钮标签等 DOM 特征识别，DSH 大改版后可能需要适配。
- 画线使用 CSS Custom Highlight，不往编辑器 DOM 里插节点，所以不会破坏撤销栈和输入法；代价是不能一键替换。
- 忽略词按「错词|建议」精确匹配，忽略一个词会忽略它的所有出现；设置只保存在当前浏览器，不跨设备同步。

## 开发

```bash
node build.mjs               # src/*.js -> client.js（构建产物，不要手改）
node --test                  # 56 个用例：检测器 44 + 客户端桩 10 + 放行状态 2
node --check client.js
```

浏览器端到端（需要 DSH 测试 profile + 开了远程调试端口的 Chrome）：

```bash
DSH_TEST_URL="http://127.0.0.1:61234/?token=..." node scripts/cdp-e2e.mjs
```

测试 profile 需要配好可用模型（否则发送键禁用），脚本会自动关闭「预览版说明」。覆盖拦截、误报解拦、提示放行、「仍要发送」范围、`role=button` 发送控件、插槽位置与主题色检查，以及新 UI（面板/设置/总开关/点外关闭/输入收起）。

```text
proof-check/
  index.js                 Host 半区（空 apply，只提供插件身份）
  client.js                构建产物
  cordis.patch.yml         bundle patch
  build.mjs                拼接源文件
  src/rules.js             手写词表 + 分级 + 例外表
  src/block-curated.js     人工校订的成语/固定搭配拦截表
  src/hint-curated.js      人工校订的两字提示表
  src/block-generated.js   生成的常用词拦截表（勿手改）
  src/english.js           英文拼写检测（纯函数）
  src/english-data.js      生成的英文词表与错拼表（勿手改）
  src/context.js           上下文规则（20 条）
  src/generated.js         自动生成的同音/形近表（勿手改）
  src/detector.js          掩码、重叠优先级、上下文扫描、容错率（纯函数）
  src/bypass.js            「仍要发送」放行状态（绑定输入框 + 当前文本）
  src/ui.js                客户端 UI + 发送闸门
  test/                    Node 单测与 DOM 桩
  scripts/build-lexicon.mjs  生成提示用的同音/形近表
  scripts/build-blocklist.mjs 生成四字拦截表
  scripts/build-english-data.mjs 生成英文词表与错拼表
  scripts/mine-corpus.mjs    语料误报体检
  scripts/cdp-e2e.mjs        Chrome 端到端
  data/                    英文源词表与错拼表
  docs/DETAIL.md           设计说明与边界
  THIRD_PARTY_NOTICES.md   第三方词典许可
```

更多设计取舍和边界见 [docs/DETAIL.md](./docs/DETAIL.md)。

## License

MIT。`src/generated.js` 的数据来源与许可见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
