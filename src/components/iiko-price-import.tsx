import type { ReactNode } from 'react';
import type { Catalog } from '@/lib/orders-api';

export type IikoPriceImportProps = {
  catalog: Catalog;
  setCatalog: (catalog: Catalog) => void;
  disabled: boolean;
  onFileLoaded: () => void;
  renderCatalog: (source?: (productId: string) => ReactNode) => ReactNode;
};

export function IikoPriceImport({ renderCatalog }: IikoPriceImportProps) {
  return <>{renderCatalog()}</>;
}
