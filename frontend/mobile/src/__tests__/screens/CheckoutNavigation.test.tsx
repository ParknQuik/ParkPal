import React from 'react';
import { Animated } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { BookingConfirmed } from '../../screens/BookingConfirmed';
import { PaymentFailedScreen } from '../../screens/PaymentFailedScreen';
import { PaymentScreen } from '../../screens/PaymentScreen';
import { behaviorAPI, marketplaceAPI, paymentAPI } from '../../services/api';
import { completePayMongoCheckout } from '../../services/paymongoCheckout';

const mockNavigation = {
  replace: jest.fn(), navigate: jest.fn(), popTo: jest.fn(), goBack: jest.fn(),
  addListener: jest.fn((_event: string, _callback: (event: { preventDefault: () => void }) => void) => jest.fn()),
};
let mockParams: object;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({ params: mockParams }),
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('../../services/api', () => ({
  behaviorAPI: { getStatus: jest.fn() },
  marketplaceAPI: { createBookingMarketplace: jest.fn() },
  paymentAPI: { createPaymentIntent: jest.fn(), confirmPayment: jest.fn() },
}));
jest.mock('../../services/paymongoCheckout', () => ({ completePayMongoCheckout: jest.fn() }));
jest.mock('../../context/ThemeContext', () => ({ useTheme: () => ({ colors: require('../../theme').lightColors }) }));
jest.mock('../../hooks/useStatusBarStyle', () => ({ useStatusBarStyle: () => 'dark' }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'MaterialCommunityIcons' }));

describe('checkout navigation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { amount: 100, spotId: '42', createBookingOnSuccess: true };
    jest.mocked(behaviorAPI.getStatus).mockResolvedValue({ data: null } as never);
    jest.mocked(marketplaceAPI.createBookingMarketplace).mockResolvedValue({ data: { booking: { id: 7 } } } as never);
    jest.mocked(paymentAPI.createPaymentIntent).mockResolvedValue({
      data: { paymentId: 3, paymentIntentId: 'intent', amount: 105, publicKey: 'pk_test', clientKey: 'client' },
    } as never);
  });

  it('retries the same booking before replacing Payment on verified cash success', async () => {
    jest.mocked(paymentAPI.confirmPayment)
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce({ data: { booking: { status: 'confirmed' }, payment: { id: 3 } } } as never);
    const payment = await render(<PaymentScreen />);
    await fireEvent.press(payment.getByText('Cash'));
    await fireEvent.press(payment.getByText('Pay ₱105.00'));
    await waitFor(() => expect(mockNavigation.navigate).toHaveBeenCalledWith('PaymentFailed', { error: 'network error', bookingId: 7 }));
    expect(mockNavigation.replace).not.toHaveBeenCalled();

    await fireEvent.press(payment.getByText('Pay ₱105.00'));
    await waitFor(() => expect(mockNavigation.replace).toHaveBeenCalledWith('PaymentSuccess', expect.objectContaining({ bookingId: 7, paymentId: 3 })));
    expect(marketplaceAPI.createBookingMarketplace).toHaveBeenCalledTimes(1);
    expect(paymentAPI.createPaymentIntent).toHaveBeenLastCalledWith({ paymentMethod: 'cash', bookingId: 7 });
  });

  it('uses the existing Payment screen for both failure recovery actions', async () => {
    mockParams = { error: 'network error', bookingId: 7 };
    const failure = await render(<PaymentFailedScreen />);
    await fireEvent.press(failure.getByText('Try Again'));
    await fireEvent.press(failure.getByText('Use Different Payment'));
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(2);
  });

  it('blocks Back during payment verification and allows the verified replacement', async () => {
    const payment = await render(<PaymentScreen />);
    const onBeforeRemove = mockNavigation.addListener.mock.calls.find(([event]) => event === 'beforeRemove')![1];
    const preventDefault = jest.fn();
    onBeforeRemove({ preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    jest.mocked(paymentAPI.confirmPayment).mockImplementationOnce(async () => {
      onBeforeRemove({ preventDefault });
      return { data: { booking: { status: 'confirmed' }, payment: { id: 3 } } } as never;
    });

    await fireEvent.press(payment.getByText('Cash'));
    await fireEvent.press(payment.getByText('Pay ₱105.00'));
    expect(mockNavigation.replace).toHaveBeenCalledWith('PaymentSuccess', expect.objectContaining({ bookingId: 7 }));
    onBeforeRemove({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });

  it('keeps Payment for pending verification, then replaces it on digital authorization', async () => {
    jest.mocked(completePayMongoCheckout)
      .mockResolvedValueOnce({ status: 'pending', paymentIntentId: 'intent' })
      .mockResolvedValueOnce({ status: 'authorized', paymentIntentId: 'intent' });
    const payment = await render(<PaymentScreen />);
    await fireEvent.press(payment.getByText('GCash'));
    await fireEvent.press(payment.getByText('Pay ₱105.00'));
    await waitFor(() => expect(payment.getByText(/Payment status: pending/)).toBeTruthy());
    expect(mockNavigation.replace).not.toHaveBeenCalled();
    await fireEvent.press(payment.getByText('Pay ₱105.00'));
    await waitFor(() => expect(mockNavigation.replace).toHaveBeenCalledWith('PaymentSuccess', expect.objectContaining({ bookingId: 7, paymentMethod: 'gcash' })));
  });

  it('opens QR check-in, pops to existing tabs, and selects My Bookings on request', async () => {
    mockParams = {
      bookingId: 7, amount: 105, startTime: new Date(Date.now() + 60_000).toISOString(),
      endTime: new Date(Date.now() + 3_600_000).toISOString(), rentalMode: 'fixed', paymentMethod: 'cash',
    };
    const confirmation = await render(<BookingConfirmed />);
    await fireEvent.press(confirmation.getByText('Scan to Check In'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('QRScanner', { mode: 'checkin', bookingId: 7 });
    await fireEvent.press(confirmation.getByText('View Booking'));
    expect(mockNavigation.popTo).toHaveBeenCalledWith('MainTabs', { screen: 'MyBookings' });
    await fireEvent.press(confirmation.getByLabelText('Go back'));
    expect(mockNavigation.popTo).toHaveBeenLastCalledWith('MainTabs');
  });

  it('keeps animation values attached when the check-in timer re-renders confirmation', async () => {
    jest.useFakeTimers();
    const AnimatedValue = Animated.Value;
    const animatedValues = jest.spyOn(Animated, 'Value').mockImplementation((value) => new AnimatedValue(value));
    try {
      const start = Date.now() + 15 * 60_000 + 10_000;
      mockParams = { bookingId: 7, startTime: new Date(start).toISOString(), endTime: new Date(start + 3_600_000).toISOString(), rentalMode: 'fixed', paymentMethod: 'cash' };
      const confirmation = await render(<BookingConfirmed />);
      const valueCount = animatedValues.mock.calls.length;
      expect(confirmation.getByText(/Check-in available /).props.children).not.toBe('Check-in available now');
      await act(() => { jest.advanceTimersByTime(30_000); });
      expect(confirmation.getByText('Check-in available now')).toBeTruthy();
      expect(animatedValues).toHaveBeenCalledTimes(valueCount);
      await confirmation.unmount();
    } finally {
      animatedValues.mockRestore();
      jest.useRealTimers();
    }
  });
});
