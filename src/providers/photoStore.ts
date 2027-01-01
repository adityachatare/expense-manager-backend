import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { del, get, put } from '@vercel/blob';

export interface PhotoStore {
  put(path: string, bytes: Buffer, contentType: string): Promise<void>;
  /** Undefined if the file does not exist. */
  get(path: string): Promise<Readable | undefined>;
  /** Deleting a file that does not exist is fine. */
  delete(path: string): Promise<void>;
}

/**
 * A private Vercel Blob store. Its URLs never leave this class. The package finds the store by
 * itself, from BLOB_STORE_ID on Vercel or from BLOB_READ_WRITE_TOKEN.
 */
export class BlobPhotoStore implements PhotoStore {
  async put(path: string, bytes: Buffer, contentType: string): Promise<void> {
    await put(path, bytes, { access: 'private', contentType });
  }

  async get(path: string): Promise<Readable | undefined> {
    const result = await get(path, { access: 'private' });
    return result?.stream ? Readable.fromWeb(result.stream as ReadableStream) : undefined;
  }

  async delete(path: string): Promise<void> {
    await del(path);
  }
}

/** For local development and tests. Photos are gone after a restart. */
export class MemoryPhotoStore implements PhotoStore {
  readonly files = new Map<string, Buffer>();

  put(path: string, bytes: Buffer): Promise<void> {
    this.files.set(path, bytes);
    return Promise.resolve();
  }

  get(path: string): Promise<Readable | undefined> {
    const bytes = this.files.get(path);
    return Promise.resolve(bytes && Readable.from([bytes]));
  }

  delete(path: string): Promise<void> {
    this.files.delete(path);
    return Promise.resolve();
  }
}
