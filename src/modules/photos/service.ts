import { randomUUID } from 'node:crypto';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import type { AuthContext } from '../../middleware/auth.js';
import { findPhoto, insertPhoto, type Photo } from './repository.js';
import { detectType, type PhotoKind } from './schema.js';

const toView = ({ id, kind, content_type, bytes }: Photo) => ({
  id,
  kind,
  contentType: content_type,
  bytes,
});

export async function putPhoto(
  { pool, photoStore }: AppDeps,
  auth: AuthContext,
  input: { id: string; kind: PhotoKind; contentType: string; bytes: Buffer },
) {
  const { id, kind, contentType, bytes } = input;
  if (detectType(bytes) !== contentType) {
    throw new AppError('UNSUPPORTED_PHOTO', 'The file does not match its content type');
  }
  const existing = await findPhoto(pool, auth.householdId, id);
  if (existing) return { created: false, data: toView(existing) };

  const photo = { id, kind, content_type: contentType, bytes: bytes.length };
  const row: Photo = { ...photo, blob_path: `photos/${randomUUID()}` };
  await photoStore.put(row.blob_path, bytes, contentType);
  let saved = false;
  try {
    saved = await insertPhoto(pool, auth, row);
  } finally {
    // Nothing points to this file: the same id was uploaded at the same time, or the save failed.
    if (!saved) await photoStore.delete(row.blob_path);
  }
  const stored = saved ? row : await findPhoto(pool, auth.householdId, id);
  if (!stored) throw new AppError('NOT_FOUND', 'Not found');
  return { created: saved, data: toView(stored) };
}

export async function getPhoto({ pool, photoStore }: AppDeps, auth: AuthContext, id: string) {
  const photo = await findPhoto(pool, auth.householdId, id);
  const file = photo && (await photoStore.get(photo.blob_path));
  if (!file) throw new AppError('NOT_FOUND', 'Photo not found');
  return { file, contentType: photo.content_type, bytes: photo.bytes };
}
