// @ts-check
/**
 * Visual adapter and shared Semantic Puzzle (Poka-Yoke) engine for SplitX formulas.
 * Used both in the Variables modal (#ssVarBuilder) and directly across SheetStudio's
 * editable formula cells (envelope card rows, signature columns, and inspector strips).
 * The existing SplitXVariables / SheetBuilder parsers remain the single evaluators.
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

    const WARN_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';
    const TRASH_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>';
    const SEARCH_SVG = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
    const CHEV_UP_SVG = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>';
    const CHEV_DN_SVG = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

    /** @param {any} c */
    const isTextLikeChip = c => !!c && (c.kind === 'text' || (c.kind === 'field' && c.as === 'label'));

    /**
     * Pure Poka-Yoke analyzer over SheetBuilder formula chips.
     * Detects adjacency clashes, unary minus (or leading +/- on envelope running rows),
     * division by zero, unclosed parens, and missing operands.
     * Leading/trailing text label chips are preserved outside the numeric core when
     * `opts.allowTextBookends` is enabled (matching SheetBuilder.evaluateCell).
     * @param {any[]} list
     * @param {{ allowLeadingRunningOp?: boolean, allowTextBookends?: boolean }} [opts]
     */
    const analyzeChips = (list, opts = {}) => {
        /** @type {Map<number, { type: 'need-op'|'double-op'|'empty-paren'|'div-zero', msg: string }>} */
        const clashes = new Map();
        /** @type {Set<number>} */
        const badPieces = new Set();
        /** @type {Set<number>} */
        const unaryIdx = new Set();
        /** @type {string[]} */
        const errors = [];
        let depth = 0;

        const items = Array.isArray(list) ? list : [];
        let coreStart = 0;
        let coreEnd = items.length;
        if (opts.allowTextBookends) {
            while (coreStart < coreEnd && isTextLikeChip(items[coreStart])) coreStart++;
            while (coreEnd > coreStart && isTextLikeChip(items[coreEnd - 1])) coreEnd--;
        }

        /** @param {any} c */
        const roleOf = c => {
            if (!c) return 'none';
            if (c.kind === 'field' || c.kind === 'number' || c.kind === 'running') return 'val';
            if (c.kind === 'op') return 'op';
            if (c.kind === 'paren') return c.paren === '(' ? 'lparen' : 'rparen';
            if (c.kind === 'text') return 'text';
            return 'val';
        };
        /** @param {any} c */
        const shortName = c => c.kind === 'op' ? opSymbol(c.op) : c.kind === 'paren' ? c.paren :
            c.kind === 'number' ? String(c.value) + (c.percent ? '%' : '') :
            c.kind === 'running' ? 'Σ Total' : String(c.key || c.value || 'valor');

        for (let i = coreStart; i < coreEnd; i++) {
            const cur = items[i];
            const prev = i > coreStart ? items[i - 1] : null;
            const curRole = roleOf(cur);
            const prevRole = roleOf(prev);

            if (curRole === 'text' || (cur.kind === 'field' && cur.as === 'label')) {
                badPieces.add(i);
                errors.push('Hay un texto dentro de la fórmula numérica.');
                continue;
            }

            const isLeadingRunningOp = !!opts.allowLeadingRunningOp && !prev && curRole === 'op' && (cur.op === '+' || cur.op === '-');
            const isUnaryMinus = curRole === 'op' && cur.op === '-' && (!prev || prevRole === 'lparen');
            const isUnary = isUnaryMinus || isLeadingRunningOp;
            if (isUnary) unaryIdx.add(i);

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
                if ((curRole === 'op' && !isUnary) || curRole === 'rparen') {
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
            } else if (prevExpectsVal && curRole === 'op' && !isUnary) {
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

        const first = coreEnd > coreStart ? items[coreStart] : null;
        const needsStartVal = !!first && roleOf(first) === 'op' && !unaryIdx.has(coreStart);
        const last = coreEnd > coreStart ? items[coreEnd - 1] : null;
        const lastRole = roleOf(last);
        const needsEndVal = !!last && (lastRole === 'op' || lastRole === 'lparen');
        if (needsEndVal) errors.push(`Falta un valor después de "${shortName(last)}".`);
        if (depth > 0) errors.push(`Falta cerrar ${depth} paréntesis ")".`);

        return { clashes, badPieces, unaryIdx, errors, needsStartVal, needsEndVal, unclosedParens: depth, coreStart, coreEnd };
    };

    /**
     * Checks whether inserting/moving `piece` at `slot` fits cleanly without creating a clash.
     * @param {any[]} list
     * @param {number} slot
     * @param {any} piece
     * @param {{ fromIdx?: number, allowLeadingRunningOp?: boolean, allowTextBookends?: boolean }} [opts]
     */
    const checkDropCompatibility = (list, slot, piece, opts = {}) => {
        if (!piece) return { fits: true, targetIdx: slot };
        const sim = list.slice();
        let targetIdx = slot;
        const fromIdx = typeof opts.fromIdx === 'number' ? opts.fromIdx : -1;
        if (fromIdx >= 0 && fromIdx < sim.length) {
            sim.splice(fromIdx, 1);
            if (fromIdx < slot) targetIdx = Math.max(0, slot - 1);
        }
        targetIdx = clamp(targetIdx, 0, sim.length);
        sim.splice(targetIdx, 0, piece);
        const res = analyzeChips(sim, opts);
        const checkPos = clamp(targetIdx, 0, sim.length - 1);
        const fits = !res.clashes.has(checkPos) && !res.clashes.has(checkPos + 1) && !res.badPieces.has(checkPos);
        return { fits, targetIdx };
    };

    /**
     * Unified CSS shape class for any SplitX chip across modals, palettes, inspector, and canvas.
     * @param {any} ch
     * @param {{ isUnary?: boolean, fieldCategory?: (key: string) => string, isFormulaVar?: (key: string) => boolean }} [opts]
     */
    const pieceShapeClass = (ch, opts = {}) => {
        if (!ch) return 'k-number';
        if (ch.kind === 'field') {
            if (ch.as === 'label') return 'k-text';
            const key = String(ch.key || '');
            if (key.startsWith('custom:')) {
                return opts.isFormulaVar && opts.isFormulaVar(key) ? 'k-field is-fx' : 'k-field is-custom';
            }
            const cat = opts.fieldCategory ? opts.fieldCategory(key) : 'field';
            return 'k-' + (cat || 'field');
        }
        if (ch.kind === 'number') return 'k-number';
        if (ch.kind === 'running') return 'k-running';
        if (ch.kind === 'text') return 'k-text';
        if (ch.kind === 'op') return opts.isUnary ? 'k-op is-unary' : 'k-op';
        if (ch.kind === 'paren') return ch.paren === '(' ? 'k-lparen' : 'k-rparen';
        return 'k-number';
    };

    /**
     * Builds the Poka-Yoke interactive clash connector HTML (/!\ -> spring vertical menu -> ▷ op ◁).
     * @param {number} idx
     * @param {{ type: string, msg: string }} clash
     * @param {{ zone?: string, compact?: boolean }} [opts]
     */
    const buildClashHTML = (idx, clash, opts = {}) => {
        const zAttr = opts.zone ? ' data-puz-zone="' + html(opts.zone) + '"' : '';
        const compact = !!opts.compact;
        let trayHtml = '';
        let openH = compact ? 116 : 128;
        if (clash.type === 'need-op') {
            trayHtml =
              '<button type="button" class="ss-clash-act" data-ins-op="' + idx + '|+"' + zAttr + ' title="Insertar +">+</button>' +
              '<button type="button" class="ss-clash-act" data-ins-op="' + idx + '|-"' + zAttr + ' title="Insertar −">−</button>' +
              '<button type="button" class="ss-clash-act" data-ins-op="' + idx + '|*"' + zAttr + ' title="Insertar ×">×</button>' +
              '<button type="button" class="ss-clash-act" data-ins-op="' + idx + '|/"' + zAttr + ' title="Insertar ÷">÷</button>';
        } else if (clash.type === 'empty-paren') {
            openH = compact ? 44 : 48;
            trayHtml = '<button type="button" class="ss-clash-act danger" data-fix-empty="' + idx + '"' + zAttr + ' title="Quitar paréntesis vacío" aria-label="Quitar paréntesis vacío">' + TRASH_SVG + '</button>';
        } else {
            openH = compact ? 44 : 48;
            trayHtml = '<button type="button" class="ss-clash-act danger" data-fix-rm="' + idx + '"' + zAttr + ' title="Quitar pieza sobrante" aria-label="Quitar pieza sobrante">' + TRASH_SVG + '</button>';
        }
        return '<span class="ss-clash-gap"><span class="ss-clash-morph" data-clash-idx="' + idx + '" data-open-h="' + openH + '"' + zAttr + '>' +
          '<button type="button" class="ss-clash-trigger" data-clash="' + idx + '"' + zAttr + ' aria-label="' + html(clash.msg) + '" aria-expanded="false" title="' + html(clash.msg) + '">' + WARN_SVG + '</button>' +
          '<span class="ss-clash-tray">' + trayHtml + '</span>' +
          '<span class="ss-clash-chosen" aria-hidden="true"></span>' +
          '</span></span>';
    };

    /**
     * Builds the interactive open-slot ("valor inicial…" / "espera valor…") + rolling wheel menu HTML.
     * @param {'start'|'end'} pos
     * @param {{ zone?: string, query?: string }} [opts]
     */
    const buildSlotHTML = (pos, opts = {}) => {
        const isStart = pos === 'start';
        const lbl = isStart ? 'valor inicial…' : 'espera valor…';
        const zAttr = opts.zone ? ' data-puz-zone="' + html(opts.zone) + '"' : '';
        return '<span class="ss-slot-wrap' + (isStart ? ' is-start' : '') + '" data-slot-pos="' + pos + '"' + zAttr + '>' +
          '<button type="button" class="ss-open-slot' + (isStart ? ' is-start' : '') + '" data-slot-toggle="' + pos + '"' + zAttr + ' aria-expanded="false" title="Elegir valor o variable">' + lbl + '</button>' +
          '<div class="ss-slot-menu" role="dialog" aria-label="Elegir valor">' +
            '<div class="ss-slot-search">' +
              '<button type="button" class="ss-slot-search-btn" data-slot-search-go' + zAttr + ' aria-label="Buscar">' + SEARCH_SVG + '</button>' +
              '<input type="text" data-slot-search' + zAttr + ' placeholder="Buscar o nº…" value="' + html(opts.query || '') + '" aria-label="Buscar variable o número">' +
            '</div>' +
            '<button type="button" class="ss-slot-nav" data-slot-nav="up"' + zAttr + ' aria-label="Subir opciones" title="Subir">' + CHEV_UP_SVG + '</button>' +
            '<button type="button" class="ss-slot-current" data-slot-toggle="' + pos + '"' + zAttr + ' title="Cerrar selector"><span>' + lbl + '</span><span class="ss-slot-count" data-slot-count></span></button>' +
            '<div class="ss-slot-wheel"><div class="ss-slot-strip"></div></div>' +
            '<button type="button" class="ss-slot-nav" data-slot-nav="down"' + zAttr + ' aria-label="Bajar opciones" title="Bajar">' + CHEV_DN_SVG + '</button>' +
          '</div></span>';
    };

    /**
     * Builds the quick close-paren slot button ("espera )").
     * @param {{ zone?: string }} [opts]
     */
    const buildCloseParenHTML = (opts = {}) => {
        const zAttr = opts.zone ? ' data-puz-zone="' + html(opts.zone) + '"' : '';
        return '<button type="button" class="ss-close-paren-slot" data-close-paren' + zAttr + ' title="Cerrar paréntesis abierto">espera )</button>';
    };

    /**
     * Reusable spring-physics & rolling-wheel motion controller for any Poka-Yoke container.
     * Powers clash-morph expansion, 2-phase operator commit morph, and rolling slot picker
     * with viewport-aware X/Y flipping, mouse wheel, keyboard arrows, and touch drag.
     * @param {{
     *   getContainer: () => HTMLElement | null,
     *   getItems: (pos: 'start'|'end', query: string, zone: string) => Array<{ kind: 'field'|'number'|'running', key?: string, value?: number, percent?: boolean, label: string, tag: string, fav?: boolean, color: string }>,
     *   shutHeight?: number,
     *   commitHeight?: number,
     *   itemHeight?: number,
     *   pageSize?: number
     * }} cfg
     */
    const createMotionController = cfg => {
        const shutH = cfg.shutHeight ?? 30;
        const commitH = cfg.commitHeight ?? 34;
        const itemH = cfg.itemHeight ?? 32;
        const pageSize = cfg.pageSize ?? 3;

        /** @type {Map<HTMLElement, { cur: number, vel: number, id: number }>} */
        const activeSprings = new Map();
        const wheel = { pos: 0, vel: 0, target: 0, id: 0 };
        let openClashKey = '';
        let slotOpen = false;
        /** @type {'start'|'end'} */
        let slotPos = 'end';
        let slotZone = '';
        let slotQuery = '';
        let slotOffset = 0;

        const stopAll = () => {
            for (const s of activeSprings.values()) {
                if (s.id && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(s.id);
            }
            activeSprings.clear();
            if (wheel.id && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(wheel.id);
                wheel.id = 0;
            }
        };

        const reset = () => {
            stopAll();
            openClashKey = '';
            slotOpen = false;
            slotOffset = 0;
            slotQuery = '';
        };

        /** @param {HTMLElement} el @param {number} targetH @param {{ tune?: number, eps?: number, keepSayZero?: boolean, onSettled?: () => void }} [opts] */
        const animateClashHeight = (el, targetH, opts = {}) => {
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

        /** @param {HTMLElement} el */
        const clashKeyOf = el => (el.dataset.puzZone || '') + '#' + (el.dataset.clashIdx || '');

        /** @param {string} key */
        const setOpenClashKey = key => {
            openClashKey = key;
            const container = cfg.getContainer();
            if (!container) return;
            container.querySelectorAll('.ss-clash-morph').forEach(node => {
                const el = /** @type {HTMLElement} */ (node);
                const open = !!key && clashKeyOf(el) === key;
                const gap = el.closest('.ss-clash-gap');
                const openH = Number(el.dataset.openH) || 128;
                el.classList.toggle('is-open', open);
                if (gap) gap.classList.toggle('is-front', open);
                const trigger = el.querySelector('.ss-clash-trigger');
                if (trigger) trigger.setAttribute('aria-expanded', String(open));
                animateClashHeight(el, open ? openH : shutH);
            });
        };

        /** @param {HTMLElement | null} morphEl */
        const toggleClash = morphEl => {
            if (!morphEl) { setOpenClashKey(''); return; }
            const key = clashKeyOf(morphEl);
            const nextKey = openClashKey === key ? '' : key;
            if (slotOpen) setSlotOpen(false);
            if (!isReducedMotion()) {
                morphEl.classList.add('is-pressed');
                setTimeout(() => {
                    morphEl.classList.remove('is-pressed');
                    setOpenClashKey(nextKey);
                }, 65);
            } else {
                setOpenClashKey(nextKey);
            }
        };

        /**
         * 2-phase Poka-Yoke commit animation: vertical capsule collapses to centered symbol,
         * then morphs smoothly into physical ▷ op ◁ while neighbors snap in.
         * @param {HTMLElement | null} morphEl
         * @param {string} rawOp
         * @param {() => void} onCommit
         */
        const commitOpMorph = (morphEl, rawOp, onCommit) => {
            if (!morphEl || isReducedMotion()) {
                openClashKey = '';
                onCommit();
                return;
            }
            const gap = morphEl.closest('.ss-clash-gap');
            const chosen = morphEl.querySelector('.ss-clash-chosen');
            if (chosen) chosen.textContent = opSymbol(rawOp);
            morphEl.classList.remove('is-open');
            morphEl.classList.add('is-committing');
            morphEl.style.setProperty('--say', '0');
            openClashKey = '';
            animateClashHeight(morphEl, commitH, {
                tune: 18,
                eps: 0.8,
                keepSayZero: true,
                onSettled: () => {
                    morphEl.classList.add('is-morphed');
                    if (gap) gap.classList.add('is-snapping');
                    setTimeout(() => {
                        onCommit();
                    }, 220);
                }
            });
        };

        /** @returns {HTMLElement | null} */
        const activeSlotWrap = () => {
            const container = cfg.getContainer();
            if (!container) return null;
            const zSel = slotZone ? '[data-puz-zone="' + slotZone + '"]' : '';
            return /** @type {HTMLElement | null} */ (
                container.querySelector('.ss-slot-wrap[data-slot-pos="' + slotPos + '"]' + zSel) ||
                container.querySelector('.ss-slot-wrap[data-slot-pos="' + slotPos + '"]') ||
                container.querySelector('.ss-slot-wrap')
            );
        };

        const currentItems = () => cfg.getItems(slotPos, slotQuery, slotZone);

        const paintWheel = () => {
            const wrap = activeSlotWrap();
            const strip = /** @type {HTMLElement | null} */ (wrap ? wrap.querySelector('.ss-slot-strip') : null);
            if (!strip) return;
            const still = isReducedMotion();
            const smear = still ? 0 : Math.min(2.0, Math.abs(wheel.vel) * 2.1);
            strip.style.transform = `translateY(${(-wheel.pos * itemH).toFixed(2)}px)`;
            strip.style.filter = smear > 0.14 ? `blur(${smear.toFixed(2)}px)` : '';
        };

        /** @param {number} toIndex @param {boolean} [instant] */
        const rollWheel = (toIndex, instant = false) => {
            const items = currentItems();
            const maxOffset = Math.max(0, items.length - pageSize);
            slotOffset = clamp(toIndex, 0, maxOffset);
            wheel.target = slotOffset;
            const wrap = activeSlotWrap();
            if (wrap) {
                const upBtn = /** @type {HTMLButtonElement | null} */ (wrap.querySelector('[data-slot-nav="up"]'));
                const dnBtn = /** @type {HTMLButtonElement | null} */ (wrap.querySelector('[data-slot-nav="down"]'));
                const badge = wrap.querySelector('[data-slot-count]');
                if (upBtn) upBtn.disabled = slotOffset <= 0;
                if (dnBtn) dnBtn.disabled = slotOffset >= maxOffset;
                if (badge) {
                    const start = items.length ? slotOffset + 1 : 0;
                    const end = Math.min(items.length, slotOffset + pageSize);
                    badge.textContent = items.length ? `${start}–${end}/${items.length}` : '0';
                }
            }
            if (instant || isReducedMotion() || typeof requestAnimationFrame !== 'function') {
                if (wheel.id && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(wheel.id);
                wheel.id = 0;
                wheel.pos = wheel.target;
                wheel.vel = 0;
                paintWheel();
                return;
            }
            if (wheel.id) return;
            const { k, d } = springOf(26);
            let prev = 0;
            /** @param {number} t */
            const tick = t => {
                const dt = prev ? clamp((t - prev) / 16.67, 0, 2.5) : 1;
                prev = t;
                wheel.vel += (wheel.target - wheel.pos) * k * dt;
                wheel.vel *= Math.pow(d, dt);
                wheel.pos += wheel.vel * dt;
                if (Math.abs(wheel.target - wheel.pos) < 0.004 && Math.abs(wheel.vel) < 0.004) {
                    wheel.pos = wheel.target;
                    wheel.vel = 0;
                    wheel.id = 0;
                    paintWheel();
                    return;
                }
                paintWheel();
                wheel.id = requestAnimationFrame(tick);
            };
            wheel.id = requestAnimationFrame(tick);
        };

        /** @param {boolean} [instant] */
        const refreshSlotList = (instant = true) => {
            const wrap = activeSlotWrap();
            if (!wrap) return;
            const stripEl = wrap.querySelector('.ss-slot-strip');
            if (!stripEl) return;
            const items = currentItems();
            const zAttr = slotZone ? ' data-puz-zone="' + html(slotZone) + '"' : '';
            if (!items.length) {
                stripEl.innerHTML = '<div style="height:' + (itemH * pageSize) + 'px;display:grid;place-items:center;font-size:11px;color:var(--puz-muted)">Sin coincidencias</div>';
            } else {
                stripEl.innerHTML = items.map((it, idx) =>
                    '<button type="button" class="ss-slot-opt" data-slot-pick="' + idx + '"' + zAttr + '>' +
                    '<span class="ss-slot-dot" style="background:' + it.color + '"></span>' +
                    '<span class="ss-slot-lbl">' + html(it.label) + '</span>' +
                    (it.fav ? '<span class="ss-slot-fav" title="Más usado">★</span>' : '') +
                    '<span class="ss-slot-tag">' + html(it.tag) + '</span></button>'
                ).join('');
            }
            rollWheel(slotOffset, instant);
        };

        /** @param {boolean} open @param {'start'|'end'} [pos] @param {string} [zone] */
        const setSlotOpen = (open, pos, zone) => {
            if (pos) slotPos = pos;
            if (zone !== undefined) slotZone = zone;
            slotOpen = open;
            const container = cfg.getContainer();
            if (!container) return;
            container.querySelectorAll('.ss-slot-wrap').forEach(node => {
                const w = /** @type {HTMLElement} */ (node);
                const matchesZone = !slotZone || (w.dataset.puzZone || '') === slotZone;
                const isTarget = open && w.dataset.slotPos === slotPos && matchesZone;
                w.classList.toggle('is-open', isTarget);
                const btn = w.querySelector('.ss-open-slot');
                if (btn) btn.setAttribute('aria-expanded', String(isTarget));
            });
            if (open) {
                setOpenClashKey('');
                refreshSlotList(true);
                const wrap = activeSlotWrap();
                const menu = /** @type {HTMLElement | null} */ (wrap ? wrap.querySelector('.ss-slot-menu') : null);
                if (wrap && menu && typeof window !== 'undefined') {
                    // Viewport-aware X/Y placement so the rolling picker never clips off-screen
                    menu.style.left = '0';
                    menu.style.right = 'auto';
                    menu.style.top = '-54px';
                    menu.style.bottom = 'auto';
                    const wRect = wrap.getBoundingClientRect();
                    const vw = window.innerWidth || 1024;
                    const vh = window.innerHeight || 768;
                    const menuW = 216;
                    const menuH = 228;
                    if (wRect.left + menuW > vw - 12) {
                        menu.style.left = 'auto';
                        menu.style.right = '0';
                    }
                    if (wRect.top - 54 + menuH > vh - 12) {
                        menu.style.top = 'auto';
                        menu.style.bottom = '0';
                    } else if (wRect.top - 54 < 8) {
                        menu.style.top = '0';
                    }
                }
                const inp = /** @type {HTMLInputElement | null} */ (wrap ? wrap.querySelector('[data-slot-search]') : null);
                if (inp) setTimeout(() => inp.focus(), 50);
            }
        };

        return {
            stopAll,
            reset,
            toggleClash,
            setOpenClashKey,
            commitOpMorph,
            setSlotOpen,
            rollWheel,
            refreshSlotList,
            currentItems,
            activeSlotWrap,
            isClashOpen: () => !!openClashKey,
            isSlotOpen: () => slotOpen,
            getSlotPos: () => slotPos,
            getSlotZone: () => slotZone,
            getSlotQuery: () => slotQuery,
            getSlotOffset: () => slotOffset,
            /** @param {string} q */
            setSlotQuery: q => { slotQuery = q; slotOffset = 0; refreshSlotList(true); },
            clearSlotQuery: () => { slotQuery = ''; slotOffset = 0; },
            /** @param {'start'|'end'} pos @param {string} [zone] */
            toggleSlot: (pos, zone = '') => {
                const switching = slotOpen && (pos !== slotPos || zone !== slotZone);
                setSlotOpen(switching ? true : !slotOpen, pos, zone);
            }
        };
    };

    /**
     * Mounts the interactive Semantic Puzzle formula builder inside the Variables panel.
     * Reuses the regular left sidebar palette (`externalPalette`) for variables/fields so
     * users never see a duplicated variable list inside the Variables editor.
     * @param {{
     *   host: HTMLElement,
     *   fields: any[],
     *   variables: any[],
     *   employees: any[],
     *   existing?: any,
     *   seed?: any[],
     *   externalPalette?: HTMLElement | null,
     *   savePreview: any
     * }} opts
     */
    const mount = ({host, fields, variables, employees, existing, seed, externalPalette, savePreview}) => {
        /** @param {string} s @returns {any} */
        const q = s => host.querySelector(s);
        const formula = q('#ssVarFormula');
        const kind = q('#ssVarKind');
        const formLabel = formula.closest('label');
        const msg = q('#ssVarsMsg');
        const available = fields.filter(f => f.type === 'number' || f.key.startsWith('custom:'));
        const availableKeys = new Set(available.map(f => f.key));
        const byKey = new Map(fields.map(f => [f.key, f.label]));
        const varById = new Map(variables.map(v => [v.id, v]));
        const isFormulaVar = (/** @type {string} */ key) => key.startsWith('custom:') && varById.get(key.slice(7))?.kind === 'formula';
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

        const initial = existing?.kind === 'formula' ? existing.formula : '';
        if (seed?.length) {
            chips = clone(seed);
            kind.value = 'formula';
        } else if (initial) {
            try { chips = CV.formulaToChips(initial, catalog); }
            catch (_) { mode = 'text'; }
        }

        const markup = '<div id="ssVarBuilder" class="ss-puz-host" style="display:none;margin-top:10px;min-width:0;max-width:100%">' +
          '<div role="group" aria-label="Modo de edición" style="display:flex;gap:6px;margin:6px 0;align-items:center;flex-wrap:wrap">' +
          '<button type="button" class="ss-btn sm" id="ssVarModeVisual">Chips · visual</button>' +
          '<button type="button" class="ss-btn sm" id="ssVarModeText">Texto avanzado</button>' +
          '<details class="ss-puz-legend-pop"><summary>¿Cómo encajan las piezas?</summary>' +
            '<div class="ss-puz-legend-grid">' +
              '<div><strong>◀ Valor ▶</strong> Puntas salientes (campos, variables, números): encajan dentro de un operador o paréntesis.</div>' +
              '<div><strong>▷ Operador ◁</strong> Muescas a ambos lados (+, −, ×, ÷): conecta dos valores (o «−» unario al inicio/tras «(»).</div>' +
              '<div><strong>Reparación 1 clic</strong> Toca <strong>/!\\</strong> en un choque o la ranura punteada para completar sin borrar nada.</div>' +
            '</div></details></div>' +
          '<div id="ssVarVisualArea">' +
            '<div id="ssVarFormulaCanvas" class="ss-puz-canvas ss-puz-scope" role="list" aria-label="Fórmula visual, arrastra o toca los chips" tabindex="0"></div>' +
            '<div id="ssVarPuzzleDiag" class="ss-puz-diag ok" style="display:none"></div>' +
            '<p class="ss-hint" style="margin:6px 0"><strong>← Usa las variables de la columna izquierda</strong> (clic o arrástralas aquí). También puedes escribir números, ( ), /, *, −, + y % directo en la fórmula.</p>' +
            '<div class="ss-puz-pal-head"><span>Operadores rápidos</span></div>' +
            '<div id="ssVarBuilderPalette" role="group" aria-label="Operadores para la fórmula" ' +
              'style="display:flex;flex-wrap:wrap;gap:6px;align-items:center"></div>' +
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

        const motion = createMotionController({
            getContainer: () => canvas,
            getItems: (_pos, queryStr) => {
                const qStr = queryStr.trim().toLowerCase();
                /** @type {Array<{ kind: 'field'|'number', key?: string, value?: number, percent?: boolean, label: string, tag: string, fav: boolean, color: string }>} */
                let items = available.map((f, idx) => {
                    const isCustom = f.key.startsWith('custom:');
                    const fx = isFormulaVar(f.key);
                    const tag = !isCustom ? 'SA' : (fx ? 'fx' : 'Fija');
                    return {
                        kind: 'field',
                        key: f.key,
                        label: f.label,
                        tag,
                        fav: idx < 3,
                        color: !isCustom ? '#2563eb' : (fx ? '#4f46e5' : '#059669')
                    };
                });
                if (qStr) {
                    items = items.filter(it => it.label.toLowerCase().includes(qStr) || String(it.key || '').toLowerCase().includes(qStr) || it.tag.toLowerCase().includes(qStr));
                }
                if (qStr && /^\d+(?:[.,]\d+)?%?$/.test(qStr)) {
                    const pct = qStr.endsWith('%');
                    const numVal = Number(qStr.replace('%', '').replace(',', '.'));
                    if (Number.isFinite(numVal)) {
                        items.unshift({ kind: 'number', value: numVal, percent: pct, label: queryStr.trim(), tag: 'Núm', fav: false, color: '#d97706' });
                    }
                }
                return items;
            }
        });

        const renderTokens = () => {
            motion.reset();
            const oldInput = /** @type {HTMLInputElement | null} */ (canvas.querySelector('#ssVarInlineInput'));
            const oldValue = oldInput?.value || '';
            const active = document.activeElement === oldInput;
            const cursor = active && oldInput ? oldInput.selectionStart : null;
            const info = analyzeChips(chips);

            let out = '';
            if (info.needsStartVal) {
                out += buildSlotHTML('start', { query: motion.getSlotQuery() });
            }
            chips.forEach((ch, i) => {
                const clash = info.clashes.get(i);
                if (clash) out += buildClashHTML(i, clash);
                const isUnary = info.unaryIdx.has(i);
                const shapeCls = pieceShapeClass(ch, { isUnary, isFormulaVar });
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
                out += buildSlotHTML('end', { query: motion.getSlotQuery() });
            } else if (info.unclosedParens > 0) {
                out += buildCloseParenHTML();
            }
            out += '<input id="ssVarInlineInput" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" aria-label="Escribe números u operadores para crear chips" placeholder="' +
              (chips.length ? '5, +, −, *, /, %, #' : 'Escribe 5, +, -, (, %, #') +
              '" style="min-width:96px;flex:1 1 96px;max-width:100%;border:0;outline:0;background:transparent;color:inherit;min-height:28px;font:inherit;padding:3px 6px">';

            canvas.innerHTML = out;
            addedIdx = -1;
            droppedIdx = -1;
            if (info.needsStartVal || info.needsEndVal) {
                motion.setSlotOpen(false, info.needsStartVal ? 'start' : 'end');
                motion.refreshSlotList(true);
            }
            if (diagEl) {
                if (!chips.length) {
                    diagEl.style.display = 'none';
                } else if (info.errors.length === 0) {
                    diagEl.style.display = 'flex';
                    diagEl.className = 'ss-puz-diag ok';
                    diagEl.innerHTML = '<span>✓ Todas las piezas encajan · Fórmula válida.</span>' +
                      '<span class="ss-num" style="font-size:11px;opacity:.9">' + html(chips.map(labelOf).join(' ')) + '</span>';
                } else {
                    diagEl.style.display = 'flex';
                    diagEl.className = 'ss-puz-diag err';
                    diagEl.innerHTML = '<span>✕ ' + html(info.errors[0]) + '</span>' +
                      '<span style="font-size:11px;opacity:.9">Toca /!\\ o la ranura punteada para reparar en 1 clic.</span>';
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
            palette.innerHTML = OPS.map(pair => {
                const shapeCls = pair[1] === '(' ? ' is-lparen' : pair[1] === ')' ? ' is-rparen' : '';
                return '<button type="button" class="ss-puz-pal-op' + shapeCls + '" draggable="true" data-chip-op="' + html(pair[1]) + '">' + html(pair[0]) + '</button>';
            }).join('');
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
                motion.commitOpMorph(/** @type {HTMLElement | null} */ (insOp.closest('.ss-clash-morph')), rawOp, () => {
                    chips.splice(Number(idxStr), 0, makeOp(rawOp));
                    selectedIndex = -1; editingNumberIndex = -1; addedIdx = -1;
                    renderTokens(); previewValue();
                });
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
                motion.toggleClash(/** @type {HTMLElement | null} */ (clashBtn.closest('.ss-clash-morph')));
                return;
            }
            const closeParenBtn = /** @type {HTMLElement | null} */ (target?.closest('[data-close-paren]') || null);
            if (closeParenBtn) { add(P(')')); return; }
            const slotToggle = /** @type {HTMLElement | null} */ (target?.closest('[data-slot-toggle]') || null);
            if (slotToggle) {
                motion.toggleSlot(slotToggle.dataset.slotToggle === 'start' ? 'start' : 'end');
                return;
            }
            const slotNav = /** @type {HTMLElement | null} */ (target?.closest('[data-slot-nav]') || null);
            if (slotNav) {
                motion.rollWheel(motion.getSlotOffset() + (slotNav.dataset.slotNav === 'down' ? 1 : -1));
                return;
            }
            const slotGo = /** @type {HTMLElement | null} */ (target?.closest('[data-slot-search-go]') || null);
            if (slotGo) {
                const first = motion.currentItems()[0];
                if (first && motion.getSlotQuery().trim()) {
                    const item = first.kind === 'field' ? F(String(first.key)) : { kind: 'number', value: first.value, ...(first.percent ? { percent: true } : {}) };
                    const pos = motion.getSlotPos();
                    motion.clearSlotQuery();
                    if (pos === 'start') addAtStart(item); else add(item);
                } else {
                    const inp = /** @type {HTMLInputElement | null} */ (motion.activeSlotWrap()?.querySelector('[data-slot-search]') || null);
                    if (inp) inp.focus();
                }
                return;
            }
            const slotPick = /** @type {HTMLElement | null} */ (target?.closest('[data-slot-pick]') || null);
            if (slotPick) {
                const picked = motion.currentItems()[Number(slotPick.dataset.slotPick)];
                if (picked) {
                    const item = picked.kind === 'field' ? F(String(picked.key)) : { kind: 'number', value: picked.value, ...(picked.percent ? { percent: true } : {}) };
                    const pos = motion.getSlotPos();
                    motion.clearSlotQuery();
                    motion.setSlotOpen(false);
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
            if (!motion.isSlotOpen() || !target?.closest('.ss-slot-menu')) return;
            e.preventDefault();
            motion.rollWheel(motion.getSlotOffset() + (e.deltaY > 0 ? 1 : -1));
        }, { passive: false });

        // Arrastre táctil vertical en la rueda de opciones
        /** @type {{ y: number, acc: number } | null} */
        let wheelDrag = null;
        canvas.addEventListener('pointerdown', e => {
            const target = /** @type {HTMLElement | null} */ (e.target);
            if (!motion.isSlotOpen() || !target?.closest('.ss-slot-wheel')) return;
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
                motion.rollWheel(motion.getSlotOffset() + steps);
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
                    const first = motion.currentItems()[0];
                    if (first) {
                        const item = first.kind === 'field' ? F(String(first.key)) : { kind: 'number', value: first.value, ...(first.percent ? { percent: true } : {}) };
                        const pos = motion.getSlotPos();
                        motion.clearSlotQuery();
                        motion.setSlotOpen(false);
                        if (pos === 'start') addAtStart(item); else add(item);
                    }
                } else if (e.key === 'ArrowDown') { e.preventDefault(); motion.rollWheel(motion.getSlotOffset() + 1); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); motion.rollWheel(motion.getSlotOffset() - 1); }
                else if (e.key === 'Escape') { e.preventDefault(); motion.setSlotOpen(false); }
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
                motion.setSlotQuery(target.value);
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
            if (motion.isClashOpen() && !target?.closest('.ss-clash-morph')) motion.setOpenClashKey('');
            if (motion.isSlotOpen() && !target?.closest('.ss-slot-wrap')) motion.setSlotOpen(false);
        });
        host.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                if (motion.isClashOpen()) { e.stopPropagation(); motion.setOpenClashKey(''); }
                if (motion.isSlotOpen()) { e.stopPropagation(); motion.setSlotOpen(false); }
            }
        });

        // ── Drag & Drop con indicador zero-shift Poka-Yoke (encaja ✓ / choque !) ──
        /** @param {HTMLElement | null} el */
        const fromDom = el => {
            if (!el) return null;
            if (el.dataset?.chipKey) return availableKeys.has(el.dataset.chipKey) ? F(el.dataset.chipKey) : null;
            if (el.dataset?.chipOp) return makeOp(el.dataset.chipOp);
            if (el.dataset?.chipNum !== undefined) {
                const n = Number(el.dataset.chipNum);
                if (!Number.isFinite(n)) return null;
                return { kind: 'number', value: n, ...(el.dataset.chipPct === '1' ? { percent: true } : {}) };
            }
            return null;
        };
        const removeGuide = () => {
            canvas.querySelector('#ssVarDropMarker')?.remove();
            canvas.classList.remove('is-drag-over');
        };
        /** @param {{ clientX: number, clientY: number }} pt */
        const insertionSlot = pt => {
            const tokens = Array.from(canvas.querySelectorAll('[data-formula-token]'));
            for (let i = 0; i < tokens.length; i++) {
                const rect = tokens[i].getBoundingClientRect();
                if (pt.clientY < rect.top || (pt.clientY <= rect.bottom && pt.clientX <= rect.left + rect.width / 2 + 1)) return i;
            }
            return tokens.length;
        };
        /** @param {number} slot */
        const showGuide = slot => {
            removeGuide();
            canvas.classList.add('is-drag-over');
            const piece = dragged ? (dragged.src === 'palette' ? dragged.item : chips[dragged.index]) : null;
            const { fits } = checkDropCompatibility(chips, slot, piece, { fromIdx: dragged?.src === 'token' ? dragged.index : -1 });
            const guide = document.createElement('span');
            guide.id = 'ssVarDropMarker';
            guide.className = 'ss-puz-drop-slot ' + (fits ? 'is-fit' : 'is-clash');
            guide.setAttribute('aria-hidden', 'true');
            guide.title = fits ? 'Encaja aquí' : 'Generará un choque aquí';
            guide.dataset.badge = fits ? 'encaja ✓' : 'choque !';
            guide.dataset.slot = String(slot);
            const wraps = canvas.querySelectorAll('.ss-puz-token-wrap');
            canvas.insertBefore(guide, wraps[slot] || canvas.querySelector('#ssVarInlineInput'));
        };
        /** @param {DragEvent} e */
        const dragStart = e => {
            if (kind.value !== 'formula' || mode !== 'visual') return;
            const target = /** @type {HTMLElement | null} */ (e.target);
            const token = /** @type {HTMLElement | null} */ (target?.closest('[data-formula-token]') || null);
            if (token) dragged = {src: 'token', index: Number(token.dataset.formulaToken)};
            else {
                const item = fromDom(/** @type {HTMLElement | null} */ (target?.closest('[data-chip-key],[data-chip-op],[data-chip-num]') || null));
                if (item) dragged = {src: 'palette', item};
            }
            if (dragged && e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'copyMove';
                e.dataTransfer.setData('text/plain', 'splitx-formula');
            }
        };
        const endDrag = () => { removeGuide(); dragged = null; };
        if (externalPalette) {
            externalPalette.addEventListener('dragstart', dragStart);
            externalPalette.addEventListener('dragend', endDrag);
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
            if (currentMarker?.dataset.slot !== String(slot)) showGuide(slot);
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
        canvas.addEventListener('dragend', endDrag);
        palette.addEventListener('dragend', endDrag);
        canvas.addEventListener('dragleave', e => {
            if (!canvas.contains(/** @type {Node | null} */ (e.relatedTarget))) removeGuide();
        });

        // Fallback táctil (touch) con ghost elevado para reordenar/arrastrar en pantallas táctiles
        /** @type {{ src: 'token'|'palette', index?: number, item?: any, startX: number, startY: number, ghost: HTMLElement | null, slot: number } | null} */
        let touchDrag = null;
        const onTouchStart = (/** @type {PointerEvent} */ e) => {
            if (e.pointerType !== 'touch') return;
            const target = /** @type {HTMLElement | null} */ (e.target);
            if (target?.closest('.ss-slot-wheel,.ss-slot-menu,.ss-clash-morph')) return;
            const token = /** @type {HTMLElement | null} */ (target?.closest('#ssVarFormulaCanvas [data-formula-token]') || null);
            if (token) {
                const idx = Number(token.dataset.formulaToken);
                touchDrag = { src: 'token', index: idx, item: chips[idx], startX: e.clientX, startY: e.clientY, ghost: null, slot: idx };
                return;
            }
            const palEl = /** @type {HTMLElement | null} */ (target?.closest('#ssVarBuilderPalette [data-chip-key],#ssVarBuilderPalette [data-chip-op]') || null);
            const item = fromDom(palEl);
            if (item) touchDrag = { src: 'palette', item, startX: e.clientX, startY: e.clientY, ghost: null, slot: chips.length };
        };
        const onTouchMove = (/** @type {PointerEvent} */ e) => {
            if (!touchDrag) return;
            if (!touchDrag.ghost) {
                if (Math.hypot(e.clientX - touchDrag.startX, e.clientY - touchDrag.startY) < 10) return;
                const ghost = document.createElement('div');
                ghost.className = 'ss-drag-ghost ss-puz-scope';
                ghost.innerHTML = '<span class="ss-puz-piece ' + pieceShapeClass(touchDrag.item, { isFormulaVar }) + '">' + html(labelOf(touchDrag.item)) + '</span>';
                document.body.appendChild(ghost);
                touchDrag.ghost = ghost;
                dragged = touchDrag.src === 'token' ? { src: 'token', index: touchDrag.index } : { src: 'palette', item: touchDrag.item };
            }
            touchDrag.ghost.style.left = `${e.clientX}px`;
            touchDrag.ghost.style.top = `${e.clientY}px`;
            const rect = canvas.getBoundingClientRect();
            const near = e.clientX >= rect.left - 32 && e.clientX <= rect.right + 32 && e.clientY >= rect.top - 40 && e.clientY <= rect.bottom + 40;
            if (near) {
                const slot = insertionSlot(e);
                touchDrag.slot = slot;
                const currentMarker = /** @type {HTMLElement | null} */ (canvas.querySelector('#ssVarDropMarker'));
                if (currentMarker?.dataset.slot !== String(slot)) showGuide(slot);
            } else {
                touchDrag.slot = -1;
                removeGuide();
            }
        };
        const onTouchEnd = () => {
            if (!touchDrag) return;
            const td = touchDrag;
            touchDrag = null;
            if (!td.ghost) return;
            td.ghost.remove();
            removeGuide();
            dragged = null;
            if (td.slot >= 0) {
                if (td.src === 'palette') {
                    chips.splice(td.slot, 0, clone(td.item));
                    selectedIndex = td.slot; editingNumberIndex = -1; droppedIdx = td.slot;
                    renderTokens(); previewValue();
                } else if (typeof td.index === 'number') {
                    move(td.index, td.slot);
                }
            } else if (td.src === 'token' && typeof td.index === 'number') {
                removeToken(td.index);
            }
        };
        host.addEventListener('pointerdown', onTouchStart);
        host.addEventListener('pointermove', onTouchMove);
        host.addEventListener('pointerup', onTouchEnd);
        host.addEventListener('pointercancel', onTouchEnd);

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

        /** @param {any} chip */
        const insertExternalChip = chip => {
            if (kind.value !== 'formula') return { ok: false, reason: 'not-formula' };
            if (!chip) return { ok: false, reason: 'non-numeric' };
            const valid = (chip.kind === 'field' && availableKeys.has(chip.key)) ||
                chip.kind === 'op' || chip.kind === 'paren' || chip.kind === 'number';
            if (!valid) return { ok: false, reason: 'non-numeric' };
            if (mode === 'visual') {
                add(chip);
                return { ok: true };
            }
            const token = chip.kind === 'field' ? String(chip.key).replace(/^custom:/, '') :
                chip.kind === 'op' ? chip.op : chip.kind === 'paren' ? chip.paren :
                String(chip.value) + (chip.percent ? '%' : '');
            const sep = formula.value && !/\s$/.test(formula.value) ? ' ' : '';
            formula.value = formula.value + sep + token;
            previewValue();
            return { ok: true };
        };

        renderMode();
        return {
            getFormula: () => textFormula(),
            /** @param {any[]} list */
            setChips: list => { chips = clone(list); mode = 'visual'; renderMode(); },
            getChips: () => clone(chips),
            insertExternalChip,
            isFormulaMode: () => kind.value === 'formula',
            destroy: () => {
                motion.stopAll();
                if (externalPalette) {
                    externalPalette.removeEventListener('dragstart', dragStart);
                    externalPalette.removeEventListener('dragend', endDrag);
                }
            }
        };
    };

    return {
        mount,
        analyzeChips,
        checkDropCompatibility,
        pieceShapeClass,
        buildClashHTML,
        buildSlotHTML,
        buildCloseParenHTML,
        createMotionController
    };
});
