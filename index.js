import { Service } from "@deepseek-ai/cordis";
import z from "@deepseek-ai/schemastery";
import { createWaterfallHandlers, routeKey } from "./logic.js";

/**
 * Catalog freshness validator backed by the Host `llm` service.
 *
 * Answers whether a route's model is still present in the model catalog (the
 * one Settings → Models edits). Two faces:
 *
 *  - `check(route)` — async, authoritative; warms the memo.
 *  - `peek(route)`  — synchronous, reads only the memo. `agent/inbox/claimed`
 *    must not await before `agent.model.select()`, so it uses `peek`; an
 *    unknown entry counts as fresh, matching this validator's degrade-to-fresh
 *    contract (a route the lookup cannot confirm is never blocked).
 *
 * @param {any} ctx - the plugin's Cordis context.
 * @param {number} [ttlMs] - memo lifetime per provider/model pair.
 * @returns {(route: {provider: string, model: string}) => Promise<boolean>}
 */
function makeCatalogValidator(ctx, ttlMs = 60_000) {
	const cache = new Map();
	const check = async ({ provider, model }) => {
		let llm;
		try {
			llm = (typeof ctx.get === "function" ? ctx.get("llm") : undefined) ?? ctx.llm;
		} catch {
			llm = undefined;
		}
		if (!llm || typeof llm.isModelInCatalog !== "function") return true;
		const key = `${provider}\u0000${model}`;
		const hit = cache.get(key);
		if (hit && Date.now() - hit.at < ttlMs) return hit.ok;
		let ok = true;
		try {
			ok = await llm.isModelInCatalog(provider, model);
		} catch {
			ok = true;
		}
		if (cache.size > 500) cache.clear();
		cache.set(key, { ok, at: Date.now() });
		return ok;
	};
	const peek = ({ provider, model }) => {
		const hit = cache.get(`${provider}\u0000${model}`);
		return hit ? hit.ok : true;
	};
	return { check, peek };
}

/**
 * One routing rule: `match` entries double as keyword substrings and manual
 * `#tag` names; `provider`+`model` name the exact route to select.
 */
const RuleSchema = z.object({
	id: z.string(),
	label: z.string(),
	match: z.array(z.string()).default([]),
	provider: z.string(),
	model: z.string(),
	reasoningEffort: z.string()
});

/** Fallback route used when no rule matches (omitted → leave the call unchanged). */
const RouteSchema = z.object({
	provider: z.string(),
	model: z.string(),
	reasoningEffort: z.string()
});

/**
 * Model Router Host half.
 *
 * Registers `agent/inbox/claimed` (classify the task text and select the model
 * via `agent.model.select()`) and `agent/pre-step` (async catalog correction).
 * Rules and the fallback route live in the plugin Config and are editable from
 * the settings page; every read is live (`config.<field>.get()`), so edits apply
 * to the next step without a reload.
 *
 * DSH 0.3 forbids changing provider/model/reasoning effort from `agent/request`
 * — that waterfall is deprecated and its contract freezes the selection chosen
 * at step preparation. `agent.model.select()` must run before the loop reads
 * `model.current()` at the top of its `preStep()`, which is exactly where the
 * synchronous `agent/inbox/claimed` emit lands (inside `inbox.claim()`, one
 * line earlier). Hence the hook moved; `agent/request` is no longer used.
 */
class ModelRouter extends Service {
	#handlers;
	static Config = z.object({
		enabled: z.boolean().default(true).volatile(),
		rules: z.array(RuleSchema).default([]).volatile(),
		default: RouteSchema.default({}).volatile()
	});

	constructor(ctx, config) {
		super(ctx, "modelRouter");
		const readConfig = () => ({
			enabled: config.enabled.get(),
			rules: config.rules.get(),
			default: config.default.get()
		});
		this.#handlers = createWaterfallHandlers(
			readConfig,
			undefined,
			undefined,
			makeCatalogValidator(ctx)
		);
		ctx.on("agent/inbox/claimed", this.#handlers.claimed);
		ctx.on("agent/pre-step", this.#handlers.preStep);
		// Drop hand-off and task-route state when an agent goes away so the
		// stores stay bounded.
		ctx.on("agent/disposed", (payload) => {
			this.#handlers.forget(routeKey(payload?.agent));
		});
	}
}

export { ModelRouter, ModelRouter as default };
