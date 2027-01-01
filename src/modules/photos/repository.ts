import type { Pool, PoolClient } from 'pg';
import type { AuthContext } from '../../middleware/auth.js';
import type { PhotoKind } from './schema.js';

type Db = Pool | PoolClient;

export interface Photo {
  id: string;
  kind: PhotoKind;
  content_type: string;
  bytes: number;
  blob_path: string;
}

export async function findPhoto(db: Db, householdId: string, id: string) {
  const { rows } = await db.query<Photo>(
    `SELECT id, kind, content_type, bytes, blob_path FROM photos
     WHERE household_id = $1 AND id = $2`,
    [householdId, id],
  );
  return rows[0];
}

/** For a profile photo, `uploadedBy` limits it to the user's own ones. */
export async function photoExists(
  db: Db,
  householdId: string,
  id: string,
  kind: PhotoKind,
  uploadedBy?: string,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `SELECT 1 FROM photos
     WHERE household_id = $1 AND id = $2 AND kind = $3
       AND ($4::uuid IS NULL OR uploaded_by = $4)`,
    [householdId, id, kind, uploadedBy ?? null],
  );
  return rowCount !== 0;
}

/** False if the id exists already. */
export async function insertPhoto(db: Db, auth: AuthContext, photo: Photo): Promise<boolean> {
  const { rowCount } = await db.query(
    `INSERT INTO photos (household_id, uploaded_by, id, kind, content_type, bytes, blob_path)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (household_id, id) DO NOTHING`,
    [
      auth.householdId,
      auth.userId,
      photo.id,
      photo.kind,
      photo.content_type,
      photo.bytes,
      photo.blob_path,
    ],
  );
  return rowCount === 1;
}

const UNUSED = `
  p.created_at < now() - interval '24 hours'
  AND NOT EXISTS (SELECT 1 FROM expenses e
    WHERE e.household_id = p.household_id AND e.photo_id = p.id AND e.deleted_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = p.uploaded_by AND u.photo_id = p.id)`;

/** One batch of photos that nobody uses, in the order of their path. */
export async function findUnusedPhotos(db: Db, afterPath: string, limit: number) {
  const { rows } = await db.query<{ blob_path: string; household_id: string | null }>(
    `SELECT p.blob_path, p.household_id FROM photos p
     WHERE p.blob_path > $1 AND ${UNUSED} ORDER BY p.blob_path LIMIT $2`,
    [afterPath, limit],
  );
  return rows;
}

export async function isStillUnused(db: Db, blobPath: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `SELECT 1 FROM photos p WHERE p.blob_path = $1 AND ${UNUSED}`,
    [blobPath],
  );
  return rowCount !== 0;
}

export const deletePhotoRow = (db: Db, blobPath: string) =>
  db.query('DELETE FROM photos WHERE blob_path = $1', [blobPath]);
