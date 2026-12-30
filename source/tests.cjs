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
    const menu = page.getByRole('listbox').first();
    const shots = async name => {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(__dirname, 'qa-' + name + '.png'), animations: 'disabled' });
    };
    const type = str => page.keyboard.insertText(str);
    const key = k => page.keyboard.press(k);
    const withinPanel = async locator => {
      const rect = await locator.boundingBox();
      assert(rect && rect.width > 0 && rect.height > 0, 'missing visible panel element');
      assert(rect.x >= -1 && rect.x + rect.width <= page.viewportSize().width + 1, 'horizontal overflow ' + JSON.stringify(rect));
      assert(rect.y >= -1 && rect.y + rect.height <= page.viewportSize().height + 1, 'vertical overflow ' + JSON.stringify(rect));
    };
    const waitTitle = value => page.waitForFunction(text =>
      document.querySelector('textarea[aria-label="笔记标题"]')?.value === text, value);
    const waitOrder = (a, b) => page.waitForFunction(([a, b]) => {
      const root = document.querySelector('.tiptap[contenteditable="true"]');
      const blocks = Array.from(root.children).map(e => e.textContent).filter(Boolean);
      return blocks.length === 2 && blocks[0] === a && blocks[1] === b;
    }, [a, b]);

    await page.goto(entry);
    await editor.waitFor();
    await title.waitFor();
    assert.equal(await title.inputValue(), '');
    await title.fill('周三的拍摄计划');
    await editor.click({ position: { x: 12, y: 8 } });
    await type('等太阳升过树梢，再开始录制。');
    await key('Enter');
    await key('/');
    await menu.waitFor();
    await type('待办');
    await menu.getByText(/待办/).first().waitFor();
    await withinPanel(menu);
    await shots('slash');
    await key('Enter');
    await menu.waitFor({ state: 'hidden' });
    const check = editor.locator('input[type=checkbox]').first();
    await check.waitFor({ state: 'attached' });
    await type('检查收音设备');
    await editor.getByText('检查收音设备', { exact: true }).first().waitFor();
    const label = check.locator('xpath=ancestor::label[1]');
    if (await label.isVisible()) await label.click();
    else await check.check();
    await page.waitForFunction(() => document.querySelector('.tiptap input[type=checkbox]')?.checked);
    assert(!/待办|\//.test(await editor.innerText()), 'slash search text leaked into task');
    await shots('task');
    await page.waitForFunction(() => Object.entries(localStorage).some(([k, v]) =>
      k.startsWith('test.orca.storage.note.') && v.includes('检查收音设备') && v.includes('"checked":true')));
    assert.deepEqual(await page.evaluate(() => window.testExports), []);
    await page.reload();
    await editor.waitFor();
    await waitTitle('周三的拍摄计划');
    await check.waitFor({ state: 'attached' });
    assert.equal(await check.isChecked(), true, 'checkbox state after reload');
    assert.match(await editor.innerText(), /等太阳升过树梢，再开始录制。/);
    assert.match(await editor.innerText(), /检查收音设备/);
    console.log('PASS Chinese text, slash filtering, tasks, save and reload');

    await button('新建笔记').click();
    await waitTitle('');
    await title.fill('脚本结构');
    await editor.click({ position: { x: 12, y: 8 } });
    const first = '从一个疑问开始';
    const second = '用现场画面回答';
    await type(first);
    await key('Enter');
    await type(second);
    await waitOrder(first, second);
    const paragraphs = editor.locator(':scope > p').filter({ hasText: /从一个疑问开始|用现场画面回答/ });
    await paragraphs.first().hover();
    const handle = button('块操作');
    await page.waitForFunction(() => {
      const block = document.querySelector('.tiptap > p')?.getBoundingClientRect();
      const grip = document.querySelector('[aria-label="块操作"]')?.getBoundingClientRect();
      return block && grip && grip.y + grip.height / 2 >= block.y && grip.y + grip.height / 2 <= block.bottom;
    });
    await handle.hover();
    await withinPanel(handle);
    const start = await handle.boundingBox();
    const end = await paragraphs.nth(1).boundingBox();
    await shots('handle');
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    const x = end.x + Math.min(80, end.width * 0.6);
    const y = end.y + end.height * 0.85;
    await page.mouse.move(x, y - 2, { steps: 14 });
    await page.mouse.move(x, y, { steps: 2 });
    await page.mouse.up();
    await waitOrder(second, first);
    await shots('dragged');
    await key(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await waitOrder(first, second);
    console.log('PASS new note, drag to reorder and undo');

    await paragraphs.first().dblclick({ position: { x: 7, y: 10 } });
    await page.waitForFunction(() => !!window.getSelection().toString());
    const selected = await page.evaluate(() => window.getSelection().toString());
    await button('加粗').waitFor();
    await withinPanel(button('加粗'));
    await shots('format');
    await button('加粗').click();
    await editor.locator('strong,b').filter({ hasText: selected }).first().waitFor();
    await paragraphs.nth(1).click();

    for (const [width, height] of [[390, 720], [300, 525]]) {
      await page.setViewportSize({ width, height });
      await paragraphs.first().hover();
      await withinPanel(button('添加块'));
      await button('添加块').click();
      await menu.waitFor();
      await withinPanel(menu);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await shots('insert-' + width);
      await key('Escape');
      await menu.waitFor({ state: 'hidden' });
      await waitOrder(first, second);
    }
    assert.deepEqual(await page.evaluate(() => window.testExports), []);
    assert.deepEqual(issues, []);
    console.log('PASS bold, block insertion menu, Escape, narrow layout and offline checks');
  } catch (e) {
    if (issues.length) console.error(issues);
    if (page && !page.isClosed()) await page.screenshot({path: path.join(__dirname, 'qa-failure.png')}).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
