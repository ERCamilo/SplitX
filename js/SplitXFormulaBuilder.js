// @ts-check
/**
 * Visual adapter for reusable print-only formulas with Semantic Puzzle Poka-Yoke.
 * The existing SplitXVariables parser remains the single evaluator; the UI only
 * edits SheetBuilder chips while preserving 100% contract compatibility with QA.
 */
(function(/** @type {any} */ root, /** @type {any} */ factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./SplitXVariables.js'));
    else root.SplitXFormulaBuilder = factory(root.SplitXVariables);
})(typeof globalThis !== 'undefined' ? globalThis : this, /** @param {any} CV */ function(CV) {
    'use strict';

    /** @type {Record<string, string>} */
    const HTML_ESC = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
    /** @param {any} v */
    const html = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => HTML_ESC[c]);
    /** @template T @param {T} x @returns {T} */
    const clone = x => JSON.parse(JSON.stringify(x));
    /** @param {string} key */
    const F = key => ({kind:'field',key});
    /** @param {string} op */
    const O = op => ({kind:'op',op});
    /** @param {string} paren */
    const P = paren => ({kind:'paren',paren});
    const OPS = [['+','+'],['−','-'],['×','*'],['÷','/'],['(', '('],[')', ')']];
    /** @param {string} op */
    const makeOp = op => op === '(' || op === ')' ? P(op) : O(op);
    /** @type {Record<string, string>} */
    const OP_SYMBOLS = {'*':'×','/':'÷','-':'−'};
    /** @param {string} op */
    const opSymbol = op => OP_SYMBOLS[op] || op;

    /** @param {number} v @param {number} a @param {number} b */
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    /** @param {number} a @param {number} b @param {number} v */
    const smooth = (a, b, v) => { const u = clamp((v - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
    /** @param {number} tune */
    const springOf = tune => ({ k: 0.08 + (clamp(tune, 0, 100) / 100) * 0.16, d: 0.62 + (clamp(tune, 0, 100) / 100) * 0.2 });
    const isReducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const WARN_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';
    const TRASH_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>';
    const SEARCH_SVG = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
    const CHEV_UP_SVG = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>';
    const CHEV_DN_SVG = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

    /**
     * Pure Poka-Yoke analyzer over SheetBuilder formula chips.
     * Detects adjacency clashes, unary minus, division by zero, and missing operands.
     * @param {any[]} list
     */
    const analyzeChips = list => {
        /** @type {Map<number, { type: 'need-op'|'double-op'|'empty-paren'|'div-zero', msg: string }>} */
        const clashes = new Map();
        /** @type {Set<number>} */
        const badPieces = new Set();
        /** @type {Set<number>} */
        const unaryIdx = new Set();
        /** @type {string[]} */
        const errors = [];
        let depth = 0;

        /** @param {any} c */
        const roleOf = c => {
            if (!c) return 'none';
            if (c.kind === 'field' || c.kind === 'number') return 'val';
            if (c.kind === 'op') return 'op';
            if (c.kind === 'paren') return c.paren === '(' ? 'lparen' : 'rparen';
            return 'val';
        };
        /** @param {any} c */
        const shortName = c => c.kind === 'op' ? opSymbol(c.op) : c.kind === 'paren' ? c.paren : c.kind === 'number' ? String(c.value) + (c.percent ? '%' : '') : String(c.key || 'valor');

        for (let i = 0; i < list.length; i++) {
            const cur = list[i];
            const prev = i > 0 ? list[i - 1] : null;
            const curRole = roleOf(cur);
            const prevRole = roleOf(prev);
            const isUnaryMinus = curRole === 'op' && cur.op === '-' && (!prev || prevRole === 'lparen');
            if (isUnaryMinus) unaryIdx.add(i);

            if (curRole === 'lparen') depth++;
            if (curRole === 'rparen') {
                depth--;
                if (depth < 0) {
                    badPieces.add(i);
                    errors.push('Hay un paréntesis ")" sin abrir.');
                    depth = 0;
                }
            }

            if (!prev) {
                if ((curRole === 'op' && !isUnaryMinus) || curRole === 'rparen') {
                    badPieces.add(i);
                    errors.push(`La fórmula no puede comenzar con "${shortName(cur)}".`);
                }
                continue;
            }

            const prevEndsVal = prevRole === 'val' || prevRole === 'rparen';
            const curStartsVal = curRole === 'val' || curRole === 'lparen';
            const prevExpectsVal = prevRole === 'op' || prevRole === 'lparen';

            if (prevEndsVal && curStartsVal) {
                clashes.set(i, { type: 'need-op', msg: 'Falta un operador entre estas dos piezas.' });
                errors.push('Falta un operador entre dos valores.');
            } else if (prevRole === 'lparen' && curRole === 'rparen') {
                clashes.set(i, { type: 'empty-paren', msg: 'Paréntesis vacío "()".' });
                errors.push('Paréntesis vacío "()".');
            } else if (prevExpectsVal && curRole === 'op' && !isUnaryMinus) {
                clashes.set(i, { type: 'double-op', msg: `No puedes poner "${shortName(prev)}" y "${shortName(cur)}" seguidos.` });
                errors.push(`Operadores seguidos ("${shortName(prev)}" y "${shortName(cur)}").`);
            } else if (prevRole === 'op' && curRole === 'rparen') {
                clashes.set(i, { type: 'double-op', msg: `Falta un valor antes de ")" después de "${shortName(prev)}".` });
                errors.push('Falta un valor antes de ")".');
            } else if (prevRole === 'op' && prev.op === '/' && cur.kind === 'number' && Number(cur.value) === 0) {
                clashes.set(i, { type: 'div-zero', msg: 'No se puede dividir entre 0.' });
                badPieces.add(i);
                errors.push('No se puede dividir entre 0.');
            }
        }

        const first = list[0];
        const needsStartVal = !!first && roleOf(first) === 'op' && !unaryIdx.has(0);
        const last = list[list.length - 1];
        const lastRole = roleOf(last);
        const needsEndVal = !!last && (lastRole === 'op' || lastRole === 'lparen');
        if (needsEndVal) errors.push(`Falta un valor después de "${shortName(last)}".`);
        if (depth > 0) errors.push(`Falta cerrar ${depth} paréntesis ")".`);

        return { clashes, badPieces, unaryIdx, errors, needsStartVal, needsEndVal, unclosedParens: depth };
    };

    /**
     * @param {{
     *   host: HTMLElement,
     *   fields: any[],
     *   variables: any[],
     *   employees: any[],
     *   existing?: any,
     *   seed?: any[],
     *   savePreview: any
     * }} opts
     */
    const mount = ({host, fields, variables, employees, existing, seed, savePreview}) => {
        /** @param {string} s @returns {any} */
        const q = s => host.querySelector(s);
        const formula = q('#ssVarFormula');
        const kind = q('#ssVarKind');
        const formLabel = formula.closest('label');
        const msg = q('#ssVarsMsg');
        const available = fields.filter(f => f.type === 'number' || f.key.startsWith('custom:'));
        const byKey = new Map(fields.map(f => [f.key, f.label]));
        const fieldByKey = new Map(fields.map(f => [f.key, f]));
        const catalog = {fields, variables, resolveField: savePreview.resolveField};

        /** @type {any[]} */
        let chips = [];
        let mode = 'visual';
        /** @type {any} */
        let dragged = null;
        let selectedIndex = -1;
        let editingNumberIndex = -1;
        let addedIdx = -1;
        let droppedIdx = -1;
        let openClashIdx = -1;
        let slotMenuOpen = false;
        let slotTargetPos = 'end';
        let slotQuery = '';
        let slotOffset = 0;
        let hidePaletteVals = false;
        const SLOT_PAGE = 3;
        const SLOT_ITEM_H = 32;

        /** @type {Map<HTMLElement, { cur: number, vel: number, id: number }>} */
        const activeSprings = new Map();
        const slotWheel = { pos: 0, vel: 0, target: 0, id: 0 };

        const stopMotionLoops = () => {
            for (const s of activeSprings.values()) {
                if (s.id && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(s.id);
            }
            activeSprings.clear();
            if (slotWheel.id && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(slotWheel.id);
                slotWheel.id = 0;
            }
        };

        const initial = existing?.kind === 'formula' ? existing.formula : '';
        if (seed?.length) {
            chips = clone(seed);
            kind.value = 'formula';
        } else if (initial) {
            try { chips = CV.formulaToChips(initial, catalog); }
            catch (_) { mode = 'text'; }
        }

        const markup = '<div id="ssVarBuilder" style="display:none;margin-top:10px;min-width:0;max-width:100%">' +
          '<div role="group" aria-label="Modo de edición" style="display:flex;gap:6px;margin:6px 0">' +
          '<button type="button" class="ss-btn sm" id="ssVarModeVisual">Chips · visual</button>' +
          '<button type="button" class="ss-btn sm" id="ssVarModeText">Texto avanzado</button></div>' +
          '<div id="ssVarVisualArea">' +
            '<div id="ssVarFormulaCanvas" class="ss-puz-canvas" role="list" aria-label="Fórmula visual, arrastra o toca los chips" tabindex="0"></div>' +
            '<div id="ssVarPuzzleDiag" class="ss-puz-diag ok" style="display:none"></div>' +
            '<p class="ss-hint" style="margin:6px 0">Escribe números, ( ), /, *, −, + y % directo en la fórmula. Toca /!\\ para reparar choques o arrastra para reordenar.</p>' +
            '<div class="ss-puz-pal-head"><span>Variables y operadores</span>' +
              '<button type="button" class="ss-puz-val-toggle" id="ssVarTogglePalVals" aria-pressed="true">Ocultar valores</button></div>' +
            '<div id="ssVarBuilderPalette" role="group" aria-label="Campos y operadores para la fórmula" ' +
              'style="max-height:180px;overflow:auto;display:flex;flex-wrap:wrap;gap:6px;align-items:center"></div>' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:9px 0">' +
              '<label>Valor <input type="number" class="ss-inp" id="ssVarNumberValue" step="any" style="width:105px" value="0"></label>' +
              '<label class="ss-check"><input type="checkbox" id="ssVarNumberPercent"> %</label>' +
              '<button type="button" class="ss-btn sm" id="ssVarInsertNumber">Agregar número</button></div></div>' +
          '<div id="ssVarFormulaSuggestions" style="display:none;max-height:130px;overflow:auto"></div>' +
          '<div style="margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
            '<label>Empleado de ejemplo <select class="ss-inp" id="ssVarPreviewEmployee"></select></label>' +
            '<output id="ssVarPreviewValue" aria-live="polite"></output></div></div>';
        formLabel.insertAdjacentHTML('beforebegin', markup);

        const box = q('#ssVarBuilder');
        const openedAt = Date.now();
        const area = q('#ssVarVisualArea');
        /** @type {HTMLElement} */
        const canvas = q('#ssVarFormulaCanvas');
        /** @type {HTMLElement} */
        const palette = q('#ssVarBuilderPalette');
        /** @type {HTMLElement} */
        const diagEl = q('#ssVarPuzzleDiag');
        const preview = q('#ssVarPreviewValue');
        const selector = q('#ssVarPreviewEmployee');

        /** @param {any} ch */
        const labelOf = ch => ch.kind === 'field' ? byKey.get(ch.key) || ch.key :
            ch.kind === 'op' ? opSymbol(ch.op) : ch.kind === 'paren' ? ch.paren :
            ch.kind === 'number' ? String(ch.value) + (ch.percent ? '%' : '') : '?';

        const currentEmployee = () => {
            const key = selector.value;
            const idx = employees.findIndex(e => String(e.employeeNumber ?? ('id:' + e.id)) === key);
            return idx >= 0 ? { row: employees[idx], index: idx } : (employees[0] ? { row: employees[0], index: 0 } : null);
        };

        /** @param {string} fieldKey */
        const sampleValueOf = fieldKey => {
            const emp = currentEmployee();
            const f = fieldByKey.get(fieldKey);
            if (!emp || !f || typeof f.get !== 'function') return '';
            try {
                const v = f.get(emp.row, { index: emp.index });
                const n = Number(v);
                return Number.isFinite(n) ? n.toLocaleString('es-DO', { maximumFractionDigits: 2 }) : '';
            } catch (_) {
                return '';
            }
        };

        /** @param {any} ch @param {boolean} isUnary */
        const pieceShapeCls = (ch, isUnary) => {
            if (ch.kind === 'field') return ch.key && ch.key.startsWith('custom:') ? 'k-field is-custom' : 'k-field';
            if (ch.kind === 'number') return 'k-number';
            if (ch.kind === 'op') return isUnary ? 'k-op is-unary' : 'k-op';
            if (ch.kind === 'paren') return ch.paren === '(' ? 'k-lparen' : 'k-rparen';
            return 'k-number';
        };

        // ── Rueda vertical flotante para "espera valor…" / "valor inicial…" ──
        const getFilteredSlotItems = () => {
            const qStr = slotQuery.trim().toLowerCase();
            /** @type {Array<{ kind: 'field'|'number', key?: string, value?: number, percent?: boolean, label: string, tag: string, fav: boolean, color: string }>} */
            let items = available.map((f, idx) => {
                const isCustom = f.key.startsWith('custom:');
                const def = isCustom ? variables.find(v => 'custom:' + v.id === f.key) : null;
                const tag = !isCustom ? 'SA' : (def?.kind === 'formula' ? 'fx' : 'Fija');
                return {
                    kind: 'field',
                    key: f.key,
                    label: f.label,
                    tag,
                    fav: idx < 3,
                    color: isCustom ? '#059669' : '#2563eb'
                };
            });
            if (qStr) {
                items = items.filter(it => it.label.toLowerCase().includes(qStr) || String(it.key || '').toLowerCase().includes(qStr) || it.tag.toLowerCase().includes(qStr));
            }
            if (qStr && /^\d+(?:[.,]\d+)?%?$/.test(qStr)) {
                const pct = qStr.endsWith('%');
                const numVal = Number(qStr.replace('%', '').replace(',', '.'));
                if (Number.isFinite(numVal)) {
                    items.unshift({ kind: 'number', value: numVal, percent: pct, label: slotQuery.trim(), tag: 'Núm', fav: false, color: '#d97706' });
                }
            }
            return items;
        };

        /** @returns {HTMLElement | null} */
        const activeSlotWrap = () =>
            /** @type {HTMLElement | null} */ (canvas.querySelector('.ss-slot-wrap[data-slot-pos="' + slotTargetPos + '"]') || canvas.querySelector('.ss-slot-wrap'));

        const paintSlotWheel = () => {
            const wrap = activeSlotWrap();
            const strip = /** @type {HTMLElement | null} */ (wrap ? wrap.querySelector('.ss-slot-strip') : null);
            if (!strip) return;
            const still = isReducedMotion();
            const smear = still ? 0 : Math.min(2.0, Math.abs(slotWheel.vel) * 2.1);
            strip.style.transform = `translateY(${(-slotWheel.pos * SLOT_ITEM_H).toFixed(2)}px)`;
            strip.style.filter = smear > 0.14 ? `blur(${smear.toFixed(2)}px)` : '';
        };

        /** @param {number} toIndex @param {boolean} [instant] */
        const rollSlotWheel = (toIndex, instant = false) => {
            const items = getFilteredSlotItems();
            const maxOffset = Math.max(0, items.length - SLOT_PAGE);
            slotOffset = clamp(toIndex, 0, maxOffset);
            slotWheel.target = slotOffset;
            const wrap = activeSlotWrap();
            if (wrap) {
                const upBtn = /** @type {HTMLButtonElement | null} */ (wrap.querySelector('[data-slot-nav="up"]'));
                const dnBtn = /** @type {HTMLButtonElement | null} */ (wrap.querySelector('[data-slot-nav="down"]'));
                const badge = wrap.querySelector('[data-slot-count]');
                if (upBtn) upBtn.disabled = slotOffset <= 0;
                if (dnBtn) dnBtn.disabled = slotOffset >= maxOffset;
                if (badge) {
                    const start = items.length ? slotOffset + 1 : 0;
                    const end = Math.min(items.length, slotOffset + SLOT_PAGE);
                    badge.textContent = items.length ? `${start}–${end}/${items.length}` : '0';
                }
            }
            if (instant || isReducedMotion() || typeof requestAnimationFrame !== 'function') {
                if (slotWheel.id && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(slotWheel.id);
                slotWheel.id = 0;
                slotWheel.pos = slotWheel.target;
                slotWheel.vel = 0;
                paintSlotWheel();
                return;
            }
            if (slotWheel.id) return;
            const { k, d } = springOf(26);
            let prev = 0;
            /** @param {number} t */
            const tick = t => {
                const dt = prev ? clamp((t - prev) / 16.67, 0, 2.5) : 1;
                prev = t;
                slotWheel.vel += (slotWheel.target - slotWheel.pos) * k * dt;
                slotWheel.vel *= Math.pow(d, dt);
                slotWheel.pos += slotWheel.vel * dt;
                if (Math.abs(slotWheel.target - slotWheel.pos) < 0.004 && Math.abs(slotWheel.vel) < 0.004) {
                    slotWheel.pos = slotWheel.target;
                    slotWheel.vel = 0;
                    slotWheel.id = 0;
                    paintSlotWheel();
                    return;
                }
                paintSlotWheel();
                slotWheel.id = requestAnimationFrame(tick);
            };
            slotWheel.id = requestAnimationFrame(tick);
        };

        /** @param {boolean} [instant] */
        const updateSlotListDOM = (instant = true) => {
            const wrap = activeSlotWrap();
            if (!wrap) return;
            const stripEl = wrap.querySelector('.ss-slot-strip');
            if (!stripEl) return;
            const items = getFilteredSlotItems();
            if (!items.length) {
                stripEl.innerHTML = '<div style="height:96px;display:grid;place-items:center;font-size:11px;color:var(--puz-muted)">Sin coincidencias</div>';
            } else {
                stripEl.innerHTML = items.map((it, idx) =>
                    '<button type="button" class="ss-slot-opt" data-slot-pick="' + idx + '">' +
                    '<span class="ss-slot-dot" style="background:' + it.color + '"></span>' +
                    '<span class="ss-slot-lbl">' + html(it.label) + '</span>' +
                    (it.fav ? '<span class="ss-slot-fav" title="Más usado">★</span>' : '') +
                    '<span class="ss-slot-tag">' + html(it.tag) + '</span></button>'
                ).join('');
            }
            rollSlotWheel(slotOffset, instant);
        };

        /** @param {HTMLElement} el @param {number} targetH @param {{ tune?: number, eps?: number, keepSayZero?: boolean, onSettled?: () => void }} [opts] */
        const animateClashHeight = (el, targetH, opts = {}) => {
            const shutH = 30;
            const openH = Number(el.dataset.openH) || 128;
            let state = activeSprings.get(el);
            if (!state) {
                state = { cur: shutH, vel: 0, id: 0 };
                activeSprings.set(el, state);
            }
            if (state.id && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(state.id);
            /** @param {number} h */
            const apply = h => {
                const p = clamp((h - shutH) / Math.max(1, openH - shutH), 0, 1);
                el.style.setProperty('--h', `${h.toFixed(2)}px`);
                if (!opts.keepSayZero) el.style.setProperty('--say', smooth(0.35, 1, p).toFixed(3));
            };
            if (isReducedMotion() || typeof requestAnimationFrame !== 'function') {
                state.cur = targetH;
                state.vel = 0;
                state.id = 0;
                apply(targetH);
                if (opts.onSettled) opts.onSettled();
                return;
            }
            const { k, d } = springOf(opts.tune ?? 24);
            let prev = 0;
            /** @param {number} t */
            const tick = t => {
                const dt = prev ? clamp((t - prev) / 16.67, 0, 2.5) : 1;
                prev = t;
                if (!state) return;
                state.vel += (targetH - state.cur) * k * dt;
                state.vel *= Math.pow(d, dt);
                state.cur += state.vel * dt;
                const eps = opts.eps ?? 0.3;
                if (Math.abs(targetH - state.cur) < eps && Math.abs(state.vel) < eps) {
                    state.cur = targetH;
                    state.vel = 0;
                    state.id = 0;
                    apply(targetH);
                    if (opts.onSettled) opts.onSettled();
                    return;
                }
                apply(state.cur);
                state.id = requestAnimationFrame(tick);
            };
            state.id = requestAnimationFrame(tick);
        };

        /** @param {number} idx */
        const setOpenClash = idx => {
            openClashIdx = idx;
            canvas.querySelectorAll('.ss-clash-morph').forEach(node => {
                const el = /** @type {HTMLElement} */ (node);
                const elIdx = Number(el.dataset.clashIdx);
                const open = elIdx === idx;
                const gap = el.closest('.ss-clash-gap');
                const openH = Number(el.dataset.openH) || 128;
                el.classList.toggle('is-open', open);
                if (gap) gap.classList.toggle('is-front', open);
                const trigger = el.querySelector('.ss-clash-trigger');
                if (trigger) trigger.setAttribute('aria-expanded', String(open));
                animateClashHeight(el, open ? openH : 30);
            });
        };

        /** @param {boolean} open */
        const setSlotMenuOpen = open => {
            slotMenuOpen = open;
            canvas.querySelectorAll('.ss-slot-wrap').forEach(node => {
                const w = /** @type {HTMLElement} */ (node);
                const isTarget = open && w.dataset.slotPos === slotTargetPos;
                w.classList.toggle('is-open', isTarget);
                const btn = w.querySelector('.ss-open-slot');
                if (btn) btn.setAttribute('aria-expanded', String(isTarget));
            });
            if (open) {
                setOpenClash(-1);
                updateSlotListDOM(true);
                const wrap = activeSlotWrap();
                const menu = /** @type {HTMLElement | null} */ (wrap ? wrap.querySelector('.ss-slot-menu') : null);
                if (wrap && menu) {
                    menu.style.left = '0';
                    menu.style.right = 'auto';
                    const cRect = canvas.getBoundingClientRect();
                    const wRect = wrap.getBoundingClientRect();
                    if (wRect.left + 218 > cRect.right) {
                        menu.style.left = 'auto';
                        menu.style.right = '0';
                    }
                }
                const inp = /** @type {HTMLInputElement | null} */ (wrap ? wrap.querySelector('[data-slot-search]') : null);
                if (inp) setTimeout(() => inp.focus(), 50);
            }
        };

        /** @param {'start'|'end'} pos */
        const buildSlotMarkup = pos => {
            const isStart = pos === 'start';
            const lbl = isStart ? 'valor inicial…' : 'espera valor…';
            return '<span class="ss-slot-wrap' + (isStart ? ' is-start' : '') + '" data-slot-pos="' + pos + '">' +
              '<button type="button" class="ss-open-slot' + (isStart ? ' is-start' : '') + '" data-slot-toggle="' + pos + '" aria-expanded="false">' + lbl + '</button>' +
              '<div class="ss-slot-menu" role="dialog" aria-label="Elegir valor">' +
                '<div class="ss-slot-search">' +
                  '<button type="button" class="ss-slot-search-btn" data-slot-search-go aria-label="Buscar">' + SEARCH_SVG + '</button>' +
                  '<input type="text" data-slot-search placeholder="Buscar o nº…" value="' + html(slotQuery) + '" aria-label="Buscar variable o número">' +
                '</div>' +
                '<button type="button" class="ss-slot-nav" data-slot-nav="up" aria-label="Subir opciones">' + CHEV_UP_SVG + '</button>' +
                '<button type="button" class="ss-slot-current" data-slot-toggle="' + pos + '"><span>' + lbl + '</span><span data-slot-count></span></button>' +
                '<div class="ss-slot-wheel"><div class="ss-slot-strip"></div></div>' +
                '<button type="button" class="ss-slot-nav" data-slot-nav="down" aria-label="Bajar opciones">' + CHEV_DN_SVG + '</button>' +
              '</div></span>';
        };

        const renderTokens = () => {
            stopMotionLoops();
            const oldInput = /** @type {HTMLInputElement | null} */ (canvas.querySelector('#ssVarInlineInput'));
            const oldValue = oldInput?.value || '';
            const active = document.activeElement === oldInput;
            const cursor = active && oldInput ? oldInput.selectionStart : null;
            const info = analyzeChips(chips);

            let out = '';
            if (info.needsStartVal) {
                out += buildSlotMarkup('start');
            }
            chips.forEach((ch, i) => {
                const clash = info.clashes.get(i);
                if (clash) {
                    let trayHtml = '';
                    let openH = 128;
                    if (clash.type === 'need-op') {
                        openH = 128;
                        trayHtml =
                          '<button type="button" class="ss-clash-act" data-ins-op="' + i + '|+" title="Insertar +">+</button>' +
                          '<button type="button" class="ss-clash-act" data-ins-op="' + i + '|-" title="Insertar −">−</button>' +
                          '<button type="button" class="ss-clash-act" data-ins-op="' + i + '|*" title="Insertar ×">×</button>' +
                          '<button type="button" class="ss-clash-act" data-ins-op="' + i + '|/" title="Insertar ÷">÷</button>';
                    } else if (clash.type === 'empty-paren') {
                        openH = 48;
                        trayHtml = '<button type="button" class="ss-clash-act danger" data-fix-empty="' + i + '" aria-label="Quitar paréntesis vacío">' + TRASH_SVG + '</button>';
                    } else {
                        openH = 48;
                        trayHtml = '<button type="button" class="ss-clash-act danger" data-fix-rm="' + i + '" aria-label="Quitar pieza sobrante">' + TRASH_SVG + '</button>';
                    }
                    out += '<span class="ss-clash-gap"><span class="ss-clash-morph" data-clash-idx="' + i + '" data-open-h="' + openH + '">' +
                      '<button type="button" class="ss-clash-trigger" data-clash="' + i + '" aria-label="' + html(clash.msg) + '" aria-expanded="false" title="' + html(clash.msg) + '">' + WARN_SVG + '</button>' +
                      '<span class="ss-clash-tray">' + trayHtml + '</span>' +
                      '<span class="ss-clash-chosen" aria-hidden="true"></span>' +
                      '</span></span>';
                }
                const isUnary = info.unaryIdx.has(i);
                const shapeCls = pieceShapeCls(ch, isUnary);
                const joinCls = i === 0 ? '' : (clash ? 'clash-left' : 'fit-left');
                const badCls = info.badPieces.has(i) ? ' is-bad' : '';
                const selCls = selectedIndex === i ? ' is-selected' : '';
                const animCls = i === droppedIdx ? ' is-dropped' : (i === addedIdx ? ' is-new' : '');
                out += '<span class="ss-puz-token-wrap">' +
                  '<span draggable="true" role="listitem" class="ss-chip ss-puz-piece ' + shapeCls + ' ' + joinCls + badCls + selCls + animCls +
                  '" data-formula-token="' + i + '" tabindex="0" aria-selected="' + (selectedIndex === i) + '" title="Selecciona para eliminar o arrastra para ordenar">' +
                  html(labelOf(ch)) + '</span>' +
                  (selectedIndex === i ? '<button type="button" class="ss-puz-rm-btn" data-remove-token="' + i + '" aria-label="Eliminar ' + html(labelOf(ch)) + '" title="Eliminar chip">×</button>' : '') +
                  '</span>';
            });
            if (info.needsEndVal) {
                out += buildSlotMarkup('end');
            } else if (info.unclosedParens > 0) {
                out += '<button type="button" class="ss-close-paren-slot" data-close-paren title="Cerrar paréntesis abierto">espera )</button>';
            }
            out += '<input id="ssVarInlineInput" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" aria-label="Escribe números u operadores para crear chips" placeholder="' +
              (chips.length ? '5, +, −, *, /, %, #' : 'Escribe 5, +, -, (, %, #') +
              '" style="min-width:96px;flex:1 1 96px;max-width:100%;border:0;outline:0;background:transparent;color:inherit;min-height:28px;font:inherit;padding:3px 6px">';

            canvas.innerHTML = out;
            addedIdx = -1;
            droppedIdx = -1;
            openClashIdx = -1;
            slotMenuOpen = false;
            if (info.needsStartVal || info.needsEndVal) {
                slotTargetPos = info.needsStartVal ? 'start' : 'end';
                updateSlotListDOM(true);
            }
            if (diagEl) {
                if (!chips.length) {
                    diagEl.style.display = 'none';
                } else if (info.errors.length === 0) {
                    diagEl.style.display = 'flex';
                    diagEl.className = 'ss-puz-diag ok';
                    diagEl.textContent = '✓ Todas las piezas encajan correctamente.';
                } else {
                    diagEl.style.display = 'flex';
                    diagEl.className = 'ss-puz-diag err';
                    diagEl.textContent = '⚠ ' + info.errors[0];
                }
            }
            const input = /** @type {HTMLInputElement | null} */ (canvas.querySelector('#ssVarInlineInput'));
            if (!input) return;
            input.value = oldValue;
            if (active) {
                input.focus();
                if (cursor !== null) input.setSelectionRange(Math.min(cursor, input.value.length), Math.min(cursor, input.value.length));
            }
        };

        const renderPalette = () => {
            const fieldHTML = available.map(f => {
                const isCustom = f.key.startsWith('custom:');
                const valText = sampleValueOf(f.key);
                return '<button type="button" class="ss-puz-pal-var' + (isCustom ? ' is-custom' : '') + '" draggable="true" data-chip-key="' + html(f.key) + '">' +
                  '<span class="ss-puz-pal-piece">' + html(f.label) + '</span>' +
                  (valText ? '<span class="ss-puz-pal-val">' + html(valText) + '</span>' : '') +
                  '</button>';
            }).join('');
            const opsHTML = OPS.map(pair =>
                '<button type="button" class="ss-puz-pal-op" draggable="true" data-chip-op="' + html(pair[1]) + '">' + html(pair[0]) + '</button>'
            ).join('');
            palette.innerHTML = fieldHTML + opsHTML;
            palette.classList.toggle('hide-vals', hidePaletteVals);
        };

        selector.innerHTML = employees.map((e, i) => {
            const key = e.employeeNumber != null ? String(e.employeeNumber) : 'id:' + e.id;
            return '<option value="' + html(key) + '">' + html((e.employeeNumber || i + 1) + ' · ' + e.name) + '</option>';
        }).join('');
        renderPalette();

        const textFormula = () => mode === 'text' ? formula.value : CV.chipsToFormula(chips);
        const previewValue = () => {
            if (kind.value !== 'formula') return;
            try {
                const expression = textFormula();
                const id = existing?.id || 'vistaprevia';
                const next = {id, label: 'Vista previa', kind: 'formula', formula: expression};
                const definitions = [...variables.filter(v => v.id !== id), next];
                const own = savePreview.createFieldSet(definitions);
                const key = selector.value;
                const row = employees.find(e => String(e.employeeNumber ?? ('id:' + e.id)) === key);
                const field = own.fields.find((/** @type {any} */ f) => f.key === 'custom:' + id);
                if (!row || !field) { preview.textContent = 'Sin empleado'; return; }
                const number = field.get(row, {index: employees.indexOf(row)});
                preview.textContent = Number(number).toLocaleString('es-DO', {maximumFractionDigits: 2});
            } catch (/** @type {any} */ err) { preview.textContent = 'Vista previa: ' + err.message; }
        };

        const renderMode = () => {
            const active = kind.value === 'formula';
            box.style.display = active ? 'block' : 'none';
            formLabel.style.display = active && mode === 'text' ? 'block' : 'none';
            const formulaHint = /** @type {HTMLElement | null} */ (host.querySelector('#ssVarFormulaHint'));
            if (formulaHint) formulaHint.style.display = active && mode === 'text' ? 'block' : 'none';
            const fixedValWrap = /** @type {HTMLElement | null} */ (host.querySelector('#ssVarFixedValueWrap'));
            if (fixedValWrap) fixedValWrap.style.display = active ? 'none' : '';
            const overridesWrap = /** @type {HTMLElement | null} */ (host.querySelector('#ssVarOverridesWrap'));
            if (overridesWrap) overridesWrap.style.display = active ? 'none' : '';
            area.style.display = mode === 'visual' ? 'block' : 'none';
            q('#ssVarModeVisual').setAttribute('aria-pressed', String(mode === 'visual'));
            q('#ssVarModeText').setAttribute('aria-pressed', String(mode === 'text'));
            renderTokens();
            previewValue();
        };

        /** @param {any} err */
        const showError = err => { msg.textContent = err.message || String(err); };
        /** @param {string} next */
        const switchMode = next => {
            try {
                if (next === 'visual' && mode === 'text') chips = formula.value.trim() ? CV.formulaToChips(formula.value, catalog) : [];
                if (next === 'text' && mode === 'visual') formula.value = chips.length ? CV.chipsToFormula(chips) : '';
                mode = next; msg.textContent = ''; renderMode();
            } catch (/** @type {any} */ err) { showError(err); }
        };

        /** @param {any} item */
        const add = item => {
            const inlineInp = /** @type {HTMLInputElement | null} */ (canvas.querySelector('#ssVarInlineInput'));
            if (inlineInp) inlineInp.value = '';
            chips.push(clone(item));
            addedIdx = chips.length - 1;
            selectedIndex = -1; editingNumberIndex = -1;
            msg.textContent = ''; renderTokens(); previewValue();
        };
        /** @param {any} item */
        const addAtStart = item => {
            const inlineInp = /** @type {HTMLInputElement | null} */ (canvas.querySelector('#ssVarInlineInput'));
            if (inlineInp) inlineInp.value = '';
            chips.unshift(clone(item));
            addedIdx = 0;
            selectedIndex = -1; editingNumberIndex = -1;
            msg.textContent = ''; renderTokens(); previewValue();
        };

        /** @param {number} i */
        const removeToken = i => {
            if (i < 0 || i >= chips.length) return;
            chips.splice(i, 1); selectedIndex = -1; editingNumberIndex = -1;
            renderTokens(); previewValue();
        };

        /** @param {HTMLElement | null} morphEl @param {number} idx @param {string} rawOp */
        const commitClashOp = (morphEl, idx, rawOp) => {
            const opChip = makeOp(rawOp);
            if (!morphEl || isReducedMotion()) {
                chips.splice(idx, 0, opChip);
                selectedIndex = -1; editingNumberIndex = -1;
                renderTokens(); previewValue();
                return;
            }
            const gap = morphEl.closest('.ss-clash-gap');
            const chosen = morphEl.querySelector('.ss-clash-chosen');
            if (chosen) chosen.textContent = opSymbol(rawOp);
            morphEl.classList.remove('is-open');
            morphEl.classList.add('is-committing');
            morphEl.style.setProperty('--say', '0');
            openClashIdx = -1;
            animateClashHeight(morphEl, 34, {
                tune: 18,
                eps: 0.8,
                keepSayZero: true,
                onSettled: () => {
                    morphEl.classList.add('is-morphed');
                    if (gap) gap.classList.add('is-snapping');
                    setTimeout(() => {
                        chips.splice(idx, 0, opChip);
                        selectedIndex = -1; editingNumberIndex = -1;
                        addedIdx = -1;
                        renderTokens(); previewValue();
                    }, 220);
                }
            });
        };

        q('#ssVarModeVisual').addEventListener('click', () => switchMode('visual'));
        const textModeButton = q('#ssVarModeText');
        let textPointerDown = false;
        textModeButton.addEventListener('pointerdown', () => { textPointerDown = true; });
        textModeButton.addEventListener('pointercancel', () => { textPointerDown = false; });
        textModeButton.addEventListener('click', (/** @type {MouseEvent} */ e) => {
            const touchGhost = e.detail > 0 && navigator.maxTouchPoints > 0 && Date.now() - openedAt < 220;
            const intentional = !touchGhost && (!e.detail || textPointerDown);
            textPointerDown = false;
            if (intentional) switchMode('text');
        });

        const togglePalBtn = /** @type {HTMLButtonElement | null} */ (q('#ssVarTogglePalVals'));
        if (togglePalBtn) {
            togglePalBtn.addEventListener('click', () => {
                hidePaletteVals = !hidePaletteVals;
                palette.classList.toggle('hide-vals', hidePaletteVals);
                togglePalBtn.setAttribute('aria-pressed', String(!hidePaletteVals));
                togglePalBtn.textContent = hidePaletteVals ? 'Mostrar valores' : 'Ocultar valores';
            });
        }

        kind.addEventListener('change', () => {
            if (kind.value === 'formula' && !existing && !seed) mode = 'visual';
            else if (kind.value === 'formula' && !chips.length && formula.value.trim()) {
                try { chips = CV.formulaToChips(formula.value, catalog); }
                catch (_) { mode = 'text'; }
            }
            renderMode();
        });

        palette.addEventListener('click', e => {
            const target = /** @type {HTMLElement | null} */ (e.target);
            const el = /** @type {HTMLElement | null} */ (target?.closest('[data-chip-key],[data-chip-op]') || null);
            if (!el) return;
            add(el.dataset.chipKey ? F(el.dataset.chipKey) : makeOp(el.dataset.chipOp || '+'));
        });

        q('#ssVarInsertNumber').addEventListener('click', () => {
            const value = q('#ssVarNumberValue').value;
            if (value === '' || !Number.isFinite(Number(value)) || Number(value) < 0)
                return showError(new Error('Número inválido.'));
            add({kind: 'number', value: Number(value), ...(q('#ssVarNumberPercent').checked ? {percent: true} : {})});
        });

        /** @param {number} from @param {number} slot */
        const move = (from, slot) => {
            if (from < 0 || from >= chips.length) return;
            const to = Math.max(0, Math.min(chips.length, slot)) - (from < slot ? 1 : 0);
            if (from === to) return;
            const [item] = chips.splice(from, 1);
            chips.splice(to, 0, item);
            selectedIndex = to; editingNumberIndex = -1; droppedIdx = to;
            renderTokens(); previewValue();
        };

        canvas.addEventListener('click', e => {
            const target = /** @type {HTMLElement | null} */ (e.target);
            const insOp = /** @type {HTMLElement | null} */ (target?.closest('[data-ins-op]') || null);
            if (insOp && insOp.dataset.insOp) {
                const [idxStr, rawOp] = insOp.dataset.insOp.split('|');
                commitClashOp(/** @type {HTMLElement | null} */ (insOp.closest('.ss-clash-morph')), Number(idxStr), rawOp);
                return;
            }
            const fixRm = /** @type {HTMLElement | null} */ (target?.closest('[data-fix-rm]') || null);
            if (fixRm) { removeToken(Number(fixRm.dataset.fixRm)); return; }
            const fixEmpty = /** @type {HTMLElement | null} */ (target?.closest('[data-fix-empty]') || null);
            if (fixEmpty) {
                const i = Number(fixEmpty.dataset.fixEmpty);
                chips.splice(Math.max(0, i - 1), 2);
                selectedIndex = -1; editingNumberIndex = -1;
                renderTokens(); previewValue();
                return;
            }
            const clashBtn = /** @type {HTMLElement | null} */ (target?.closest('[data-clash]') || null);
            if (clashBtn) {
                const idx = Number(clashBtn.dataset.clash);
                const morphEl = /** @type {HTMLElement | null} */ (clashBtn.closest('.ss-clash-morph'));
                const nextIdx = openClashIdx === idx ? -1 : idx;
                if (slotMenuOpen) setSlotMenuOpen(false);
                if (morphEl && !isReducedMotion()) {
                    morphEl.classList.add('is-pressed');
                    setTimeout(() => {
                        morphEl.classList.remove('is-pressed');
                        setOpenClash(nextIdx);
                    }, 65);
                } else {
                    setOpenClash(nextIdx);
                }
                return;
            }
            const closeParenBtn = /** @type {HTMLElement | null} */ (target?.closest('[data-close-paren]') || null);
            if (closeParenBtn) { add(P(')')); return; }
            const slotToggle = /** @type {HTMLElement | null} */ (target?.closest('[data-slot-toggle]') || null);
            if (slotToggle) {
                const pos = slotToggle.dataset.slotToggle === 'start' ? 'start' : 'end';
                const switching = slotMenuOpen && pos !== slotTargetPos;
                slotTargetPos = pos;
                setSlotMenuOpen(switching ? true : !slotMenuOpen);
                return;
            }
            const slotNav = /** @type {HTMLElement | null} */ (target?.closest('[data-slot-nav]') || null);
            if (slotNav) {
                rollSlotWheel(slotOffset + (slotNav.dataset.slotNav === 'down' ? 1 : -1));
                return;
            }
            const slotGo = /** @type {HTMLElement | null} */ (target?.closest('[data-slot-search-go]') || null);
            if (slotGo) {
                const first = getFilteredSlotItems()[0];
                if (first && slotQuery.trim()) {
                    const item = first.kind === 'field' ? F(String(first.key)) : { kind: 'number', value: first.value, ...(first.percent ? { percent: true } : {}) };
                    slotQuery = ''; slotOffset = 0;
                    if (slotTargetPos === 'start') addAtStart(item); else add(item);
                } else {
                    const inp = /** @type {HTMLInputElement | null} */ (activeSlotWrap()?.querySelector('[data-slot-search]') || null);
                    if (inp) inp.focus();
                }
                return;
            }
            const slotPick = /** @type {HTMLElement | null} */ (target?.closest('[data-slot-pick]') || null);
            if (slotPick) {
                const picked = getFilteredSlotItems()[Number(slotPick.dataset.slotPick)];
                if (picked) {
                    const item = picked.kind === 'field' ? F(String(picked.key)) : { kind: 'number', value: picked.value, ...(picked.percent ? { percent: true } : {}) };
                    const pos = slotTargetPos;
                    slotQuery = ''; slotOffset = 0;
                    setSlotMenuOpen(false);
                    setTimeout(() => {
                        if (pos === 'start') addAtStart(item); else add(item);
                    }, isReducedMotion() ? 0 : 120);
                }
                return;
            }
            const deleteButton = /** @type {HTMLElement | null} */ (target?.closest('[data-remove-token]') || null);
            if (deleteButton) { e.stopPropagation(); removeToken(Number(deleteButton.dataset.removeToken)); return; }
            const el = /** @type {HTMLElement | null} */ (target?.closest('[data-formula-token]') || null);
            if (el) {
                selectedIndex = Number(el.dataset.formulaToken);
                editingNumberIndex = -1;
                renderTokens();
                /** @type {HTMLElement | null} */ (canvas.querySelector('[data-formula-token="' + selectedIndex + '"]'))?.focus();
            } else if (e.target === canvas) {
                /** @type {HTMLElement | null} */ (canvas.querySelector('#ssVarInlineInput'))?.focus();
            }
        });

        canvas.addEventListener('wheel', e => {
            const target = /** @type {HTMLElement | null} */ (e.target);
            if (!slotMenuOpen || !target?.closest('.ss-slot-menu')) return;
            e.preventDefault();
            rollSlotWheel(slotOffset + (e.deltaY > 0 ? 1 : -1));
        }, { passive: false });

        // Arrastre táctil vertical en la rueda de opciones
        /** @type {{ y: number, acc: number } | null} */
        let wheelDrag = null;
        canvas.addEventListener('pointerdown', e => {
            const target = /** @type {HTMLElement | null} */ (e.target);
            if (!slotMenuOpen || !target?.closest('.ss-slot-wheel')) return;
            wheelDrag = { y: e.clientY, acc: 0 };
        });
        canvas.addEventListener('pointermove', e => {
            if (!wheelDrag) return;
            const dy = wheelDrag.y - e.clientY;
            wheelDrag.y = e.clientY;
            wheelDrag.acc += dy;
            const steps = wheelDrag.acc > 0 ? Math.floor(wheelDrag.acc / 26) : Math.ceil(wheelDrag.acc / 26);
            if (steps) {
                wheelDrag.acc -= steps * 26;
                rollSlotWheel(slotOffset + steps);
            }
        });
        const stopWheelDrag = () => { wheelDrag = null; };
        canvas.addEventListener('pointerup', stopWheelDrag);
        canvas.addEventListener('pointercancel', stopWheelDrag);

        canvas.addEventListener('keydown', e => {
            const target = /** @type {HTMLElement | null} */ (e.target);
            if (target?.matches('[data-slot-search]')) {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const first = getFilteredSlotItems()[0];
                    if (first) {
                        const item = first.kind === 'field' ? F(String(first.key)) : { kind: 'number', value: first.value, ...(first.percent ? { percent: true } : {}) };
                        slotQuery = ''; slotOffset = 0;
                        setSlotMenuOpen(false);
                        if (slotTargetPos === 'start') addAtStart(item); else add(item);
                    }
                } else if (e.key === 'ArrowDown') { e.preventDefault(); rollSlotWheel(slotOffset + 1); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); rollSlotWheel(slotOffset - 1); }
                else if (e.key === 'Escape') { e.preventDefault(); setSlotMenuOpen(false); }
                return;
            }
            const el = /** @type {HTMLElement | null} */ (target?.closest('[data-formula-token]') || null);
            if (el) {
                const index = Number(el.dataset.formulaToken);
                if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeToken(index); }
                if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                    e.preventDefault();
                    move(index, index + (e.key === 'ArrowLeft' ? -1 : 2));
                    /** @type {HTMLElement | null} */ (canvas.querySelector('[data-formula-token="' + selectedIndex + '"]'))?.focus();
                }
                return;
            }
            if (!target || target.id !== 'ssVarInlineInput' || e.ctrlKey || e.metaKey || e.altKey) return;
            const input = /** @type {HTMLInputElement} */ (target);
            /** @type {Record<string, string>} */
            const operators = {'+':'+','-':'-','*':'*','/':'/','×':'*','÷':'/','(':'(',')':')'};
            if (Object.prototype.hasOwnProperty.call(operators, e.key)) {
                e.preventDefault();
                input.value = ''; editingNumberIndex = -1;
                add(makeOp(operators[e.key]));
                /** @type {HTMLElement | null} */ (canvas.querySelector('#ssVarInlineInput'))?.focus();
            } else if (e.key === '%') {
                e.preventDefault();
                const targetIdx = editingNumberIndex >= 0 ? editingNumberIndex : chips.length - 1;
                if (chips[targetIdx]?.kind === 'number') {
                    chips[targetIdx].percent = true;
                    input.value = ''; editingNumberIndex = -1;
                    selectedIndex = targetIdx;
                    renderTokens(); previewValue();
                } else showError(new Error('Escribe un número antes de %.'));
                /** @type {HTMLElement | null} */ (canvas.querySelector('#ssVarInlineInput'))?.focus();
            } else if (e.key === '#') {
                e.preventDefault();
                input.value = '';
                add({kind: 'number', value: 0});
                editingNumberIndex = chips.length - 1;
                selectedIndex = editingNumberIndex;
                renderTokens(); previewValue();
                /** @type {HTMLElement | null} */ (canvas.querySelector('#ssVarInlineInput'))?.focus();
            } else if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault(); input.value = ''; editingNumberIndex = -1;
                renderTokens(); previewValue();
                /** @type {HTMLElement | null} */ (canvas.querySelector('#ssVarInlineInput'))?.focus();
            } else if (e.key === 'Backspace' && !input.value) {
                e.preventDefault();
                removeToken(chips.length - 1);
                /** @type {HTMLElement | null} */ (canvas.querySelector('#ssVarInlineInput'))?.focus();
            }
        });

        canvas.addEventListener('input', e => {
            const target = /** @type {HTMLInputElement | null} */ (e.target);
            if (!target) return;
            if (target.matches('[data-slot-search]')) {
                slotQuery = target.value;
                slotOffset = 0;
                updateSlotListDOM(true);
                return;
            }
            if (target.id !== 'ssVarInlineInput') return;
            const value = target.value.trim();
            if (!value) return;
            if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(value)) {
                showError(new Error('Escribe un número; los operadores se convierten en chips.'));
                return;
            }
            const number = Number(value.replace(',', '.'));
            if (!Number.isFinite(number) || number < 0) return;
            if (editingNumberIndex < 0 || !chips[editingNumberIndex] || chips[editingNumberIndex].kind !== 'number') {
                editingNumberIndex = chips.length;
                chips.push({kind: 'number', value: number});
            } else chips[editingNumberIndex].value = number;
            selectedIndex = editingNumberIndex;
            msg.textContent = ''; renderTokens(); previewValue();
        });

        host.addEventListener('click', e => {
            const target = /** @type {HTMLElement | null} */ (e.target);
            if (openClashIdx !== -1 && !target?.closest('.ss-clash-morph')) setOpenClash(-1);
            if (slotMenuOpen && !target?.closest('.ss-slot-wrap')) setSlotMenuOpen(false);
        });
        host.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                if (openClashIdx !== -1) { e.stopPropagation(); setOpenClash(-1); }
                if (slotMenuOpen) { e.stopPropagation(); setSlotMenuOpen(false); }
            }
        });

        // ── Drag & Drop con hueco vivo Poka-Yoke (compatible con HTML5 dragTo y móvil) ──
        /** @param {HTMLElement | null} el */
        const fromDom = el => el?.dataset?.chipKey ? F(el.dataset.chipKey) :
            el?.dataset?.chipOp ? makeOp(el.dataset.chipOp) : null;
        const removeGuide = () => {
            canvas.querySelector('#ssVarDropMarker')?.remove();
            canvas.classList.remove('is-drag-over');
        };
        /** @param {DragEvent} e */
        const insertionSlot = e => {
            const tokens = Array.from(canvas.querySelectorAll('[data-formula-token]'));
            for (let i = 0; i < tokens.length; i++) {
                const rect = tokens[i].getBoundingClientRect();
                if (e.clientY < rect.top || (e.clientY <= rect.bottom && e.clientX <= rect.left + rect.width / 2 + 1)) return i;
            }
            return tokens.length;
        };
        /** @param {number} slot */
        const checkDragFits = slot => {
            if (!dragged) return true;
            const piece = dragged.src === 'palette' ? dragged.item : chips[dragged.index];
            if (!piece) return true;
            const sim = chips.slice();
            let targetIdx = slot;
            if (dragged.src === 'token') {
                sim.splice(dragged.index, 1);
                if (dragged.index < slot) targetIdx = Math.max(0, slot - 1);
            }
            sim.splice(clamp(targetIdx, 0, sim.length), 0, piece);
            const res = analyzeChips(sim);
            const checkPos = clamp(targetIdx, 0, sim.length - 1);
            return !res.clashes.has(checkPos) && !res.clashes.has(checkPos + 1) && !res.badPieces.has(checkPos);
        };
        /** @param {number} slot */
        const showGuide = slot => {
            removeGuide();
            canvas.classList.add('is-drag-over');
            const fits = checkDragFits(slot);
            const guide = document.createElement('span');
            guide.id = 'ssVarDropMarker';
            guide.className = 'ss-puz-drop-slot ' + (fits ? 'is-fit' : 'is-clash');
            guide.setAttribute('aria-hidden', 'true');
            guide.title = fits ? 'Encaja aquí' : 'Generará un choque aquí';
            guide.dataset.badge = fits ? 'encaja ✓' : 'choque !';
            const wraps = canvas.querySelectorAll('.ss-puz-token-wrap');
            canvas.insertBefore(guide, wraps[slot] || canvas.querySelector('#ssVarInlineInput'));
        };
        /** @param {DragEvent} e */
        const dragStart = e => {
            const target = /** @type {HTMLElement | null} */ (e.target);
            const token = /** @type {HTMLElement | null} */ (target?.closest('[data-formula-token]') || null);
            if (token) dragged = {src: 'token', index: Number(token.dataset.formulaToken)};
            else {
                const item = fromDom(/** @type {HTMLElement | null} */ (target?.closest('[data-chip-key],[data-chip-op]') || null));
                if (item) dragged = {src: 'palette', item};
            }
            if (dragged && e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'copyMove';
                e.dataTransfer.setData('text/plain', 'splitx-formula');
            }
        };
        const varsList = /** @type {HTMLElement | null} */ (q('#ssVarsList'));
        if (varsList) {
            varsList.addEventListener('dragstart', dragStart);
            varsList.addEventListener('dragend', () => { removeGuide(); dragged = null; });
            varsList.addEventListener('click', e => {
                if (kind.value !== 'formula' || mode !== 'visual') return;
                const target = /** @type {HTMLElement | null} */ (e.target);
                const chipEl = /** @type {HTMLElement | null} */ (target?.closest('[data-chip-key]') || null);
                if (!chipEl || !chipEl.dataset.chipKey) return;
                add(F(chipEl.dataset.chipKey));
            });
        }
        palette.addEventListener('dragstart', dragStart);
        canvas.addEventListener('dragstart', dragStart);
        /** @param {DragEvent} e */
        const handleDragHover = e => {
            if (!dragged) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = dragged.src === 'palette' ? 'copy' : 'move';
            const slot = insertionSlot(e);
            dragged.slot = slot;
            const currentMarker = /** @type {HTMLElement | null} */ (canvas.querySelector('#ssVarDropMarker'));
            if (currentMarker?.dataset.slot !== String(slot)) {
                showGuide(slot);
                const nextMarker = /** @type {HTMLElement | null} */ (canvas.querySelector('#ssVarDropMarker'));
                if (nextMarker) nextMarker.dataset.slot = String(slot);
            }
        };
        canvas.addEventListener('dragenter', handleDragHover);
        canvas.addEventListener('dragover', handleDragHover);
        canvas.addEventListener('drop', e => {
            if (!dragged) return;
            e.preventDefault(); e.stopPropagation();
            const slot = dragged.slot ?? insertionSlot(e);
            removeGuide();
            if (dragged.src === 'palette') {
                chips.splice(slot, 0, clone(dragged.item));
                selectedIndex = slot; editingNumberIndex = -1; droppedIdx = slot;
                renderTokens(); previewValue();
            } else move(dragged.index, slot);
            dragged = null;
        });
        const endDrag = () => { removeGuide(); dragged = null; };
        canvas.addEventListener('dragend', endDrag);
        palette.addEventListener('dragend', endDrag);
        canvas.addEventListener('dragleave', e => {
            if (!canvas.contains(/** @type {Node | null} */ (e.relatedTarget))) removeGuide();
        });

        selector.addEventListener('change', () => {
            renderPalette();
            previewValue();
        });
        formula.addEventListener('input', () => {
            previewValue();
            const val = formula.value, match = /[a-z_][a-z0-9_:]*$/i.exec(val);
            const dest = q('#ssVarFormulaSuggestions');
            const options = match ? available.filter(f => f.key.toLowerCase().includes(match[0].toLowerCase()) ||
                f.label.toLowerCase().includes(match[0].toLowerCase())).slice(0, 8) : [];
            dest.style.display = mode === 'text' && options.length ? 'block' : 'none';
            dest.innerHTML = options.map(f => '<button type="button" class="ss-btn sm" data-chip-key="' + html(f.key) + '">' + html(f.label) + '</button>').join('');
        });
        q('#ssVarFormulaSuggestions').addEventListener('click', (/** @type {MouseEvent} */ e) => {
            const target = /** @type {HTMLElement | null} */ (e.target);
            const btn = /** @type {HTMLElement | null} */ (target?.closest('[data-chip-key]') || null);
            if (!btn || !btn.dataset.chipKey) return;
            const match = /[a-z_][a-z0-9_:]*$/i.exec(formula.value);
            formula.value = (match ? formula.value.slice(0, match.index) : formula.value) +
                btn.dataset.chipKey.replace(/^custom:/, '');
            q('#ssVarFormulaSuggestions').style.display = 'none'; previewValue();
        });

        renderMode();
        return {
            getFormula: () => textFormula(),
            /** @param {any[]} list */
            setChips: list => { chips = clone(list); mode = 'visual'; renderMode(); },
            getChips: () => clone(chips)
        };
    };

    return { mount, analyzeChips };
});
