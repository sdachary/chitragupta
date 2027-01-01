#!/usr/bin/env node
// Generates api/utils/csp-hashes.generated.go from the Next static export.
// Pins inline style attrs (style-src-attr) and inline scripts (script-src) so
// CSP needs no 'unsafe-inline'. Run after `next build`.
const { readFileSync, readdirSync, statSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');

const root = join(__dirname, '..');
const outDir = join(root, 'out');

function htmlFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? htmlFiles(path) : (path.endsWith('.html') ? [path] : []);
  });
}

const style = new Set();
const script = new Set();
for (const file of htmlFiles(outDir)) {
  const html = readFileSync(file, 'utf8');
  for (const m of html.matchAll(/\sstyle="([^"]*)"/g)) {
    style.add(createHash('sha256').update(m[1]).digest('base64'));
  }
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>(.*?)<\/script>/gs)) {
    const t = m[1].trim();
    if (t) script.add(createHash('sha256').update(t).digest('base64'));
  }
}

const goList = (set) => [...set].sort().map((h) => `\t"${h}",`).join('\n');
const out = `package utils

// Generated from out/*.html by scripts/csp-hashes.cjs — do not hand-edit.
// This file contains the CSP hashes for inline styles and scripts.

var InlineStyleHashes = []string{
${goList(style)}
}

var InlineScriptHashes = []string{
${goList(script)}
}
`;
writeFileSync(join(root, 'api/utils/csp-hashes.generated.go'), out);
console.log(`CSP hashes: ${style.size} style, ${script.size} script`);
