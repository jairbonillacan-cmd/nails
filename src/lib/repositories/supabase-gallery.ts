import type { SupabaseClient } from '@supabase/supabase-js';
import { humanizeError } from '../errors/humanize';
import type { GalleryItem } from '../types';
import type { Database } from './database.types';
import { PolicyError } from './port';
import { mapGalleryRow } from './supabase-mappers';

export function createSupabaseGalleryMethods(getClient: () => SupabaseClient<Database>) {
  return {
  async upsertGalleryItem(
    input: Omit<GalleryItem, 'id' | 'displayOrder'> & { id?: string },
  ): Promise<GalleryItem> {
    const supabase = getClient();
    const payload = {
      title: input.title,
      caption: input.caption,
      category: input.category,
      image_url: input.imageUrl,
      service_id: input.serviceId,
      is_featured: input.isFeatured,
    };
    const query = input.id
      ? supabase
          .from('gallery_items')
          .update(payload)
          .eq('id', input.id)
          .select('*')
          .single()
      : supabase.from('gallery_items').insert(payload).select('*').single();

    const { data, error } = await query;
    if (error || !data) {
      throw new PolicyError(
        'GALLERY_UPSERT_FAILED',
        humanizeError(error?.message, 'No se pudo guardar la foto en la galería.'),
      );
    }
    return mapGalleryRow(data);
  },

  async deleteGalleryItem(id: string): Promise<void> {
    const supabase = getClient();
    await supabase.from('gallery_items').delete().eq('id', id);
  },
  };
}
