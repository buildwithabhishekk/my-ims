import { RedriveError } from '../../infra/jobs/index.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors/AppError.js';
import { redriveDeadLetterJob } from './system.service.js';

const VALID_ID = '0195c0a0-1234-7000-8000-000000000042';

describe('system.service · redriveDeadLetterJob', () => {
  it('requeues a valid DEAD_LETTER outbox event and returns PENDING status', async () => {
    const redriveFn = jest.fn().mockResolvedValue(undefined);
    const result = await redriveDeadLetterJob(VALID_ID, 'admin:user-1', redriveFn);

    expect(result).toEqual({ id: VALID_ID, status: 'PENDING' });
    expect(redriveFn).toHaveBeenCalledWith(VALID_ID, 'admin:user-1');
  });

  it('rejects malformed UUIDs with ValidationError without invoking redriveFn', async () => {
    const redriveFn = jest.fn();
    await expect(redriveDeadLetterJob('not-a-uuid', 'admin:user-1', redriveFn)).rejects.toThrow(
      ValidationError,
    );
    expect(redriveFn).not.toHaveBeenCalled();
  });

  it.each([
    ['NOT_FOUND', NotFoundError],
    ['NOT_DEAD_LETTER', ConflictError],
    ['UNSUPPORTED_EVENT_TYPE', BadRequestError],
    ['INVALID_PAYLOAD', BadRequestError],
    ['INVALID_ID', ValidationError],
  ] as const)('maps RedriveError(%s) to the corresponding HTTP AppError', async (code, ErrClass) => {
    const redriveFn = jest.fn().mockRejectedValue(new RedriveError(code, 'reason'));
    await expect(redriveDeadLetterJob(VALID_ID, 'admin:user-1', redriveFn)).rejects.toThrow(
      ErrClass,
    );
  });
});
