import { validate } from 'node-cron';
import { describe, expect, it } from 'vitest';
import { snapshotCronExpression } from '../../src/jobs/scheduler.js';

describe('snapshotCronExpression', () => {
  it.each([1, 5, 10, 15, 30, 60])('genera una expresión cron válida para %i minutos', (minutes) => {
    expect(validate(snapshotCronExpression(minutes))).toBe(true);
  });

  it('usa cada 5 minutos por defecto', () => {
    expect(snapshotCronExpression(5)).toBe('*/5 * * * *');
  });
});
