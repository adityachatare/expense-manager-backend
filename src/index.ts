import { waitUntil } from '@vercel/functions';
import express from 'express';
import { loadConfig } from './config.js';
import { createApp } from './create-app.js';
import { createPool } from './db/pool.js';
import { createLogger } from './logger.js';
import { GmailEmailSender, LogEmailSender, ResendEmailSender } from './providers/emailSender.js';
import { BlobPhotoStore, MemoryPhotoStore } from './providers/photoStore.js';

const config = loadConfig(process.env);
const logger = createLogger();
const pool = createPool(config.databaseUrl, logger);
// The config refuses to start a deployed app without a real email provider and Blob store.
const emailSender = config.gmail
  ? new GmailEmailSender(config.gmail)
  : config.resend
    ? new ResendEmailSender(config.resend)
    : new LogEmailSender(logger);
const photoStore = config.hasBlobStore ? new BlobPhotoStore() : new MemoryPhotoStore();

// Vercel finds the app because this file imports express and default-exports the app.
export default createApp({ config, pool, logger, emailSender, photoStore, waitUntil }, express());
