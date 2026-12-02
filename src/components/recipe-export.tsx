import type { Recipe } from '@/lib/recipe-model';

export type RecipeExportProps = {
  recipes: Recipe[];
  activeSection: string;
  includeArchive: boolean;
  offline: boolean;
};

export function RecipeExport(_props: RecipeExportProps) {
  return null;
}
