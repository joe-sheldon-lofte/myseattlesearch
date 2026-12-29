// File: scripts/a11y/audit.mjs
// Monthly accessibility audit: axe-core (WCAG 2.0/2.1/2.2 A + AA) plus a keyboard focus check.
// Reads scripts/a11y/urls.json. Writes a11y-report/report.json and a11y-report/summary.md.
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const config = JSON.parse(readFileSync('scripts/a11y/urls.json', 'utf8'));
const baseUrl = (process.env.A11Y_BASE_URL || config.base_url).replace(/\/$/, '');
const TAB_LIMIT = 40;

mkdirSync('a11y-report', { recursive: true });

async function keyboardPass(page) {
  const findings = [];
  const seen = new Set();
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  for (let i = 0; i < TAB_LIMIT; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const cs = getComputedStyle(el);
      const hasOutline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
      const hasShadow = cs.boxShadow && cs.boxShadow !== 'none';
      const r = el.getBoundingClientRect();
      const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '').trim().slice(0, 60);
      return {
        tag: el.tagName.toLowerCase(),
        id: el.id || '',
        cls: (el.className && el.className.toString().slice(0, 60)) || '',
        name,
        visibleFocus: hasOutline || hasShadow,
        offscreen: r.width === 0 || r.height === 0,
      };
    });
    if (!info) break;
    const key = `${info.tag}#${info.id}.${info.cls}|${info.name}`;
    if (seen.has(key)) break; // focus cycled back
    seen.add(key);
    if (!info.visibleFocus) findings.push({ type: 'no-visible-focus-style', ...info });
    if (!info.name && ['a', 'button'].includes(info.tag)) findings.push({ type: 'focusable-without-name', ...info });
  }
  return { tabbed: seen.size, findings };
}

const browser = await chromium.launch();
const results = [];

for (const path of config.paths) {
  const url = baseUrl + path;
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const entry = { url, path };
  try {
    const resp = await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 });
    entry.status = resp ? resp.status() : null;
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    entry.violations = axe.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      helpUrl: v.helpUrl,
      nodes: v.nodes.length,
      samples: v.nodes.slice(0, 3).map((n) => ({ target: n.target.join(' '), html: n.html.slice(0, 160) })),
    }));
    entry.keyboard = await keyboardPass(page);
  } catch (err) {
    entry.error = String(err && err.message ? err.message : err);
  }
  results.push(entry);
  await context.close();
}
await browser.close();

writeFileSync('a11y-report/report.json', JSON.stringify({ generated: new Date().toISOString(), baseUrl, results }, null, 2));

const order = { critical: 0, serious: 1, moderate: 2, minor: 3 };
let md = `# Accessibility audit\n\nBase: ${baseUrl}\nGenerated: ${new Date().toISOString()}\n\n`;
md += '| Page | Status | Critical | Serious | Moderate | Minor | Keyboard issues |\n|---|---|---|---|---|---|---|\n';
for (const r of results) {
  const c = { critical: 0, serious: 0, moderate: 0, minor: 0 };
  (r.violations || []).forEach((v) => { c[v.impact] = (c[v.impact] || 0) + 1; });
  md += `| ${r.path} | ${r.error ? 'ERROR' : r.status} | ${c.critical} | ${c.serious} | ${c.moderate} | ${c.minor} | ${r.keyboard ? r.keyboard.findings.length : '-'} |\n`;
}
md += '\n## Details\n';
for (const r of results) {
  md += `\n### ${r.path}\n`;
  if (r.error) { md += `Error: ${r.error}\n`; continue; }
  const vs = [...r.violations].sort((a, b) => (order[a.impact] ?? 9) - (order[b.impact] ?? 9));
  if (!vs.length) md += 'No axe violations.\n';
  vs.forEach((v) => {
    md += `- **${v.impact}** ${v.id}: ${v.help} (${v.nodes} elements) ${v.helpUrl}\n`;
    v.samples.forEach((s) => { md += `  - \`${s.target}\`\n`; });
  });
  if (r.keyboard && r.keyboard.findings.length) {
    md += `Keyboard (tabbed ${r.keyboard.tabbed} stops):\n`;
    r.keyboard.findings.forEach((f) => { md += `  - ${f.type}: <${f.tag}> ${f.name || f.cls}\n`; });
  }
}
writeFileSync('a11y-report/summary.md', md);
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, md, { flag: 'a' });
console.log(md.split('\n').slice(0, 20).join('\n'));
