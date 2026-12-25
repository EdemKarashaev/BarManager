import test from 'node:test';
import assert from 'node:assert/strict';
import { clampPage, MAX_PART_BYTES, MAX_PAGES, MAX_READER_BYTES, partPath, pagePart, validManifest, validatePdfFile } from '../src/lib/library-reader-model.ts';

const id = '7cc27c78-30b1-4e8d-a5a2-f4d32d56efb2';
const manifest = { pages: 6, bytes: 4200, parts: [{pages: 2, bytes: 1200}, {pages: 1, bytes: 1000}, {pages: 3, bytes: 2000}] };

test('reader manifest matches the complete set of pages and bytes', () => {
  assert.equal(validManifest(manifest), true);
  assert.equal(validManifest({...manifest, pages: 7}), false);
  assert.equal(validManifest({...manifest, bytes: 4201}), false);
  assert.equal(validManifest({...manifest, parts: []}), false);
  assert.equal(validManifest({...manifest, parts: [null]}), false);
  assert.equal(validManifest({pages: 1, bytes: MAX_PART_BYTES + 1, parts: [{pages: 1, bytes: MAX_PART_BYTES + 1}]}), false);
  assert.equal(validManifest({pages: MAX_PAGES + 1, bytes: 1, parts: [{pages: MAX_PAGES + 1, bytes: 1}]}), false);
  assert.equal(validManifest({pages: 1, bytes: MAX_READER_BYTES + 1, parts: [{pages: 1, bytes: MAX_READER_BYTES + 1}]}), false);
});

test('each page resolves to the correct downloaded archive', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(page => pagePart(manifest, page)), [0, 0, 1, 2, 2, 2]);
  assert.throws(() => pagePart(manifest, 0));
  assert.throws(() => pagePart(manifest, 7));
  assert.throws(() => pagePart(manifest, NaN));
});

test('bookmarks stay inside the book and resume at the requested page', () => {
  assert.equal(clampPage(4, 6), 4);
  assert.equal(clampPage(0, 6), 1);
  assert.equal(clampPage(7, 6), 6);
  assert.equal(clampPage(NaN, 6), 1);
});

test('storage paths cannot escape the book scope', () => {
  assert.equal(partPath(id, 0), id + '/000001.zip');
  assert.equal(partPath(id, 10), id + '/000011.zip');
  assert.throws(() => partPath('../other-user', 1));
  assert.throws(() => partPath(id, -1));
  assert.throws(() => partPath(id, MAX_PAGES));
});

test('administrator PDF picker rejects unsupported formats, empty or oversized files', () => {
  assert.doesNotThrow(() => validatePdfFile({name: 'Барная книга.PDF', size: 1024}));
  assert.throws(() => validatePdfFile({name: 'book.epub', size: 1024}));
  assert.throws(() => validatePdfFile({name: 'book.pdf', size: 0}));
  assert.throws(() => validatePdfFile({name: 'book.pdf', size: 50 * 1024 * 1024 + 1}));
});


test('invisible page edges turn pages, centre toggles chrome; zoom disables turning', async () => {
  const { readerTap } = await import('../src/lib/library-reader-model.ts');
  assert.equal(readerTap(0, 400, 1), 'previous');
  assert.equal(readerTap(200, 400, 1), 'toggle');
  assert.equal(readerTap(399, 400, 1), 'next');
  assert.equal(readerTap(399, 400, 2), 'toggle');
});
test('original PDF file names retain Cyrillic and cannot escape folders', async () => {
  const { pdfDownloadName } = await import('../src/lib/library-reader-model.ts');
  assert.equal(pdfDownloadName('Барная книга.PDF'), 'Барная книга.pdf');
  assert.equal(pdfDownloadName('../bad:name.pdf'), '_bad_name.pdf');
  assert.equal(pdfDownloadName('.pdf'), 'book.pdf');
});
