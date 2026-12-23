// @ts-check
/**
 * SplitXReportsDB.js
 * Reportes manuales guardados en IndexedDB con nombre de operación, estado y
 * exportación/importación individual en JSON + gzip (.json.gz).
 *
 * Diferencia clave vs SplitXImportHistory.js:
 * - SplitXImportHistory guarda importaciones crudas automáticas en localStorage
 *   y limpia paid/payoutStatus/lockedDistribution al restaurar.
 * - SplitXReportsDB guarda instantáneas manuales completas en IndexedDB y
 *   PRESERVA estados de pago, sobres armados, límites de banco y fondo de préstamo.
 */
(function (/** @type {any} */ root, factory) {
    if (typeof exports === 'object' && typeof module !== 'undefined') {
        module.exports = factory();
    } else {
        root.SplitXReportsDB = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const DB_NAME = 'splitx_reports_db';
    const DB_VERSION = 1;
    const STORE_NAME = 'reports';
    const REPORT_FORMAT = 'splitx-report/v1';
    const SCHEMA_VERSION = 1;
    const MAX_REPORTS = 50;
    const MAX_NAME_LENGTH = 100;
    const MAX_OPERATION_LENGTH = 80;
    const MAX_NOTE_LENGTH = 280;
    const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB de seguridad

    const STATUSES = Object.freeze({
        sin_repartir: Object.freeze({
            key: 'sin_repartir',
            label: 'Sin repartir',
            slug: 'sin-repartir',
            hint: 'Sin sacar del banco o incompleto'
        }),
        listo_para_repartir: Object.freeze({
            key: 'listo_para_repartir',
            label: 'Listo para repartir',
            slug: 'listo-para-repartir',
            hint: 'Listo, en espera o pendiente'
        }),
        entregado: Object.freeze({
            key: 'entregado',
            label: 'Entregado',
            slug: 'entregado',
            hint: 'Nómina entregada'
        })
    });

    const STATUS_KEYS = Object.freeze(/** @type {Array<'sin_repartir'|'listo_para_repartir'|'entregado'>} */ (Object.keys(STATUSES)));

    /**
     * @typedef {'sin_repartir' | 'listo_para_repartir' | 'entregado'} ReportStatus
     * @typedef {{ start?: string, end?: string }} Period
     * @typedef {{
     *   count: number,
     *   total: number,
     *   paidCount: number,
     *   packedCount: number,
     *   pendingCount: number,
     *   period: Period | null
     * }} ReportSummaryStats
     * @typedef {{
     *   operationName: string,
     *   note: string,
     *   status: ReportStatus,
     *   currency: string,
     *   payrollMode: string,
     *   bankLimits: Record<string, number>,
     *   payrollLoanFund: number,
     *   employees: Array<Record<string, any>>
     * }} ReportPayload
     * @typedef {{
     *   id: string,
     *   schemaVersion: number,
     *   name: string,
     *   operationName: string,
     *   note: string,
     *   status: ReportStatus,
     *   createdAt: string,
     *   updatedAt: string,
     *   dateTag: string,
     *   currency: string,
     *   count: number,
     *   total: number,
     *   paidCount: number,
     *   packedCount: number,
     *   pendingCount: number,
     *   period: Period | null
     * }} ReportSummary
     * @typedef {ReportSummary & { payload: ReportPayload }} ReportRecord
     */

    /** @param {unknown} v */
    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
    /** @param {any} v */
    const clone = (v) => JSON.parse(JSON.stringify(v));
    /** @param {unknown} v */
    const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
    /** @param {number} n */
    const round2 = (n) => Math.round(n * 100) / 100;

    /** @param {unknown} raw @param {number} max */
    const cleanText = (raw, max) => String(raw ?? '')
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim()
        .slice(0, max);

    /** @param {unknown} raw */
    const sanitizeOperationName = (raw) => cleanText(raw, MAX_OPERATION_LENGTH);

    /** @param {unknown} raw */
    const sanitizeReportName = (raw) => cleanText(raw, MAX_NAME_LENGTH);

    /** @param {unknown} raw */
    const sanitizeNote = (raw) => cleanText(raw, MAX_NOTE_LENGTH);

    /** @param {unknown} raw @returns {ReportStatus} */
    const normalizeStatus = (raw) => {
        const val = String(raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
        if (val === 'entregado' || val === 'paid' || val === 'pagado') return 'entregado';
        if (val === 'listo_para_repartir' || val === 'listo' || val === 'pendiente' || val === 'en_espera' || val === 'packed') return 'listo_para_repartir';
        return 'sin_repartir';
    };

    /** @param {unknown} raw */
    const getStatusMeta = (raw) => STATUSES[normalizeStatus(raw)];

    /** @param {Date} [date] @returns {string} YYYY-MM-DD en hora local */
    const toDateTag = (date = new Date()) => {
        const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    };

    /**
     * Formatea montos de forma compacta y legible en español (ej. 100000 -> "100mil", 1500000 -> "1.5M").
     * @param {unknown} amount
     * @returns {string}
     */
    const formatCompactAmount = (amount) => {
        const abs = Math.abs(round2(num(amount)));
        if (abs === 0) return '0';
        const sign = num(amount) < 0 ? '-' : '';
        if (abs >= 1_000_000) {
            const val = Math.round((abs / 1_000_000) * 10) / 10;
            return sign + (Number.isInteger(val) ? String(val) : val.toFixed(1)) + 'M';
        }
        if (abs >= 1_000) {
            const val = Math.round((abs / 1_000) * 10) / 10;
            return sign + (Number.isInteger(val) ? String(val) : val.toFixed(1)) + 'mil';
        }
        return sign + (Number.isInteger(abs) ? String(abs) : abs.toFixed(0));
    };

    /**
     * Convierte texto a un fragmento seguro para nombres de archivo.
     * @param {unknown} raw
     * @param {number} [maxLen]
     * @returns {string}
     */
    const slugifyFilePart = (raw, maxLen = 40) => String(raw ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, maxLen)
        .replace(/-+$/g, '');

    /**
     * @param {Record<string, any>} emp
     * @returns {'pending' | 'packed' | 'paid'}
     */
    const getEmpStatus = (emp) => {
        if (!emp || typeof emp !== 'object') return 'pending';
        if (emp.payoutStatus === 'paid' || emp.paid === true) return 'paid';
        if (emp.payoutStatus === 'packed') return 'packed';
        return 'pending';
    };

    /**
     * Sugiere un estado inicial según el avance real de los sobres.
     * @param {Array<Record<string, any>>} employees
     * @returns {ReportStatus}
     */
    const inferStatus = (employees) => {
        const list = Array.isArray(employees) ? employees : [];
        if (!list.length) return 'sin_repartir';
        const stats = summarizeEmployees(list);
        if (stats.paidCount === stats.count) return 'entregado';
        if (stats.paidCount + stats.packedCount === stats.count) return 'listo_para_repartir';
        return 'sin_repartir';
    };

    /**
     * @param {Array<Record<string, any>>} employees
     * @returns {ReportSummaryStats}
     */
    const summarizeEmployees = (employees) => {
        const list = Array.isArray(employees) ? employees : [];
        let total = 0;
        let paidCount = 0;
        let packedCount = 0;
        let pendingCount = 0;
        /** @type {Period | null} */
        let period = null;

        for (const emp of list) {
            total += num(emp?.amount);
            const st = getEmpStatus(emp);
            if (st === 'paid') paidCount++;
            else if (st === 'packed') packedCount++;
            else pendingCount++;
            if (!period && isObj(emp?.exportContext) && isObj(emp.exportContext.period)) {
                const p = emp.exportContext.period;
                const start = String(p.start || '').trim();
                const end = String(p.end || '').trim();
                if (start || end) period = { start, end };
            }
        }

        return {
            count: list.length,
            total: round2(total),
            paidCount,
            packedCount,
            pendingCount,
            period
        };
    };

    /**
     * Construye el nombre legible sugerido incluyendo operación, monto, fecha y estado.
     * @param {{ operationName?: string, total?: number, dateTag?: string, status?: string }} input
     * @returns {string}
     */
    const buildReportName = ({ operationName = '', total = 0, dateTag = toDateTag(), status = 'sin_repartir' } = {}) => {
        const op = sanitizeOperationName(operationName);
        const stLabel = getStatusMeta(status).label;
        const parts = [];
        if (op) parts.push(op);
        parts.push(formatCompactAmount(total));
        parts.push(cleanText(dateTag, 16) || toDateTag());
        parts.push(stLabel);
        return sanitizeReportName(parts.join(' · '));
    };

    /**
     * Construye el nombre de archivo para descarga (.json.gz o .json).
     * @param {{ operationName?: string, name?: string, total?: number, dateTag?: string, status?: string }} meta
     * @param {boolean} [gzipped]
     * @returns {string}
     */
    const buildFileName = (meta, gzipped = true) => {
        const opSlug = slugifyFilePart(meta?.operationName || '', 32);
        const nameSlug = !opSlug ? slugifyFilePart(meta?.name || '', 32) : '';
        const amountPart = formatCompactAmount(meta?.total || 0);
        const datePart = /^\d{4}-\d{2}-\d{2}$/.test(String(meta?.dateTag || '')) ? String(meta.dateTag) : toDateTag();
        const statusSlug = getStatusMeta(meta?.status).slug;
        const parts = ['splitx'];
        if (opSlug) parts.push(opSlug);
        else if (nameSlug) parts.push(nameSlug);
        parts.push(amountPart, datePart, statusSlug);
        return parts.join('_') + (gzipped ? '.json.gz' : '.json');
    };

    /** @returns {string} */
    const generateId = () => 'rep-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);

    /** @param {Record<string, any>} raw */
    const sanitizeBankLimits = (raw) => {
        /** @type {Record<string, number>} */
        const out = {};
        if (!isObj(raw)) return out;
        for (const [k, v] of Object.entries(raw)) {
            const d = Number(k);
            const n = Number(v);
            if (Number.isFinite(d) && d > 0 && Number.isFinite(n) && n >= 0) {
                out[String(d)] = Math.floor(n);
            }
        }
        return out;
    };

    /**
     * Crea un registro completo de reporte manual (sin mutar los arreglos originales).
     * Preserva paid, payoutStatus, lockedDistribution y exportContext.
     * @param {{
     *   id?: string,
     *   name?: string,
     *   operationName?: string,
     *   note?: string,
     *   status?: string,
     *   employees: Array<Record<string, any>>,
     *   currency?: string,
     *   payrollMode?: string,
     *   bankLimits?: Record<string, any>,
     *   payrollLoanFund?: number,
     *   createdAt?: string,
     *   now?: Date
     * }} input
     * @returns {ReportRecord}
     */
    const createReport = (input) => {
        const now = input?.now instanceof Date && !Number.isNaN(input.now.getTime()) ? input.now : new Date();
        const employees = Array.isArray(input?.employees) ? clone(input.employees) : [];
        const stats = summarizeEmployees(employees);
        const operationName = sanitizeOperationName(input?.operationName || '');
        const note = sanitizeNote(input?.note || '');
        const status = input?.status ? normalizeStatus(input.status) : inferStatus(employees);
        const dateTag = toDateTag(now);
        const customName = sanitizeReportName(input?.name || '');
        const name = customName || buildReportName({ operationName, total: stats.total, dateTag, status });
        const isoNow = now.toISOString();
        const createdAt = typeof input?.createdAt === 'string' && input.createdAt ? input.createdAt : isoNow;
        const currency = cleanText(input?.currency || 'DOP', 8).toUpperCase() || 'DOP';
        const payrollMode = input?.payrollMode === 'deductions' ? 'deductions' : 'normal';
        const bankLimits = sanitizeBankLimits(input?.bankLimits || {});
        const payrollLoanFund = Math.max(0, round2(num(input?.payrollLoanFund)));

        return {
            id: typeof input?.id === 'string' && input.id.trim() ? input.id.trim() : generateId(),
            schemaVersion: SCHEMA_VERSION,
            name,
            operationName,
            note,
            status,
            createdAt,
            updatedAt: isoNow,
            dateTag,
            currency,
            count: stats.count,
            total: stats.total,
            paidCount: stats.paidCount,
            packedCount: stats.packedCount,
            pendingCount: stats.pendingCount,
            period: stats.period,
            payload: {
                operationName,
                note,
                status,
                currency,
                payrollMode,
                bankLimits,
                payrollLoanFund,
                employees
            }
        };
    };

    /**
     * Devuelve solo los metadatos de un reporte (sin clonar ni arrastrar empleados).
     * @param {ReportRecord | ReportSummary} record
     * @returns {ReportSummary}
     */
    const toSummary = (record) => ({
        id: record.id,
        schemaVersion: Number(record.schemaVersion) || SCHEMA_VERSION,
        name: record.name,
        operationName: record.operationName || '',
        note: sanitizeNote(record.note || ''),
        status: normalizeStatus(record.status),
        createdAt: record.createdAt,
        updatedAt: record.updatedAt || record.createdAt,
        dateTag: record.dateTag || toDateTag(new Date(record.createdAt || Date.now())),
        currency: record.currency || 'DOP',
        count: num(record.count),
        total: round2(num(record.total)),
        paidCount: num(record.paidCount),
        packedCount: num(record.packedCount),
        pendingCount: num(record.pendingCount),
        period: record.period ? { start: String(record.period.start || ''), end: String(record.period.end || '') } : null
    });

    /**
     * Extrae copias limpias del estado de nómina listas para cargar en SplitX.
     * PRESERVA paid, payoutStatus, lockedDistribution y exportContext.
     * @param {ReportRecord} record
     * @returns {ReportPayload}
     */
    const restoreReportPayload = (record) => {
        const p = isObj(record?.payload) ? record.payload : /** @type {any} */ ({});
        const employees = Array.isArray(p.employees) ? clone(p.employees) : [];
        return {
            operationName: sanitizeOperationName(p.operationName ?? record?.operationName ?? ''),
            note: sanitizeNote(p.note ?? record?.note ?? ''),
            status: normalizeStatus(p.status ?? record?.status),
            currency: cleanText(p.currency ?? record?.currency ?? 'DOP', 8).toUpperCase() || 'DOP',
            payrollMode: p.payrollMode === 'deductions' ? 'deductions' : 'normal',
            bankLimits: sanitizeBankLimits(p.bankLimits),
            payrollLoanFund: Math.max(0, round2(num(p.payrollLoanFund))),
            employees
        };
    };

    /**
     * Serializa un reporte en el formato portátil individual.
     * @param {ReportRecord} record
     * @returns {string}
     */
    const serializeReport = (record) => JSON.stringify({
        format: REPORT_FORMAT,
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        report: record
    });

    /**
     * Valida y reconstruye un ReportRecord desde JSON importado.
     * Lanza Error con mensaje legible en español si el archivo no es válido.
     * @param {string} rawText
     * @returns {ReportRecord}
     */
    const parseReportJson = (rawText) => {
        if (typeof rawText !== 'string' || !rawText.trim()) {
            throw new Error('El archivo está vacío o no contiene texto válido.');
        }
        let parsed;
        try {
            parsed = JSON.parse(rawText);
        } catch (_err) {
            throw new Error('El archivo no contiene un JSON válido.');
        }
        if (!isObj(parsed) || parsed.format !== REPORT_FORMAT || !isObj(parsed.report)) {
            throw new Error('Este archivo no es un reporte individual válido de SplitX.');
        }
        const rep = parsed.report;
        const payload = isObj(rep.payload) ? rep.payload : null;
        if (!payload || !Array.isArray(payload.employees)) {
            throw new Error('El reporte no contiene una lista válida de empleados.');
        }
        const createdAt = typeof rep.createdAt === 'string' && !Number.isNaN(Date.parse(rep.createdAt))
            ? rep.createdAt
            : new Date().toISOString();
        return createReport({
            id: generateId(), // nuevo id al importar para no pisar otro reporte existente
            name: sanitizeReportName(rep.name || ''),
            operationName: sanitizeOperationName(rep.operationName || payload.operationName || ''),
            note: sanitizeNote(rep.note || payload.note || ''),
            status: normalizeStatus(rep.status || payload.status),
            employees: payload.employees,
            currency: payload.currency || rep.currency || 'DOP',
            payrollMode: payload.payrollMode,
            bankLimits: payload.bankLimits,
            payrollLoanFund: payload.payrollLoanFund,
            createdAt,
            now: new Date()
        });
    };

    /** @param {Uint8Array} bytes */
    const isGzipBytes = (bytes) => bytes instanceof Uint8Array && bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

    /**
     * Comprime el reporte en gzip usando CompressionStream nativo del navegador.
     * Si el entorno no soporta CompressionStream, cae limpiamente a JSON plano.
     * @param {ReportRecord} record
     * @returns {Promise<{ bytes: Uint8Array, gzipped: boolean, mimeType: string }>}
     */
    const compressReportBytes = async (record) => {
        const json = serializeReport(record);
        const rawBytes = new TextEncoder().encode(json);
        if (typeof CompressionStream === 'function' && typeof Response === 'function' && typeof Blob === 'function') {
            try {
                const stream = new Blob([rawBytes]).stream().pipeThrough(new CompressionStream('gzip'));
                const buf = await new Response(stream).arrayBuffer();
                return {
                    bytes: new Uint8Array(buf),
                    gzipped: true,
                    mimeType: 'application/gzip'
                };
            } catch (_err) {
                // fallback a JSON sin comprimir
            }
        }
        return {
            bytes: rawBytes,
            gzipped: false,
            mimeType: 'application/json;charset=utf-8;'
        };
    };

    /**
     * Acepta tanto archivos .json.gz (detectados por magic bytes 0x1f 0x8b) como .json planos.
     * @param {ArrayBuffer | Uint8Array} input
     * @returns {Promise<ReportRecord>}
     */
    const decompressReportBytes = async (input) => {
        const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
        if (!bytes.length) {
            throw new Error('El archivo está vacío.');
        }
        if (bytes.byteLength > MAX_FILE_BYTES) {
            throw new Error('El archivo excede el tamaño máximo permitido (10 MB).');
        }
        let text;
        if (isGzipBytes(bytes)) {
            if (typeof DecompressionStream !== 'function' || typeof Response !== 'function' || typeof Blob === 'function' === false) {
                throw new Error('Este navegador no soporta descomprimir archivos gzip (.gz). Exporta o carga el archivo en formato .json.');
            }
            try {
                const stream = new Blob([/** @type {BlobPart} */ (bytes)]).stream().pipeThrough(new DecompressionStream('gzip'));
                text = await new Response(stream).text();
            } catch (_err) {
                throw new Error('No se pudo descomprimir el archivo .gz. Puede estar dañado o incompleto.');
            }
        } else {
            text = new TextDecoder('utf-8').decode(bytes);
        }
        return parseReportJson(text);
    };

    /**
     * Abre la base de datos IndexedDB de reportes.
     * @param {IDBFactory} idb
     * @returns {Promise<IDBDatabase>}
     */
    const openDatabase = (idb) => new Promise((resolve, reject) => {
        let settled = false;
        /** @param {any} err */
        const fail = (err) => {
            if (settled) return;
            settled = true;
            reject(err instanceof Error ? err : new Error(String(err || 'No se pudo abrir IndexedDB')));
        };
        let req;
        try {
            req = idb.open(DB_NAME, DB_VERSION);
        } catch (err) {
            fail(err);
            return;
        }
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
                store.createIndex('updatedAt', 'updatedAt', { unique: false });
            }
        };
        req.onsuccess = () => {
            if (settled) return;
            settled = true;
            const db = req.result;
            db.onversionchange = () => { try { db.close(); } catch (_) { /* noop */ } };
            resolve(db);
        };
        req.onerror = () => fail(req.error || new Error('Error abriendo IndexedDB.'));
        req.onblocked = () => fail(new Error('IndexedDB bloqueado por otra pestaña de SplitX.'));
    });

    /**
     * Envuelve un IDBDatabase como adaptador async simple.
     * @param {IDBFactory} idb
     */
    const createIndexedDBAdapter = (idb) => {
        /** @type {Promise<IDBDatabase> | null} */
        let dbPromise = null;
        const getDb = () => {
            if (!dbPromise) {
                dbPromise = openDatabase(idb).catch((err) => {
                    dbPromise = null;
                    throw err;
                });
            }
            return dbPromise;
        };

        /**
         * @template T
         * @param {IDBTransactionMode} mode
         * @param {(store: IDBObjectStore, resolve: (v: T) => void, reject: (e: any) => void) => void} fn
         * @returns {Promise<T>}
         */
        const run = async (mode, fn) => {
            const db = await getDb();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, mode);
                const store = tx.objectStore(STORE_NAME);
                tx.onerror = () => reject(tx.error || new Error('Error en transacción de IndexedDB.'));
                tx.onabort = () => reject(tx.error || new Error('Transacción cancelada en IndexedDB.'));
                fn(store, resolve, reject);
            });
        };

        return {
            getAll: () => /** @type {Promise<ReportRecord[]>} */ (run('readonly', (store, resolve, reject) => {
                const req = store.getAll();
                req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
                req.onerror = () => reject(req.error);
            })),
            /** @param {string} id */
            get: (id) => run('readonly', (store, resolve, reject) => {
                const req = store.get(id);
                req.onsuccess = () => resolve(req.result || null);
                req.onerror = () => reject(req.error);
            }),
            /** @param {ReportRecord} record */
            put: (record) => run('readwrite', (store, resolve, reject) => {
                const req = store.put(record);
                req.onsuccess = () => resolve(record);
                req.onerror = () => reject(req.error);
            }),
            /** @param {string} id */
            delete: (id) => run('readwrite', (store, resolve, reject) => {
                const req = store.delete(id);
                req.onsuccess = () => resolve(true);
                req.onerror = () => reject(req.error);
            }),
            clear: () => run('readwrite', (store, resolve, reject) => {
                const req = store.clear();
                req.onsuccess = () => resolve(true);
                req.onerror = () => reject(req.error);
            })
        };
    };

    /**
     * Crea una instancia de repositorio de reportes sobre IndexedDB (o un adaptador inyectable en tests).
     * @param {{
     *   indexedDBRef?: IDBFactory | null,
     *   adapter?: { getAll: () => Promise<ReportRecord[]>, get: (id: string) => Promise<ReportRecord|null>, put: (r: ReportRecord) => Promise<ReportRecord>, delete: (id: string) => Promise<boolean>, clear: () => Promise<boolean> } | null,
     *   maxReports?: number
     * }} [options]
     */
    const createReportsDB = (options = {}) => {
        const maxReports = typeof options.maxReports === 'number' && options.maxReports > 0
            ? Math.floor(options.maxReports)
            : MAX_REPORTS;
        const idb = options.indexedDBRef !== undefined
            ? options.indexedDBRef
            : (typeof indexedDB !== 'undefined' ? indexedDB : null);
        const adapter = options.adapter || (idb ? createIndexedDBAdapter(idb) : null);

        const isAvailable = () => !!adapter;

        const requireAdapter = () => {
            if (!adapter) {
                throw new Error('IndexedDB no está disponible en este navegador o está bloqueado.');
            }
            return adapter;
        };

        /** @returns {Promise<ReportSummary[]>} */
        const listReports = async () => {
            const db = requireAdapter();
            const rows = await db.getAll();
            return rows
                .filter((r) => isObj(r) && typeof r.id === 'string')
                .map(toSummary)
                .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
        };

        /** @param {string} id @returns {Promise<ReportRecord | null>} */
        const getReport = async (id) => {
            const db = requireAdapter();
            const rec = await db.get(String(id || ''));
            return rec && isObj(rec) ? rec : null;
        };

        /** @param {ReportRecord} record @returns {Promise<ReportSummary>} */
        const saveReport = async (record) => {
            const db = requireAdapter();
            const existing = await db.get(record.id);
            if (!existing) {
                const all = await db.getAll();
                if (all.length >= maxReports) {
                    throw new Error(`Límite de ${maxReports} reportes guardados alcanzado. Elimina alguno antes de guardar otro.`);
                }
            }
            await db.put(clone(record));
            return toSummary(record);
        };

        /**
         * @param {string} id
         * @param {{ name?: string, operationName?: string, note?: string, status?: string }} patch
         * @param {Date} [now]
         * @returns {Promise<ReportSummary>}
         */
        const updateReportMeta = async (id, patch, now = new Date()) => {
            const db = requireAdapter();
            const current = await db.get(String(id || ''));
            if (!current) {
                throw new Error('Ese reporte ya no existe en este navegador.');
            }
            const nextName = patch.name !== undefined ? sanitizeReportName(patch.name) : current.name;
            if (!nextName) {
                throw new Error('El nombre del reporte no puede estar vacío.');
            }
            const nextOp = patch.operationName !== undefined ? sanitizeOperationName(patch.operationName) : (current.operationName || '');
            const nextNote = patch.note !== undefined ? sanitizeNote(patch.note) : sanitizeNote(current.note || '');
            const nextStatus = patch.status !== undefined ? normalizeStatus(patch.status) : normalizeStatus(current.status);
            /** @type {ReportRecord} */
            const updated = {
                ...current,
                name: nextName,
                operationName: nextOp,
                note: nextNote,
                status: nextStatus,
                updatedAt: now.toISOString(),
                payload: {
                    ...(current.payload || {}),
                    operationName: nextOp,
                    note: nextNote,
                    status: nextStatus
                }
            };
            await db.put(updated);
            return toSummary(updated);
        };

        /** @param {string} id */
        const deleteReport = async (id) => {
            const db = requireAdapter();
            return db.delete(String(id || ''));
        };

        const clearReports = async () => {
            if (!adapter) return false;
            return adapter.clear();
        };

        return {
            isAvailable,
            listReports,
            getReport,
            saveReport,
            updateReportMeta,
            deleteReport,
            clearReports
        };
    };

    return {
        DB_NAME,
        DB_VERSION,
        STORE_NAME,
        REPORT_FORMAT,
        SCHEMA_VERSION,
        MAX_REPORTS,
        MAX_NAME_LENGTH,
        MAX_OPERATION_LENGTH,
        MAX_NOTE_LENGTH,
        STATUSES,
        STATUS_KEYS,
        sanitizeOperationName,
        sanitizeReportName,
        sanitizeNote,
        normalizeStatus,
        getStatusMeta,
        toDateTag,
        formatCompactAmount,
        slugifyFilePart,
        inferStatus,
        summarizeEmployees,
        buildReportName,
        buildFileName,
        createReport,
        toSummary,
        restoreReportPayload,
        serializeReport,
        parseReportJson,
        isGzipBytes,
        compressReportBytes,
        decompressReportBytes,
        createReportsDB
    };
});
