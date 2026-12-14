import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { editorDocument } from '../src/editorDocument';
// Tests the local editing document only. A desktop browser does not simulate a native keyboard.
describe.skipIf(!process.env.MOBILE_EDITOR_BROWSER)('local editor in a real browser engine', () => {
  let browser: Browser; let page: Page;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: process.env.MOBILE_EDITOR_BROWSER === 'chromium' ? undefined : process.env.MOBILE_EDITOR_BROWSER, headless: true }); page = await browser.newPage({ viewport: { width: 320, height: 568 } }); }, 30000);
  afterAll(async () => { if (browser) await browser.close(); });
  async function load(html: string, scale = 1, title?: string) {
    await page.addInitScript(() => { (window as unknown as { ReactNativeWebView: unknown }).ReactNativeWebView = { postMessage: () => {} }; });
    await page.goto('about:blank');
    await page.evaluate(() => { (window as unknown as { ReactNativeWebView: unknown }).ReactNativeWebView = { postMessage: (message: string) => { (window as unknown as { lastMessage: string }).lastMessage = message; } }; });
    await page.setContent(editorDocument(html, scale, title));
  }
  it('finds Turkish text across inline formatting and replaces it without changing paragraph IDs', async () => {
    const paragraph = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    await load(`<p data-paragraph-id="${paragraph}">Işık <strong>ye</strong>ni bir söz.</p><p>ışık.</p>`, 1, 'Bölüm');
    const invoke = (query: string, operation: string, replacement = '') => page.evaluate(([q, op, value]) => {
      const bridge = window as unknown as { editorFind: (q: string, op: string, value: string) => void; lastMessage: string };
      bridge.editorFind(q!, op!, value!);
      return JSON.parse(bridge.lastMessage).find;
    }, [query, operation, replacement]);
    expect(await invoke('ışık', 'find')).toMatchObject({ count: 2, index: 1 });
    expect(await invoke('ışık', 'next')).toMatchObject({ count: 2, index: 2 });
    expect(await invoke('yeni', 'replace', '<yeni>')).toMatchObject({ count: 1, replaced: 1 });
    expect(await page.locator('#editor').innerText()).toContain('<yeni>');
    expect(await page.locator('#editor yeni').count()).toBe(0);
    expect(await invoke('ışık', 'replaceAll', 'Aydınlık')).toMatchObject({ count: 0, replaced: 2 });
    expect(await page.locator('#editor p').count()).toBe(2);
    expect(await page.locator('#editor p').first().getAttribute('data-paragraph-id')).toBe(paragraph);
    await load('<p>ada ada ada</p>', 1, 'Bölüm');
    expect(await invoke('ada', 'replaceAll', 'Akdeniz')).toMatchObject({ count: 0, replaced: 3 });
    expect(await page.locator('#editor').innerText()).toBe('Akdeniz Akdeniz Akdeniz');
  });
  it('keeps Turkish characters and the established formatting whitelist', async () => {
    await load('<h2>Çağrı’nın öyküsü</h2><p style="text-align:justify">İstanbul <strong>ışıkları</strong> <em>yağmur</em> <u>üç</u>.</p><ol><li>Şehir</li></ol><blockquote>Öykü</blockquote>');
    expect(await page.locator('#editor h2').innerText()).toBe('Çağrı’nın öyküsü'); expect(await page.locator('#editor strong').innerText()).toBe('ışıkları');
    expect(await page.locator('#editor p').evaluate(e => getComputedStyle(e).textAlign)).toBe('justify'); expect(await page.locator('#editor li').innerText()).toBe('Şehir');
    await page.locator('#editor').press('Control+End'); await page.keyboard.insertText(' Son cümle.');
    expect(await page.locator('#editor').innerText()).toContain('Son cümle.'); expect(await page.locator('#editor strong').count()).toBe(1);
    const message = await page.evaluate(() => (window as unknown as { lastMessage: string }).lastMessage); expect(JSON.parse(message).organic).toBe(true);
  });
  it('toggles quote formatting without losing the words, caret or paragraph identity', async () => {
    const id = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    await load(`<p data-paragraph-id="${id}">Bir <strong>söz</strong> daha.</p>`, 1, 'Bölüm');
    const editor = page.locator('#editor');
    await editor.evaluate(node => {
      (node as HTMLElement).focus();
      const text = node.querySelector('strong')!.firstChild!;
      getSelection()!.setBaseAndExtent(text, 1, text, 1);
    });
    const toggle = () => page.evaluate(() => (window as unknown as { command: (name: string) => void }).command('toggleQuote'));
    await toggle();
    expect(await editor.locator('blockquote').getAttribute('data-paragraph-id')).toBe(id);
    await toggle();
    expect(await editor.locator('blockquote').count()).toBe(0);
    expect(await editor.locator('p').getAttribute('data-paragraph-id')).toBe(id);
    expect(await editor.locator('strong').innerText()).toBe('söz');
    await page.keyboard.insertText('X');
    expect(await editor.innerText()).toBe('Bir sXöz daha.');
  });
  it('reports active formats and restores a normal paragraph when the heading tool is pressed again', async () => {
    const id = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    await load(`<p data-paragraph-id="${id}">Bir cümle.</p>`, 1, 'Bölüm');
    const editor = page.locator('#editor');
    await editor.evaluate(node => {
      type Bridge = { ReactNativeWebView: { postMessage: (message: string) => void }; formats?: Record<string, boolean> };
      const web = window as unknown as Bridge;
      web.ReactNativeWebView.postMessage = (message: string) => {
        const value = JSON.parse(message);
        if (value.formatting) web.formats = value.formatting;
      };
      (node as HTMLElement).focus();
      const text = node.querySelector('p')!.firstChild!;
      getSelection()!.setBaseAndExtent(text, 0, text, 3);
    });
    const apply = (name: string) => page.evaluate(command => {
      const web = window as unknown as { command: (name: string) => void; formats?: Record<string, boolean> };
      web.command(command);
      return web.formats;
    }, name);
    expect(await apply('bold')).toMatchObject({ bold: true });
    expect(await apply('bold')).toMatchObject({ bold: false });
    expect(await apply('italic')).toMatchObject({ italic: true });
    expect(await apply('removeFormat')).toMatchObject({ italic: false });
    expect(await apply('toggleHeading')).toMatchObject({ heading: true });
    expect(await editor.locator('h2').getAttribute('data-paragraph-id')).toBe(id);
    expect(await apply('toggleHeading')).toMatchObject({ heading: false });
    expect(await editor.locator('p').getAttribute('data-paragraph-id')).toBe(id);
    expect(await editor.innerText()).toBe('Bir cümle.');
  });
  it('applies toolbar formatting and safely removes executable pasted/loaded content', async () => {
    await load('<p onclick="window.hacked=true">Güvenli</p><script>window.hacked=true</script><img src="https://invalid.test/a" onerror="window.hacked=true">');
    expect(await page.locator('#editor script, #editor img, #editor [onclick]').count()).toBe(0);
    expect(await page.evaluate(() => (window as unknown as { hacked?: boolean }).hacked)).toBeUndefined();
    expect(await page.locator('#editor').getAttribute('contenteditable')).toBe('false');
    await load('<p>Güvenli</p>');
    await page.locator('#editor').click(); await page.locator('#editor').press('Control+A');
    await page.evaluate(() => (window as unknown as { command: (name: string) => void }).command('bold'));
    expect(await page.locator('#editor b, #editor strong').count()).toBeGreaterThan(0);
  });
  it('toggles typing formats independently at a live caret', async () => {
    await load('<p>Başlangıç</p>', 1, 'Bölüm');
    const results = await page.evaluate(() => {
      const editor = document.getElementById('editor')!;
      editor.focus();
      getSelection()!.collapse(editor.querySelector('p')!.firstChild!, 'Başlangıç'.length);
      const command = (window as unknown as { command: (name: string) => void }).command;
      return ['bold', 'italic', 'bold', 'underline', 'italic', 'underline'].map(name => {
        command(name);
        return ['bold', 'italic', 'underline'].filter(format => document.queryCommandState(format));
      });
    });
    expect(results).toEqual([['bold'], ['bold', 'italic'], ['italic'], ['italic', 'underline'], ['underline'], []]);
    await page.keyboard.insertText(' normal');
    expect(await page.locator('#editor p').innerHTML()).toBe('Başlangıç normal');
  });
  it('formats the current selection even before its selectionchange event is delivered', async () => {
    await load('<p>Eski seçim. Yeni seçim.</p>');
    await page.evaluate(async () => {
      const editor = document.getElementById('editor')!; editor.focus();
      const text = editor.querySelector('p')!.firstChild!;
      const selection = window.getSelection()!;
      const previous = document.createRange(); previous.setStart(text, 0); previous.setEnd(text, 4);
      await new Promise<void>(resolve => {
        document.addEventListener('selectionchange', () => resolve(), { once: true });
        selection.removeAllRanges(); selection.addRange(previous);
      });
      // The selection and command deliberately share a task: the DOM selection
      // is newer than the asynchronously delivered selectionchange notification.
      const current = document.createRange(); current.setStart(text, 12); current.setEnd(text, 16);
      selection.removeAllRanges(); selection.addRange(current);
      (window as unknown as { command: (name: string) => void }).command('bold');
    });
    expect(await page.locator('#editor b, #editor strong').allTextContents()).toEqual(['Yeni']);
    expect(await page.locator('#editor').innerText()).toBe('Eski seçim. Yeni seçim.');
  });
  it('formats new typing at the current caret instead of a previously selected word', async () => {
    await load('<p>Eski</p>');
    await page.evaluate(async () => {
      const editor = document.getElementById('editor')!; editor.focus();
      const text = editor.querySelector('p')!.firstChild!;
      const selection = window.getSelection()!;
      const previous = document.createRange(); previous.selectNodeContents(text);
      await new Promise<void>(resolve => {
        document.addEventListener('selectionchange', () => resolve(), { once: true });
        selection.removeAllRanges(); selection.addRange(previous);
      });
      selection.collapse(text, text.textContent!.length);
      (window as unknown as { command: (name: string) => void }).command('italic');
      document.execCommand('insertText', false, ' yeni');
    });
    expect((await page.locator('#editor i, #editor em').allTextContents()).map(text => text.trim())).toEqual(['yeni']);
    expect(await page.locator('#editor').innerText()).toBe('Eski yeni');
  });
  it('keeps the editor selection when focus moves to a toolbar and applies consecutive commands', async () => {
    await load('<p>Bir öykü yaz.</p>');
    await page.evaluate(() => {
      const editor = document.getElementById('editor')!; editor.focus();
      const text = editor.querySelector('p')!.firstChild!;
      const range = document.createRange(); range.setStart(text, 4); range.setEnd(text, 8);
      const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
      const toolbar = document.createElement('button'); toolbar.id = 'toolbar'; toolbar.textContent = 'Araç çubuğu'; document.body.append(toolbar);
      toolbar.focus(); // Blur must preserve this new range synchronously, too.
      const outside = document.createRange(); outside.selectNodeContents(toolbar);
      selection.removeAllRanges(); selection.addRange(outside);
    });
    // Let outside selectionchange notifications arrive before the toolbar command.
    await page.locator('#toolbar').press('Tab');
    await page.evaluate(() => {
      const command = (window as unknown as { command: (name: string) => void }).command;
      command('bold');
      document.getElementById('toolbar')!.focus(); window.getSelection()!.removeAllRanges();
      command('italic');
    });
    expect(await page.locator('#editor b, #editor strong').allTextContents()).toEqual(['öykü']);
    expect(await page.locator('#editor i, #editor em').allTextContents()).toEqual(['öykü']);
    expect(await page.locator('#editor').innerText()).toBe('Bir öykü yaz.');
    expect(await page.locator('#toolbar b, #toolbar i').count()).toBe(0);
    const message = await page.evaluate(() => (window as unknown as { lastMessage: string }).lastMessage);
    expect(JSON.parse(message).content).toBe(await page.locator('#editor').innerHTML());
  });
  it('opens the draft preview at the writing paragraph and restores the exact caret', async () => {
    await load(Array.from({ length: 35 }, (_, index) => `<p>Paragraf ${index}. Cümle devam ediyor.</p>`).join(''), 1, 'Deneme');
    const result = await page.evaluate(async () => {
      const editor = document.getElementById('editor')!;
      const target = editor.children[16] as HTMLElement;
      const text = target.firstChild!;
      const toggle = (window as unknown as { editorPreview: (on: boolean, resume: boolean) => void }).editorPreview;
      editor.focus();
      getSelection()!.collapse(text, 8);
      target.scrollIntoView({ block: 'center' });
      toggle(true, true);
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const anchoredAt = target.getBoundingClientRect().top;
      const readOnly = !editor.isContentEditable;
      editor.children[24]!.scrollIntoView();
      toggle(false, true);
      const restored = document.activeElement === editor && getSelection()!.anchorNode === text && getSelection()!.anchorOffset === 8;
      return { anchoredAt, readOnly, restored };
    });
    expect(result.anchoredAt).toBeGreaterThanOrEqual(-1);
    expect(result.anchoredAt).toBeLessThan(2);
    expect(result.readOnly).toBe(true);
    expect(result.restored).toBe(true);
    await page.keyboard.insertText('X');
    expect(await page.locator('#editor > :nth-child(17)').innerText()).toBe('ParagrafX 16. Cümle devam ediyor.');
  });
  it('keeps paragraph identities for rewriting and formatting, and retires ambiguous split and merge identities', async () => {
    const first = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', second = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    await load(`<p data-paragraph-id="${first}">Bir metin</p><p data-paragraph-id="${second}">Son</p>`, 1, 'Bölüm');
    const editor = page.locator('#editor');
    const select = async (index: number, start: number, end = start) => {
      await editor.evaluate((el, [index, start, end]) => {
        (el as HTMLElement).focus();
        const text = el.children[index!]!.firstChild!;
        const selection = getSelection()!;
        selection.setBaseAndExtent(text, start!, text, end!);
      }, [index, start, end]);
    };
    const ids = () => editor.locator(':scope > *').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-paragraph-id')));
    await select(0, 0, 9);
    await page.keyboard.insertText('Yeni metin');
    expect(await ids()).toEqual([first, second]);
    await select(0, 4);
    await page.evaluate(() => (window as unknown as { command: (name: string, value: string) => void }).command('formatBlock', 'h2'));
    expect(await editor.locator('h2').getAttribute('data-paragraph-id')).toBe(first);
    await select(0, 4);
    await page.keyboard.press('Enter');
    const split = await ids();
    expect(split).toHaveLength(3);
    expect(split.slice(0, 2)).not.toContain(first);
    expect(split[2]).toBe(second);
    await select(1, 0);
    await page.keyboard.press('Backspace');
    const joined = await ids();
    expect(joined).toHaveLength(2);
    expect(split).not.toContain(joined[0]);
    expect(joined[1]).toBe(second);
  });
  it('keeps the next paragraph identity when deleting a full paragraph and its boundary', async () => {
    const first = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', second = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    await load(`<p data-paragraph-id="${first}">Bir</p><p data-paragraph-id="${second}">İki</p>`, 1, 'Bölüm');
    const editor = page.locator('#editor');
    await editor.evaluate(el => {
      (el as HTMLElement).focus();
      getSelection()!.setBaseAndExtent(el.children[0]!.firstChild!, 0, el.children[1]!.firstChild!, 0);
    });
    await page.keyboard.press('Backspace');
    expect(await editor.innerText()).toBe('İki');
    expect(await editor.locator('[data-paragraph-id]').getAttribute('data-paragraph-id')).toBe(second);
  });
  it('carries a whole cut paragraph to its new position in the same editor', async () => {
    const first = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', second = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    await load(`<p data-paragraph-id="${first}">Bir</p><p data-paragraph-id="${second}">İki</p>`, 1, 'Bölüm');
    const passages = await page.locator('#editor').evaluate(editor => {
      (editor as HTMLElement).focus();
      const selection = getSelection()!;
      const range = document.createRange();
      range.selectNodeContents(editor.children[0]!);
      selection.removeAllRanges();
      selection.addRange(range);
      const clipboardData = new DataTransfer();
      editor.dispatchEvent(new ClipboardEvent('cut', { clipboardData, bubbles: true, cancelable: true }));
      const target = Array.from(editor.children).find(node => node.textContent === 'İki')!;
      selection.collapse(target.firstChild, 3);
      editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      return Array.from(editor.children).filter(node => node.textContent?.trim())
        .map(node => [node.textContent, node.getAttribute('data-paragraph-id')]);
    });
    expect(passages).toEqual([['İki', second], ['Bir', first]]);
    await page.evaluate(() => (window as unknown as { command: (name: string) => void }).command('undo'));
    expect(await page.locator('#editor p').allTextContents()).toEqual(['Bir', 'İki']);
    await page.evaluate(() => (window as unknown as { command: (name: string) => void }).command('redo'));
    expect(await page.locator('#editor p').allTextContents()).toEqual(['İki', 'Bir']);
  });
  it('handles long text on a 320px screen with enlarged system typography without horizontal overflow', async () => {
    await load('<p>Türkçe: ğ ü ş ı ö ç İ. ' + 'Bir yazar kendi sesini arıyor. '.repeat(2000) + '</p><p>' + 'uzun'.repeat(300) + '</p>', 1.6);
    const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width); expect(dimensions.height).toBeGreaterThan(568);
    await page.locator('#editor').press('Control+End'); await page.keyboard.insertText(' Bitirdim.'); expect(await page.locator('#editor').innerText()).toContain('Bitirdim.');
  });
  it('keeps original HTML when editing just the title, including unsupported legacy content', async () => {
    const html = '<p style="text-align:justify">— Çağrı <em>konuştu.</em></p>';
    await load(html, 1, 'Başlık');
    await page.locator('#title').fill('Yeni başlık');
    const data = JSON.parse(await page.evaluate(() => (window as any).lastMessage));
    expect(data).toMatchObject({ title: 'Yeni başlık', content: html });
    await load('<table><tr><td>Korunacak metin</td></tr></table>', 1, 'Başlık');
    expect(await page.locator('#editor').getAttribute('contenteditable')).toBe('false');
    await page.locator('#title').fill('Yeni');
    expect(JSON.parse(await page.evaluate(() => (window as any).lastMessage)).content).toContain('<table>');
  });
  it('pastes formatted Turkish dialogue and lists, then undoes and redoes without pagination', async () => {
    await load('<p>Başlangıç.</p>');
    await page.locator('#editor').press('Control+End');
    await page.evaluate(() => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/html', '<p>— <em>İyi akşamlar,</em> dedi.</p><ul><li>Çağrı</li><li>Öykü</li></ul>');
      document.getElementById('editor')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    expect(await page.locator('#editor em').innerText()).toBe('İyi akşamlar,'); expect(await page.locator('#editor li').count()).toBe(2);
    const after = await page.locator('#editor').innerHTML();
    await page.evaluate(() => (window as any).command('undo'));
    expect(await page.locator('#editor li').count()).toBe(0);
    await page.evaluate(() => (window as any).command('redo'));
    expect(await page.locator('#editor').innerHTML()).toBe(after);
  });
  it('retains the current selection and scroll when theme colors change and resets undo on a new chapter', async () => {
    await load('<p>İlk bölüm.</p>'.repeat(300));
    await page.locator('#editor').press('Control+End'); await page.keyboard.insertText(' Yeni cümle.');
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const before = await page.evaluate(() => ({ text: document.getElementById('editor')!.innerHTML, offset: getSelection()!.anchorOffset, scroll: scrollY }));
    await page.evaluate(() => { document.body.style.backgroundColor = '#141d1a'; document.body.style.color = '#f0efe5'; });
    expect(await page.evaluate(() => ({ text: document.getElementById('editor')!.innerHTML, offset: getSelection()!.anchorOffset, scroll: scrollY }))).toEqual(before);
    await load('<p>İkinci bölüm.</p>'); await page.evaluate(() => (window as any).command('undo'));
    expect(await page.locator('#editor').innerText()).toBe('İkinci bölüm.');
  });
});
