// 星语探针FF · 离线归因报告（零依赖）
// 用法：node report.cjs [capture 目录，默认 ./capture]
// 输出：jank 时间线 × mutation 速率 × 输入标记的交叉归因。
'use strict';
const fs = require('fs');
const path = require('path');

const dir = process.argv[2] || path.join(__dirname, 'capture');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ndjson')).sort();
if (!files.length) { console.error('无 ndjson 数据'); process.exit(1); }

const all = [];
for (const f of files) {
  for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { all.push(JSON.parse(line)); } catch (e) {}
  }
}
all.sort((a, b) => (a.ts || 0) - (b.ts || 0));

const vis = all.filter((r) => r.vis === 'visible');
const hid = all.filter((r) => r.vis !== 'visible');
const fmt = (t) => new Date(t).toLocaleTimeString('zh-CN', { hour12: false });
const pct = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };

console.log(`数据: ${all.length} 条（visible ${vis.length} / hidden ${hid.length}），跨度 ${fmt(all[0].ts)} → ${fmt(all[all.length - 1].ts)}`);
const byKind = {};
for (const r of all) byKind[r.kind] = (byKind[r.kind] || 0) + 1;
console.log('kind 分布:', Object.entries(byKind).map(([k, n]) => `${k}:${n}`).join(' '));

// ---------- jank（只看前台） ----------
const jank = vis.filter((r) => r.kind === 'jank');
console.log(`\n===== 前台 jank（${jank.length} 条）=====`);
if (jank.length) {
  const gaps = jank.map((r) => r.gap);
  console.log(`gap 分布: 最大 ${Math.max(...gaps)}ms · P50 ${pct(gaps, .5)}ms · P90 ${pct(gaps, .9)}ms`);
  for (const r of jank) {
    if (r.gap < 100) continue;
    console.log(`  ${fmt(r.ts)} gap=${r.gap}ms mut(+${r.mut?.add || 0}/@${r.mut?.attr || 0}) skin=${r.skin} dom=${r.dom} kg(card:${r.kg?.card})`);
  }
}

// ---------- mutation 每秒速率（perf.mutSeries 相邻差分） ----------
console.log('\n===== mutation 速率（前台 perf 序列差分）=====');
const perfs = vis.filter((r) => r.kind === 'perf');
const rates = [];
for (const p of perfs) {
  const s = p.mutSeries || [];
  for (let i = 1; i < s.length; i++) {
    const dAdd = s[i].add - s[i - 1].add;
    const dAttr = s[i].attr - s[i - 1].attr;
    rates.push({ ts: p.ts - (s.length - i) * 1000, add: dAdd, attr: dAttr });
  }
}
rates.sort((a, b) => b.add + b.attr - (a.add + a.attr));
console.log(`采样 ${rates.length} 秒 · 总变更峰值秒 TOP5:`);
for (const r of rates.slice(0, 5)) console.log(`  ${fmt(r.ts)} add=${r.add}/s attr=${r.attr}/s`);
const active = rates.filter((r) => r.add + r.attr > 0);
console.log(`活跃秒占比: ${rates.length ? Math.round((active.length / rates.length) * 100) : 0}% · 活跃秒均值 add=${active.length ? Math.round(active.reduce((s, r) => s + r.add, 0) / active.length) : 0}/s attr=${active.length ? Math.round(active.reduce((s, r) => s + r.attr, 0) / active.length) : 0}/s`);

// ---------- 长任务 / 输入延迟 ----------
const lt = vis.filter((r) => (r.kind === 'longtask' || r.kind === 'loaf'));
const idl = vis.filter((r) => r.kind === 'inputdelay');
if (lt.length || idl.length) {
  console.log('\n===== 主线程阻塞 =====');
  for (const r of [...lt, ...idl].sort((a, b) => b.dur - a.dur).slice(0, 8)) {
    console.log(`  ${fmt(r.ts)} ${r.kind} dur=${r.dur}ms${r.delay != null ? ` 输入延迟=${r.delay}ms` : ''}${r.styleDur ? ` styleLayout=${r.styleDur}ms` : ''}`);
  }
}

// ---------- 标记与 jank 关联 ----------
console.log('\n===== 操作标记 × jank 关联 =====');
const markers = vis.filter((r) => r.kind === 'marker');
const mCount = {};
for (const m of markers) mCount[m.m] = (mCount[m.m] || 0) + 1;
console.log('标记计数:', Object.entries(mCount).map(([k, n]) => `${k}:${n}`).join(' ') || '（无）');
let near = 0;
for (const j of jank) {
  const hit = markers.some((m) => Math.abs(m.ts - j.ts) <= 1200);
  if (hit) near++;
}
console.log(`jank ±1.2s 内有操作标记: ${jank.length ? near + '/' + jank.length : '0/0'}`);

// ---------- 隐藏段摘要（排除节流假象） ----------
if (hid.length) console.log(`\n(隐藏段 ${hid.length} 条已排除——后台 rAF 节流退避不作为卡顿证据)`);
