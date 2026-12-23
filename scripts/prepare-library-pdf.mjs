import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// Only the web administrator needs PDF.js. No native package or OTA asset dependency.
const source = 'node_modules/pdfjs-dist';
const target = process.argv[2] || 'public/library-pdf';
mkdirSync(target, { recursive: true });
const version = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')).version;
for (const name of readdirSync(join(source, 'legacy/build'))) {
  if (name.endsWith('.mjs') && !name.endsWith('.min.mjs')) cpSync(join(source, 'legacy/build', name), join(target, name));
}
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(join(source, dir), join(target, dir), { recursive: true });
}
cpSync(join(source, 'LICENSE'), join(target, 'LICENSE'));
writeFileSync(join(target, 'loader.mjs'), "import * as pdf from './pdf.mjs';\nwindow.__bmLibraryPdf = pdf;\n");
console.log('Prepared PDF renderer', version);
