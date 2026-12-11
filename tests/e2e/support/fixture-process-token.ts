/**
 * Script source for fake provider processes: declares `FIXTURE_PROCESS_TOKEN`,
 * unique to one fake-provider process. Fixture thread and turn IDs built from
 * `process.pid` alone repeat whenever the OS hands out the same PID again,
 * which Windows does quickly, so a later fake provider could answer with an ID
 * Inertia already stored. The PID stays in the token for log correlation.
 * `globalThis.crypto` works in CommonJS and ES module fixtures alike.
 */
export const FIXTURE_PROCESS_TOKEN_SOURCE =
  'const FIXTURE_PROCESS_TOKEN = process.pid + "-" + globalThis.crypto.randomUUID().slice(0, 8);';
