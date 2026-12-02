import { supabase } from './supabase';

export type ManagedRecipeSection = {
  id: number;
  name: string;
  is_archived: boolean;
  sort_order: number;
  bulk_archived_at: string | null;
};

export async function fetchRecipeSections(signal?: AbortSignal): Promise<ManagedRecipeSection[]> {
  let query = supabase.from('recipe_sections')
    .select('id,name,is_archived,sort_order,bulk_archived_at')
    .order('sort_order').order('name').order('id');
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

export async function saveSectionOrder(
  archived: boolean, previous: ManagedRecipeSection[], next: ManagedRecipeSection[],
) {
  const { error } = await supabase.rpc('bm_recipe_sections_reorder', {
    p_is_archived: archived,
    p_expected_ids: previous.map((section) => section.id),
    p_section_ids: next.map((section) => section.id),
  });
  if (error) throw error;
}

export async function setSectionArchived(section: ManagedRecipeSection) {
  const { error } = await supabase.rpc('bm_recipe_section_set_archived', {
    p_section_id: section.id,
    p_is_archived: !section.is_archived,
  });
  if (error) throw error;
}
