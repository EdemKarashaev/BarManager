import { Alert, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import JSZip from 'jszip';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

export type ExportSummaryRow = {
  name: string;
  supplier: string;
  supplierId: string | null;
  price: string | null;
  quantities: Record<string, number>;
  total: number;
  amount: number;
};
export type ExportLocation = { id: string; name: string; address?: string };

const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 80);
const round3 = (n: number) => Number(n.toFixed(3));

async function workbookBase64(rows: ExportSummaryRow[], locations: ExportLocation[], supplierName: string, orderLabel: string): Promise<string> {
  const columns = ['Товар', 'Цена, ₽', ...locations.map(l => l.address?.trim() ? `${l.name} (${l.address.trim()})` : l.name), 'Всего', 'Сумма, ₽'];
  const data: (string | number)[][] = [
    columns,
    ...rows.map(r => [
      r.name,
      r.price === null ? '' : Number(r.price),
      ...locations.map(l => round3(r.quantities[l.id] ?? 0)),
      round3(r.total),
      Number(r.amount.toFixed(2)),
    ]),
    ['ИТОГО', '', ...locations.map(l => round3(rows.reduce((sum, r) => sum + (r.quantities[l.id] ?? 0), 0))),
      round3(rows.reduce((sum, r) => sum + r.total, 0)),
      Number(rows.reduce((sum, r) => sum + r.amount, 0).toFixed(2))],
  ];
  const zip = new JSZip();
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const types = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  zip.file('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="${types}sheet.main+xml"/>
    <Override PartName="/xl/styles.xml" ContentType="${types}styles+xml"/>
    <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${types}worksheet+xml"/>
  </Types>`);
  const relations = (entries: string[][]) =>
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    entries.map(([type, target], i) => `<Relationship Id="rId${i+1}" Type="${rel}/${type}" Target="${target}"/>`).join('') + '</Relationships>';
  zip.file('_rels/.rels', relations([['officeDocument','xl/workbook.xml']]));
  zip.file('xl/_rels/workbook.xml.rels', relations([['worksheet','worksheets/sheet1.xml'],['styles','styles.xml']]));
  zip.file('xl/workbook.xml', `<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="Заказ" sheetId="1" r:id="rId1"/></sheets></workbook>`);

  const border = ['left','right','top','bottom'].map(side =>
    `<${side} style="thin"><color rgb="FF000000"/></${side}>`).join('');
  const formats = [[1,2,'center'],[0,0,'left'],[0,0,'center'],[2,3,'left'],[2,3,'center'],[0,4,'left']];
  zip.file('xl/styles.xml', `<styleSheet xmlns="${ns}">
    <fonts count="3">${['FF183344','FFFFFFFF','FF134E4A'].map((color,i) =>
      `<font>${i ? '<b/>' : ''}<sz val="11"/><color rgb="${color}"/><name val="Calibri"/></font>`).join('')}</fonts>
    <fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
    ${['FF17475A','FFD1EDE5','FFF0F5F7'].map(color => `<fill><patternFill patternType="solid"><fgColor rgb="${color}"/></patternFill></fill>`).join('')}</fills>
    <borders count="2"><border/><border>${border}<diagonal/></border></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    ${formats.map(([font,fill,align]) => `<xf numFmtId="0" fontId="${font}" fillId="${fill}" borderId="1" xfId="0" applyBorder="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="${align}" vertical="center" wrapText="1"/></xf>`).join('')}</cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  </styleSheet>`);

  const escapeXml = (value: string) => value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function column(n: number): string {
    return (n > 26 ? column(Math.floor((n-1)/26)) : '') + String.fromCharCode(65 + (n-1)%26);
  }
  const widths = [48,16,...locations.map(() => 29),14,18];
  const last = column(columns.length);
  const body = data.map((values,i) => {
    const height = i === 0 ? Math.max(54, ...columns.map(v => 17 * Math.ceil(v.length/21))) :
      Math.max(24, 17 * Math.ceil(String(values[0]).length/36));
    const cells = values.map((value,j) => {
      const style = i === 0 ? 1 : (i === data.length-1 ? 4 : 2) + (j ? 1 : 0);
      const cell = `<c r="${column(j+1)}${i+1}" s="${style}"`;
      if (typeof value === 'number') return value && Number.isFinite(value) ? cell + `><v>${value}</v></c>` : cell + '/>';
      return value ? cell + ` t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>` : cell + '/>';
    });
    return `<row r="${i+1}" ht="${height}" customHeight="1">${cells.join('')}</row>`;
  }).join('');
  const footer = data.length + 1;
  zip.file('xl/worksheets/sheet1.xml', `<worksheet xmlns="${ns}">
    <sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>
    <cols>${widths.map((width,i) => `<col min="${i+1}" max="${i+1}" width="${width}" customWidth="1"/>`).join('')}</cols>
    <sheetData>${body}<row r="${footer}" ht="30" customHeight="1"><c r="A${footer}" s="6" t="inlineStr"><is><t>${escapeXml('Поставщик: ' + supplierName + '     •     Заказ: ' + orderLabel)}</t></is></c></row></sheetData>
    <autoFilter ref="A1:${last}${data.length-1}"/>
    <mergeCells count="1"><mergeCell ref="A${footer}:${last}${footer}"/></mergeCells>
  </worksheet>`);
  return zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
}

const EXPORT_FOLDER_KEY = 'bm:orders:export-folder';

async function saveAndroidFile(
  base64: string,
  filename: string,
  mimeType: string
) {
  const saf = FileSystem.StorageAccessFramework;

  let directoryUri = await AsyncStorage
    .getItem(EXPORT_FOLDER_KEY)
    .catch(() => null);

  if (directoryUri) {
    try {
      await saf.readDirectoryAsync(directoryUri);
    } catch {
      directoryUri = null;
      await AsyncStorage
        .removeItem(EXPORT_FOLDER_KEY)
        .catch(() => {});
    }
  }

  if (!directoryUri) {
    const permission =
      await saf.requestDirectoryPermissionsAsync();

    if (!permission.granted) {
      Alert.alert(
        'Скачивание отменено',
        'Папка для сохранения не выбрана.'
      );
      return false;
    }

    directoryUri = permission.directoryUri;

    await AsyncStorage
      .setItem(EXPORT_FOLDER_KEY, directoryUri)
      .catch(() => {});
  }

  const nameWithoutExtension =
    filename.replace(/\\.[^.]+$/, '');

  const fileUri = await saf.createFileAsync(
    directoryUri,
    nameWithoutExtension,
    mimeType
  );

  try {
    await FileSystem.writeAsStringAsync(
      fileUri,
      base64,
      { encoding: FileSystem.EncodingType.Base64 }
    );
  } catch (error) {
    await FileSystem.deleteAsync(
      fileUri,
      { idempotent: true }
    ).catch(() => {});

    throw error;
  }

  Alert.alert(
    'Файл сохранён',
    filename + '\\n\\nФайл находится в выбранной папке.'
  );
}

export async function shareBase64(
  base64: string,
  filename: string,
  mimeType: string,
  dialogTitle = 'Сохранить или отправить заказ'
) {
  if (Platform.OS === 'web') {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    const blob = new Blob([bytes], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = filename;
    document.body.appendChild(link);

    try {
      link.click();
    } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    return true;
  }

  if (Platform.OS === 'android') {
    return saveAndroidFile(base64, filename, mimeType);
  }

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error(
      'Системное меню сохранения/отправки файлов недоступно на этом устройстве.'
    );
  }

  const root = FileSystem.cacheDirectory;

  if (!root) {
    throw new Error(
      'Не удалось получить временную папку устройства.'
    );
  }

  const uri = root + filename;

  await FileSystem.writeAsStringAsync(
    uri,
    base64,
    { encoding: FileSystem.EncodingType.Base64 }
  );

  await Sharing.shareAsync(uri, {
    mimeType,
    dialogTitle
  });
}

export async function exportSupplierExcel(rows: ExportSummaryRow[], locations: ExportLocation[], supplierName: string, orderLabel: string) {
  if (!rows.length) throw new Error('У поставщика нет заказанных товаров.');
  await shareBase64(await workbookBase64(rows, locations, supplierName, orderLabel),
    `Заказ_${safeFileName(supplierName)}_${safeFileName(orderLabel)}.xlsx`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

export async function exportAllSuppliersZip(rows: ExportSummaryRow[], locations: ExportLocation[], orderLabel: string) {
  const groups = new Map<string, { name: string; rows: ExportSummaryRow[] }>();
  for (const row of rows) {
    const id = row.supplierId ?? `unknown:${row.supplier}`;
    if (!groups.has(id)) groups.set(id, { name: row.supplier, rows: [] });
    groups.get(id)!.rows.push(row);
  }
  if (!groups.size) throw new Error('Нет заказанных товаров для выгрузки.');
  const zip = new JSZip();
  const used = new Set<string>();
  for (const [id, group] of groups) {
    let filename = `Заказ_${safeFileName(group.name)}_${safeFileName(orderLabel)}.xlsx`;
    if (used.has(filename)) filename = `Заказ_${safeFileName(group.name)}_${safeFileName(id.slice(0, 8))}_${safeFileName(orderLabel)}.xlsx`;
    used.add(filename);
    zip.file(filename, await workbookBase64(group.rows, locations, group.name, orderLabel), { base64: true });
  }
  const base64 = await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
  await shareBase64(base64, `Заказы_поставщики_${safeFileName(orderLabel)}.zip`, 'application/zip');
}

