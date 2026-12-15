import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeText, issueKey, maskText, isChinese } from '../src/detector.js';
import { BLOCK_RULES, HINT_RULES, NO_HINT } from '../src/rules.js';
import { GENERATED_PAIRS } from '../src/generated.js';
import { GENERATED_BLOCK_PAIRS } from '../src/block-generated.js';

const words = result => result.issues.map(issue => issue.wrong);

test('三字以上的确定错误参与拦截', () => {
  const result = analyzeText('在接再厉，迫在眉捷，走头无路', { tolerance: 0 });
  assert.deepEqual(words(result), ['在接再厉', '迫在眉捷', '走头无路']);
  assert.equal(result.blockingCount, 3);
  assert.equal(result.hintCount, 0);
  assert.equal(result.blocked, true);
  for (const issue of result.issues) assert.equal(issue.level, 'block');
});

test('两字词只提示，不参与拦截', () => {
  const text = '我己经做完了';
  const result = analyzeText(text, { tolerance: 0 });
  assert.deepEqual(words(result), ['己经']);
  assert.equal(result.issues[0].level, 'hint');
  assert.equal(result.blockingCount, 0);
  assert.equal(result.hintCount, 1);
  assert.equal(result.blocked, false);
});

test('两字词被非汉字完全包围时升级为拦截', () => {
  const result = analyzeText('己经', { tolerance: 0 });
  assert.equal(result.issues[0].level, 'block');
  assert.equal(result.blocked, true);

  // 左右任一邻居是汉字，就退回提示级
  assert.equal(analyzeText('好，己经', { tolerance: 0 }).blocked, true);
  assert.equal(analyzeText('我己经', { tolerance: 0 }).blocked, false);
});

test('严格模式让两字词也参与拦截', () => {
  const result = analyzeText('我己经做完了', { tolerance: 0, strict: true });
  assert.equal(result.issues[0].level, 'block');
  assert.equal(result.blocked, true);
});

test('真实语料里的正常中文一律不拦截（误报回归）', () => {
  const normal = [
    '所以经过这里',
    '可以经理处理',
    '以及经常遇到的问题',
    '错误原因该由我负责',
    '早已后来居上',
    '立即然后重启服务',
    '这个键全部失效',
    '一键全部开启',
    '荷兰球队很强',
    '毫无耐心',
    '拓展新业务',
    '以防讯息泄露',
    '最佳奖励',
    '为了草木生长',
    '说明书片段',
    '困难到无法继续',
    '改善长期护理',
    '发展转型期',
    '一刻服务响应',
    '接洽当场',
    '了却实情',
    '现在在开会',
    '实实在在存在',
    '我的的确确不知道',
    '所以以后每个 worktree 都要 review',
  ];
  for (const text of normal) {
    const result = analyzeText(text, { tolerance: 0 });
    assert.equal(result.blocked, false, `误拦：${text} → ${words(result).join('、')}`);
  }
});

test('代码、URL、邮箱、HTML、@提及 不产生问题', () => {
  const text = [
    '看这个 `在接再厉` 代码',
    'https://example.com/在接再厉',
    'foo@example.com',
    '<span title="迫在眉捷">正文</span>',
    '@在接再厉 你好',
    '正文在接再厉',
  ].join('\n');
  const result = analyzeText(text);
  assert.deepEqual(words(result), ['在接再厉']);
  assert.equal(result.issues[0].start, text.lastIndexOf('在接再厉'));
});

test('掩码保持长度与换行', () => {
  const text = '```\n在接再厉\n```\n应该';
  const masked = maskText(text);
  assert.equal(masked.length, text.length);
  assert.equal(masked.includes('在接再厉'), false);
  assert.equal(masked.split('\n').length, text.split('\n').length);
});

test('功能词叠字只提示', () => {
  const result = analyzeText('这是美丽的的花园，谢谢，看看再说');
  assert.deepEqual(words(result), ['的的']);
  assert.equal(result.issues[0].kind, 'doubling');
  assert.equal(result.issues[0].level, 'hint');
  assert.equal(result.blocked, false);
});

test('容错率按等号放行，严格大于才拦', () => {
  const text = '迫在眉捷'; // 4 个汉字 1 处
  assert.equal(analyzeText(text, { tolerance: 25 }).blocked, false);
  assert.equal(analyzeText(text, { tolerance: 24.99 }).blocked, true);
  assert.equal(analyzeText(text, { tolerance: 0 }).blocked, true);
  assert.equal(analyzeText(text, { tolerance: 100 }).blocked, false);
});

test('容错率分母只数汉字', () => {
  const result = analyzeText('迫在眉捷 abc 123 ，。!', { tolerance: 0 });
  assert.equal(result.effectiveChars, 4);
  assert.equal(result.rate, 25);
});

test('标为误报后同一组词不再报', () => {
  const key = issueKey('在接再厉', '再接再厉');
  const result = analyzeText('在接再厉', { tolerance: 0, ignored: [key] });
  assert.equal(result.issueCount, 0);
  assert.equal(result.blocked, false);
});

test('最长匹配优先，且不重复报重叠片段', () => {
  const result = analyzeText('在接再厉');
  assert.deepEqual(words(result), ['在接再厉']);
  const text = '因该在接再厉，己经做好了';
  assert.deepEqual(words(analyzeText(text)), ['因该', '在接再厉', '己经']);
});

test('偏移可直接切回原文（含 emoji 代理对）', () => {
  const text = '😀迫在眉捷';
  const result = analyzeText(text);
  const issue = result.issues[0];
  assert.equal(text.slice(issue.start, issue.end), '迫在眉捷');
});

test('空文本、纯英文、纯标点都是干净的', () => {
  for (const text of ['', '   ', 'hello world', '12345', '，。！？', '😀😀']) {
    const result = analyzeText(text, { tolerance: 0 });
    assert.equal(result.issueCount, 0);
    assert.equal(result.blocked, false);
  }
  assert.equal(analyzeText(undefined).issueCount, 0);
  assert.equal(analyzeText(null).issueCount, 0);
});

test('容错率非法值归零，超界夹到 0–100', () => {
  assert.equal(analyzeText('在接再厉', { tolerance: -5 }).tolerance, 0);
  assert.equal(analyzeText('在接再厉', { tolerance: 999 }).tolerance, 100);
  assert.equal(analyzeText('在接再厉', { tolerance: 'abc' }).tolerance, 0);
});

test('只给建议，不改写原文', () => {
  const text = '在接再厉';
  const result = analyzeText(text);
  assert.equal(text, '在接再厉');
  assert.equal(result.issues[0].right, '再接再厉');
});

test('词表本身自洽：分层正确、无重复、无空右值', () => {
  const seen = new Set();
  for (const [wrong, right] of BLOCK_RULES) {
    assert.ok(wrong.length >= 3, `拦截级里出现了两字词：${wrong}`);
    assert.ok(right.length >= 2 && right !== wrong, `右值异常：${wrong}→${right}`);
    assert.equal(seen.has(wrong), false, `重复词条：${wrong}`);
    seen.add(wrong);
  }
  for (const [wrong, right] of HINT_RULES) {
    assert.equal(wrong.length, 2, `提示级里出现了非两字词：${wrong}`);
    assert.ok(right.length >= 2 && right !== wrong, `右值异常：${wrong}→${right}`);
    assert.equal(seen.has(wrong), false, `重复词条：${wrong}`);
    seen.add(wrong);
  }
  assert.ok(isChinese('中') && !isChinese('a') && !isChinese('，'));
});

/* ---------------- 上下文规则层 ---------------- */

test('功能字放错位置时按上下文判：我再厕所 → 我在厕所', () => {
  const result = analyzeText('我再厕所识别不到错别字', { tolerance: 0 });
  const issue = result.issues.find(item => item.wrong === '再');
  assert.ok(issue, '没有识别出「再 + 地点」');
  assert.equal(issue.right, '在');
  assert.equal(issue.level, 'block');
  assert.equal(result.blocked, true);
});

test('「再」后面跟地点：我再马桶上拉屎 → 我在马桶上拉屎', () => {
  const result = analyzeText('我再马桶上拉屎', { tolerance: 0 });
  const issue = result.issues.find(item => item.wrong === '再');
  assert.ok(issue, '没有识别出「再 + 马桶」');
  assert.equal(issue.right, '在');
  assert.equal(issue.level, 'block');
  assert.equal(result.blocked, true);
});

test('「再」后面跟地点：我再马路边等你 → 我在马路边等你；正确写法不误报', () => {
  const wrong = analyzeText('我再马路边等你', { tolerance: 0 });
  const issue = wrong.issues.find(item => item.wrong === '再');
  assert.ok(issue, '没有识别出「再 + 马路边」');
  assert.equal(issue.right, '在');
  assert.equal(issue.level, 'block');
  assert.equal(wrong.blocked, true);

  const right = analyzeText('我在马路边等你', { tolerance: 0 });
  assert.equal(right.issues.length, 0);
  assert.equal(right.blocked, false);
});

test('句末语气词把 → 吧', () => {
  assert.deepEqual(words(analyzeText('好把，那就这样')), ['好把']);
  assert.equal(analyzeText('好把').issues[0].right, '好吧');
});

test('把字句误写成吧：给我吧github pull一下 → 给我把github pull一下', () => {
  const result = analyzeText('给我吧github pull一下', { tolerance: 0 });
  const issue = result.issues.find(item => item.wrong === '吧');
  assert.ok(issue, '没有识别出「吧 + 动作对象」');
  assert.equal(issue.right, '把');
  assert.equal(issue.kind, 'context');
  assert.equal(issue.level, 'hint');
  assert.equal(result.blocked, false);

  assert.equal(analyzeText('我吧这个文件改一下').issues.find(item => item.wrong === '吧').right, '把');
  assert.equal(analyzeText('帮我吧github pull一下').issues.find(item => item.wrong === '吧').right, '把');
  assert.equal(analyzeText('给你吧这个文件发我').issues.find(item => item.wrong === '吧').right, '把');
});

test('把字句规则不误伤语气词「吧」', () => {
  for (const text of ['给我吧', '给我吧，这个你拿走', '你吧，我不知道', '好吧这样也可以', '算了吧']) {
    const result = analyzeText(text);
    assert.equal(result.issues.length, 0, `不该报：${text}`);
  }
});

test('人称代词复数：我门、他门 → 我们、他们', () => {
  const result = analyzeText('我门明天在说吧，他门都去');
  assert.deepEqual(words(result), ['我门', '他门']);
  assert.deepEqual(result.issues.map(item => item.right), ['我们', '他们']);
});

test('做/作、座/坐、得/的 这类按搭配判', () => {
  assert.equal(analyzeText('做为一名工程师').issues[0].right, '作为');
  assert.equal(analyzeText('作饭').issues[0].right, '做');
  assert.equal(analyzeText('座下来说').issues[0].right, '坐');
  assert.equal(analyzeText('坐位在哪').issues[0].right, '座');
  assert.equal(analyzeText('说的对').issues[0].right, '说得');
  assert.equal(analyzeText('说的对').issues[0].wrong, '说的');
});

test('上下文规则全部是提示级（除了「再 + 地点」）', () => {
  for (const text of ['我门', '知到', '好把', '一值', '因位', '既将', '在次确认']) {
    const result = analyzeText(text, { tolerance: 0 });
    assert.equal(result.blocked, false, `不该拦：${text}`);
  }
});

test('上下文规则不误伤常见搭配', () => {
  const normal = [
    '这个方案必须要评审',
    '这件事须要谨慎处理',
    '底座下表面有划痕',
    '插座着火后先断电',
    '这个底座好像装反了',
    '工作人员正在核对材料',
    '制作菜肴需要时间',
    '炒作饭圈话题没有意义',
    '合作社生意越来越好',
    '我做的多扩展架构需要文档',
    '我做的好事不值一提',
    '通知到位后再确认',
    '他门口放着一个快递',
    '乘坐椅子时要系好安全带',
    '团队在做用户研究',
    '他正在做品牌升级',
    '做品质管理不能只看数字',
    '做风险控制要先有预案',
  ];
  for (const text of normal) {
    const result = analyzeText(text, { tolerance: 0 });
    assert.equal(result.issueCount, 0, `误报：${text} → ${words(result).join('、')}`);
  }
});

test('上下文规则收紧后仍能抓到真正的错字', () => {
  for (const [text, wrong, right] of [
    ['请座下', '座', '坐'],
    ['他座着', '座', '坐'],
    ['我作饭', '作', '做'],
    ['说的对', '说的', '说得'],
    ['做的好', '做的', '做得'],
    ['我知到', '知到', '知道'],
    ['他门都去', '他门', '他们'],
  ]) {
    const result = analyzeText(text);
    const issue = result.issues.find(item => item.wrong === wrong);
    assert.ok(issue, `没抓到：${text}`);
    assert.equal(issue.right, right);
  }
});

test('新增的常见上下文错字只提示', () => {
  for (const [text, wrong, right] of [
    ['他好象不太高兴', '好象', '好像'],
    ['招聘启示贴在这里', '招聘启示', '招聘启事'],
    ['请先登陆系统', '登陆', '登录'],
    ['他激动得不能自己', '激动得不能自己', '激动得不能自已'],
  ]) {
    const result = analyzeText(text);
    const issue = result.issues.find(item => item.wrong === wrong);
    assert.ok(issue, `没抓到：${text}`);
    assert.equal(issue.right, right);
    assert.equal(issue.level, 'hint');
    assert.equal(result.blocked, false);
  }
});

test('新增上下文规则不误伤正常搭配', () => {
  for (const text of [
    '他的军舰登陆演习已经结束',
    '先登录系统再操作',
    '招聘启事发布在网站上',
    '他好像已经走了',
    '他不能自己决定这件事',
    '我激动得不能自已',
  ]) {
    const result = analyzeText(text, { tolerance: 0 });
    assert.equal(result.issueCount, 0, `误报：${text} → ${words(result).join('、')}`);
  }
});

/* ---------------- 自动生成的同音/形近表 ---------------- */

test('自动表能抓到常见同音错字', () => {
  for (const [text, wrong, right] of [
    ['我门明天见', '我门', '我们'],
    ['这个时侯', '时侯', '时候'],
    ['自已的事情', '自已', '自己'],
  ]) {
    const result = analyzeText(text);
    const issue = result.issues.find(item => item.wrong === wrong);
    assert.ok(issue, `没抓到：${text}`);
    assert.equal(issue.right, right);
  }
});

test('自动表永远是提示级，严格模式也不拦', () => {
  const curated = new Set([...BLOCK_RULES, ...HINT_RULES].map(([wrong]) => wrong));
  const sample = GENERATED_PAIRS.split('\n')
    .map(line => line.split('='))
    .find(([wrong]) => wrong && !curated.has(wrong) && !NO_HINT.has(wrong));
  assert.ok(sample, '自动表是空的');
  const result = analyzeText(sample[0], { tolerance: 0, strict: true });
  const issue = result.issues.find(item => item.wrong === sample[0]);
  assert.ok(issue, `自动表命中丢失：${sample[0]}`);
  assert.equal(issue.level, 'hint');
  assert.equal(result.blocked, false);
});

test('正常技术中文不能被自动表误伤', () => {
  const normal = [
    '云服务器资源按需开通',
    '这是个值得记录的时刻',
    '其实是为了省时间',
    '这批机器放在新基地',
    '这是一种新的范式',
    '建议先做小范围试点',
    '用于生产环境的实施',
    '参会人数不到一半',
    '这个方案我接受',
    '他的行为不符合规范',
    '人民群众的需求',
    '我一直不知道这件事',
    '这个功能已经上线了',
    '先跑一遍单元测试',
  ];
  for (const text of normal) {
    const result = analyzeText(text, { tolerance: 0 });
    assert.equal(result.issueCount, 0, `误报：${text} → ${words(result).join('、')}`);
  }
});

/* ---------------- 词表扩容与重叠回归 ---------------- */

test('较前的位置的提示不能盖住后面的拦截词', () => {
  const result = analyzeText('这里写成了草管人命。', { tolerance: 0 });
  assert.deepEqual(words(result), ['草管人命']);
  assert.equal(result.issues[0].level, 'block');
  assert.equal(result.blocked, true);
});

test('生成的四字拦截表真正参与拦截', () => {
  const curated = new Set(BLOCK_RULES.map(([wrong]) => wrong));
  const sample = GENERATED_BLOCK_PAIRS.find(([wrong]) => !curated.has(wrong));
  assert.ok(sample, '生成的拦截表是空的');
  const result = analyzeText(`这里写成了${sample[0]}。`, { tolerance: 0 });
  const issue = result.issues.find(item => item.wrong === sample[0]);
  assert.ok(issue, `没抓到生成词条：${sample[0]}`);
  assert.equal(issue.level, 'block');
});

test('新增的高置信成语错字参与拦截', () => {
  for (const text of ['悲欢离和', '同仇敌概', '修茸一新', '大厅广众', '座佑铭']) {
    const issue = analyzeText(text, { tolerance: 0 }).issues.find(item => item.wrong === text);
    assert.ok(issue, `没抓到：${text}`);
    assert.equal(issue.level, 'block', `未拦截：${text}`);
  }
});

test('新增的两字常见错字只提示', () => {
  for (const [text, wrong] of [['必竟如此', '必竟'], ['我很遗撼', '遗撼'], ['已经告磬', '告磬'], ['无法决择', '决择'], ['心情烦燥', '烦燥']]) {
    const issue = analyzeText(text, { tolerance: 0 }).issues.find(item => item.wrong === wrong);
    assert.ok(issue, `没抓到：${text}`);
    assert.equal(issue.level, 'hint', `不应拦截：${text}`);
  }
});

test('可能跨词的两字提示不误报正常句子', () => {
  for (const text of ['预防害虫', '粘贴子串', '粘贴子节点', '等待慢车']) {
    assert.equal(analyzeText(text, { tolerance: 0 }).issueCount, 0, `误报：${text}`);
  }
});

/* ---------------- 英文拼写 ---------------- */

test('英文常见错拼只提示，不产生拦截也不改有效字数', () => {
  const result = analyzeText('I recieve teh email, and I dont know.', { tolerance: 0 });
  assert.deepEqual(
    result.issues.map(issue => `${issue.wrong}->${issue.right}`),
    ['recieve->receive', 'teh->the', 'dont->don\'t'],
  );
  assert.ok(result.issues.every(issue => issue.kind === 'english' && issue.level === 'hint'));
  assert.equal(result.blocked, false);
  assert.equal(result.effectiveChars, 0);
});

test('英文技术词、驼峰、全大写缩写与撇号不误报', () => {
  const text = "Please config the tokenizer in the cordis plugin. TEH API is down. useState and I don't know.";
  assert.equal(analyzeText(text, { tolerance: 0 }).issueCount, 0);
});

test('英文未知小写词给出单编辑建议', () => {
  const issue = analyzeText('This is a wrod.', { tolerance: 0 }).issues.find(item => item.wrong === 'wrod');
  assert.ok(issue);
  assert.equal(issue.right, 'word');
  assert.equal(issue.kind, 'english');
  assert.equal(issue.level, 'hint');
});

test('英文错拼可以忽略', () => {
  const result = analyzeText('I recieve teh email.', {
    tolerance: 0,
    ignored: ['recieve|receive'],
  });
  assert.deepEqual(words(result), ['teh']);
});

test('英文在代码、行内代码和 URL 里不报', () => {
  const result = analyzeText('Use `recieve` here or https://exmaple.com/recieve', { tolerance: 0 });
  assert.equal(result.issueCount, 0);
});

test('英文合法词同形键不误报', () => {
  for (const text of ['to and fro', 'his pleas were heard', 'the price is 10 usd']) {
    assert.equal(analyzeText(text, { tolerance: 0 }).issueCount, 0, `误报：${text}`);
  }
});
