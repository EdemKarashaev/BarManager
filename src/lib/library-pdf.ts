import type { ReaderManifest } from './library-reader-model';
import type { PartWriter, PdfProgress } from './library-pdf-types';
export async function prepareLibraryPdf(_bytes: ArrayBuffer, _write: PartWriter, _progress: PdfProgress, _signal?: AbortSignal): Promise<ReaderManifest> {
  throw new Error('Новые PDF подготавливаются администратором в веб-версии.');
}
