import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { Script } from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const pages = ['index.html', 'fanduel.html', 'availability.html'];

for (const page of pages) {
  test(page + ': mobile viewport and valid inline classic JavaScript', () => {
    const html = read(page);
    assert.match(html, /<meta\b[^>]*name=["']viewport["']/i);
    assert.match(html, /<title>[^<]+<\/title>/i);
    for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (/\bsrc\s*=|\btype\s*=\s*["'](?:module|application\/[^"']+|importmap)["']/i.test(match[1])) continue;
      new Script(match[2], { filename: page });
    }
  });
}
test('install manifest has local icons and standalone display', () => {
  const manifest = JSON.parse(read('lordzprize.webmanifest'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  for (const size of ['192x192', '512x512']) {
    const icon = manifest.icons.find(i => i.sizes === size && i.purpose === 'any');
    assert.ok(icon, 'Missing icon ' + size);
    assert.ok(icon.src.startsWith('/'));
    assert.ok(existsSync(new URL('..' + icon.src, import.meta.url)));
  }
});
test('availability warns against assuming missing players are healthy', () => {
  assert.match(read('availability.html'), /missing from a feed is not confirmation/i);
});
