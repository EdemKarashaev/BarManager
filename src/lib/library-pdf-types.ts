import type { ReaderPart } from './library-reader-model';
export type PartWriter = (index: number, part: ReaderPart, bytes: ArrayBuffer) => Promise<void>;
export type PdfProgress = (label: string) => void;
