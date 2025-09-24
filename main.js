
import { Actor, Dataset, log } from 'apify';
import { chromium } from 'playwright';

const START_URL = 'https://www.bioladen.de/bio-haendler-suche';
const CATEGORY_TABS = [
  { key: 'bioladen', label: 'Bioläden' },
  { key: 'markt', label: 'Marktstände' },
  { key: 'liefer', label: 'Lieferservice' },
];
function sleep(ms){ return new Promise(res => setTimeout(res, ms)); }
const norm = (s) => (s || '').toString().normalize('NFKC').replace(/\s+/g,' ').trim();
const cleanPhone = (s) => norm(s).replace(/[^\d+()/\-\s]/g,'');
const slug = (s) => norm(s).toLowerCase()
  .replace(/[ä]/g,'ae').replace(/[ö]/g,'oe').replace(/[ü]/g,'ue').replace(/[ß]/g,'ss')
  .replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
const ZIP_RE = /\b(\d{5})\b/;
function parseModalHtml(html) {
  const out = { name:null, strasse:null, plz:null, ort:null, telefon:null, email:null, webseite:null };
  const nameMatch = html.match(/<h[23][^>]*>(.*?)<\/h[23]>/i);
  out.name = nameMatch ? norm(nameMatch[1].replace(/<[^>]+>/g,'')) : null;
  const emailMatch = html.match(/mailto:([^"'\s>]+)/i);
  out.email = emailMatch ? norm(emailMatch[1]) : null;
  const webMatch = html.match(/https?:\/\/[^\s"'<)]+/i);
  out.webseite = webMatch ? norm(webMatch[0]) : null;
  const telMatch = html.match(/Telefon:\s*([^<]+)/i) || html.match(/>0\s?\d[\d\s\/()-]{5,}</i);
  if (telMatch) {
    const t = norm(telMatch[1] || telMatch[0].replace(/[<>]/g,''));
    out.telefon = cleanPhone(t);
  }
  const addrBlockMatch = html.match(/(\d{5})\s*([A-ZÄÖÜ][^<]{2,})/i);
  if (addrBlockMatch) {
    out.plz = addrBlockMatch[1];
    out.ort = norm(addrBlockMatch[2]);
    const before = html.slice(Math.max(0, html.lastIndexOf('\n', addrBlockMatch.index) - 200), addrBlockMatch.index || 0);
    const lastLine = before.replace(/<[^>]+>/g,'\n').split('\n').map(norm).filter(Boolean).pop();
    if (lastLine && !ZIP_RE.test(lastLine) && !/Telefon|E-?Mail|Homepage/i.test(lastLine)) out.strasse = lastLine;
  }
  return out;
}
async function acceptCookies(page) {
  try {
    const btn = await page.locator('button:has-text("Akzeptieren"), button:has-text("Zustimmen"), .consent button').first();
    if (await btn.count()) { await btn.click({ timeout: 3000 }).catch(()=>{}); await sleep(300); log.info('Cookie-Banner akzeptiert.'); }
  } catch {}
}
async function ensureRadius50(page) {
  const url = new URL(page.url());
  if (url.searchParams.get('tx_biohandel_plg[distance]') !== '50') {
    url.searchParams.set('tx_biohandel_plg[distance]','50');
    await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle').catch(()=>{});
  }
  try {
    await page.evaluate(() => {
      const sel = document.querySelector('select[name*="distance"]');
      if (sel) {
        const opt = Array.from(sel.options).find(o => /50/.test(o.value) || /50/.test(o.textContent));
        if (opt) { sel.value = opt.value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      }
    });
  } catch {}
}
async function setZipAndSubmit(page, zip) {
  await page.goto(`${START_URL}?tx_biohandel_plg%5Bsearchplz%5D=${zip}&tx_biohandel_plg%5Bdistance%5D=50`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle').catch(()=>{});
  await acceptCookies(page);
  await ensureRadius50(page);
  try {
    await page.fill('input[name*="searchplz"]', zip, { timeout: 3000 });
    const btn = page.locator('button:has-text("BIO-HÄNDLER FINDEN")').first();
    if (await btn.count()) { await btn.click().catch(()=>{}); await page.waitForLoadState('networkidle').catch(()=>{}); }
  } catch {}
}
async function switchToCategory(page, label) {
  const tab = page.locator(`role=button[name*="${label}"]`).first();
  if (await tab.count()) { await tab.click({ timeout: 3000 }).catch(()=>{}); await page.waitForLoadState('networkidle').catch(()=>{}); await sleep(300); return true; }
  const el = page.locator(`text="${label}"`).first();
  if (await el.count()) { await el.click({ timeout: 3000 }).catch(()=>{}); await page.waitForLoadState('networkidle').catch(()=>{}); await sleep(300); return true; }
  return false;
}
async function collectFromCurrentList(page, zip, category, seen, dataset) {
  const buttons = await page.locator('a:has-text("DETAILS"), button:has-text("DETAILS")');
  const count = await buttons.count();
  log.info(`DETAILS in ${category}: ${count}`);
  for (let i=0; i<count; i++) {
    const btn = buttons.nth(i);
    await btn.scrollIntoViewIfNeeded().catch(()=>{});
    await btn.click({ timeout: 8000 }).catch(()=>{});
    await page.waitForSelector('.featherlight-content, .modal, [class*="modal"]', { timeout: 8000 }).catch(()=>{});
    const html = await page.innerHTML('.featherlight-content, .modal, [class*="modal"]', { timeout: 8000 }).catch(()=>'');
    if (html) {
      const parsed = parseModalHtml(html);
      parsed.kategorie = category; parsed.quelle_plz = zip;
      const key = [slug(parsed.name||''), slug(parsed.strasse||''), parsed.plz||'', parsed.email||'', parsed.webseite||''].join('|');
      if (!seen.has(key)) {
        seen.add(key);
        await dataset.pushData({
          email: parsed.email || null,
          kategorie: parsed.kategorie || null,
          name: parsed.name || null,
          ort: parsed.ort || null,
          plz: parsed.plz || null,
          quelle_plz: parsed.quelle_plz || null,
          strasse: parsed.strasse || null,
          telefon: parsed.telefon || null,
          webseite: parsed.webseite || null
        });
      }
    }
    await page.keyboard.press('Escape').catch(()=>{});
    const closeBtn = page.locator('button:has-text("Schliessen"), .featherlight-close');
    if (await closeBtn.count()) await closeBtn.click().catch(()=>{});
    await sleep(120);
  }
}
Actor.main(async () => {
  const input = await Actor.getInput() || {};
  let zips = Array.isArray(input.zips) && input.zips.length ? input.zips.map(String) : null;
  if (!zips) {
    const all = await Actor.getValue('plz_full.json').catch(()=>null);
    if (all && Array.isArray(all)) zips = all; else zips = ["20095","80331","50667","60311","70173"];
  }
  log.info(`PLZ in Lauf: ${zips.length}`);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const dataset = await Actor.openDataset();
  const seen = new Set();
  for (let idx=0; idx<zips.length; idx++) {
    const zip = zips[idx];
    log.info(`=== ${idx+1}/${zips.length} | PLZ ${zip} ===`);
    await setZipAndSubmit(page, zip);
    for (const tab of CATEGORY_TABS) {
      await switchToCategory(page, tab.label);
      await collectFromCurrentList(page, zip, tab.label, seen, dataset);
    }
  }
  await browser.close();
  log.info('Fertig.');
});
