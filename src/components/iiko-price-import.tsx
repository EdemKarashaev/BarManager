import type { Catalog } from '@/lib/orders-api';

export type IikoPriceImportProps = {
  catalog: Catalog;
  setCatalog: (catalog: Catalog) => void;
  disabled: boolean;
};

export function IikoPriceImport(_props: IikoPriceImportProps) {
  return null;
}
