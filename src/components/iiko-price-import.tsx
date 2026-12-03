import type { ReactNode } from 'react';
import type { Catalog } from '@/lib/orders-api';
import type { previewIikoPrices } from '@/lib/iiko-price-import';

export type IikoPriceSuggestion = ReturnType<typeof previewIikoPrices>['updates'][number];

export type IikoPriceReview = {
  suggestions: ReadonlyMap<string, IikoPriceSuggestion>;
  busy: boolean;
  accept: (price: IikoPriceSuggestion) => void;
  dismiss: (productId: string) => void;
};

export type IikoPriceImportProps = {
  catalog: Catalog;
  setCatalog: (catalog: Catalog) => void;
  disabled: boolean;
  onCompare: () => void;
  children: (review?: IikoPriceReview) => ReactNode;
};

export function IikoPriceImport({ children }: IikoPriceImportProps) {
  return <>{children()}</>;
}
