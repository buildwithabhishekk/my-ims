import { isDatabaseUnavailable } from '../../infra/db/errors.js';
import { ServiceUnavailableError } from '../../shared/errors/AppError.js';
import { OUTAGE_RETRY_AFTER_SECONDS } from './alerts.constants.js';

/** A database outage is `503 DEPENDENCY_UNAVAILABLE`; every other error is returned unchanged. */
export function mapDatabaseOutage(error: unknown): unknown {
  if (!isDatabaseUnavailable(error)) return error;
  return new ServiceUnavailableError(
    'The database is temporarily unavailable',
    'DEPENDENCY_UNAVAILABLE',
    OUTAGE_RETRY_AFTER_SECONDS,
  );
}

export async function withDatabaseOutageMapping<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw mapDatabaseOutage(error);
  }
}
