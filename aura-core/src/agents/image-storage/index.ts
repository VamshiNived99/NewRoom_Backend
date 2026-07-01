import { BaseAgent, type AgentResult } from '../../agent-sdk/base-agent.js';
import { processedRepo, type ProcessedArticle } from '../../database/repositories.js';
import { uploadImageFromUrl } from '../../storage/images.js';

/**
 * Post-publish agent that offloads article images to Supabase Storage.
 * Runs in the background; failures are non-fatal (falls back to original URL).
 */
export class ImageStorageAgent extends BaseAgent {
  public readonly name = 'image-storage';

  protected async execute(context: Record<string, unknown>): Promise<AgentResult> {
    const batch = (context.batchSize as number) ?? 20;
    // Find published articles that still have an original http(s) image_url and no stored copy
    const pending: ProcessedArticle[] = await processedRepo
      .listByStatus('published', 100)
      .then((rows) =>
        rows
          .filter((r) => r.image_url && r.image_url.startsWith('http') && !(r as ProcessedArticle & { image_storage_path?: string }).image_storage_path)
          .slice(0, batch),
      );
    if (pending.length === 0) {
      return { itemsProcessed: 0, itemsSuccess: 0, itemsFailed: 0, metadata: { note: 'no images to migrate' } };
    }
    let ok = 0;
    let failed = 0;
    for (const a of pending) {
      const res = await uploadImageFromUrl(a.image_url!);
      if (!res) {
        failed += 1;
        continue;
      }
      await processedRepo.update(a.id!, {
        image_original_url: a.image_url,
        image_url: res.publicUrl,
      } as Partial<ProcessedArticle> & { image_original_url?: string });
      ok += 1;
    }
    return { itemsProcessed: pending.length, itemsSuccess: ok, itemsFailed: failed };
  }
}
