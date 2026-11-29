const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const FB = require('../js/SplitXFormulaBuilder.js');

describe('SplitXFormulaBuilder.analyzeChips (Poka-Yoke semantic puzzle)', () => {
    test('accepts valid expression: gross * 5% + transporte', () => {
        const res = FB.analyzeChips([
            { kind: 'field', key: 'gross' },
            { kind: 'op', op: '*' },
            { kind: 'number', value: 5, percent: true },
            { kind: 'op', op: '+' },
            { kind: 'field', key: 'custom:transporte' }
        ]);
        assert.equal(res.errors.length, 0);
        assert.equal(res.clashes.size, 0);
        assert.equal(res.needsStartVal, false);
        assert.equal(res.needsEndVal, false);
    });

    test('detects two adjacent values as need-op clash', () => {
        const res = FB.analyzeChips([
            { kind: 'field', key: 'gross' },
            { kind: 'number', value: 5, percent: true }
        ]);
        assert.equal(res.clashes.get(1)?.type, 'need-op');
        assert.ok(res.errors.length > 0);
    });

    test('detects consecutive binary operators as double-op clash', () => {
        const res = FB.analyzeChips([
            { kind: 'field', key: 'gross' },
            { kind: 'op', op: '-' },
            { kind: 'op', op: '-' },
            { kind: 'number', value: 100 }
        ]);
        assert.equal(res.clashes.get(2)?.type, 'double-op');
    });

    test('allows valid unary minus at start and after open paren', () => {
        const res = FB.analyzeChips([
            { kind: 'paren', paren: '(' },
            { kind: 'op', op: '-' },
            { kind: 'number', value: 3, percent: true },
            { kind: 'paren', paren: ')' }
        ]);
        assert.equal(res.errors.length, 0);
        assert.equal(res.unaryIdx.has(1), true);
        assert.equal(res.needsStartVal, false);
    });

    test('flags leading binary operator (*, +, /) as needsStartVal and trailing operator as needsEndVal', () => {
        const startRes = FB.analyzeChips([
            { kind: 'op', op: '*' },
            { kind: 'number', value: 5, percent: true }
        ]);
        assert.equal(startRes.needsStartVal, true);
        assert.equal(startRes.needsEndVal, false);

        const endRes = FB.analyzeChips([
            { kind: 'field', key: 'gross' },
            { kind: 'op', op: '+' }
        ]);
        assert.equal(endRes.needsStartVal, false);
        assert.equal(endRes.needsEndVal, true);
    });

    test('detects division by zero and empty parentheses', () => {
        const divZero = FB.analyzeChips([
            { kind: 'field', key: 'gross' },
            { kind: 'op', op: '/' },
            { kind: 'number', value: 0 }
        ]);
        assert.equal(divZero.clashes.get(2)?.type, 'div-zero');
        assert.equal(divZero.badPieces.has(2), true);

        const emptyParen = FB.analyzeChips([
            { kind: 'paren', paren: '(' },
            { kind: 'paren', paren: ')' }
        ]);
        assert.equal(emptyParen.clashes.get(1)?.type, 'empty-paren');
    });
});
