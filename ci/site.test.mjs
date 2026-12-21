// Static-site checks: every local link/asset resolves, basic SEO tags exist, page weight stays in budget.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PAGE_BUDGET_BYTES = 20000; // all files the site ships, ~30% headroom

function walk(dir, out = []) {
  for (const f of readdirSync(dir)) {
    if (f.startsWith('.') || f === 'node_modules' || f === 'ci') continue;
    const p = join(dir, f);
    statSync(p).isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
}
const files = walk(ROOT);
const htmlFiles = files.filter((f) => f.endsWith('.html'));

test('site has HTML pages', () => assert.ok(htmlFiles.length >= 1));

for (const file of htmlFiles) {
  const rel = file.slice(ROOT.length + 1);
  const html = readFileSync(file, 'utf8');

  test(rel + ': has title, viewport, lang and a single h1', () => {
    assert.match(html, /<html[^>]*\blang=/i);
    assert.match(html, /<title>[^<]+<\/title>/i);
    assert.match(html, /<meta[^>]+name="viewport"/i);
    assert.equal((html.match(/<h1[\s>]/gi) || []).length, 1, 'exactly one h1');
  });

  test(rel + ': every local href/src resolves to a file', () => {
    const refs = [...html.matchAll(/\b(?:href|src)="([^"]+)"/gi)].map((m) => m[1])
      .filter((u) => !/^(https?:|mailto:|tel:|data:|#|\/\/)/i.test(u));
    for (const u of refs) {
      const clean = decodeURIComponent(u.split('#')[0].split('?')[0]);
      if (!clean) continue;
      const target = clean.startsWith('/') ? join(ROOT, clean) : join(dirname(file), clean);
      const ok = existsSync(target) && (!statSync(target).isDirectory() || existsSync(join(target, 'index.html')));
      assert.ok(ok, rel + ' references missing ' + u);
    }
  });

  test(rel + ': in-page #anchors point at real ids', () => {
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    for (const m of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.has(m[1]), rel + ' has dead anchor #' + m[1]);
  });
}

test('performance: total shipped site size stays within budget', () => {
  const total = files.reduce((n, f) => n + statSync(f).size, 0);
  assert.ok(total < PAGE_BUDGET_BYTES, 'site ' + total + ' B >= budget ' + PAGE_BUDGET_BYTES + ' B');
});
