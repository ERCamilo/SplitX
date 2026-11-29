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

    test('supports SheetStudio envelope card leading +/- running modifiers and text bookends', () => {
        const cardBonus = FB.analyzeChips(
            [{ kind: 'op', op: '+' }, { kind: 'field', key: 'bonuses' }],
            { allowLeadingRunningOp: true, allowTextBookends: true }
        );
        assert.equal(cardBonus.errors.length, 0);
        assert.equal(cardBonus.unaryIdx.has(0), true);
        assert.equal(cardBonus.needsStartVal, false);

        const cardTimes = FB.analyzeChips(
            [{ kind: 'op', op: '*' }, { kind: 'number', value: 5, percent: true }],
            { allowLeadingRunningOp: true, allowTextBookends: true }
        );
        assert.equal(cardTimes.needsStartVal, true);

        const labeled = FB.analyzeChips(
            [
                { kind: 'text', value: 'Total:' },
                { kind: 'running' },
                { kind: 'op', op: '+' },
                { kind: 'number', value: 100 },
                { kind: 'text', value: 'RD$' }
            ],
            { allowLeadingRunningOp: true, allowTextBookends: true }
        );
        assert.equal(labeled.errors.length, 0);
        assert.equal(labeled.coreStart, 1);
        assert.equal(labeled.coreEnd, 4);
    });

    test('checkDropCompatibility predicts fit vs clash for insertions and reorders', () => {
        const twoVals = [
            { kind: 'field', key: 'gross' },
            { kind: 'number', value: 5, percent: true }
        ];
        assert.equal(FB.checkDropCompatibility(twoVals, 1, { kind: 'op', op: '*' }).fits, true);
        assert.equal(FB.checkDropCompatibility(twoVals, 1, { kind: 'field', key: 'bonuses' }).fits, false);

        const expr = [
            { kind: 'field', key: 'gross' },
            { kind: 'op', op: '+' },
            { kind: 'field', key: 'bonuses' }
        ];
        // Moving bonuses (index 2) next to gross (slot 0) creates two adjacent values -> clash
        assert.equal(FB.checkDropCompatibility(expr, 0, expr[2], { fromIdx: 2 }).fits, false);
    });

    test('pieceShapeClass distinguishes parentheses, unary ops, fixed custom vars, and fx vars', () => {
        const isFormulaVar = key => key === 'custom:bono_fx';
        assert.equal(FB.pieceShapeClass({ kind: 'paren', paren: '(' }), 'k-lparen');
        assert.equal(FB.pieceShapeClass({ kind: 'paren', paren: ')' }), 'k-rparen');
        assert.equal(FB.pieceShapeClass({ kind: 'op', op: '-' }, { isUnary: true }), 'k-op is-unary');
        assert.equal(FB.pieceShapeClass({ kind: 'field', key: 'custom:transporte' }, { isFormulaVar }), 'k-field is-custom');
        assert.equal(FB.pieceShapeClass({ kind: 'field', key: 'custom:bono_fx' }, { isFormulaVar }), 'k-field is-fx');
        assert.equal(FB.pieceShapeClass({ kind: 'running' }), 'k-running');
    });

    test('shared HTML builders emit zone-scoped Poka-Yoke attributes', () => {
        const clashHtml = FB.buildClashHTML(1, { type: 'need-op', msg: 'Falta operador' }, { zone: 'insp|A:1:1' });
        assert.match(clashHtml, /data-puz-zone="insp\|A:1:1"/);
        assert.match(clashHtml, /data-ins-op="1\|\+"/);
        const slotHtml = FB.buildSlotHTML('end', { zone: 'insp|B:col:5' });
        assert.match(slotHtml, /data-slot-toggle="end"/);
        assert.match(slotHtml, /data-puz-zone="insp\|B:col:5"/);
    });
});
