import type { WebVitalSample } from '../analytics/web-vitals';
import { createSupabaseAdminClient, isSupabaseEnabled } from './supabase-client';

interface StoredWebVitalSample extends WebVitalSample {
  createdAt: string;
}

const DEMO_SAMPLE_LIMIT = 5000;
const SUPABASE_PAGE_SIZE = 1000;
const SUPABASE_MAX_PAGES = 5;

let demoSamples: StoredWebVitalSample[] = [];

export async function recordWebVitalSample(sample: WebVitalSample): Promise<void> {
  const createdAt = new Date().toISOString();
  if (isSupabaseEnabled()) {
    const { error } = await createSupabaseAdminClient()
      .from('web_vital_samples')
      .insert({ ...sample, created_at: createdAt });
    if (error) throw new Error(error.message);
    return;
  }
  demoSamples.unshift({ ...sample, createdAt });
  if (demoSamples.length > DEMO_SAMPLE_LIMIT) demoSamples.length = DEMO_SAMPLE_LIMIT;
}

export async function listWebVitalSamplesSince(sinceIso: string): Promise<WebVitalSample[]> {
  if (isSupabaseEnabled()) {
    const supabase = createSupabaseAdminClient();
    const samples: WebVitalSample[] = [];
    for (let page = 0; page < SUPABASE_MAX_PAGES; page += 1) {
      const from = page * SUPABASE_PAGE_SIZE;
      const { data, error } = await supabase
        .from('web_vital_samples')
        .select('metric, value, rating, path')
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .range(from, from + SUPABASE_PAGE_SIZE - 1);
      if (error) throw new Error(error.message);
      samples.push(...data);
      if (data.length < SUPABASE_PAGE_SIZE) break;
    }
    return samples;
  }
  const sinceMs = Date.parse(sinceIso);
  return demoSamples
    .filter((sample) => Date.parse(sample.createdAt) >= sinceMs)
    .map(({ metric, value, rating, path }) => ({ metric, value, rating, path }));
}

export async function pruneOldWebVitalSamples(olderThanIso: string): Promise<number> {
  if (isSupabaseEnabled()) {
    const { count, error } = await createSupabaseAdminClient()
      .from('web_vital_samples')
      .delete({ count: 'exact' })
      .lt('created_at', olderThanIso);
    if (error) return 0;
    return count ?? 0;
  }
  const cutoffMs = Date.parse(olderThanIso);
  const kept = demoSamples.filter((sample) => Date.parse(sample.createdAt) >= cutoffMs);
  const removed = demoSamples.length - kept.length;
  demoSamples = kept;
  return removed;
}

export function seedWebVitalSamplesForTests(samples: readonly StoredWebVitalSample[]): void {
  demoSamples = [...samples];
}
