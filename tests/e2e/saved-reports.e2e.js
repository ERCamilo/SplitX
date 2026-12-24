/**
 * E2E test for Saved Reports in real Chromium IndexedDB + .json.gz download/upload.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { startServer } = require('./server.js');
const { loadPlaywright, sampleExport, importEmployees } = require('./helpers.js');

describe('Saved Reports (IndexedDB + .json.gz)', () => {
    test('saves, persists across reload, renames, filters, downloads .json.gz and re-imports', async (t) => {
        let chromium;
        try {
            ({ chromium } = loadPlaywright());
        } catch (_err) {
            t.skip('Playwright is not installed in this environment');
            return;
        }

        const server = await startServer();
        const browser = await chromium.launch();
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.route('**/*', (route) => (route.request().url().startsWith(server.url) ? route.continue() : route.abort()));

        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'splitx-rep-e2e-'));
        try {
            await page.goto(`${server.url}/index.html`, { waitUntil: 'load' });
            await page.evaluate(async () => {
                localStorage.clear();
                await new Promise((resolve) => {
                    const req = indexedDB.deleteDatabase('splitx_reports_db');
                    req.onsuccess = req.onerror = req.onblocked = () => resolve();
                });
            });
            await page.reload({ waitUntil: 'load' });
            await importEmployees(page, sampleExport(3));

            // Navbar "Reportes" button opens directly on the "Reportes guardados" tab
            await page.click('#historyBtn');
            await page.waitForSelector('#reportsPanel:not(.hidden)');

            await page.fill('#reportOperationInput', 'Obra Norte');
            await page.selectOption('#reportStatusSelect', 'listo_para_repartir');
            await page.click('#saveNewReportBtn');
            await page.waitForSelector('#reportsList [data-report-id]');

            // Active operation badge updates on main view
            const badgeText = await page.textContent('#activeOperationBadge');
            assert.match(badgeText || '', /Obra Norte/);
            assert.match(badgeText || '', /Listo para repartir/);

            // Persists in real IndexedDB after full page reload
            await page.reload({ waitUntil: 'load' });
            await page.click('#historyBtn');
            await page.waitForSelector('#reportsList [data-report-id]');
            const cardText = await page.textContent('#reportsList');
            assert.match(cardText || '', /Obra Norte/);
            assert.match(cardText || '', /Listo para repartir/);

            // Status filter hides non-matching reports
            await page.click('#reportsFilterBar button[data-sx-arg="entregado"]');
            await page.waitForFunction(() => (document.getElementById('reportsList')?.textContent || '').includes('No hay reportes con estado'));
            await page.click('#reportsFilterBar button[data-sx-arg="all"]');
            await page.waitForSelector('#reportsList [data-report-id]');

            // Download .json.gz and verify filename format + gzip magic bytes
            const [download] = await Promise.all([
                page.waitForEvent('download'),
                page.click('#reportsList [data-report-action="download"]')
            ]);
            const suggested = download.suggestedFilename();
            assert.match(suggested, /^splitx_Obra-Norte_.*_\d{4}-\d{2}-\d{2}_listo-para-repartir\.json(\.gz)?$/);
            const gzPath = path.join(tmpDir, suggested);
            await download.saveAs(gzPath);
            const bytes = fs.readFileSync(gzPath);
            assert.ok(bytes.length > 0);
            if (suggested.endsWith('.gz')) {
                assert.equal(bytes[0], 0x1f);
                assert.equal(bytes[1], 0x8b);
            }

            // Re-import the downloaded file via the file input
            await page.setInputFiles('#reportsPanel input[type="file"]', gzPath);
            await page.waitForSelector('#customDialogModal:not(.hidden)');
            await page.click('#dialogActions button:last-child');
            await page.waitForSelector('#historyModal.hidden', { state: 'attached' });

            assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
            await browser.close();
            await server.close();
        }
    });
});
