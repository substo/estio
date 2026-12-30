// Run from the repository root with node scripts/test-substo-conversation-dialog.cjs.
const assert = require('node:assert/strict');
const { build } = require('esbuild');
const { chromium } = require('playwright');

async function run() {
    const bundle = await build({
        stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
            import { createRoot } from 'react-dom/client';
            import { useState } from 'react';
            import { SubstoConversationDialog } from './app/(main)/admin/conversations/_components/substo-conversation-dialog';
            function Fixture() {
                const [open, setOpen] = useState(false);
                return <><button onClick={() => setOpen(true)}>Start</button>
                    {open && <SubstoConversationDialog scope="my" locationId="tenant"
                        onClose={() => setOpen(false)}
                        onSelect={(row, view) => window.selected = [row.id, view]} />}</>;
            }
            createRoot(document.getElementById('root')).render(<Fixture />);
        ` },
        bundle: true, write: false, jsx: 'automatic',
        plugins: [{ name: 'synthetic-actions', setup(builder) {
            builder.onResolve({ filter: /^\.\.\/(\.\.\/contacts\/)?actions$/ }, args =>
                args.importer.endsWith('substo-conversation-dialog.tsx') ? { path: args.path, namespace: 'stub' } : undefined);
            builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: `
                export async function searchContactsAction(q, scope, location) {
                    if (scope !== 'my' || location !== 'tenant') throw Error();
                    if (q === 'slow') await new Promise(resolve => window.finishSearch = resolve);
                    if (q === 'fail' && !window.failed) { window.failed = true; throw Error(); }
                    return q === 'none' ? [] : [{id: q, name: q, email: 'test@example.org'}];
                }
                export async function openOrStartConversationForContact(id, inbox) {
                    if (inbox.scope !== 'my' || inbox.locationId !== 'tenant') throw Error();
                    if (id === 'trash') return { success: false, error: 'Conversation is in Trash' };
                    if (id === 'wait') await new Promise(resolve => window.finishOpen = resolve);
                    return { success: true, conversationId: id + '-thread', archived: id === 'archive' };
                }
                export async function fetchConversations(view, id, options) {
                    return { conversations: [{ id: 'other' }, { id, contactId: id.split('-')[0],
                        locationId: id === 'wrong-thread' ? 'elsewhere' : 'tenant' }] };
                }
            ` }));
        }}],
    });
    const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 375, height: 640 } });
        page.setDefaultTimeout(3000);
        page.on('pageerror', console.error);
        await page.setContent('<div id="root"></div>');
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        const start = page.getByText('Start', { exact: true });
        const input = page.getByRole('textbox');
        const choose = async name => {
            await input.fill(name);
            await page.getByRole('button', { name: new RegExp('^' + name) }).click();
        };
        await start.focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.activeElement.tagName === 'INPUT');
        await input.fill('slow');
        await page.waitForFunction(() => !!window.finishSearch);
        await input.fill('none');
        await page.getByText(/No matching/).waitFor();
        await page.evaluate(() => window.finishSearch());
        assert.equal(await page.getByText('slow').count(), 0);
        await input.fill('fail');
        await page.getByText('Retry search').click();
        await page.getByText('fail', { exact: true }).waitFor();
        await choose('trash');
        await page.getByText(/Restore this/).waitFor();
        await choose('wrong');
        await page.getByText(/unavailable/).waitFor();
        await choose('wait');
        await page.waitForFunction(() => !!window.finishOpen);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.activeElement.textContent === 'Start');
        await start.click();
        await page.evaluate(() => window.finishOpen());
        assert.equal(await page.evaluate(() => window.selected), undefined);
        await input.fill('archive');
        await page.getByText('archive', { exact: true }).waitFor();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Enter');
        await input.waitFor({ state: 'hidden' });
        assert.deepEqual(await page.evaluate(() => window.selected), ['archive-thread', 'archived']);
        await start.click();
        await choose('new');
        await input.waitFor({ state: 'hidden' });
        assert.deepEqual(await page.evaluate(() => window.selected), ['new-thread', 'active']);
    } finally {
        await browser.close();
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
