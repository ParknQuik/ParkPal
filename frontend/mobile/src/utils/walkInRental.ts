export const getWalkInResumeParams = (booking: any) => {
  if (booking.status !== 'active') return null;
  const session = booking.sessions?.find((candidate: any) => candidate.status === 'active');
  if (!session) return null;

  return {
    mode: 'walkin' as const,
    bookingId: booking.id,
    sessionId: session.id,
    listingTitle: booking.listingTitle || booking.slot?.address,
    listingAddress: booking.listingAddress || booking.slot?.address,
    hourlyRate: session.agreedHourlyRate,
    walkInSession: session,
  };
};
