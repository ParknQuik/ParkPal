import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Camera, CameraView } from 'expo-camera';
import * as Location from 'expo-location';
import { QRScannerScreen } from '../../screens/QRScannerScreen';
import { marketplaceAPI } from '../../services/api';

let mockRouteParams: { mode: 'checkin' | 'checkout' | 'walkin'; bookingId?: number; sessionId?: number; listingTitle?: string; listingAddress?: string; hourlyRate?: number; walkInSession?: any } | undefined = { mode: 'checkin', bookingId: 42 };
const mockGoBack = jest.fn();

jest.mock('expo-camera', () => ({
  Camera: { requestCameraPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }) },
  CameraView: jest.fn(({ onBarcodeScanned }: any) => {
    const { Text } = require('react-native');
    return <Text testID="camera" onPress={() => onBarcodeScanned?.({ data: 'PARKPAL:1:123:sig' })}>Scan</Text>;
  }),
}));
jest.mock('expo-location', () => ({
  Accuracy: { High: 6 },
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: mockGoBack, navigate: jest.fn() }),
  useRoute: () => ({ params: mockRouteParams }),
}));
jest.mock('../../store', () => ({ useAppDispatch: () => jest.fn(), useAppSelector: (selector: any) => selector({ vehicles: { vehicles: [] } }) }));
jest.mock('../../store/slices/vehiclesSlice', () => ({ getVehicles: jest.fn() }));
jest.mock('../../services/paymongoCheckout', () => ({ completePayMongoCheckout: jest.fn() }));
jest.mock('../../services/api', () => ({ marketplaceAPI: { qrCheckIn: jest.fn(), qrCheckOut: jest.fn(), previewWalkIn: jest.fn(), startWalkIn: jest.fn() }, paymentAPI: { createPaymentIntent: jest.fn() } }));
jest.mock('../../context/ThemeContext', () => ({ useTheme: () => ({ colors: new Proxy({}, { get: () => '#fff' }) }) }));
jest.mock('../../hooks/useStatusBarStyle', () => ({ useStatusBarStyle: () => 'light' }));
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));

const permission = Location.requestForegroundPermissionsAsync as jest.Mock;
const position = Location.getCurrentPositionAsync as jest.Mock;
const checkIn = marketplaceAPI.qrCheckIn as jest.Mock;
const checkOut = marketplaceAPI.qrCheckOut as jest.Mock;
const previewWalkIn = marketplaceAPI.previewWalkIn as jest.Mock;
const startWalkIn = marketplaceAPI.startWalkIn as jest.Mock;
const checkInTime = '2026-11-20T01:00:00.000Z';

beforeEach(() => {
  jest.clearAllMocks();
  mockRouteParams = { mode: 'checkin', bookingId: 42 };
  permission.mockResolvedValue({ status: 'granted' });
  position.mockResolvedValue({ coords: { latitude: 14.5, longitude: 121.1 } });
  checkIn.mockResolvedValue({ data: { session: { id: 7 } } });
  checkOut.mockResolvedValue({ data: { totalAmount: 50, durationMinutes: 60 } });
  previewWalkIn.mockResolvedValue({ data: { listing: { id: 3, title: 'Market Street' }, hourlyRate: 40, vehicles: [{ id: 9, make: 'Honda', model: 'City', licensePlate: 'ABC123', isActive: true }] } });
  startWalkIn.mockResolvedValue({ data: {
    booking: { id: 21, slot: { id: 3, title: 'Market Street North', address: '100 Market Street' } },
    session: { id: 31, checkInTime, agreedHourlyRate: 40 },
    hourlyRate: 40,
  } });
});

const scan = async () => {
  const screen = await render(<QRScannerScreen />);
  await waitFor(() => screen.getByTestId('camera'));
  await fireEvent.press(screen.getByTestId('camera'));
  return screen;
};

it('sends fresh coordinates with QR and booking ID', async () => {
  const screen = await scan();
  await waitFor(() => expect(checkIn).toHaveBeenCalledWith({
    qrData: 'PARKPAL:1:123:sig', bookingId: 42, userLat: 14.5, userLon: 121.1,
  }));
  expect(screen.getByText('Check-in Successful!')).toBeTruthy();
  expect(screen.getByText('Scan to Check In')).toBeTruthy();
});

it('explains denied location permission without submitting', async () => {
  permission.mockResolvedValue({ status: 'denied' });
  const screen = await scan();
  await waitFor(() => expect(screen.getByText('Location Permission Needed')).toBeTruthy());
  expect(position).not.toHaveBeenCalled();
  expect(checkIn).not.toHaveBeenCalled();
});

it('explains unavailable location without submitting', async () => {
  position.mockRejectedValue(new Error('unavailable'));
  const screen = await scan();
  await waitFor(() => expect(screen.getByText('Location Unavailable')).toBeTruthy());
  expect(checkIn).not.toHaveBeenCalled();
});

it('shows API validation details', async () => {
  checkIn.mockRejectedValue({ response: { data: { error: 'Validation failed', details: [{ message: 'User latitude is required' }] } } });
  const screen = await scan();
  await waitFor(() => expect(screen.getByText('User latitude is required')).toBeTruthy());
});

it('sends booking ID and scanned QR at checkout', async () => {
  mockRouteParams = { mode: 'checkout', bookingId: 28 };
  const screen = await scan();
  await waitFor(() => expect(checkOut).toHaveBeenCalledWith({
    bookingId: 28, qrData: 'PARKPAL:1:123:sig',
  }));
  expect(screen.getByText('Check-out Successful!')).toBeTruthy();
  expect(screen.getByText('Scan to Check Out')).toBeTruthy();
});

it('shows the checkout API verification error', async () => {
  mockRouteParams = { mode: 'checkout', bookingId: 28 };
  checkOut.mockRejectedValue({ response: { data: { error: 'QR code does not match this parking space' } } });
  const screen = await scan();
  await waitFor(() => expect(screen.getByText('QR code does not match this parking space')).toBeTruthy());
});

it('explains a missing booking ID without submitting checkout', async () => {
  mockRouteParams = { mode: 'checkout' };
  const screen = await scan();
  await waitFor(() => expect(screen.getByText('No booking ID provided. Please go back and try again.')).toBeTruthy());
  expect(checkOut).not.toHaveBeenCalled();
});

it('goes back from the walk-in scanner through the stack', async () => {
  mockRouteParams = { mode: 'walkin' };
  const screen = await render(<QRScannerScreen />);

  expect(await screen.findByText('Scan QR Code')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
  expect(mockGoBack).toHaveBeenCalledTimes(1);
});

it('uses the same flashlight state for both controls and the camera', async () => {
  mockRouteParams = undefined;
  const screen = await render(<QRScannerScreen />);
  expect(await screen.findByText('Scan QR Code')).toBeTruthy();

  const getFlashlights = (checked: boolean) => screen.getAllByRole('switch', {
    name: 'Camera flashlight',
    checked,
  });
  expect(getFlashlights(false)).toHaveLength(2);
  expect(jest.mocked(CameraView).mock.lastCall?.[0].enableTorch).toBe(false);

  const [headerFlashlight] = getFlashlights(false);
  await fireEvent.press(headerFlashlight);

  expect(getFlashlights(true)).toHaveLength(2);
  expect(jest.mocked(CameraView).mock.lastCall?.[0].enableTorch).toBe(true);

  const [, bottomFlashlight] = getFlashlights(true);
  await fireEvent.press(bottomFlashlight);

  expect(getFlashlights(false)).toHaveLength(2);
  expect(jest.mocked(CameraView).mock.lastCall?.[0].enableTorch).toBe(false);
});

it('previews a bookable QR and confirms the rental with a Done button after it starts', async () => {
  mockRouteParams = { mode: 'walkin' };
  const screen = await scan();
  await waitFor(() => expect(marketplaceAPI.previewWalkIn).toHaveBeenCalledWith({ qrData: 'PARKPAL:1:123:sig', userLat: 14.5, userLon: 121.1 }));
  expect(screen.getByText('Confirm this space')).toBeTruthy();
  expect(marketplaceAPI.startWalkIn).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Start rental now'));
  await waitFor(() => expect(marketplaceAPI.startWalkIn).toHaveBeenCalledWith({
    qrData: 'PARKPAL:1:123:sig', userLat: 14.5, userLon: 121.1, vehicleId: 9, expectedHourlyRate: 40,
  }));
  expect(await screen.findByText('Rental is active')).toBeTruthy();
  const startTime = new Date(checkInTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  expect(screen.getByText('Market Street North')).toBeTruthy();
  expect(screen.getByText(`Started ${startTime} · ₱40.00/hour`)).toBeTruthy();
  expect(screen.getByText(/Check out from My Bookings/)).toBeTruthy();
  expect(screen.queryByTestId('camera')).toBeNull();
  expect(screen.queryByText('Enter Code Manually')).toBeNull();
  expect(screen.queryByText(/Check out · Pay/)).toBeNull();
  expect(checkOut).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
  expect(mockGoBack).toHaveBeenCalledTimes(1);
});

it('keeps the preview address after starting when the response has no listing details', async () => {
  mockRouteParams = { mode: 'walkin' };
  previewWalkIn.mockResolvedValueOnce({ data: {
    listing: { id: 3, address: '100 Market Street' },
    hourlyRate: 40,
    vehicles: [{ id: 9, make: 'Honda', model: 'City', licensePlate: 'ABC123' }],
  } });
  startWalkIn.mockResolvedValueOnce({ data: { booking: { id: 21 }, session: { id: 31, checkInTime } } });

  const screen = await scan();
  await fireEvent.press(await screen.findByText('Start rental now'));

  expect(await screen.findByText('Rental is active')).toBeTruthy();
  expect(screen.getByText('100 Market Street')).toBeTruthy();
  expect(screen.getByText(/₱40.00\/hour/)).toBeTruthy();
});

it('shows the API message for a QR preview rejected with 400', async () => {
  mockRouteParams = { mode: 'walkin' };
  previewWalkIn.mockRejectedValueOnce({
    message: 'Request failed with status code 400',
    response: { status: 400, data: { message: 'QR code has expired' } },
  });

  const screen = await scan();

  expect(await screen.findByText('Couldn’t verify this QR code')).toBeTruthy();
  expect(screen.getByText('QR code has expired')).toBeTruthy();
  expect(screen.queryByText('Space unavailable')).toBeNull();
});

it.each([
  ['LISTING_PAUSED', 'Listing is paused'],
  ['SLOT_UNAVAILABLE', 'Parking space is not available'],
])('shows Space unavailable for a preview error with code %s', async (code, error) => {
  mockRouteParams = { mode: 'walkin' };
  previewWalkIn.mockRejectedValueOnce({ response: { status: 409, data: { code, error } } });

  const screen = await scan();

  expect(await screen.findByText('Space unavailable')).toBeTruthy();
  expect(screen.getByText(error)).toBeTruthy();
});

it('uses plain fallback copy for an HTTP preview error without a usable message', async () => {
  mockRouteParams = { mode: 'walkin' };
  previewWalkIn.mockRejectedValueOnce({
    message: 'Request failed with status code 400',
    response: { status: 400, data: { error: {}, message: ' ' } },
  });

  const screen = await scan();

  expect(await screen.findByText('Couldn’t verify this QR code')).toBeTruthy();
  expect(screen.getByText('Scan the QR code again or ask the host for help.')).toBeTruthy();
  expect(screen.queryByText('Request failed with status code 400')).toBeNull();
});

it('shows the API message when a walk-in rental cannot start', async () => {
  mockRouteParams = { mode: 'walkin' };
  startWalkIn.mockRejectedValueOnce({
    message: 'Request failed with status code 400',
    response: { status: 400, data: { message: 'QR code has expired' } },
  });

  const screen = await scan();
  await screen.findByText('Confirm this space');
  await fireEvent.press(screen.getByText('Start rental now'));

  expect(await screen.findByText('Rental did not start')).toBeTruthy();
  expect(screen.getByText('QR code has expired')).toBeTruthy();
});

it.each([
  ['cash', 'Check out · Pay cash', 'Cash due to the host: ₱50.00'],
  ['digital', 'Check out · Pay digitally', 'Choose digital payment'],
])('resumes an active walk-in session from bookings and checks out with %s', async (paymentMethod, buttonLabel, settlementText) => {
  mockRouteParams = {
    mode: 'walkin', bookingId: 21, sessionId: 31,
    listingTitle: 'Market Street', listingAddress: '100 Market Street', hourlyRate: 40,
    walkInSession: { id: 31, status: 'active', checkInTime, agreedHourlyRate: 40 },
  };
  const screen = await render(<QRScannerScreen />);
  expect(await screen.findByText('Rental is active')).toBeTruthy();
  expect(screen.getByText('Market Street')).toBeTruthy();
  expect(screen.getByText('Check out · Pay cash')).toBeTruthy();
  expect(screen.getByText('Check out · Pay digitally')).toBeTruthy();
  expect(screen.queryByTestId('camera')).toBeNull();
  expect(Camera.requestCameraPermissionsAsync).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByText(buttonLabel));
  expect(await screen.findByText('Scan to Check Out')).toBeTruthy();
  await fireEvent.press(await screen.findByTestId('camera'));
  await waitFor(() => expect(checkOut).toHaveBeenCalledWith({
    sessionId: 31, qrData: 'PARKPAL:1:123:sig', paymentMethod,
  }));
  expect(await screen.findByText('Checked out')).toBeTruthy();
  expect(screen.getByText(settlementText)).toBeTruthy();
});
