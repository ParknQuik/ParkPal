const { billableMinutes, billableHours, walkInAmount } = require('../services/walkInBilling');

describe('walk-in rental billing', () => {
  const start = new Date('2026-11-20T00:00:00.000Z');

  test('charges one started hour for any positive use under an hour', () => {
    expect(billableMinutes(start, new Date(start.getTime() + 1))).toBe(1);
    expect(billableHours(start, new Date(start.getTime() + 1))).toBe(1);
    expect(walkInAmount(50, start, new Date(start.getTime() + 1))).toBe(50);
  });

  test('rounds usage up to the next started hour', () => {
    expect(billableHours(start, new Date(start.getTime() + 60 * 60 * 1000))).toBe(1);
    expect(billableHours(start, new Date(start.getTime() + 60 * 60 * 1000 + 1))).toBe(2);
    expect(walkInAmount(37.5, start, new Date(start.getTime() + 61 * 60 * 1000))).toBe(75);
  });

  test('caps billable duration and amount at 12 hours', () => {
    const afterCap = new Date(start.getTime() + 15 * 60 * 60 * 1000);
    expect(billableMinutes(start, afterCap)).toBe(720);
    expect(billableHours(start, afterCap)).toBe(12);
    expect(walkInAmount(50, start, afterCap)).toBe(600);
  });
});
