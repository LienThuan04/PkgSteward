import 'reflect-metadata';
import { HEADERS_METADATA } from '@nestjs/common/constants';
import { AuditLogController } from '@/core/audit-log/audit-log.controller';
import type { AuditLogService } from '@/core/audit-log/audit-log.service';

describe('AuditLogController', () => {
  it('returns sanitized recent audit entries with Cache-Control: no-store', async () => {
    const result = { entries: [], hasMore: false, truncated: false };
    const readRecent = jest.fn(() => Promise.resolve(result));
    const controller = new AuditLogController({
      readRecent,
    } as unknown as AuditLogService);

    const handler = Object.getOwnPropertyDescriptor(
      AuditLogController.prototype,
      'getRecent',
    )?.value as object;
    expect(Reflect.getMetadata(HEADERS_METADATA, handler)).toContainEqual({
      name: 'Cache-Control',
      value: 'no-store',
    });

    const response = await controller.getRecent({
      limit: 10,
      phase: 'result',
      operation: 'settings.',
    });
    expect(readRecent).toHaveBeenCalledWith({
      limit: 10,
      phase: 'result',
      operation: 'settings.',
    });
    expect(response).toEqual({
      statusCode: 200,
      message: 'Audit log retrieved successfully',
      data: result,
    });
  });
});
