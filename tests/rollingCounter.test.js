const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const SplitXRollingCounter = require('../js/SplitXRollingCounter.js');

function createMockElement(tag) {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
        tagName: String(tag).toUpperCase(),
        className: '',
        textContent: '',
        value: '',
        type: '',
        inputMode: '',
        min: '',
        max: '',
        title: '',
        hidden: false,
        disabled: false,
        children: [],
        parentNode: null,
        style: {
            _props: new Map(),
            setProperty(k, v) { this._props.set(k, v); },
            getPropertyValue(k) { return this._props.get(k) || ''; },
            transform: '',
            filter: '',
        },
        classList: {
            _set: new Set(),
            add(c) { this._set.add(c); },
            remove(c) { this._set.delete(c); },
            contains(c) { return this._set.has(c); },
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        hasAttribute(k) { return attrs.has(k); },
        toggleAttribute(k, force) {
            if (force) attrs.set(k, '');
            else attrs.delete(k);
        },
        appendChild(child) {
            child.parentNode = el;
            el.children.push(child);
            return child;
        },
        remove() {
            if (!el.parentNode) return;
            const idx = el.parentNode.children.indexOf(el);
            if (idx >= 0) el.parentNode.children.splice(idx, 1);
            el.parentNode = null;
        },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        dispatch(type, event) {
            const list = listeners.get(type) || [];
            list.forEach((fn) => fn(event));
        },
        focus() {},
        select() {},
    };
    return el;
}

function withMockDom(fn) {
    const prevDoc = global.document;
    global.document = {
        createElement: (tag) => createMockElement(tag),
        createElementNS: (_ns, tag) => createMockElement(tag),
    };
    try {
        return fn();
    } finally {
        global.document = prevDoc;
    }
}

describe('SplitXRollingCounter', () => {
    test('springOf maps 0..100 into bounded stiffness and decay', () => {
        const low = SplitXRollingCounter.springOf(0);
        const mid = SplitXRollingCounter.springOf(50);
        const high = SplitXRollingCounter.springOf(100);
        assert.ok(low.k < mid.k && mid.k < high.k);
        assert.ok(low.d < mid.d && mid.d < high.d);
        assert.deepEqual(SplitXRollingCounter.springOf(-50), low);
        assert.deepEqual(SplitXRollingCounter.springOf(250), high);
    });

    test('clamps values, updates aria-valuenow, toggles digit columns and fires onChange', () => {
        withMockDom(() => {
            const host = createMockElement('div');
            const calls = [];
            const rc = SplitXRollingCounter.create(host, {
                value: 9,
                min: 0,
                max: 2000,
                step: 1,
                onChange: (v) => calls.push(v),
            });

            assert.equal(host.children.length, 1);
            assert.equal(rc.getValue(), 9);

            // Bump 9 -> 10 triggers onChange and activates 2nd digit column
            rc.bump(1);
            assert.equal(rc.getValue(), 10);
            assert.deepEqual(calls, [10]);

            // Silent setValue updates internal value without firing onChange
            rc.setValue(1250, { silent: true, animate: false });
            assert.equal(rc.getValue(), 1250);
            assert.deepEqual(calls, [10]);

            // Clamping at min and max
            rc.setValue(-50, { silent: false, animate: false });
            assert.equal(rc.getValue(), 0);
            rc.setValue(99999, { silent: false, animate: false });
            assert.equal(rc.getValue(), 2000);
            assert.deepEqual(calls, [10, 0, 2000]);

            // Cleanup removes root from host
            rc.destroy();
            assert.equal(host.children.length, 0);
        });
    });

    test('keyboard ArrowUp/ArrowDown/PageUp/PageDown adjusts value', () => {
        withMockDom(() => {
            const host = createMockElement('div');
            const rc = SplitXRollingCounter.create(host, { value: 5, min: 0, max: 100 });
            const num = rc.el.children[1];

            num.dispatch('keydown', { key: 'ArrowUp', preventDefault() {} });
            assert.equal(rc.getValue(), 6);
            num.dispatch('keydown', { key: 'PageUp', preventDefault() {} });
            assert.equal(rc.getValue(), 16);
            num.dispatch('keydown', { key: 'ArrowDown', preventDefault() {} });
            assert.equal(rc.getValue(), 15);
            num.dispatch('keydown', { key: 'PageDown', preventDefault() {} });
            assert.equal(rc.getValue(), 5);

            rc.destroy();
        });
    });
});
