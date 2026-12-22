/**
 * model-router 冒烟测试 —— 重点验证 DSH 0.3 契约修复。
 *
 * 跑法：node tests/smoke.mjs
 * 覆盖：
 *   1. selectionFor 的推理强度继承规则（改模型必须丢弃旧 effort）
 *   2. claimed 在同步路径上选对模型（无 await）
 *   3. claimed 不调 select() 当路由与当前一致且无显式 effort
 *   4. sticky 跨 step 保持、跨 turn 重置
 *   5. 已废弃的 agent/request 不再被使用（index.js 不注册）
 */
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	classify,
	decideRoute,
	routeKey,
	selectionFor,
	createWaterfallHandlers,
} from '../logic.js';

const HERE = dirname(fileURLToPath(import.meta.url));
let passed = 0;
const test = (name, fn) => {
	try {
		fn();
		passed++;
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.error(`  FAIL ${name}`);
		console.error('    ' + (error && error.message));
		process.exitCode = 1;
	}
};

// ── 1. selectionFor ────────────────────────────────────────────
test('换模型且未指定 effort → 不携带旧 effort', () => {
	const sel = selectionFor(
		{ provider: 'xiaomi', model: 'mimo-v2.6-flash' },
		{ provider: 'xiaomi', model: 'mimo-v2.6-pro', reasoningEffort: 'high' },
	);
	assert.deepEqual(sel, { provider: 'xiaomi', model: 'mimo-v2.6-flash' });
	assert.ok(!('reasoningEffort' in sel), '不得继承旧模型的 effort');
});

test('路由显式指定 effort → 带上', () => {
	const sel = selectionFor(
		{ provider: 'p', model: 'm', reasoningEffort: 'low' },
		{ provider: 'p', model: 'other', reasoningEffort: 'high' },
	);
	assert.equal(sel.reasoningEffort, 'low');
});

test('路由与当前完全一致且无 effort → 返回 null（不调 select）', () => {
	assert.equal(
		selectionFor({ provider: 'p', model: 'm' }, { provider: 'p', model: 'm', reasoningEffort: 'medium' }),
		null,
	);
});

test('当前无 selection（首次）→ 仍能选', () => {
	assert.deepEqual(selectionFor({ provider: 'p', model: 'm' }, undefined), { provider: 'p', model: 'm' });
});

test('route 为 null → 返回 null', () => {
	assert.equal(selectionFor(null, { provider: 'p', model: 'm' }), null);
});

// ── 2. claimed 同步选模型 ─────────────────────────────────────
function makeAgent() {
	const calls = [];
	return {
		id: 'agent-1',
		calls,
		model: {
			_current: { provider: 'xiaomi', model: 'mimo-v2.6-pro', reasoningEffort: 'medium' },
			current() { return this._current; },
			select(sel) { calls.push(sel); this._current = sel; },
		},
	};
}

const rules = [
	{ id: 'fast', label: '快', match: ['简单', 'quick'], provider: 'xiaomi', model: 'mimo-v2.6-flash', reasoningEffort: 'low' },
	{ id: 'pro', label: '强', match: ['分析', 'analy'], provider: 'xiaomi', model: 'mimo-v2.6-pro', reasoningEffort: 'high' },
];

const cfg = () => ({
	enabled: true,
	rules,
	default: { provider: 'xiaomi', model: 'mimo-v2.6-pro', reasoningEffort: 'medium' },
});

const msg = (text) => ({ content: [{ type: 'text', text }] });

test('claimed 按关键词选模型，且不继承 effort', () => {
	const agent = makeAgent();
	const { claimed } = createWaterfallHandlers(cfg);
	claimed({ agent, message: msg('这个任务很简单'), turn: 1 });
	assert.equal(agent.calls.length, 1);
	assert.deepEqual(agent.calls[0], { provider: 'xiaomi', model: 'mimo-v2.6-flash', reasoningEffort: 'low' });
});

test('claimed 是同步的（select 在函数返回前就发生）', () => {
	const agent = makeAgent();
	const { claimed } = createWaterfallHandlers(cfg);
	const ret = claimed({ agent, message: msg('做一次分析'), turn: 1 });
	assert.ok(!(ret instanceof Promise), 'claimed 不得返回 Promise');
	assert.equal(agent.calls.length, 1, 'select 必须已同步调用');
});

test('claimed 路由=当前且无显式 effort → 不调 select', () => {
	const agent = makeAgent();
	agent.model._current = { provider: 'xiaomi', model: 'mimo-v2.6-pro', reasoningEffort: 'medium' };
	const { claimed } = createWaterfallHandlers(() => ({
		enabled: true,
		rules: [{ id: 'same', match: ['x'], provider: 'xiaomi', model: 'mimo-v2.6-pro', reasoningEffort: '' }],
		default: {},
	}));
	claimed({ agent, message: msg('x'), turn: 1 });
	assert.equal(agent.calls.length, 0);
});

// ── 3. sticky 行为 ────────────────────────────────────────────
test('sticky：同 turn 的后续 step 保持路由', () => {
	const agent = makeAgent();
	const { claimed, sticky } = createWaterfallHandlers(cfg);
	claimed({ agent, message: msg('做个分析'), turn: 5 });
	const first = agent.calls[0];
	// 同 turn，无信号的消息 → 保持
	claimed({ agent, message: msg('继续'), turn: 5 });
	assert.equal(agent.calls.length, 2);
	assert.equal(agent.calls[1].model, first.model);
	assert.ok(sticky.has(routeKey(agent)), 'sticky 应保留到本 turn 结束');
});

test('sticky：新 turn 重置，按新 prompt 重新决策', () => {
	const agent = makeAgent();
	const { claimed, sticky } = createWaterfallHandlers(cfg);
	claimed({ agent, message: msg('做个分析'), turn: 5 });
	claimed({ agent, message: msg('继续'), turn: 6 }); // 新 turn，无信号 → default
	assert.equal(agent.calls[1].model, 'mimo-v2.6-pro', '应回落到 default');
	assert.ok(!sticky.has(routeKey(agent)));
});

// ── 4. 已废弃的 agent/request 不再注册 ────────────────────────
test('index.js 不再注册 agent/request（DSH 0.3 契约）', () => {
	const src = readFileSync(join(HERE, '..', 'index.js'), 'utf8');
	assert.ok(!/ctx\.on\(\s*["']agent\/request["']/.test(src), '禁止再监听 agent/request');
	assert.ok(/agent\/inbox\/claimed/.test(src), '必须监听 agent/inbox/claimed');
	assert.ok(/agent\/pre-step/.test(src), '必须保留 agent/pre-step');
});

test('index.js 在 pre-step 之前完成 select（claimed 先注册）', () => {
	const src = readFileSync(join(HERE, '..', 'index.js'), 'utf8');
	const iClaimed = src.indexOf('agent/inbox/claimed');
	const iPreStep = src.indexOf('agent/pre-step');
	assert.ok(iClaimed > -1 && iPreStep > -1 && iClaimed < iPreStep);
});

// ── 5. preStep 的 catalog 修正 ────────────────────────────────
test('preStep：模型失效时回落到 default（异步修正）', async () => {
	const agent = makeAgent();
	const seen = [];
	const handlers = createWaterfallHandlers(cfg, undefined, undefined, {
		// check 是权威判定：flash 视为已下架
		check: async (route) => route.model !== 'mimo-v2.6-flash',
		// peek 只读 memo，未命中按新鲜处理 —— 与 makeCatalogValidator 的降级契约一致
		peek: () => true,
	});
	handlers.claimed({ agent, message: msg('这个任务很简单'), turn: 9 });
	assert.equal(agent.calls[0].model, 'mimo-v2.6-flash');
	await handlers.preStep({ agent, messages: [msg('继续')], turn: 9 }, async () => ({ kind: 'enter' }));
	const last = agent.calls[agent.calls.length - 1];
	assert.equal(last.model, 'mimo-v2.6-pro', '应回落到 default');
});

console.log(`\n${passed} passed${process.exitCode ? '  (有失败)' : ''}`);
