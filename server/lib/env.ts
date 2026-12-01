import fs from 'node:fs';
import path from 'node:path';

/**
 * Loads the project's `.env` file before any other module is evaluated.
 *
 * The mailer captures `APP_URL` while it is being imported, so the file has to
 * be read from the first import of the entry point — a call inside `main()`
 * would run too late. This module must therefore stay the first import in
 * `server/index.ts`.
 *
 * Nothing here is required: without a `.env` file the server starts with the
 * variables already present in the shell or supplied by the hosting platform.
 */
const envFile = path.resolve(process.cwd(), '.env');

if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(envFile);
    console.log(`Loaded environment from ${envFile}`);
  } catch (error) {
    console.error(`[env] could not read ${envFile}:`, error instanceof Error ? error.message : error);
  }
}
