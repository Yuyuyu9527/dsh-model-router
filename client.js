/**
 * Model Router — sidebar panel (Client half).
 *
 * Registers a `sidebar.panellist` icon + `main` panel named 「模型路由器」 (like
 * Remote Control) that edits the Host plugin's Config (namespace = this bundle's
 * Loader entry id `model-router`) through `ctx.configForms`. Rules, the fallback
 * route, and the enable switch are all written back in one revision-fenced
 * `mutate`, so a concurrent edit is reported instead of silently overwritten.
 */
window.__ModuleLoader__.load({
	id: '@local/model-router',
	factory(require) {
		const React = require('react');
		const h = React.createElement;

		/** Config namespace == the Loader entry id in cordis.patch.yml. */
		const NS = 'modelRouter';
		const ENTRY = 'model-router';

		/**
		 * Client root context and locale reader. Assigned in `apply` before the
		 * section can render (component bodies must not reference `apply`'s
		 * locals, which would throw a ReferenceError and blank the slot).
		 */
		let clientCtx = null;
		let t = (key) => key;

		const en = {
			nav: 'Model Router',
			title: 'Model Router',
			intro: 'Automatically route each model call to a different model by task type. A manual #tag in the message wins; otherwise the first matching keyword rule is used; with no match the fallback model applies.',
			enabled: 'Enable automatic routing',
			enabledHelp: 'When off, every call keeps its configured model.',
			defaultRoute: 'Fallback model (no rule matched)',
			provider: 'Provider',
			model: 'Model',
			reasoningEffort: 'Reasoning effort',
			optional: 'optional',
			rules: 'Routing rules (first match wins)',
			match: 'Keywords / tags',
			matchHint: 'Comma separated. Also usable as #tags in a message. An entry starting with # is a tag only and never matches as a keyword.',
			label: 'Label',
			addRule: 'Add rule',
			remove: 'Remove',
			save: 'Save',
			reset: 'Reset',
			saved: 'Saved.',
			saveConflict: 'Could not save: settings changed elsewhere. Reloaded the latest values.',
			saveFailed: 'Save failed.',
			empty: 'No rules yet. Add one to route by task type.',
			loading: 'Loading…',
			notWritable: 'Settings are read-only in this profile.',
			catalogHint: 'Provider and model lists come from Settings → Models and refresh automatically when Settings change.',
			notInCatalog: 'Not in the current model catalog (removed in Settings?). Routing skips this route and falls back.',
			custom: 'custom',
			effortDefault: 'default',
			useSettingsDefault: 'Use the default model from Settings',
			catalogUnavailable: 'Model catalog unavailable; type provider and model manually.'
		};
		const zh = {
			nav: '模型路由器',
			title: '模型路由器',
			intro: '按任务类型自动把每次模型调用分配到不同模型。消息里的 #标签 优先；否则匹配第一条命中关键词的规则；都未命中时使用兜底模型。',
			enabled: '启用自动路由',
			enabledHelp: '关闭后，每次调用都保持配置的模型。',
			defaultRoute: '兜底模型（无规则命中时）',
			provider: '提供方',
			model: '模型',
			reasoningEffort: '推理强度',
			optional: '可选',
			rules: '路由规则（命中第一条为准）',
			match: '关键词 / 标签',
			matchHint: '逗号分隔。也可在消息中作为 #标签 使用；以 # 开头的条目仅作标签，不做关键词。',
			label: '名称',
			addRule: '添加规则',
			remove: '删除',
			save: '保存',
			reset: '重置',
			saved: '已保存。',
			saveConflict: '保存失败：设置已在别处更改。已重新载入最新值。',
			saveFailed: '保存失败。',
			empty: '暂无规则。添加一条以按任务类型路由。',
			loading: '加载中…',
			notWritable: '当前配置为只读。',
			catalogHint: '提供方 / 模型列表来自「设置 → 模型」，设置变更后自动刷新。',
			notInCatalog: '不在当前模型目录（设置中已移除？）。路由时将跳过该目标并回退。',
			custom: '自定义',
			effortDefault: '默认',
			useSettingsDefault: '使用设置里的默认模型',
			catalogUnavailable: '模型目录暂不可用，请手动填写提供方与模型。'
		};

		// ------------------------------------------------------------------
		// Pure helpers.
		// ------------------------------------------------------------------

		/** Coerce a resolved config value into the editable draft shape. */
		function normalize(value) {
			const rules = Array.isArray(value && value.rules) ? value.rules : [];
			return {
				enabled: !(value && value.enabled === false),
				rules: rules.map((r) => ({
					id: String((r && r.id) || ''),
					label: String((r && r.label) || ''),
					match: Array.isArray(r && r.match) ? r.match.map((m) => String(m)) : [],
					provider: String((r && r.provider) || ''),
					model: String((r && r.model) || ''),
					reasoningEffort: String((r && r.reasoningEffort) || '')
				})),
				default: {
					provider: String((value && value.default && value.default.provider) || ''),
					model: String((value && value.default && value.default.model) || ''),
					reasoningEffort: String((value && value.default && value.default.reasoningEffort) || '')
				}
			};
		}

		/** Comma-separated editing text for a rule's match list. */
		function matchText(match) {
			return (match || []).join(', ');
		}

		/** Parse comma-separated editing text back into a match list. */
		function parseMatch(text) {
			return String(text || '')
				.split(/[,，]/u)
				.map((s) => s.trim())
				.filter((s) => s !== '');
		}

		/** A fresh rule row. */
		function newRule() {
			return { id: '', label: '', match: [], provider: '', model: '', reasoningEffort: '' };
		}

		// ------------------------------------------------------------------
		// Component-local styles (removed on unmount). Theme tokens only.
		// ------------------------------------------------------------------
		const CSS = [
			'.wmr-root{color:var(--dsw-alias-label-primary);flex-direction:column;gap:16px;display:flex;height:100%;overflow-y:auto;padding:24px;box-sizing:border-box}',
			'.wmr-trigger{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
			'.wmr-trigger:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
			'.wmr-title{margin:0;font-size:16px;font-weight:600}',
			'.wmr-intro{color:var(--dsw-alias-label-tertiary);margin:0;font-size:13px;line-height:1.6}',
			'.wmr-card{border:0.5px solid var(--dsw-alias-settings-card-stroke);background:var(--dsw-alias-settings-card-fill);border-radius:var(--dsw-radius-xl);flex-direction:column;gap:12px;padding:16px;display:flex}',
			'.wmr-cardTitle{margin:0;font-size:13px;font-weight:600}',
			'.wmr-row{align-items:center;gap:8px;flex-wrap:wrap;display:flex}',
			'.wmr-field{flex-direction:column;gap:4px;display:flex;flex:1 1 160px;min-width:140px}',
			'.wmr-label{color:var(--dsw-alias-label-secondary);font-size:12px}',
			'.wmr-input{box-sizing:border-box;border:0.5px solid var(--dsw-alias-settings-card-stroke);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border-radius:var(--dsw-radius-md);height:32px;padding:0 10px;font-size:13px;width:100%}',
			'.wmr-input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}',
			'.wmr-check{align-items:center;gap:8px;display:flex}',
			'.wmr-check input{width:16px;height:16px}',
			'.wmr-hint{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:1.5}',
			'.wmr-btn{cursor:pointer;border:0.5px solid var(--dsw-alias-settings-card-stroke);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border-radius:var(--dsw-radius-md);height:30px;padding:0 12px;font-size:13px}',
			'.wmr-btn:hover{background:var(--dsw-alias-state-hover, var(--dsw-alias-settings-card-fill))}',
			'.wmr-btnPrimary{background:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-bg-base)}',
			'.wmr-btnDanger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}',
			'.wmr-btn:disabled{opacity:0.5;cursor:default}',
			'.wmr-actions{gap:8px;display:flex;align-items:center}',
			'.wmr-status{font-size:12px}',
			'.wmr-ok{color:var(--dsw-alias-state-success-primary)}',
			'.wmr-err{color:var(--dsw-alias-state-error-primary)}',
			'.wmr-empty{color:var(--dsw-alias-label-tertiary);font-size:12px}'
		].join('');

		/** One editable text field. */
		function Field(props) {
			return h('div', { className: 'wmr-field' },
				h('label', { className: 'wmr-label' }, props.label),
				h('input', {
					className: 'wmr-input',
					type: 'text',
					value: props.value,
					placeholder: props.placeholder || '',
					disabled: props.disabled,
					onChange: (e) => props.onChange(e.target.value)
				})
			);
		}

		// ------------------------------------------------------------------
		// Model-catalog helpers (values come from Settings → Models).
		// ------------------------------------------------------------------

		/** The provider group with this id, or null. */
		function groupOf(catalog, provider) {
			if (!catalog || !Array.isArray(catalog.groups)) return null;
			return catalog.groups.find((g) => g && g.id === provider) || null;
		}

		/** The catalog model entry with this id inside a group, or null. */
		function modelOf(group, model) {
			if (!group || !Array.isArray(group.models)) return null;
			return group.models.find((m) => m && m.id === model) || null;
		}

		/** Whether a route target exists in the loaded catalog. */
		function inCatalog(catalog, provider, model) {
			const group = groupOf(catalog, provider);
			return !!(group && modelOf(group, model));
		}

		/**
		 * A catalog-backed select field. Falls back to a plain text input when
		 * there are no options (catalog missing/empty); a value outside the
		 * catalog is kept as a trailing "custom" option so nothing is lost.
		 */
		function SelectField(props) {
			const options = Array.isArray(props.options) ? props.options : [];
			if (options.length === 0) {
				return h(Field, {
					label: props.label, value: props.value, placeholder: props.placeholder || '',
					disabled: props.disabled, onChange: props.onChange
				});
			}
			const seen = new Set(options.map((o) => o.value));
			const all = options.slice();
			if (props.value !== '' && !seen.has(props.value)) {
				all.push({ value: props.value, label: props.value + ' · ' + t('custom') });
			}
			return h('div', { className: 'wmr-field' },
				h('label', { className: 'wmr-label' }, props.label),
				h('select', {
					className: 'wmr-input',
					value: props.value,
					disabled: props.disabled,
					onChange: (e) => props.onChange(e.target.value)
				}, all.map((o) => h('option', { key: o.value, value: o.value }, o.label)))
			);
		}

		/** Provider options from the catalog groups. */
		function providerOptions(catalog) {
			if (!catalog || !Array.isArray(catalog.groups)) return [];
			return catalog.groups
				.filter((g) => g && g.id)
				.map((g) => ({ value: g.id, label: g.name && g.name !== g.id ? g.name + ' (' + g.id + ')' : g.id }));
		}

		/** Model options for one provider's catalog group. */
		function modelOptions(catalog, provider) {
			const group = groupOf(catalog, provider);
			if (!group) return [];
			return group.models
				.filter((m) => m && m.id)
				.map((m) => ({ value: m.id, label: m.name && m.name !== m.id ? m.name + ' (' + m.id + ')' : m.id }));
		}

		/**
		 * Reasoning-effort options for one catalog model ('' = adapter default).
		 * A model that advertises no efforts yields [] and the field falls back
		 * to free text.
		 */
		function effortOptions(catalog, provider, model, current) {
			const group = groupOf(catalog, provider);
			const entry = group ? modelOf(group, model) : null;
			const efforts = entry && entry.reasoning && Array.isArray(entry.reasoning.efforts)
				? entry.reasoning.efforts
				: [];
			const options = [{ value: '', label: t('effortDefault') }];
			for (const e of efforts) {
				if (e && e.id) options.push({ value: e.id, label: e.name && e.name !== e.id ? e.name + ' (' + e.id + ')' : e.id });
			}
			if (current !== '' && !options.some((o) => o.value === current)) {
				options.push({ value: current, label: current + ' · ' + t('custom') });
			}
			return efforts.length > 0 || current !== '' ? options : [];
		}

		/** Sidebar panel icon: a routing-fork glyph (provider → two models). */
		function ModelRouterIcon({ size }) {
			const s = typeof size === 'number' ? size : 20;
			return h('svg', {
				viewBox: '0 0 24 24', width: s, height: s, 'aria-hidden': 'true',
				fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
				strokeLinecap: 'round', strokeLinejoin: 'round'
			},
				h('path', { d: 'M4 6h4l4 6h8' }),
				h('path', { d: 'M12 12l4-6' }),
				h('circle', { cx: 4, cy: 6, r: 1.7, fill: 'currentColor', stroke: 'none' }),
				h('circle', { cx: 20, cy: 12, r: 1.7, fill: 'currentColor', stroke: 'none' }),
				h('circle', { cx: 20, cy: 6, r: 1.7, fill: 'currentColor', stroke: 'none' })
			);
		}

		/**
		 * The panel body. Reads/writes the `model-router` Config through
		 * `clientCtx.configForms`.
		 */
		function ModelRouterSection() {
			const form = clientCtx && clientCtx.configForms ? clientCtx.configForms.get(ENTRY) : null;
			const [snap, setSnap] = React.useState(() => (form ? form.getSnapshot() : undefined));
			const [draft, setDraft] = React.useState(null);
			const [draftRev, setDraftRev] = React.useState(undefined);
			const [dirty, setDirty] = React.useState(false);
			const [busy, setBusy] = React.useState(false);
			const [status, setStatus] = React.useState(null);
			// Model catalog (Settings → Models): dropdown source and stale checks.
			const [catalog, setCatalog] = React.useState(null);
			const [catalogStatus, setCatalogStatus] = React.useState('idle');
			const mounted = React.useRef(true);

			React.useEffect(() => {
				mounted.current = true;
				return () => { mounted.current = false; };
			}, []);

			// Subscribe to config snapshot changes.
			React.useEffect(() => {
				if (!form) return;
				const un = form.subscribe(() => {
					if (mounted.current) setSnap(form.getSnapshot());
				});
				setSnap(form.getSnapshot());
				return un;
			}, []);

			// Load the model catalog once and refresh it on host model events, so
			// the dropdowns always mirror Settings → Models without a reload.
			React.useEffect(() => {
				const remote = clientCtx && clientCtx.remote;
				const modelsApi = remote && remote.models;
				if (!modelsApi || typeof modelsApi.catalog !== 'function') {
					setCatalogStatus('unavailable');
					return;
				}
				let alive = true;
				const load = async () => {
					try {
						const res = await modelsApi.catalog();
						if (!alive) return;
						if (res && res.ok && res.value) {
							setCatalog(res.value);
							setCatalogStatus('ready');
						} else {
							setCatalogStatus('error');
						}
					} catch {
						if (alive) setCatalogStatus('error');
					}
				};
				load();
				const offs = [];
				if (typeof remote.$on === 'function') {
					for (const ev of [
						'llm/models-updated',
						'llm/adapters-updated',
						'settings/document-updated',
						'credentials/record-updated',
						'credentials/reference-updated'
					]) {
						try { offs.push(remote.$on(ev, () => { load(); })); } catch {}
					}
				}
				return () => {
					alive = false;
					for (const off of offs) { try { off(); } catch {} }
				};
			}, []);

			// Seed the draft from the snapshot unless the user has unsaved edits.
			React.useEffect(() => {
				if (!dirty && snap && snap.value !== undefined) {
					setDraft(normalize(snap.value));
					setDraftRev(snap.revision);
				}
			}, [snap, dirty]);

			const update = (fn) => {
				setDraft((d) => (d ? fn({ ...d, rules: d.rules.map((r) => ({ ...r })) }) : d));
				setDirty(true);
			};

			const changeRule = (index, field, value) => update((d) => {
				d.rules[index][field] = value;
				return d;
			});

			const changeMatch = (index, value) => update((d) => {
				d.rules[index].match = parseMatch(value);
				return d;
			});

			const changeDefault = (field, value) => update((d) => {
				d.default[field] = value;
				return d;
			});

			// Fill the fallback route with the deployment default from Settings → Models.
			const useSettingsDefault = () => {
				const def = catalog && catalog.default;
				if (!def) return;
				update((d) => {
					d.default.provider = String(def.provider || '');
					d.default.model = String(def.model || '');
					d.default.reasoningEffort = String(def.reasoningEffort || '');
					return d;
				});
			};

			const addRule = () => update((d) => {
				d.rules.push(newRule());
				return d;
			});

			const removeRule = (index) => update((d) => {
				d.rules.splice(index, 1);
				return d;
			});

			const reload = () => {
				const s = form.getSnapshot();
				setDraft(normalize(s.value));
				setDraftRev(s.revision);
				setDirty(false);
				setStatus(null);
			};

			const save = async () => {
				if (!draft) return;
				setBusy(true);
				setStatus(null);
				try {
					const ok = await form.mutate([
						{ op: 'set', path: ['enabled'], value: draft.enabled },
						{ op: 'set', path: ['rules'], value: draft.rules },
						{ op: 'set', path: ['default'], value: draft.default }
					], draftRev);
					if (!mounted.current) return;
					setBusy(false);
					if (!ok) {
						// Revision fence tripped: reload the latest and report.
						const s = form.getSnapshot();
						setDraft(normalize(s.value));
						setDraftRev(s.revision);
						setDirty(false);
						setStatus({ kind: 'err', text: t('saveConflict') });
					} else {
						const s = form.getSnapshot();
						setDraftRev(s.revision);
						setDirty(false);
						setStatus({ kind: 'ok', text: t('saved') });
					}
				} catch (e) {
					if (!mounted.current) return;
					setBusy(false);
					setStatus({ kind: 'err', text: t('saveFailed') });
				}
			};

			// Render.
			if (!draft) return h('div', { className: 'wmr-root' }, h('style', null, CSS), h('p', { className: 'wmr-intro' }, t('loading')));

			const writable = snap ? snap.writable !== false : true;

			const ruleRows = draft.rules.map((rule, index) =>
				h('div', { className: 'wmr-card', key: 'rule-' + index },
					h('div', { className: 'wmr-row' },
						h(Field, {
							label: t('label'), value: rule.label, disabled: !writable,
							onChange: (v) => changeRule(index, 'label', v)
						}),
						h(Field, {
							label: t('match'), value: matchText(rule.match), placeholder: t('matchHint'), disabled: !writable,
							onChange: (v) => changeMatch(index, v)
						})
					),
					h('div', { className: 'wmr-row' },
						h(SelectField, {
							label: t('provider'), value: rule.provider, placeholder: 'ppio', disabled: !writable,
							options: providerOptions(catalog),
							onChange: (v) => changeRule(index, 'provider', v)
						}),
						h(SelectField, {
							label: t('model'), value: rule.model, placeholder: 'moonshotai/kimi-k3.1-pro', disabled: !writable,
							options: modelOptions(catalog, rule.provider),
							onChange: (v) => changeRule(index, 'model', v)
						}),
						h(SelectField, {
							label: t('reasoningEffort') + ' (' + t('optional') + ')', value: rule.reasoningEffort, disabled: !writable,
							options: effortOptions(catalog, rule.provider, rule.model, rule.reasoningEffort),
							onChange: (v) => changeRule(index, 'reasoningEffort', v)
						})
					),
					catalogStatus === 'ready' && rule.provider !== '' && rule.model !== '' && catalog && !inCatalog(catalog, rule.provider, rule.model)
						? h('p', { className: 'wmr-hint wmr-err' }, t('notInCatalog'))
						: null,
					h('div', { className: 'wmr-row' },
						h('button', {
							type: 'button', className: 'wmr-btn wmr-btnDanger', disabled: !writable,
							onClick: () => removeRule(index)
						}, t('remove'))
					)
				)
			);

			return h('div', { className: 'wmr-root' },
				h('style', null, CSS),
				h('h2', { className: 'wmr-title' }, t('title')),
				h('p', { className: 'wmr-intro' }, t('intro')),
				catalogStatus === 'ready' ? h('p', { className: 'wmr-hint' }, t('catalogHint')) : null,
				catalogStatus === 'unavailable' ? h('p', { className: 'wmr-hint' }, t('catalogUnavailable')) : null,
				!writable ? h('p', { className: 'wmr-hint wmr-err' }, t('notWritable')) : null,

				h('div', { className: 'wmr-card' },
					h('div', { className: 'wmr-check' },
						h('input', {
							type: 'checkbox', id: 'wmr-enabled', checked: draft.enabled, disabled: !writable,
							onChange: (e) => update((d) => { d.enabled = e.target.checked; return d; })
						}),
						h('label', { htmlFor: 'wmr-enabled' }, t('enabled'))
					),
					h('p', { className: 'wmr-hint' }, t('enabledHelp'))
				),

				h('div', { className: 'wmr-card' },
					h('h3', { className: 'wmr-cardTitle' }, t('defaultRoute')),
					h('div', { className: 'wmr-row' },
						h(SelectField, {
							label: t('provider'), value: draft.default.provider, placeholder: 'xiaomi', disabled: !writable,
							options: providerOptions(catalog),
							onChange: (v) => changeDefault('provider', v)
						}),
						h(SelectField, {
							label: t('model'), value: draft.default.model, placeholder: 'mimo-v2.6-pro', disabled: !writable,
							options: modelOptions(catalog, draft.default.provider),
							onChange: (v) => changeDefault('model', v)
						}),
						h(SelectField, {
							label: t('reasoningEffort') + ' (' + t('optional') + ')', value: draft.default.reasoningEffort, disabled: !writable,
							options: effortOptions(catalog, draft.default.provider, draft.default.model, draft.default.reasoningEffort),
							onChange: (v) => changeDefault('reasoningEffort', v)
						})
					),
					catalogStatus === 'ready' && draft.default.provider !== '' && draft.default.model !== '' && catalog
						&& !inCatalog(catalog, draft.default.provider, draft.default.model)
						? h('p', { className: 'wmr-hint wmr-err' }, t('notInCatalog'))
						: null,
					catalog && catalog.default
						? h('div', { className: 'wmr-row' },
							h('button', {
								type: 'button', className: 'wmr-btn', disabled: !writable, onClick: useSettingsDefault
							}, t('useSettingsDefault'))
						)
						: null
				),

				h('h3', { className: 'wmr-cardTitle' }, t('rules')),
				draft.rules.length === 0 ? h('p', { className: 'wmr-empty' }, t('empty')) : ruleRows,
				h('div', { className: 'wmr-row' },
					h('button', { type: 'button', className: 'wmr-btn', disabled: !writable, onClick: addRule }, t('addRule'))
				),

				h('div', { className: 'wmr-actions' },
					h('button', {
						type: 'button', className: 'wmr-btn wmr-btnPrimary', disabled: !writable || busy, onClick: save
					}, t('save')),
					h('button', { type: 'button', className: 'wmr-btn', disabled: busy, onClick: reload }, t('reset')),
					status ? h('span', { className: 'wmr-status ' + (status.kind === 'ok' ? 'wmr-ok' : 'wmr-err') }, status.text) : null
				)
			);
		}

		/** Sidebar-foot trigger (like Remote Control) that opens the panel. */
		function ModelRouterTrigger() {
			return h('button', {
				type: 'button',
				className: 'wmr-trigger',
				title: t('nav'),
				'aria-label': t('nav'),
				onClick: () => {
					try { clientCtx.layout?.selectPanel?.(ENTRY); } catch {}
				}
			}, h(ModelRouterIcon, { size: 18 }));
		}

		/** Module table inject: the services this Client half needs. */
		const inject = ['slots', 'locale', 'configForms', 'layout', 'remote', 'remote.models'];

		function apply(ctx) {
			clientCtx = ctx;
			try {
				ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'model-router: dictionaries');
				t = ctx.locale.bind(NS);
			} catch {}
			// Visible sidebar surface (same slot as Remote Control).
			try {
				ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
					name: 'sidebar.footer.action', id: ENTRY, order: 60, label: () => t('nav')
				}, ModelRouterTrigger));
			} catch {}
			// Panel body.
			try {
				ctx.slots.inject('main', () => ctx.slots.register({
					name: 'main', key: ENTRY, locale: NS
				}, ModelRouterSection));
			} catch {}
			// Backup panel icon.
			try {
				ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
					name: 'sidebar.panellist', id: ENTRY, order: 60, locale: NS, label: () => t('nav')
				}, ModelRouterIcon));
			} catch {}
		}

		return { inject, apply };
	}
});
