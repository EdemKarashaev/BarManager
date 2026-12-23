export const LIBRARY_BUCKET = 'encyclopedia-books';
export const MAX_BOOK_BYTES = 50 * 1024 * 1024;
export const bookMimeTypes = {
  pdf: 'application/pdf',
  epub: 'application/epub+zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
} as const;

export type BookMetadata = { title: string; author: string; description: string };
export function validateBookMetadata(value: BookMetadata): BookMetadata {
  const title = value.title.trim();
  const author = value.author.trim();
  const description = value.description.trim();
  if (!title || title.length > 200) throw new Error('Укажите название (до 200 символов).');
  if (author.length > 200 || description.length > 4000) throw new Error('Описание — до 4000 символов, автор — до 200.');
  return { title, author, description };
}

export function validateBookFile(file: { name: string; size: number }) {
  const extension = file.name.split('.').pop()?.toLowerCase() as keyof typeof bookMimeTypes;
  if (!file.name.includes('.') || !Object.hasOwn(bookMimeTypes, extension) || file.name.length > 255) {
    throw new Error('Выберите PDF, EPUB, DOCX или TXT с именем до 255 символов.');
  }
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_BOOK_BYTES) {
    throw new Error('Файл должен быть от 1 байта до 50 МБ.');
  }
  return { extension, mime: bookMimeTypes[extension] };
}
