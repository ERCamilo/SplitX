// @ts-check
/**
 * SplitXRollingCounter — Stepper numérico estilo odómetro con física de resorte.
 *
 * Adaptado del bloque Rolling Counter de Bencho (https://bencho.dev/blocks/rolling-counter,
 * MIT © 2026 Lorenzo Cabra) a vanilla JS UMD sin dependencias y tokens de color SplitX.
 *
 * Interacciones soportadas:
 *  1. Clic en − / + (±step)
 *  2. Mantener presionado − / + (repetición acelerada: ×1 y luego ×10 tras 1.5 s)
 *  3. Arrastrar verticalmente sobre el número (con inercia al soltar)
 *  4. Clic rápido sobre el número para escribir una cantidad directa (Enter/blur)
 *  5. Teclado: ArrowUp / ArrowDown / PageUp / PageDown
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        /** @type {any} */ (root).SplitXRollingCounter = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    /**
     * @typedef {Object} RollingCounterOptions
     * @property {number} [value=0]
     * @property {number} [min=0]
     * @property {number} [max=99999]
     * @property {number} [step=1]
     * @property {number} [bounce=25]     0..100 (amortiguación del resorte)
     * @property {number} [stagger=45]    ms de desfase por columna para efecto de acarreo
     * @property {'sm'|'md'} [size='sm']  tamaño visual
     * @property {string} [label='Cantidad']
     * @property {string} [minusLabel]
     * @property {string} [plusLabel]
     * @property {boolean} [allowDirectInput=true]
     * @property {(value: number) => void} [onChange]
     */

    /**
     * @typedef {Object} RollingCounterInstance
     * @property {HTMLElement} el
     * @property {() => number} getValue
     * @property {(next: number, opts?: { silent?: boolean, animate?: boolean }) => void} setValue
     * @property {(delta: number, opts?: { silent?: boolean }) => void} bump
     * @property {() => void} destroy
     */

    const SVG_NS = 'http://www.w3.org/2000/svg';

    /** @param {number} v @param {number} a @param {number} b */
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

    /** @param {number} tune */
    const springOf = (tune) => ({
        k: 0.08 + (clamp(tune, 0, 100) / 100) * 0.16,
        d: 0.62 + (clamp(tune, 0, 100) / 100) * 0.2,
    });

    const isReducedMotion = () =>
        typeof window !== 'undefined' &&
        !!window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

    /**
     * Crea un ícono SVG simple (− o +) sin depender de FontAwesome.
     * @param {'minus'|'plus'} kind
     */
    function createGlyphSvg(kind) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '14');
        svg.setAttribute('height', '14');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2.4');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('aria-hidden', 'true');
        const h = document.createElementNS(SVG_NS, 'path');
        h.setAttribute('d', 'M5 12h14');
        svg.appendChild(h);
        if (kind === 'plus') {
            const v = document.createElementNS(SVG_NS, 'path');
            v.setAttribute('d', 'M12 5v14');
            svg.appendChild(v);
        }
        return svg;
    }

    /**
     * Crea una instancia interactiva de Rolling Counter y la monta en `host` (si se pasa).
     * @param {HTMLElement | null} host
     * @param {RollingCounterOptions} [options]
     * @returns {RollingCounterInstance}
     */
    function create(host, options) {
        const opts = options || {};
        const min = Number.isFinite(opts.min) ? Math.floor(/** @type {number} */ (opts.min)) : 0;
        const max = Number.isFinite(opts.max) ? Math.floor(/** @type {number} */ (opts.max)) : 99999;
        const step = Number.isFinite(opts.step) && /** @type {number} */ (opts.step) > 0
            ? Math.floor(/** @type {number} */ (opts.step))
            : 1;
        const bounce = Number.isFinite(opts.bounce) ? /** @type {number} */ (opts.bounce) : 25;
        const stagger = Number.isFinite(opts.stagger) ? /** @type {number} */ (opts.stagger) : 45;
        const size = opts.size === 'md' ? 'md' : 'sm';
        const allowDirectInput = opts.allowDirectInput !== false;
        const label = opts.label || 'Cantidad';
        const minusLabel = opts.minusLabel || `Restar ${label}`;
        const plusLabel = opts.plusLabel || `Sumar ${label}`;
        const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;

        const CELL = size === 'md' ? 38 : 28;
        const PX_PER_STEP = 12;
        const DIGITS = Math.max(2, String(Math.max(Math.abs(max), 9999)).length);

        let value = clamp(Math.round(Number(opts.value) || 0), min, max);
        let destroyed = false;
        let rafId = 0;
        let flingId = 0;
        let holdTimer = 0;
        let holdSince = 0;
        let editing = false;

        /** @type {Array<{ pos: number, vel: number, target: number, due: number[], next: number[] }>} */
        const cols = Array.from({ length: DIGITS }, (_, p) => {
            const init = Math.floor(Math.abs(value) / Math.pow(10, p));
            return { pos: init, vel: 0, target: init, due: [], next: [] };
        });

        // ── Construcción del DOM ──────────────────────────────────────────
        const root = document.createElement('div');
        root.className = `sx-rct sx-rct--${size}`;
        root.style.setProperty('--rct-cell', `${CELL}px`);

        const minusBtn = document.createElement('button');
        minusBtn.type = 'button';
        minusBtn.className = 'sx-rct-btn sx-rct-btn--minus';
        minusBtn.setAttribute('aria-label', minusLabel);
        minusBtn.appendChild(createGlyphSvg('minus'));

        const num = document.createElement('div');
        num.className = 'sx-rct-num';
        num.setAttribute('role', 'spinbutton');
        num.setAttribute('tabindex', '0');
        num.setAttribute('aria-label', label);
        num.setAttribute('aria-valuemin', String(min));
        num.setAttribute('aria-valuemax', String(max));
        num.setAttribute('aria-valuenow', String(value));
        num.title = allowDirectInput
            ? 'Arrastra arriba/abajo para ajustar o haz clic para escribir'
            : 'Arrastra arriba/abajo para ajustar';

        /** @type {HTMLElement[]} */
        const colEls = [];
        /** @type {HTMLElement[]} */
        const stripEls = [];
        /** @type {HTMLElement | null} */
        let sepEl = null;

        // Las columnas se construyen de izquierda (más significativa) a derecha (unidades)
        for (let p = DIGITS - 1; p >= 0; p--) {
            const pair = document.createElement('span');
            pair.className = 'sx-rct-pair';

            const col = document.createElement('span');
            col.className = 'sx-rct-col';

            const strip = document.createElement('span');
            strip.className = 'sx-rct-strip';
            for (let d = 0; d <= 10; d++) {
                const sp = document.createElement('span');
                sp.textContent = String(d % 10);
                strip.appendChild(sp);
            }
            col.appendChild(strip);
            pair.appendChild(col);
            colEls[p] = col;
            stripEls[p] = strip;

            if (p === 3) {
                sepEl = document.createElement('span');
                sepEl.className = 'sx-rct-sep';
                sepEl.textContent = ',';
                pair.appendChild(sepEl);
            }
            num.appendChild(pair);
        }

        // Input directo oculto hasta que el usuario hace clic rápido sobre el número
        const directInput = document.createElement('input');
        directInput.type = 'number';
        directInput.inputMode = 'numeric';
        directInput.min = String(min);
        directInput.max = String(max);
        directInput.className = 'sx-rct-edit';
        directInput.setAttribute('aria-label', `Escribir ${label}`);
        directInput.hidden = true;
        num.appendChild(directInput);

        const plusBtn = document.createElement('button');
        plusBtn.type = 'button';
        plusBtn.className = 'sx-rct-btn sx-rct-btn--plus';
        plusBtn.setAttribute('aria-label', plusLabel);
        plusBtn.appendChild(createGlyphSvg('plus'));

        root.appendChild(minusBtn);
        root.appendChild(num);
        root.appendChild(plusBtn);

        // ── Pintado y física de resorte ───────────────────────────────────
        const paint = () => {
            const still = isReducedMotion();
            for (let p = 0; p < DIGITS; p++) {
                const c = cols[p];
                const el = stripEls[p];
                const m = ((c.pos % 10) + 10) % 10;
                const smear = still ? 0 : Math.min(2.2, Math.abs(c.vel) * 1.4);
                el.style.transform = `translateY(${(-m * CELL).toFixed(2)}px)`;
                el.style.filter = smear > 0.15 ? `blur(${smear.toFixed(2)}px)` : '';
            }
        };

        const syncVisibility = () => {
            const shown = Math.max(1, String(Math.abs(value)).length);
            for (let p = 0; p < DIGITS; p++) {
                colEls[p].toggleAttribute('data-on', p < shown);
            }
            if (sepEl) {
                sepEl.toggleAttribute('data-on', shown > 3);
            }
            num.setAttribute('aria-valuenow', String(value));
            minusBtn.disabled = value <= min;
            plusBtn.disabled = value >= max;
        };

        const runLoop = () => {
            if (rafId || destroyed) return;
            if (typeof requestAnimationFrame !== 'function') {
                cols.forEach((c) => {
                    if (c.next.length) {
                        c.target = c.next[c.next.length - 1];
                        c.next.length = 0;
                        c.due.length = 0;
                    }
                    c.pos = c.target;
                    c.vel = 0;
                });
                paint();
                return;
            }
            let prev = 0;
            /** @param {number} t */
            const tick = (t) => {
                if (destroyed) { rafId = 0; return; }
                const dt = prev ? clamp((t - prev) / 16.67, 0, 2.5) : 1;
                prev = t;
                const { k, d } = springOf(bounce);
                const nowT = nowMs();
                let busy = false;
                for (let p = 0; p < DIGITS; p++) {
                    const c = cols[p];
                    while (c.due.length && c.due[0] <= nowT) {
                        c.due.shift();
                        c.target = /** @type {number} */ (c.next.shift());
                    }
                    if (c.due.length) busy = true;
                    const gap = c.target - c.pos;
                    if (Math.abs(gap) > 24) {
                        c.pos += Math.round((gap - Math.sign(gap) * 24) / 10) * 10;
                    }
                    c.vel += (c.target - c.pos) * k * dt;
                    c.vel *= Math.pow(d, dt);
                    c.pos += c.vel * dt;
                    if (Math.abs(c.target - c.pos) < 0.004 && Math.abs(c.vel) < 0.004) {
                        c.pos = c.target;
                        c.vel = 0;
                    } else {
                        busy = true;
                    }
                }
                paint();
                rafId = busy ? requestAnimationFrame(tick) : 0;
            };
            rafId = requestAnimationFrame(tick);
        };

        /**
         * @param {number} nextVal
         * @param {{ silent?: boolean, animate?: boolean }} [setOpts]
         */
        const setValue = (nextVal, setOpts) => {
            const clamped = clamp(Math.round(Number(nextVal) || 0), min, max);
            const silent = !!(setOpts && setOpts.silent);
            const animate = setOpts && setOpts.animate !== undefined ? !!setOpts.animate : true;
            if (clamped === value) {
                syncVisibility();
                return;
            }
            value = clamped;
            syncVisibility();
            const still = !animate || isReducedMotion() || typeof requestAnimationFrame !== 'function';
            const nowT = nowMs();
            for (let p = 0; p < DIGITS; p++) {
                const c = cols[p];
                const to = Math.floor(Math.abs(value) / Math.pow(10, p));
                if (still) {
                    c.pos = c.target = to;
                    c.vel = 0;
                    c.due.length = 0;
                    c.next.length = 0;
                } else {
                    c.due.push(nowT + p * stagger);
                    c.next.push(to);
                }
            }
            if (still) paint();
            else runLoop();
            if (!silent && onChange) {
                onChange(value);
            }
        };

        /**
         * @param {number} delta
         * @param {{ silent?: boolean }} [bumpOpts]
         */
        const bump = (delta, bumpOpts) => {
            setValue(value + delta, { silent: !!(bumpOpts && bumpOpts.silent), animate: true });
        };

        // ── Edición directa (clic rápido sobre el número) ─────────────────
        const openDirectEdit = () => {
            if (!allowDirectInput || editing) return;
            editing = true;
            root.classList.add('is-editing');
            directInput.hidden = false;
            directInput.value = String(value);
            directInput.focus();
            directInput.select();
        };

        /** @param {boolean} commit */
        const closeDirectEdit = (commit) => {
            if (!editing) return;
            editing = false;
            const raw = directInput.value;
            directInput.hidden = true;
            root.classList.remove('is-editing');
            if (commit && raw !== '') {
                setValue(Number(raw), { silent: false, animate: true });
            }
        };

        directInput.addEventListener('blur', () => closeDirectEdit(true));
        directInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                closeDirectEdit(true);
                num.focus();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                closeDirectEdit(false);
                num.focus();
            }
        });

        // ── Mantener presionado − / + ─────────────────────────────────────
        const releaseHold = () => {
            if (holdTimer) {
                clearTimeout(holdTimer);
                holdTimer = 0;
            }
        };

        /** @param {number} dir */
        const pressHold = (dir) => {
            if (editing) closeDirectEdit(true);
            releaseHold();
            bump(dir * step);
            holdSince = nowMs();
            const repeat = () => {
                if (destroyed) return;
                const held = nowMs() - holdSince;
                const mult = held > 1500 ? 10 : 1;
                bump(dir * step * mult);
                holdTimer = /** @type {any} */ (setTimeout(repeat, held > 900 ? 55 : 90));
            };
            holdTimer = /** @type {any} */ (setTimeout(repeat, 380));
        };

        /** @type {Array<[HTMLButtonElement, number]>} */
        const btnPairs = [[minusBtn, -1], [plusBtn, 1]];
        btnPairs.forEach(([btn, dir]) => {
            btn.addEventListener('pointerdown', (e) => {
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                e.preventDefault();
                pressHold(dir);
            });
            btn.addEventListener('pointerup', releaseHold);
            btn.addEventListener('pointerleave', releaseHold);
            btn.addEventListener('pointercancel', releaseHold);
            btn.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    bump(dir * step);
                }
            });
        });

        // ── Arrastre vertical con inercia + clic para escribir ────────────
        /** @type {{ y: number, startY: number, acc: number, v: number, t: number, moved: boolean } | null} */
        let drag = null;

        /** @param {number} acc */
        const consumeDragSteps = (acc) => {
            const n = acc > 0 ? Math.floor(acc / PX_PER_STEP) : Math.ceil(acc / PX_PER_STEP);
            if (n) bump(n * step);
            return acc - n * PX_PER_STEP;
        };

        num.addEventListener('pointerdown', (e) => {
            if (editing || e.target === directInput) return;
            if (e.button !== 0 && e.pointerType === 'mouse') return;
            if (flingId && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(flingId);
                flingId = 0;
            }
            try { num.setPointerCapture(e.pointerId); } catch (_err) { /* pointer sintético */ }
            drag = { y: e.clientY, startY: e.clientY, acc: 0, v: 0, t: nowMs(), moved: false };
        });

        num.addEventListener('pointermove', (e) => {
            if (!drag) return;
            const t = nowMs();
            const dy = drag.y - e.clientY;
            if (!drag.moved && Math.abs(e.clientY - drag.startY) >= 4) {
                drag.moved = true;
            }
            drag.y = e.clientY;
            const dt = Math.max(1, t - drag.t);
            drag.t = t;
            drag.v = drag.v * 0.6 + (dy / dt) * 0.4;
            if (drag.moved) {
                drag.acc = consumeDragSteps(drag.acc + dy);
            }
        });

        /** @param {PointerEvent} e */
        const onPointerEnd = (e) => {
            const g = drag;
            drag = null;
            try { num.releasePointerCapture(e.pointerId); } catch (_err) { /* no capturado */ }
            if (!g) return;
            if (!g.moved) {
                if (allowDirectInput) openDirectEdit();
                return;
            }
            if (isReducedMotion() || typeof requestAnimationFrame !== 'function') return;
            let v = nowMs() - g.t > 90 ? 0 : g.v * 16.67;
            if (Math.abs(v) < 2) return;
            let acc = g.acc;
            const coast = () => {
                if (destroyed) { flingId = 0; return; }
                acc = consumeDragSteps(acc + v);
                v *= 0.94;
                if (Math.abs(v) > 0.4) {
                    flingId = requestAnimationFrame(coast);
                } else {
                    flingId = 0;
                }
            };
            flingId = requestAnimationFrame(coast);
        };

        num.addEventListener('pointerup', onPointerEnd);
        num.addEventListener('pointercancel', onPointerEnd);

        num.addEventListener('keydown', (e) => {
            if (editing) return;
            if (e.key === 'ArrowUp') { e.preventDefault(); bump(step); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); bump(-step); }
            else if (e.key === 'PageUp') { e.preventDefault(); bump(step * 10); }
            else if (e.key === 'PageDown') { e.preventDefault(); bump(-step * 10); }
            else if (e.key === 'Enter' && allowDirectInput) { e.preventDefault(); openDirectEdit(); }
        });

        syncVisibility();
        paint();
        if (host) {
            host.appendChild(root);
        }

        return {
            el: root,
            getValue: () => value,
            setValue,
            bump,
            destroy() {
                destroyed = true;
                releaseHold();
                if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
                if (flingId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(flingId);
                rafId = 0;
                flingId = 0;
                root.remove();
            },
        };
    }

    return {
        create,
        springOf,
    };
}));
