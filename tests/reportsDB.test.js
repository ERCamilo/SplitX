/**
 * Unit tests for SplitXReportsDB (manual IndexedDB snapshots + gzip JSON export/import).
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../js/SplitXReportsDB.js');

const makeMemoryAdapter = () => {
    const map = new Map();
    return {
        getAll: async () => [...map.values()].map((v) => JSON.parse(JSON.stringify(v))),
        get: async (id) => (map.has(id) ? JSON.parse(JSON.stringify(map.get(id))) : null),
        put: async (record) => {
            map.set(record.id, JSON.parse(JSON.stringify(record)));
            return record;
        },
        delete: async (id) => map.delete(id),
        clear: async () => { map.clear(); return true; }
    };
};

const NOW = new Date('2026-12-23T09:15:00');
const sampleEmps = () => [
    {
        id: 1,
        name: 'Ana Pérez',
        amount: 60000,
        paid: false,
        payoutStatus: 'packed',
        lockedDistribution: { 2000: 30 },
        exportContext: { companyName: 'Obra Norte', period: { start: '2026-12-01', end: '2026-12-15' } }
    },
    {
        id: 2,
        name: 'Luis Gómez',
        amount: 40000,
        paid: true,
        payoutStatus: 'paid',
        lockedDistribution: { 1000: 40 }
    }
];

describe('formatting and naming', () => {
    test('formatCompactAmount formats thousands and millions in Spanish compact notation', () => {
        assert.equal(R.formatCompactAmount(0), '0');
        assert.equal(R.formatCompactAmount(950), '950');
        assert.equal(R.formatCompactAmount(100000), '100mil');
        assert.equal(R.formatCompactAmount(125500), '125.5mil');
        assert.equal(R.formatCompactAmount(1000000), '1M');
        assert.equal(R.formatCompactAmount(1500000), '1.5M');
    });

    test('buildReportName includes operation name, compact amount, date and status label', () => {
        const name = R.buildReportName({
            operationName: 'Nómina Obra A',
            total: 100000,
            dateTag: '2026-12-23',
            status: 'listo_para_repartir'
        });
        assert.equal(name, 'Nómina Obra A · 100mil · 2026-12-23 · Listo para repartir');
    });

    test('buildFileName produces safe filename with .json.gz or .json extension', () => {
        const gz = R.buildFileName({
            operationName: 'Nómina Obra A',
            total: 100000,
            dateTag: '2026-12-23',
            status: 'sin_repartir'
        }, true);
        assert.equal(gz, 'splitx_Nomina-Obra-A_100mil_2026-12-23_sin-repartir.json.gz');

        const plain = R.buildFileName({
            operationName: '',
            name: 'Respaldo Quincena',
            total: 250000,
            dateTag: '2026-12-23',
            status: 'entregado'
        }, false);
        assert.equal(plain, 'splitx_Respaldo-Quincena_250mil_2026-12-23_entregado.json');
    });
});

describe('status inference and state preservation', () => {
    test('inferStatus maps employee payout states to the three workflow statuses', () => {
        assert.equal(R.inferStatus([]), 'sin_repartir');
        assert.equal(R.inferStatus([{ amount: 100, payoutStatus: 'pending', paid: false }]), 'sin_repartir');
        assert.equal(R.inferStatus(sampleEmps()), 'listo_para_repartir');
        assert.equal(R.inferStatus([
            { amount: 100, payoutStatus: 'paid', paid: true },
            { amount: 200, payoutStatus: 'paid', paid: true }
        ]), 'entregado');
    });

    test('createReport and restoreReportPayload preserve payoutStatus, lockedDistribution, bankLimits and loanFund without mutating inputs', () => {
        const emps = sampleEmps();
        const bankLimits = { 2000: 10, 500: 25 };
        const rec = R.createReport({
            operationName: 'Obra Norte',
            employees: emps,
            currency: 'DOP',
            payrollMode: 'deductions',
            bankLimits,
            payrollLoanFund: 5000,
            now: NOW
        });

        assert.equal(rec.total, 100000);
        assert.equal(rec.count, 2);
        assert.equal(rec.paidCount, 1);
        assert.equal(rec.packedCount, 1);
        assert.equal(rec.pendingCount, 0);
        assert.equal(rec.status, 'listo_para_repartir');
        assert.equal(rec.dateTag, '2026-12-23');
        assert.deepEqual(rec.period, { start: '2026-12-01', end: '2026-12-15' });

        // Mutating original must not mutate snapshot
        emps[0].amount = 999999;
        assert.equal(rec.payload.employees[0].amount, 60000);

        const restored = R.restoreReportPayload(rec);
        assert.equal(restored.operationName, 'Obra Norte');
        assert.equal(restored.status, 'listo_para_repartir');
        assert.equal(restored.payrollMode, 'deductions');
        assert.equal(restored.payrollLoanFund, 5000);
        assert.deepEqual(restored.bankLimits, { 2000: 10, 500: 25 });
        assert.equal(restored.employees[0].payoutStatus, 'packed');
        assert.deepEqual(restored.employees[0].lockedDistribution, { 2000: 30 });
        assert.equal(restored.employees[1].paid, true);

        const summary = R.toSummary(rec);
        assert.equal('payload' in summary, false);
    });
});

describe('JSON and gzip serialization', () => {
    test('round-trips through compressReportBytes and decompressReportBytes', async () => {
        const rec = R.createReport({
            operationName: 'Torre B',
            employees: sampleEmps(),
            status: 'listo_para_repartir',
            currency: 'DOP',
            now: NOW
        });
        const packed = await R.compressReportBytes(rec);
        assert.ok(packed.bytes instanceof Uint8Array && packed.bytes.length > 0);
        if (typeof CompressionStream === 'function') {
            assert.equal(packed.gzipped, true);
            assert.equal(R.isGzipBytes(packed.bytes), true);
        }
        const loaded = await R.decompressReportBytes(packed.bytes);
        assert.equal(loaded.operationName, 'Torre B');
        assert.equal(loaded.total, 100000);
        assert.equal(loaded.status, 'listo_para_repartir');
        assert.equal(loaded.payload.employees[0].payoutStatus, 'packed');
        assert.notEqual(loaded.id, rec.id, 'importing assigns a new id to avoid overwriting existing reports');
    });

    test('decompressReportBytes also accepts plain uncompressed JSON bytes', async () => {
        const rec = R.createReport({ operationName: 'Plano', employees: sampleEmps(), now: NOW });
        const rawBytes = new TextEncoder().encode(R.serializeReport(rec));
        assert.equal(R.isGzipBytes(rawBytes), false);
        const loaded = await R.decompressReportBytes(rawBytes);
        assert.equal(loaded.operationName, 'Plano');
        assert.equal(loaded.total, 100000);
    });

    test('parseReportJson rejects invalid or foreign JSON payloads', () => {
        assert.throws(() => R.parseReportJson(''), /vacío/i);
        assert.throws(() => R.parseReportJson('{bad'), /JSON válido/i);
        assert.throws(() => R.parseReportJson(JSON.stringify({ format: 'other/v1', report: {} })), /no es un reporte/i);
        assert.throws(() => R.parseReportJson(JSON.stringify({ format: R.REPORT_FORMAT, report: { payload: {} } })), /empleados/i);
    });
});

describe('createReportsDB repository', () => {
    test('supports full CRUD, newest-first sorting and clearReports', async () => {
        const db = R.createReportsDB({ adapter: makeMemoryAdapter() });
        assert.equal(db.isAvailable(), true);

        const r1 = R.createReport({ id: 'r1', operationName: 'Primera', employees: sampleEmps(), now: new Date('2026-12-20T10:00:00Z') });
        const r2 = R.createReport({ id: 'r2', operationName: 'Segunda', employees: sampleEmps(), now: new Date('2026-12-22T10:00:00Z') });
        const r3 = R.createReport({ id: 'r3', operationName: 'Tercera', employees: sampleEmps(), now: new Date('2026-12-23T10:00:00Z') });

        await db.saveReport(r1);
        await db.saveReport(r2);
        await db.saveReport(r3);

        const list = await db.listReports();
        assert.deepEqual(list.map((x) => x.id), ['r3', 'r2', 'r1']);
        assert.equal('payload' in list[0], false);

        const updated = await db.updateReportMeta('r1', { status: 'entregado', name: 'Primera cerrada' }, new Date('2026-12-24T10:00:00Z'));
        assert.equal(updated.status, 'entregado');
        assert.equal(updated.name, 'Primera cerrada');

        const afterUpdate = await db.listReports();
        assert.equal(afterUpdate[0].id, 'r1');

        const full = await db.getReport('r1');
        assert.equal(full.payload.status, 'entregado');

        await db.deleteReport('r2');
        assert.equal((await db.listReports()).length, 2);

        await db.clearReports();
        assert.deepEqual(await db.listReports(), []);
    });

    test('enforces maxReports limit instead of silently deleting older reports', async () => {
        const db = R.createReportsDB({ adapter: makeMemoryAdapter(), maxReports: 3 });
        for (let i = 1; i <= 3; i++) {
            await db.saveReport(R.createReport({ id: 'r' + i, employees: sampleEmps(), now: new Date(NOW.getTime() + i) }));
        }
        await assert.rejects(
            () => db.saveReport(R.createReport({ id: 'r4', employees: sampleEmps(), now: NOW })),
            /Límite de 3/i
        );
        assert.equal((await db.listReports()).length, 3);
    });

    test('preserves and sanitizes optional note across summary, restore, updateMeta and gzip round-trip', async () => {
        const longNote = '  Nota\ncon   espacios  ' + 'x'.repeat(300);
        const rec = R.createReport({
            id: 'note-1',
            operationName: 'Obra Sur',
            note: longNote,
            employees: sampleEmps(),
            now: NOW
        });
        assert.equal(rec.note.length, R.MAX_NOTE_LENGTH);
        assert.ok(rec.note.startsWith('Nota con espacios '));
        assert.equal(R.toSummary(rec).note, rec.note);
        assert.equal(R.restoreReportPayload(rec).note, rec.note);

        const packed = await R.compressReportBytes(rec);
        const reimported = await R.decompressReportBytes(packed.bytes);
        assert.equal(reimported.note, rec.note);

        const db = R.createReportsDB({ adapter: makeMemoryAdapter() });
        await db.saveReport(rec);
        const updated = await db.updateReportMeta('note-1', { note: 'Faltan 2 recibos' });
        assert.equal(updated.note, 'Faltan 2 recibos');
        const full = await db.getReport('note-1');
        assert.equal(full.payload.note, 'Faltan 2 recibos');
    });

    test('reports unavailable cleanly when IndexedDB is missing', async () => {
        const db = R.createReportsDB({ indexedDBRef: null });
        assert.equal(db.isAvailable(), false);
        await assert.rejects(() => db.listReports(), /IndexedDB no está disponible/i);
        assert.equal(await db.clearReports(), false);
    });
});
