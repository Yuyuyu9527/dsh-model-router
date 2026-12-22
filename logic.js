/**
 * Model Router — pure routing logic.
 *
 * This module holds every decision the router makes (task-text extraction,
 * classification, route resolution, and the event glue) as plain,
 * dependency-free functions. `index.js` wires these into the Harness via
 * `agent/inbox/claimed` (the model selection) and `agent/pre-step` (catalog
 * correction); keeping the logic here lets the smoke test exercise the real
 * code without loading `@deepseek-ai/cordis` or `@deepseek-ai/schemastery`.
 *
 * DSH 0.3 contract (see `@deepseek-ai/dsh-agent/src/runtime-types.ts`):
 * `agent/request` is deprecated and must not change provider/model/reasoning
 * effort — "use agent.model.select() before step preparation". The loop
 * captures the selection via `this.model.current()` at the very start of its
 * `preStep()` (dsh-agent-loop/src/agent.ts:291), one line after
 * `this.inbox.claim()` emits `agent/inbox/claimed` (:290). That synchronous
 * emit is therefore the last hook that still governs the step about to run.
 */

/**
 * Collect the task text from the admitted step messages.
 *
 * A step's `messages` are the user-authored `UserMessage` batch claimed for the
 * step. Injected runtime-context messages (when present) are skipped so they do
 * not skew keyword matching. Every `text` block is concatenated.
 *
 * @param {readonly any[]} messages - admitted step messages.
 * @returns {string} the concatenated task text.
 */
export function textOfMessages(messages) {
	const parts = [];
	for (const message of messages ?? []) {
		if (message == null) continue;
		if (message.source && message.source.kind === 'runtime-context') continue;
		const content = message.content;
		if (!Array.isArray(content)) continue;
		for (const block of content) {
			if (block && block.type === 'text' && typeof block.text === 'string' && block.text !== '') {
				parts.push(block.text);
			}
		}
	}
	return parts.join('\n');
}

/**
 * Extract manual `#tag` overrides from task text, e.g. `#代码` / `#code`.
 * Tags are matched case-insensitively against rule `match` entries.
 *
 * @param {string} text - task text.
 * @returns {Set<string>} lower-cased tag tokens.
 */
export function tagsOf(text) {
	const tags = new Set();
	if (typeof text !== 'string' || text === '') return tags;
	// `#` followed by letters/digits/underscore, including CJK via \p{L}.
	const re = /#([\p{L}\p{N}_]+)/gu;
	let m;
	while ((m = re.exec(text)) !== null) tags.add(m[1].toLowerCase());
	return tags;
}

/**
 * Classify task text into a routing rule.
 *
 * A manual `#tag` override wins first (any tag equal to a rule's `match` entry).
 * Otherwise the first rule (in configured order) with a `match` keyword that
 * appears in the text (case-insensitive substring) wins. A `match` entry that
 * starts with `#` is tag-only: it names the tag but never matches as a keyword,
 * so e.g. `#旗舰` cannot fire on prose that merely mentions the word.
 *
 * @param {string} text - task text.
 * @param {readonly any[]} rules - ordered routing rules.
 * @returns {{ rule: any, by: 'tag' | 'keyword' } | null} the matched rule, or null.
 */
export function classify(text, rules) {
	const list = Array.isArray(rules) ? rules : [];
	const tags = tagsOf(text);
	// 1. manual tag override.
	for (const rule of list) {
		for (const m of rule && Array.isArray(rule.match) ? rule.match : []) {
			if (typeof m !== 'string' || m === '') continue;
			const name = m.startsWith('#') ? m.slice(1) : m;
			if (name !== '' && tags.has(name.toLowerCase())) return { rule, by: 'tag' };
		}
	}
	// 2. keyword substring match, first rule wins. `#`-prefixed entries are
	//    tag-only and never match here.
	const lower = typeof text === 'string' ? text.toLowerCase() : '';
	for (const rule of list) {
		for (const m of rule && Array.isArray(rule.match) ? rule.match : []) {
			if (typeof m !== 'string' || m === '' || m.startsWith('#')) continue;
			if (lower.includes(m.toLowerCase())) return { rule, by: 'keyword' };
		}
	}
	return null;
}

/**
 * Project a rule or default entry onto a concrete route, or null when it does
 * not name a provider+model.
 *
 * @param {any} entry - a rule or the default route entry.
 * @returns {{ provider: string, model: string, reasoningEffort?: string } | null}
 */
export function routeOf(entry) {
	if (!entry || typeof entry.provider !== 'string' || entry.provider === '') return null;
	if (typeof entry.model !== 'string' || entry.model === '') return null;
	const route = { provider: entry.provider, model: entry.model };
	if (typeof entry.reasoningEffort === 'string' && entry.reasoningEffort !== '') {
		route.reasoningEffort = entry.reasoningEffort;
	}
	return route;
}

/**
 * Decide the route for one step's messages.
 *
 * Order: manual tag override → keyword rule → the task's sticky route (a route
 * earlier steps of the same task already chose) → default route. When disabled,
 * or when nothing matches and no default is configured, the route is null (the
 * caller then leaves the model call unchanged).
 *
 * @param {{ enabled?: boolean, rules?: readonly any[], default?: any }} config - live router config.
 * @param {readonly any[]} messages - admitted step messages.
 * @param {any} [prior] - the sticky route chosen earlier in this task, if any.
 * @returns {{ route: any, source: 'disabled' | 'tag' | 'keyword' | 'sticky' | 'default' }} decision.
 */
export function decideRoute(config, messages, prior) {
	if (!config || config.enabled === false) return { route: null, source: 'disabled' };
	const text = textOfMessages(messages);
	const hit = classify(text, config.rules ?? []);
	if (hit) {
		const route = routeOf(hit.rule);
		if (route) return { route, source: hit.by };
	}
	// No fresh signal in this step's text: keep the route the task already has,
	// so a one-time #tag (or keyword) keeps steering the whole task instead of
	// only the step whose message carried it.
	if (prior) return { route: prior, source: 'sticky' };
	return { route: routeOf(config.default), source: 'default' };
}

/**
 * Apply a chosen route on top of the base `LlmCallConfig`, preserving every
 * other base field (temperature, maxTokens, stop, …). Reasoning effort is
 * model-specific: a route that names one sets it; a route that changes the model
 * without naming one drops the inherited effort so the selected model resolves
 * its own default (carrying the previous model's effort over is rejected by the
 * adapter, e.g. "does not support reasoning effort"). Keeping the base effort is
 * safe only when the route is the same provider+model. A null route returns the
 * base config unchanged.
 *
 * @param {any} base - the frozen call config from `next()`.
 * @param {any} route - chosen route, or null.
 * @returns {any} the effective call config.
 */
export function applyRoute(base, route) {
	if (!route) return base;
	const next = {
		...base,
		provider: route.provider,
		model: route.model
	};
	if (route.reasoningEffort) {
		// A rule that names an effort sets it explicitly for its own model.
		next.reasoningEffort = route.reasoningEffort;
	} else if (!(base && base.provider === route.provider && base.model === route.model)) {
		// Different model, no named effort: use the selected model's own default
		// effort instead of the previous model's.
		delete next.reasoningEffort;
	}
	return next;
}

/**
 * Project a chosen route onto a `ModelSelection` for `agent.model.select()`.
 *
 * Reasoning effort is model-specific: a route that names one sets it; a route
 * that changes the model without naming one omits the effort so the selected
 * model resolves its own default (carrying the previous model's effort over is
 * rejected by the adapter, e.g. "does not support reasoning effort"). A route
 * equal to the current selection with no named effort needs no call at all.
 *
 * @param {any} route - chosen route, or null.
 * @param {any} [current] - the agent's current selection (`agent.model.current()`).
 * @returns {{ provider: string, model: string, reasoningEffort?: string } | null}
 *   the selection to pass to `agent.model.select()`, or null to leave it alone.
 */
export function selectionFor(route, current) {
	if (!route) return null;
	const same = !!current
		&& current.provider === route.provider
		&& current.model === route.model;
	if (same && !route.reasoningEffort) return null;
	const selection = { provider: route.provider, model: route.model };
	if (route.reasoningEffort) selection.reasoningEffort = route.reasoningEffort;
	return selection;
}

/**
 * Stable per-agent key for the pre-step → request route hand-off.
 *
 * @param {any} agent - the Agent (or Scoped<Agent>) for the step.
 * @returns {string} a stable key.
 */
export function routeKey(agent) {
	const id = agent && (agent.id ?? (agent.session && agent.session.id));
	return String(id ?? agent);
}

/**
 * Build the event handlers plus their shared state.
 *
 * `claimed` runs on `agent/inbox/claimed` — a synchronous emit the loop raises
 * inside `inbox.claim()`, one line before it reads `model.current()`. Routing
 * decisions and the `agent.model.select()` call therefore land before step
 * preparation captures the selection, which is exactly what DSH 0.3 requires.
 *
 * `preStep` keeps the async side: it warms the catalog-freshness cache and
 * corrects a route whose model has left the catalog. Because `pre-step` already
 * fires after the selection is captured, a correction applies from the next
 * step on — never a doomed request for more than one step.
 *
 * A chosen route is remembered per agent for the rest of its turn (`sticky`):
 * steps whose messages carry no fresh signal — tool-continuation steps, plain
 * "继续" — keep the route instead of falling back to the default. A new turn
 * re-decides from its own prompt, and a new `#tag` or keyword re-steers.
 *
 * @param {() => any} readConfig - reads the current `{enabled, rules, default}`.
 * @param {Map<string, any>} [store] - shared decision map (injectable for tests).
 * @param {Map<string, any>} [sticky] - per-agent task route memory (injectable for tests).
 * @param {{ peek?: Function, check?: Function } | ((route: any) => Promise<boolean>)} [validateRoute] -
 *   catalog freshness. A bare function is treated as the async `check`; an object
 *   may also carry a synchronous `peek` for the hot path (unknown counts as fresh,
 *   matching the validator's degrade-to-fresh contract).
 * @returns {{ claimed: Function, preStep: Function, store: Map<string, any>, sticky: Map<string, any>, forget: (key: string) => void }}
 */
export function createWaterfallHandlers(readConfig, store = new Map(), sticky = new Map(), validateRoute) {
	const read = () => {
		try {
			return readConfig() ?? {};
		} catch {
			return {};
		}
	};
	const validate = typeof validateRoute === 'function'
		? { check: validateRoute, peek: () => true }
		: (validateRoute ?? {});
	const peekFresh = (route) => {
		try {
			return validate.peek ? validate.peek(route) !== false : true;
		} catch {
			return true;
		}
	};
	/** Drop all per-agent state (decision and task route) for one agent key. */
	const forget = (key) => {
		store.delete(key);
		sticky.delete(key);
	};

	/**
	 * Decide the effective route for one claimed batch and update `sticky`.
	 * Pure decision bookkeeping — no side effect on the agent.
	 */
	function decide(messages, turn, key, isFresh) {
		const held = sticky.get(key);
		// A sticky route only covers its own turn: the next task re-decides.
		const prior = held && held.turn === turn ? held.route : undefined;
		const { route, source } = decideRoute(read(), messages, prior);
		let effective = route;
		if (route && isFresh && isFresh(route) === false) {
			const fallback = routeOf(read().default);
			effective = fallback && isFresh(fallback) !== false ? fallback : null;
		}
		if (source === 'tag' || source === 'keyword') sticky.set(key, { turn, route });
		else if (source !== 'sticky') sticky.delete(key);
		store.set(key, { turn, route: effective });
		return effective;
	}

	return {
		/**
		 * `agent/inbox/claimed` — synchronous; must not await anything before
		 * calling `select()`, because the loop reads the selection immediately
		 * after `claim()` returns.
		 */
		claimed({ agent, message, turn }) {
			try {
				const key = routeKey(agent);
				const messages = Array.isArray(message) ? message : [message];
				const effective = decide(messages, turn, key, peekFresh);
				if (!effective) return;
				const model = agent && agent.model;
				if (!model || typeof model.select !== 'function') return;
				const current = typeof model.current === 'function' ? model.current() : undefined;
				const selection = selectionFor(effective, current);
				if (selection) model.select(selection);
			} catch {
				// Routing must never break the step it is steering.
			}
		},
		/**
		 * `agent/pre-step` — async catalog correction. The selection for this
		 * step is already captured, so a correction lands on the next step.
		 */
		async preStep({ agent, messages, turn }, next) {
			const decision = await next();
			if (!decision || decision.kind !== 'enter') return decision;
			try {
				if (typeof validate.check !== 'function') return decision;
				const key = routeKey(agent);
				const current = store.get(key);
				const route = current && current.turn === turn ? current.route : null;
				if (!route) return decision;
				const fresh = await Promise.resolve(validate.check(route)).catch(() => true);
				if (fresh) return decision;
				const fallback = routeOf(read().default);
				const fallbackFresh = fallback
					? await Promise.resolve(validate.check(fallback)).catch(() => true)
					: false;
				const repaired = fallbackFresh ? fallback : null;
				store.set(key, { turn, route: repaired });
				const model = agent && agent.model;
				if (repaired && model && typeof model.select === 'function') {
					const current2 = typeof model.current === 'function' ? model.current() : undefined;
					const selection = selectionFor(repaired, current2);
					if (selection) model.select(selection);
				}
			} catch {
				// Correction is best-effort.
			}
			return decision;
		},
		store,
		sticky,
		forget
	};
}
