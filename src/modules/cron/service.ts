import { withTransaction } from '../../db/tx.js';
import type { AppDeps } from '../../deps.js';
import { lockHousehold } from '../household/repository.js';
import { deletePhotoRow, findUnusedPhotos, isStillUnused } from '../photos/repository.js';
import { deleteExpired, type ExpiringTable } from './repository.js';

const ROW_BATCH = 1000;
const PHOTO_BATCH = 50;
/** Stops early instead of being cut off. The next run does the rest. */
const MAX_MILLISECONDS = 45_000;

/** Deletes what nobody needs any more. Running it twice, also at the same time, is harmless. */
export async function cleanup(deps: AppDeps) {
  const deadline = Date.now() + MAX_MILLISECONDS;
  const inTime = () => Date.now() < deadline;

  const deleteAllExpired = async (table: ExpiringTable) => {
    let total = 0;
    while (inTime()) {
      const count = await deleteExpired(deps.pool, table, ROW_BATCH);
      total += count;
      if (count < ROW_BATCH) break;
    }
    return total;
  };
  const emailTokens = await deleteAllExpired('email_tokens');
  const refreshTokens = await deleteAllExpired('refresh_tokens');
  const rateLimits = await deleteAllExpired('rate_limits');

  let photos = 0;
  let afterPath = '';
  while (inTime()) {
    const batch = await findUnusedPhotos(deps.pool, afterPath, PHOTO_BATCH);
    for (const photo of batch) {
      if (!inTime()) break;
      // A photo that fails is skipped. It stays in the table for the next run.
      try {
        if (await deletePhoto(deps, photo)) photos++;
      } catch (err) {
        deps.logger.error({ err }, 'photo could not be deleted');
      }
    }
    if (batch.length < PHOTO_BATCH) break;
    afterPath = batch.at(-1)!.blob_path;
  }
  return { emailTokens, refreshTokens, rateLimits, photos };
}

/** The household lock keeps a new expense from using the photo in this moment. */
const deletePhoto = (
  { pool, photoStore }: AppDeps,
  photo: { blob_path: string; household_id: string | null },
) =>
  withTransaction(pool, async (tx) => {
    if (photo.household_id) await lockHousehold(tx, photo.household_id);
    if (!(await isStillUnused(tx, photo.blob_path))) return false;
    await photoStore.delete(photo.blob_path);
    await deletePhotoRow(tx, photo.blob_path);
    return true;
  });
