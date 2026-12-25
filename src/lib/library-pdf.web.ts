import JSZip from 'jszip';
import type * as PdfJs from 'pdfjs-dist';
import { MAX_PAGE_BYTES, MAX_PAGES, MAX_PART_BYTES, MAX_READER_BYTES, type ReaderManifest, type ReaderPart } from './library-reader-model';
import type { PartWriter, PdfProgress } from './library-pdf-types';

type RendererWindow = Window & { __bmLibraryPdf?: typeof PdfJs };
let loader: Promise<typeof PdfJs> | undefined;
const directory = '/library-pdf/';

function pdfRenderer() {
  const rendererWindow = window as RendererWindow;
  if (rendererWindow.__bmLibraryPdf) return Promise.resolve(rendererWindow.__bmLibraryPdf);
  if (!loader) {
    loader = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.type = 'module';
      script.src = directory + 'loader.mjs';
      const fail = () => { script.remove(); loader = undefined; reject(new Error('Не удалось запустить обработчик PDF. Обновите веб-приложение.')); };
      const timer = setTimeout(fail, 30000);
      script.onerror = () => { clearTimeout(timer); fail(); };
      script.onload = () => {
        clearTimeout(timer);
        if (rendererWindow.__bmLibraryPdf) resolve(rendererWindow.__bmLibraryPdf);
        else fail();
      };
      document.head.appendChild(script);
    });
  }
  return loader;
}

function jpeg(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Не удалось подготовить страницу.')), 'image/jpeg', quality));
}

export async function prepareLibraryPdf(bytes: ArrayBuffer, write: PartWriter, progress: PdfProgress, signal?: AbortSignal): Promise<ReaderManifest> {
  const pdfjs = await pdfRenderer();
  if (signal?.aborted) throw new Error('Операция отменена.');
  const base = new URL(directory, window.location.origin).href;
  pdfjs.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.mjs';
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: base + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/', iccUrl: base + 'iccs/',
    stopAtErrors: true,
  });
  const abort = () => { void task.destroy().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  const parts: ReaderPart[] = [];
  let zip = new JSZip();
  let partPages = 0;
  let partEstimate = 0;
  let sum = 0;

  async function flush() {
    if (!partPages) return;
    if (signal?.aborted) throw new Error('Операция отменена.');
    const data = await zip.generateAsync({ type: 'arraybuffer', compression: 'STORE' });
    if (data.byteLength > MAX_PART_BYTES || sum + data.byteLength > MAX_READER_BYTES) {
      throw new Error('Книга слишком большая для автономного чтения. Разделите PDF на тома.');
    }
    const part = { pages: partPages, bytes: data.byteLength };
    await write(parts.length, part, data);
    parts.push(part);
    sum += part.bytes;
    zip = new JSZip();
    partPages = 0;
    partEstimate = 0;
  }

  try {
    const doc = await task.promise;
    if (doc.numPages < 1 || doc.numPages > MAX_PAGES) throw new Error('Поддерживается до 1000 страниц в одной книге.');
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      if (signal?.aborted) throw new Error('Операция отменена.');
      progress(`Подготовка страниц: ${pageNumber} из ${doc.numPages}`);
      const page = await doc.getPage(pageNumber);
      const canvas = document.createElement('canvas');
      try {
        const original = page.getViewport({ scale: 1 });
        if (!original.width || !original.height) throw new Error('Некорректный размер страницы.');
        const scale = Math.min(3, 1500 / original.width, 2100 / original.height);
        const viewport = page.getViewport({ scale });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, viewport, background: '#ffffff' }).promise;
        let blob = await jpeg(canvas, 0.80);
        // Soft target, retain text resolution; keep the hard validation limit for detailed pages.
        for (const quality of [0.72, 0.64, 0.56]) {
          if (blob.size <= 240 * 1024) break;
          blob = await jpeg(canvas, quality);
        }
        if (blob.size > MAX_PAGE_BYTES) throw new Error(`Страница ${pageNumber} слишком велика для оптимизации.`);
        if (partEstimate + blob.size + 256 > MAX_PART_BYTES - 1024) await flush();
        zip.file(`p${pageNumber}.jpg`, await blob.arrayBuffer());
        partPages++;
        partEstimate += blob.size + 256;
      } finally {
        page.cleanup();
        canvas.width = canvas.height = 0;
      }
    }
    await flush();
    return { pages: doc.numPages, bytes: sum, parts };
  } finally {
    signal?.removeEventListener('abort', abort);
    await task.destroy().catch(() => {});
  }
}
