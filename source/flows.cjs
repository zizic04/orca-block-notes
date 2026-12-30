// Offline acceptance test. Build first, then run with Playwright and a local Chrome.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const entry = pathToFileURL(path.join(__dirname, 'dist/panel/index.html')).href;

// Model the host JSON store inside an isolated browser context. No real notes are opened.
function installHost() {
  const prefix = 'test.orca.storage.';
  const listeners = new Set();
  const changed = key => setTimeout(() => {
    for (const listener of listeners) listener({ key });
  }, 0);
  window.testExports = [];
  window.orca = {
    theme: { colorScheme: 'light' },
    storage: {
      async get(key) { return JSON.parse(localStorage.getItem(prefix + key)); },
      async set(key, value) {
        const json = JSON.stringify(value);
        if (localStorage.getItem(prefix + key) === json) return;
        localStorage.setItem(prefix + key, json);
        changed(key);
      },
      async keys() {
        return Object.keys(localStorage).filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length));
      },
      async delete(key) {
        localStorage.removeItem(prefix + key);
        changed(key);
      },
      onDidChange(fn) {
        listeners.add(fn);
        return { dispose() { listeners.delete(fn); } };
      },
    },
    files: {
      async saveAs(opts) {
        window.testExports.push(opts.suggestedName);
        return { status: 'saved' };
      },
    },
  };
}

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const issues = [];
  let page;
  try {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 720 }, offline: true, acceptDownloads: false,
      colorScheme: 'light', locale: 'zh-CN', reducedMotion: 'reduce', serviceWorkers: 'block',
    });
    await ctx.route(/^https?:/, route => {
      issues.push('unexpected network request ' + new URL(route.request().url()).origin);
      return route.abort();
    });
    await ctx.addInitScript(installHost);
    page = await ctx.newPage();
    page.setDefaultTimeout(5500);
    page.on('pageerror', error => issues.push(error.message));
    page.on('websocket', () => issues.push('unexpected socket'));
    page.on('download', () => issues.push('unexpected download'));
    page.on('popup', () => issues.push('unexpected window'));
    const button = name => page.getByRole('button', { name, exact: true }).first();
    const title = page.locator('textarea[aria-label="笔记标题"]');
    const editor = page.locator('.tiptap[contenteditable="true"]').first();
    const rows = page.locator('#rows');
    const search = page.locator('input#query');
    const waitTitle = expected => page.waitForFunction(value =>
      document.querySelector('textarea[aria-label="笔记标题"]')?.value === value, expected);
    const shot = async name => {
      await page.evaluate(() => document.fonts.ready);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        name + ': horizontal overflow');
      await page.screenshot({ path: path.join(__dirname, 'flow-' + name + '.png'), animations: 'disabled' });
    };
    const parentName = '选题', parentBody = '拍摄安排';
    const childName = '外拍', task = '预约场地';
    const taskButton = rows.locator('button').filter({ hasText: task }).first();
    const aggregateCheck = rows.locator('input[type="checkbox"]');
    const inNoteCheck = editor.locator('input[type="checkbox"]').first();

    // Wait for the persisted revision, not just the visual checkbox. No timing assumptions.
    async function waitStored(checked) {
      await page.waitForFunction(({ parentName, childName, parentBody, task, checked }) => {
        const notes = Object.entries(localStorage)
          .filter(([k]) => k.startsWith('test.orca.storage.note.'))
          .map(([, value]) => JSON.parse(value));
        const parent = notes.find(n => n.title === parentName);
        const child = notes.find(n => n.title === childName);
        function hasTask(node) {
          if (node.type === 'taskItem' && node.attrs?.checked === checked &&
              JSON.stringify(node.content || []).includes(task)) return true;
          return !!node.content?.some(hasTask);
        }
        return parent && child && parent.id !== child.id &&
          JSON.stringify(parent.doc).includes(parentBody) && hasTask(child.doc);
      }, { parentName, childName, parentBody, task, checked });
    }

    async function checkChild() {
      await waitTitle(childName);
      await editor.waitFor();
      await inNoteCheck.waitFor({ state: 'attached' });
      assert.equal(await inNoteCheck.isChecked(), true, 'editor must reflect completion on the tasks tab');
      assert.match(await editor.innerText(), /预约场地/);
      assert.doesNotMatch(await editor.innerText(), /拍摄安排/);
    }

    await page.goto(entry);
    await editor.waitFor();
    await waitTitle('');
    await title.fill(parentName);
    await editor.click({ position: { x: 12, y: 8 } });
    await page.keyboard.insertText(parentBody);
    await button('更多操作').click();
    const newChild = page.getByRole('option', { name: '新建子页面', exact: true });
    await newChild.waitFor();
    await shot('menu');
    await newChild.click();
    await waitTitle('');
    await title.fill(childName);
    await page.locator('#quick').getByRole('button', { name: '待办', exact: true }).click();
    await inNoteCheck.waitFor({ state: 'attached' });
    await page.keyboard.insertText(task);
    await waitStored(false);
    await shot('child');
    console.log('PASS created parent, child and unchecked task');

    await button('任务').click();
    await taskButton.waitFor();
    assert.equal(await aggregateCheck.count(), 1);
    assert.equal(await aggregateCheck.isChecked(), false);
    await shot('tasks');
    await aggregateCheck.click();
    await waitStored(true);
    await page.waitForFunction(() => document.querySelector('#rows input[type="checkbox"]')?.checked);
    await shot('done');
    await taskButton.click();
    await checkChild();
    await shot('source');
    console.log('PASS task completion from overview and jump to original block');

    await button('全部笔记').click();
    await search.waitFor();
    const parentRow = rows.getByText(parentName, { exact: true }).first();
    const childRow = rows.getByText(childName, { exact: true }).first();
    await parentRow.waitFor();
    await childRow.waitFor();
    await shot('pages');
    await search.fill('外拍');
    await childRow.waitFor();
    await parentRow.waitFor({ state: 'hidden' });
    await shot('search');
    await search.fill(parentBody);
    await parentRow.waitFor();
    await childRow.waitFor({ state: 'hidden' });
    await search.fill('');
    await childRow.waitFor();
    await parentRow.click();
    await waitTitle(parentName);
    await editor.waitFor();
    assert.match(await editor.innerText(), /拍摄安排/);
    assert.equal(await editor.locator('input[type="checkbox"]').count(), 0);
    await shot('parent');
    assert.deepEqual(await page.evaluate(() => window.testExports), []);
    console.log('PASS page list, title and body search, distinct parent and child content');

    await page.reload();
    await editor.waitFor();
    await waitStored(true);
    await button('任务').click();
    await taskButton.waitFor();
    assert.equal(await aggregateCheck.isChecked(), true);
    await taskButton.click();
    await checkChild();
    await shot('reopened');
    assert.deepEqual(await page.evaluate(() => window.testExports), []);
    assert.deepEqual(issues, []);
    console.log('PASS reload preserved both pages and the completed task, no network or exports');
  } catch (e) {
    if (issues.length) console.error(issues);
    if (page && !page.isClosed()) await page.screenshot({path: path.join(__dirname, 'flow-failure.png')}).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
