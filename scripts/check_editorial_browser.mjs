// Run against the built site. No network requests except our local HTTP server.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, readdir, mkdir } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const site = resolve('site');
const output = resolve(process.env.EDITORIAL_SCREENSHOTS || 'artifacts/editorial');
await mkdir(output, { recursive: true });
const server = createServer(async (req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = resolve(site, '.' + (pathname.endsWith('/') ? pathname + 'index.html' : pathname));
  if (!file.startsWith(site + sep)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.setHeader('Content-Type', ({ '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json' })[extname(file)] || 'application/octet-stream');
    res.end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/');
  const latestReportHref = await page.locator('.editorial-home-grid .editorial-weekly-brief').getAttribute('href');
  const latestReportPath = new URL(latestReportHref, page.url()).pathname;
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const [name, path] of [
      ['home', '/'],
      ['hub', '/posts/index.html'],
      ['report', latestReportPath]
    ]) {
      await page.goto(origin + path);
      await page.screenshot({ path: `${output}/${name}-${width}.png`, fullPage: true });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: horizontal overflow at ${width}`);
      if (name === 'home') {
        assert.equal(await page.locator('.editorial-home-grid .editorial-story').count(), 1, 'Home shows one latest post');
        assert.equal(await page.locator('.editorial-home-grid .editorial-weekly-brief').count(), 1, 'Home shows one weekly brief');
        assert.equal(await page.locator('.editorial-masthead').count(), 0, 'Home magazine masthead stays removed');
        const topics = page.locator('#categories .cat-tile');
        assert.equal(await topics.count(), 8);
        const rows = await topics.evaluateAll(links => new Set(links.map(link => link.offsetTop)).size);
        assert.equal(rows, width < 768 ? 2 : 1, 'Topic links stay in a compact grid');
        const search = await page.locator('#homeQ').boundingBox();
        const categories = await page.locator('#categories').boundingBox();
        const calculator = await page.locator('#homeCalc').boundingBox();
        assert(search.y < categories.y && categories.y < calculator.y, 'Search and topics precede the calculator');
        const directory = page.locator('#calculators');
        assert(await directory.locator('.hc-cols').isHidden());
        await directory.locator('summary').click();
        assert.equal(await directory.locator('a:visible').count(), 18);
        assert(await directory.evaluate(el => el.scrollWidth <= el.clientWidth), 'Calculator links fit the viewport');
        await directory.locator('summary').click();
        const magazineHref = await page.locator('.cat-tile').nth(0).getAttribute('href');
        assert.equal(new URL(magazineHref, page.url()).pathname, '/posts/index.html');
        if (width === 360) {
          const magazine = await page.locator('.cat-tile').nth(0).boundingBox();
          const sale = await page.locator('.cat-tile').nth(1).boundingBox();
          assert.equal(magazine.y, sale.y, 'Magazine must sit immediately left of sale on mobile');
        }
      }
      if (name === 'report') {
        assert(await page.locator('.article-header h1').isVisible());
        assert.equal(await page.locator('.market-kpi').count(), 4);
        const bars = await page.locator('.trend-bar').evaluateAll(items => items.map(item => ({
          value: Number.parseFloat(item.querySelector('b')?.textContent),
          height: item.querySelector('i')?.getBoundingClientRect().height,
          intended: Number.parseFloat(item.querySelector('i')?.style.getPropertyValue('--h')),
          label: item.querySelector('em')?.textContent
        })));
        assert(bars.length > 0, 'Weekly report renders chart bars');
        for (const bar of bars) {
          assert(Number.isFinite(bar.value) && bar.value > 0 && bar.label, 'Chart has numeric values and date labels');
          assert(Math.abs(bar.height - bar.intended) < 1, `Chart bar must not shrink or clip at ${width}`);
          assert(Math.abs(bar.height / bar.value - bars[0].height / bars[0].value) < 1, 'Bar heights remain proportional to values');
        }
      }
    }
    for (const path of ['/calculators/index.html', '/market.html', '/guides.html', '/checklists/index.html', '/find.html', '/interior/index.html']) {
      await page.goto(origin + path);
      assert(await page.locator('main h1').isVisible(), path);
      const overflow = await page.locator('main, .site-header .nav, .source-grid').evaluateAll(elements =>
        elements.some(el => el.scrollWidth > el.clientWidth + 1));
      assert(!overflow, `${path}: content or navigation clipped at ${width}`);
    }
  }
  await page.goto(origin + '/posts/index.html');
  const total = await page.locator('#postGrid .card').count();
  assert(total > 0);
  await page.getByRole('button', { name: '주간 시장 리포트', exact: true }).click();
  assert.equal(await page.locator('#postGrid .card:visible').count(), await page.locator('#postGrid .card[data-series="market"]').count());
  assert(await page.locator('#postGrid .card[data-series="market"]').count() >= 2, 'Weekly archive preserves past reports');
  assert.equal(
    new URL(await page.locator('#postGrid .card[data-series="market"]').first().getAttribute('href'), page.url()).pathname,
    latestReportPath,
    'Latest weekly report stays first in the archive'
  );
  assert(new URL(page.url()).searchParams.get('series') === 'market');
  await page.getByRole('button', { name: '실용 포스트', exact: true }).click();
  await page.locator('.post-chip[data-cat="매매"]').click();
  await page.getByRole('searchbox', { name: '글 검색', exact: true }).fill('1층');
  assert.equal(await page.locator('#postGrid .card:visible').count(), 1);
  await page.reload();
  assert.equal(await page.locator('#postGrid .card:visible').count(), 1, 'URL filters must survive reload');
  await page.getByRole('searchbox', { name: '글 검색', exact: true }).fill('존재하지않는키워드xyz');
  assert(await page.locator('#postEmpty').isVisible());
  await page.goto(origin + '/posts/index.html?cat=' + encodeURIComponent('전세·월세'));
  assert(await page.locator('#postGrid .card:visible').count() > 0, 'Legacy category deep links');
  assert.equal(await page.locator('.post-chip[data-cat="전세·월세"]').getAttribute('aria-pressed'), 'true');
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(origin);
  await page.getByRole('button', { name: '메뉴 열기', exact: true }).click();
  assert.equal(await page.locator('[data-nav-toggle]').getAttribute('aria-expanded'), 'true');
  await page.locator('[data-nav-toggle]').click();
  assert.equal(await page.locator('[data-nav-toggle]').getAttribute('aria-expanded'), 'false');
  await page.locator('.cat-tile-editorial').click();
  assert(page.url().endsWith('/posts/index.html'));
  // 홈 단지 찾기: 첫 화면에서 한 번에 들어가고, 계산기에 저장한 현금이 조건으로 걸리지 않으며, 고른 조건은 그대로 넘어간다.
  await page.goto(origin + '/');
  const direct = await page.locator('.home-paths .hp-main').boundingBox();
  assert(direct.y + direct.height < 800, 'Finder entry sits in the first mobile screen');
  await page.locator('#hqPane0 [name="cash"]').fill('25000');
  await page.locator('.home-paths .hp-main').click();
  await page.waitForURL(/calculators\/search\.html$/);
  await page.waitForFunction(() => /^전체 단지/.test(document.getElementById('finderCount').textContent.trim()));
  assert.equal(await page.locator('#f-cash').inputValue(), '', 'Direct entry applies no cash filter');
  await page.goto(origin + '/');
  await page.locator('#homeFinder [value="jeonse"]').check();
  await page.locator('#homeFinder [name="sido"]').selectOption('경기');
  await page.locator('#homeFinder [name="budget"]').selectOption('3');
  await page.waitForFunction(() => /\d곳 보기$/.test(document.getElementById('hfGo').textContent));
  const expected = (await page.locator('#hfGo').textContent()).replace(/\D/g, '');
  await page.locator('#hfGo').click();
  await page.waitForURL(/search\.html\?/);
  await page.waitForFunction(() => /\d곳$/.test(document.getElementById('finderCount').textContent.trim()));
  assert.equal((await page.locator('#finderCount .em').textContent()).replace(/\D/g, ''), expected, 'Home count matches the finder');
  await page.evaluate(() => sessionStorage.clear());
  // 홈 첫 화면 계산기: 네 탭이 모두 값을 내고, 넘어간 종합 계산기가 같은 소득으로 같은 대출 한도를 낸다.
  await page.goto(origin + '/');
  for (let i = 0; i < 4; i += 1) {
    await page.locator('#hqTab' + i).click();
    const text = await page.locator(`#hqPane${i} .home-reach-out`).innerText();
    assert(/\d/.test(text) && !/NaN|undefined|Infinity/.test(text), `Home calculator tab ${i}: ${text}`);
  }
  await page.locator('[data-quick="1"]').click();
  assert(await page.locator('#hqPane1').isVisible());
  const original = await page.locator('.cp-summary strong').innerText();
  await page.locator('.cp-sample').click();
  assert.equal(await page.locator('.cp-compare b').count(), 2);
  assert.equal(await page.locator('.cp-compare b').first().innerText(), '부족 없음');
  assert.equal(await page.locator('.cp-short').count(), 0);
  await page.locator('#planInputs [name=when]').selectOption('later');
  assert.equal(await page.locator('.cp-short strong').innerText(), original);
  await page.locator('.cp-sample').click();
  assert.equal(await page.locator('.cp-compare').count(), 0);
  await page.locator('[data-quick="0"]').click();
  const budget = page.locator('.budget-plan[data-region="regulated"]');
  const price = Number(await budget.getAttribute('data-price'));
  await budget.click();
  assert.equal(await page.locator('#hqPane1 [name=region]').inputValue(), 'regulated');
  assert.equal(await page.locator('#hqPane1 [name=price]').inputValue(), (price / 1e4).toLocaleString('ko-KR'));
  await page.locator('#hqPane1 [name=price]').fill('');
  assert(await page.locator('#planOutput').isHidden(), 'Invalid price must hide the previous plan');
  await page.reload();
  await page.locator('#hqTab2').click();
  const rate = page.locator('#hqPane2 [name=rate]');
  await rate.fill('3.75');
  assert(await page.locator('#hqPane2 .hq-example').isHidden());
  await rate.fill('-1');
  assert(await page.locator('#hqPane2 .home-reach-go').isHidden(), 'Invalid rate must hide stale link');
  await rate.fill('0');
  assert(await page.locator('#hqPane2 .home-reach-go').isVisible(), 'Explicit zero interest is valid');
  await page.locator('#hqTab1').click();
  assert(await page.locator('#hqPane1 .hq-example').isVisible(), 'Editing another tab must preserve example status');
  await page.locator('#hqPane1 [name=price]').fill('95000');
  await page.locator('#hqPane1 [name=income]').fill('7000');
  const handedLoan = new URL(await page.locator('#hqPane1 .home-reach-go').getAttribute('href'), origin).searchParams.get('loan');
  await page.locator('#hqPane1 .home-reach-go').click();
  await page.waitForURL(/total-cost-dashboard/);
  assert(!/income|70000000/i.test(page.url()), 'Income must not be put in the URL');
  await page.waitForFunction(() => document.querySelector('#td-income').value === '70,000,000');
  assert(!/한도를 [\d,]+원 (넘|초과)/.test(await page.locator('main').innerText()), `Handed loan ${handedLoan} must fit the dashboard limit`);
  // 단지 조각까지 빌드한 환경에서 실제 두 단지의 입금 시점과 면적 변경을 확인한다.
  if (existsSync(resolve(site, 'assets/cx/manifest.json'))) {
    await page.goto(origin + '/calculators/compare.html');
    await page.locator('#cxDemo').click();
    await page.locator('.cx-cmp').waitFor();
    await page.locator('#cxForm [name=cash]').fill('30000');
    const comparison = page.locator('.cx-cmp');
    assert.equal(await comparison.locator('thead td').count(), 2);
    assert.match(await comparison.innerText(), /입금 시점별 최대 부족액/);
    await page.locator('#cxTiming [name=proceeds]').fill('23456');
    await comparison.locator('[data-base]').first().click();
    assert.match(await comparison.innerText(), /2억 3,456만원/);
    assert(!page.url().includes('23456'));
    // 전세 찾기: 조건 하나만 바꿔도 목록이 바로 줄어야 한다.
    if (JSON.parse(await readFile(resolve(site, 'assets/cx/manifest.json'), 'utf8')).lease) {
      await page.goto(origin + '/calculators/search.html?deal=jeonse');
      await page.locator('.ft tr[data-id]').first().waitFor();
      const found = async () => Number((await page.locator('#finderCount').innerText()).replace(/\D/g, ''));
      let before = await found();
      for (const id of ['f-guard', 'f-caution']) {
        await page.evaluate(key => { const box = document.getElementById(key); box.value = '1'; box.dispatchEvent(new Event('change', { bubbles: true })); }, id);
        const after = await found();
        assert(after > 0 && after < before, `${id}: ${before} → ${after}`);
        before = after;
      }
    }
    await page.goto(origin + '/calculators/complex.html?c=' + encodeURIComponent('서울 송파구|헬리오시티') + '#closing');
    await page.locator('#planInputs .cp-sample').click();
    await page.locator('#planInputs [name=when]').selectOption('later');
    const area = page.locator('#cxArea');
    await area.selectOption({ index: (await area.evaluate(el => el.selectedIndex)) ? 0 : 1 });
    assert.equal(await page.locator('#planInputs [name=when]').inputValue(), 'later');
    assert.equal(await page.locator('#planInputs [name=proceeds]').inputValue(), '10,000');
  }
  // 실거래가 조회: 단지를 누르면 상세 창이 열려야 한다(2026-12-26~2027-01-02에 열리지 않았다).
  if (existsSync(resolve(site, 'assets/tx/manifest.json'))) {
    await page.goto(origin + '/calculators/transactions.html?q=' + encodeURIComponent('헬리오시티'));
    await page.locator('tr[data-apt]').first().click();
    await page.locator('#txModal.open #txModalCalc a').first().waitFor();
    assert.match(await page.locator('#txModalCalc a').first().getAttribute('href'), /loanRegion=\w+/);
  }
  // 글의 표는 휴대폰 폭에서 옆으로 밀지 않고 읽혀야 한다(자동 생성 글 포함).
  await page.setViewportSize({ width: 360, height: 800 });
  const posts = (await readdir(resolve(site, 'posts'))).filter(name => name.endsWith('.html') && name !== 'index.html');
  for (const name of posts) {
    await page.goto(`${origin}/posts/${name}`);
    const wide = await page.evaluate(async () => {
      await document.fonts.ready;
      document.querySelectorAll('main details').forEach(box => { box.open = true; });
      await new Promise(done => setTimeout(done, 60));
      return [...document.querySelectorAll('main .table-wrap')].filter(box => box.scrollWidth > box.clientWidth + 1).map(box => box.innerText.slice(0, 40));
    });
    assert.deepEqual(wide, [], `${name}: table wider than a phone`);
  }
  const nojs = await browser.newContext({ javaScriptEnabled: false });
  await nojs.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
  const staticPage = await nojs.newPage();
  await staticPage.goto(origin + '/posts/index.html');
  assert.equal(await staticPage.locator('#postGrid .card:visible').count(), total);
  assert.deepEqual(errors, []);
  console.log('Browser checks passed: 4 widths, magazine left of sale, weekly report charts, filters, deep links, mobile menu, closing plan, deal popup, phone tables, no-JS archive.');
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
