import { getWalkInResumeParams } from '../walkInRental';

it('returns the active walk-in session and listing context for scanner resume', () => {
  const session = { id: 44, status: 'active', agreedHourlyRate: 35, checkInTime: '2026-11-20T00:00:00.000Z' };
  expect(getWalkInResumeParams({
    id: 12,
    status: 'active',
    listingTitle: 'Market Street',
    listingAddress: '100 Market Street',
    sessions: [session],
  })).toEqual({
    mode: 'walkin',
    bookingId: 12,
    sessionId: 44,
    listingTitle: 'Market Street',
    listingAddress: '100 Market Street',
    hourlyRate: 35,
    walkInSession: session,
  });
});

it('keeps regular or non-active bookings on the existing QR flow', () => {
  expect(getWalkInResumeParams({ id: 12, status: 'active', sessions: [] })).toBeNull();
  expect(getWalkInResumeParams({ id: 12, status: 'confirmed', sessions: [{ id: 44, status: 'active' }] })).toBeNull();
});
