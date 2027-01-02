// 실제로 눌러 보는 검사. 숫자가 맞는지는 다른 검사가 보고, 여기서는 화면이 멈추거나 값이 이어지지 않는 것을 잡는다.
//  1) 계산기 입력칸마다 빈칸·0·아주 큰 값을 넣어 스크립트 오류와 NaN·∞ 표시, 숨겼는데 보이는 항목이 없는지
//  2) 홈 → 단지 찾기 → 상세 창 → 리포트 → 종합계산기로 조건과 가격이 이어지는지
//  3) 복사가 막힌 브라우저에서도 결과를 알리는지, 엑셀·일정 파일이 만들어지는지
// 로컬 서버 밖으로는 요청을 보내지 않는다. 단지 자료(site/assets/cx)를 먼저 만들어야 한다.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const site = resolve('site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = resolve(site, '.' + (pathname.endsWith('/') ? pathname + 'index.html' : pathname));
  if (!file.startsWith(site + sep)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream');
    res.end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}/`;

const problems = [];
let browser;

async function open(width, init) {
  const context = await browser.newContext({ viewport: { width, height: 850 }, acceptDownloads: true });
  context.setDefaultTimeout(15000);
  await context.route('**/*', (route) => (/^(data|blob):/.test(route.request().url()) || route.request().url().startsWith(origin) ? route.continue() : route.abort()));
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  return page;
}

async function inputs(name) {
  const page = await open(360);
  await page.goto(origin + 'calculators/' + name);
  await page.waitForTimeout(600);
  const r = await page.evaluate(async () => {
    const bad = [], root = document.querySelector('main');
    let at = '첫 화면', n = 0;
    addEventListener('error', (e) => bad.push(`${at}: 오류 ${e.message}`));
    const look = () => {
      // 접힌 항목 안의 값도 본다. 스크립트와 글 본문은 숫자 자리가 아니다.
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const t = walk.currentNode;
        if (/NaN|Infinity|undefined|∞/.test(t.data) && !t.parentElement.closest('script,style,noscript')) { bad.push(`${at}: "${t.parentElement.textContent.trim().slice(0, 60)}"`); return; }
      }
    };
    // 숨겼는데 그대로 보이면 지난 값이 결과에 섞여 보인다.
    const ghosts = () => document.querySelectorAll('[hidden]').forEach((e) => { if (getComputedStyle(e).display !== 'none') bad.push(`숨긴 항목이 보임: "${(e.id || e.className)} ${e.textContent.trim().slice(0, 40)}"`); });
    const put = (el, v) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    look(); ghosts();
    const list = [...root.querySelectorAll('input')].filter((e) => /^(text|number|tel|search)$/.test(e.type) && !e.readOnly && !e.disabled);
    for (const el of list) {
      const old = el.value;
      for (const v of ['', '0', '99999999999']) {
        at = `${el.id || el.name} = ${v || '빈칸'}`; n++;
        put(el, v);
        await new Promise((go) => setTimeout(go, 15));
        look();
      }
      put(el, old);
    }
    ghosts();
    return { bad: [...new Set(bad)], n };
  });
  r.bad.slice(0, 8).forEach((x) => problems.push(`${name} · ${x}`));
  page.errors.filter((e) => !r.bad.some((x) => x.includes(e))).forEach((e) => problems.push(`${name} · 오류 ${e}`));
  await page.context().close();
  return r.n;
}

const q = encodeURIComponent;
const price = (page) => page.locator('[name="price"]').first().inputValue().then((v) => Number(v.replace(/\D/g, '')));
const size = async (page, button) => {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator(button).click()]);
  return (await stat(await file.path())).size;
};
const flows = {
  async '홈에서 리포트를 거쳐 종합계산기까지'(width) {
    const page = await open(width);
    await page.goto(origin);
    await page.locator('#homeFinder [name=sido]').selectOption('서울');
    await page.waitForFunction(() => !document.querySelector('#homeFinder [name=gu]').disabled);
    await page.locator('#homeFinder [name=gu]').selectOption('서울 송파구');
    await page.locator('#hfGo').click();
    await page.waitForSelector('.ft tr[data-id]');
    assert.equal(await page.locator('#f-gu').inputValue(), '서울 송파구', '홈에서 고른 지역이 찾기로 이어져야 합니다');
    await page.locator('.ft tr[data-id] td').first().click();
    await page.locator('#aptModal.open a[href*="complex.html"]').first().click();
    await page.waitForSelector('.cx-facts');
    const link = page.locator('a[href*="total-cost-dashboard"]').first();
    const want = Number(new URL(await link.getAttribute('href'), page.url()).searchParams.get('price'));
    await link.click();
    await page.waitForFunction((v) => Number(document.querySelector('[name="price"]')?.value.replace(/\D/g, '')) === v, want);
    assert.ok(want > 0 && await price(page) === want, '리포트의 기준가가 종합계산기로 이어져야 합니다');
    return page;
  },
  async '보유 현금 조건'(width) {
    const page = await open(width);
    await page.goto(origin + 'calculators/search.html?sido=' + q('서울'));
    await page.waitForSelector('.ft tr[data-id]');
    const count = async () => Number((await page.locator('#finderCount').innerText()).replace(/\D/g, ''));
    const all = await count();
    if (!await page.locator('#f-cash').isVisible()) await page.locator('[data-fund]').first().click();
    await page.locator('#f-cash').fill('32500');
    await page.locator('#f-income').fill('8150');
    await page.keyboard.press('Tab');
    await page.waitForFunction((n) => { const c = Number(document.querySelector('#finderCount').innerText.replace(/\D/g, '')); return c > 0 && c < n; }, all);
    assert.doesNotMatch(page.url(), /32500|8150|cash|income/, '현금과 소득이 주소에 실리면 안 됩니다');
    return page;
  },
  async '복사가 막힌 브라우저'(width) {
    const page = await open(width, () => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('blocked')) } });
      document.execCommand = () => false;
    });
    await page.goto(origin + 'checklists/lease-contract.html');
    await page.locator('[data-cl-action=copy]').click();
    await page.waitForFunction(() => /못했습니다/.test(document.querySelector('[data-cl-action=copy]').textContent));
    await page.goto(origin + 'checklists/dday-scheduler.html');
    await page.locator('[data-dday-link]').click();
    await page.waitForFunction(() => /못했습니다/.test(document.querySelector('[data-dday-link]').textContent));
    return page;
  },
  async '파일 저장'(width) {
    const page = await open(width);
    await page.goto(origin + 'checklists/dday-scheduler.html');
    await page.locator('[data-dday-add]').click();
    assert.ok(await size(page, '[data-dday-excel]') > 3000, '일정 엑셀이 비어 있습니다');
    assert.ok(await size(page, '[data-dday-export]') > 300, '달력 파일이 비어 있습니다');
    if (width > 1023) {
      await page.goto(origin + 'calculators/search.html?sido=' + q('서울') + '&gu=' + q('서울 송파구'));
      await page.waitForSelector('.ft tr[data-id]');
      assert.ok(await size(page, '#finderExcel') > 20000, '단지 목록 엑셀이 비어 있습니다');
    }
    return page;
  },
};

try {
  browser = await chromium.launch({ headless: true });
  const jobs = [], done = { pages: 0, tries: 0, flows: 0 };
  for (const name of (await readdir(resolve(site, 'calculators'))).filter((f) => f.endsWith('.html'))) {
    const html = await readFile(resolve(site, 'calculators', name), 'utf8');
    if (/http-equiv=["']?refresh/i.test(html)) continue;
    jobs.push(async () => { const n = await inputs(name); done.tries += n; done.pages++; });
  }
  for (const width of [360, 1366]) for (const [name, run] of Object.entries(flows)) {
    jobs.push(async () => {
      try {
        const page = await run(width);
        page.errors.forEach((e) => problems.push(`${name} ${width}px · 오류 ${e}`));
        await page.context().close(); done.flows++;
      } catch (e) { problems.push(`${name} ${width}px · ${e.message.split('\n')[0]}`); }
    });
  }
  await Promise.all([0, 1, 2].map(async () => { for (let job; (job = jobs.shift());) await job(); }));
  if (problems.length) { console.error(problems.map((p) => '✗ ' + p).join('\n')); process.exitCode = 1; }
  else console.log(`✓ 계산기 ${done.pages}개 화면에서 입력 ${done.tries}회, 흐름 ${done.flows}건 이상 없음`);
} finally {
  await browser?.close();
  server.close();
}
