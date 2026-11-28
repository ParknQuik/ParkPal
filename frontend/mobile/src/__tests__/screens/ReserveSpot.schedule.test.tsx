import React from 'react';
import { Platform } from 'react-native';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { ReserveSpot } from '../../screens/ReserveSpot';
import vehiclesReducer from '../../store/slices/vehiclesSlice';
import { behaviorAPI, marketplaceAPI, vehiclesAPI } from '../../services/api';

const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn(), navigate: mockNavigate }),
  useRoute: () => ({ params: { spotId: '42' } }),
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('../../services/api', () => ({
  behaviorAPI: { getStatus: jest.fn() },
  marketplaceAPI: { getListingById: jest.fn() },
  vehiclesAPI: { getVehicles: jest.fn() },
}));
jest.mock('../../store', () => ({
  useAppDispatch: require('react-redux').useDispatch,
  useAppSelector: require('react-redux').useSelector,
}));
jest.mock('../../context/ThemeContext', () => ({ useTheme: () => ({ colors: {
  appHeaderBackground: '#000', background: '#fff', surface: '#fff', surfaceSecondary: '#eee',
  border: '#ddd', textPrimary: '#111', textSecondary: '#555', textTertiary: '#777',
  primary: '#080', white: '#fff', black: '#000', warning: '#b80',
} }) }));
jest.mock('../../hooks/useStatusBarStyle', () => ({ useStatusBarStyle: () => 'dark' }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../../components/AppHeader', () => ({ AppHeader: () => null }));
jest.mock('../../components/AccountStanding', () => ({ AccountStanding: () => null }));
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: (props: object) => require('react').createElement(require('react-native').View, props),
  DateTimePickerAndroid: { open: jest.fn() },
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');

const date = (day: number, hours: number, minutes = 0) => new Date(2026, 6, day, hours, minutes);
const mockOpen = jest.mocked(DateTimePickerAndroid.open);

const renderScreen = async () => {
  const store = configureStore({ reducer: { vehicles: vehiclesReducer } });
  const screen = await render(<Provider store={store}><ReserveSpot /></Provider>);
  await waitFor(() => expect(screen.getByLabelText('Toyota Corolla, ABC-7')).toBeTruthy());
  return screen;
};

const confirmNativeSelection = (selected: Date) => {
  mockOpen.mock.lastCall?.[0].onValueChange?.({
    nativeEvent: { timestamp: selected.getTime(), utcOffset: -selected.getTimezoneOffset() },
  }, selected);
};

describe('ReserveSpot schedule', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(date(16, 10));
    jest.replaceProperty(Platform, 'OS', 'ios');
    (marketplaceAPI.getListingById as jest.Mock).mockResolvedValue({ data: { id: 42, title: 'Sample Spot', price: 100 } });
    (behaviorAPI.getStatus as jest.Mock).mockResolvedValue({ data: null });
    (vehiclesAPI.getVehicles as jest.Mock).mockResolvedValue({ data: [
      { id: 7, make: 'Toyota', model: 'Corolla', licensePlate: 'ABC-7' },
    ] });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('opens the iOS date picker for each field and marks only that field as expanded', async () => {
    const screen = await renderScreen();
    const entryDate = screen.getByRole('button', { name: 'Entry Date' });
    const exitDate = screen.getByRole('button', { name: 'Exit Date' });

    await fireEvent.press(entryDate);
    expect(entryDate.props.accessibilityState.expanded).toBe(true);
    expect(screen.getByTestId('startDate-date-picker').props.mode).toBe('date');

    await fireEvent.press(exitDate);
    expect(entryDate.props.accessibilityState.expanded).toBe(false);
    expect(exitDate.props.accessibilityState.expanded).toBe(true);
    expect(screen.queryByTestId('startDate-date-picker')).toBeNull();
    expect(screen.getByTestId('endDate-date-picker').props.mode).toBe('date');
  });

  it('opens the iOS time spinner for the tapped field and applies edits only on Done', async () => {
    const screen = await renderScreen();
    const entryTime = () => screen.getByRole('button', { name: 'Entry Time' }).props.accessibilityValue.text;
    const exitTime = () => screen.getByRole('button', { name: 'Exit Time' }).props.accessibilityValue.text;
    expect(screen.getByRole('radio', { name: '1 hour', checked: true })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Entry Time' }));
    const entryPicker = screen.getByTestId('startDate-time-picker');
    expect(entryPicker.props).toMatchObject({ mode: 'time', display: 'spinner', value: date(16, 10) });
    await fireEvent(entryPicker, 'onValueChange', {}, date(16, 12));
    expect(entryTime()).toBe('10:00 AM');
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(entryTime()).toBe('12:00 PM');
    expect(exitTime()).toBe('01:00 PM');

    await fireEvent.press(screen.getByRole('button', { name: 'Exit Time' }));
    expect(screen.queryByTestId('startDate-time-picker')).toBeNull();
    await fireEvent(screen.getByTestId('endDate-time-picker'), 'onValueChange', {}, date(16, 14));
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('endDate-time-picker')).toBeNull();
    expect(exitTime()).toBe('01:00 PM');
    expect(screen.getByRole('radio', { name: '1 hour', checked: true })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Exit Time' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('radio', { name: '1 hour', checked: true })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Exit Time' }));
    await fireEvent(screen.getByTestId('endDate-time-picker'), 'onValueChange', {}, date(16, 14));
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(exitTime()).toBe('02:00 PM');
    expect(screen.queryAllByRole('radio', { name: /mins|hours?/, checked: true })).toHaveLength(0);

    await fireEvent.press(screen.getByRole('button', { name: 'Entry Time' }));
    await fireEvent(screen.getByTestId('startDate-time-picker'), 'onValueChange', {}, date(16, 13));
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(exitTime()).toBe('02:00 PM');
    await fireEvent.press(screen.getByRole('radio', { name: '2 hours' }));
    expect(exitTime()).toBe('03:00 PM');
  });

  it('opens Android time dialogs immediately and keeps confirmed values when dismissed', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const screen = await renderScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Entry Time' }));
    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'time', value: date(16, 10) }));
    // The Android picker only invokes onValueChange when the driver confirms a value.
    mockOpen.mock.lastCall?.[0].onDismiss?.();
    expect(screen.getByRole('button', { name: 'Entry Time', value: { text: '10:00 AM' } })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Exit Time' }));
    expect(mockOpen).toHaveBeenCalledTimes(2);
    expect(mockOpen).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'time', value: date(16, 11) }));
    mockOpen.mock.lastCall?.[0].onDismiss?.();
    expect(screen.getByRole('radio', { name: '1 hour', checked: true })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Exit Time' }));
    await act(() => confirmNativeSelection(date(16, 11)));
    expect(screen.getByRole('radio', { name: '1 hour', checked: true })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Exit Time' }));
    await act(() => confirmNativeSelection(date(16, 13)));
    expect(screen.getByRole('button', { name: 'Exit Time', value: { text: '01:00 PM' } })).toBeTruthy();
    expect(screen.getByRole('radio', { name: '1 hour', checked: false })).toBeTruthy();
  });

  it('keeps the Android date-to-time flow and bills a 30-minute reservation as one hour across midnight', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const screen = await renderScreen();
    await fireEvent.press(screen.getByRole('radio', { name: '30 mins' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Entry Date' }));
    expect(mockOpen).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'date', value: date(16, 10) }));
    mockOpen.mock.lastCall?.[0].onDismiss?.();
    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Entry Date', value: { text: 'Jul 16, 2026' } })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Entry Date' }));
    await act(() => confirmNativeSelection(date(17, 0)));
    expect(mockOpen).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'time', value: date(17, 10) }));
    mockOpen.mock.lastCall?.[0].onDismiss?.();
    expect(screen.getByRole('button', { name: 'Entry Date', value: { text: 'Jul 17, 2026' } })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Exit Date', value: { text: 'Jul 17, 2026' } })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Exit Time', value: { text: '10:30 AM' } })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Entry Time' }));
    await act(() => confirmNativeSelection(date(17, 23, 45)));
    expect(screen.getByRole('radio', { name: '30 mins', checked: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Exit Date', value: { text: 'Jul 18, 2026' } })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Exit Time', value: { text: '12:15 AM' } })).toBeTruthy();

    await fireEvent.press(screen.getByText('Confirm & Pay ₱130.00'));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('Payment', expect.objectContaining({
      startTime: date(17, 23, 45).toISOString(),
      endTime: date(18, 0, 15).toISOString(),
      amount: 130,
      rentalMode: 'fixed',
      vehicleId: 7,
    })));
  });

  it.each([
    ['3 hours', '01:00 PM', '01:00 AM', 1, 340],
    ['4 hours', '02:00 PM', '02:00 AM', 2, 445],
  ])('sets the exit time and price for %s, including after an entry change across midnight', async (
    label, initialExitTime, nextDayExitTime, nextDayExitHour, amount,
  ) => {
    const screen = await renderScreen();
    await fireEvent.press(screen.getByRole('radio', { name: label }));
    expect(screen.getByRole('button', { name: 'Exit Time', value: { text: initialExitTime } })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Entry Time' }));
    await fireEvent(screen.getByTestId('startDate-time-picker'), 'onValueChange', {}, date(16, 22));
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('radio', { name: label, checked: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Exit Date', value: { text: 'Jul 17, 2026' } })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Exit Time', value: { text: nextDayExitTime } })).toBeTruthy();

    await fireEvent.press(screen.getByText(`Confirm & Pay ₱${amount.toFixed(2)}`));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('Payment', expect.objectContaining({
      startTime: date(16, 22).toISOString(),
      endTime: date(17, nextDayExitHour).toISOString(),
      amount,
      rentalMode: 'fixed',
    })));
  });

  it('hides duration presets and exit fields in Open Time', async () => {
    const screen = await renderScreen();
    await fireEvent.press(screen.getByRole('radio', { name: '2 hours' }));
    await fireEvent.press(screen.getByText('Open Time'));
    expect(screen.queryAllByRole('radio', { name: /mins|hours?/ })).toHaveLength(0);
    expect(screen.queryByRole('header', { name: 'Duration' })).toBeNull();
    expect(screen.queryByRole('header', { name: 'Exit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Exit Date' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Exit Time' })).toBeNull();
    expect(screen.getByText('Estimated max (12hrs)')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Entry Time' }));
    await fireEvent(screen.getByTestId('startDate-time-picker'), 'onValueChange', {}, date(16, 11));
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    await fireEvent.press(screen.getByText('Confirm & Pay ₱1285.00'));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('Payment', expect.objectContaining({
      startTime: date(16, 11).toISOString(),
      endTime: date(16, 12).toISOString(),
      amount: 1285,
      rentalMode: 'open',
      maxDuration: 12,
    })));

    await fireEvent.press(screen.getByText('Fixed Duration'));
    expect(screen.getByRole('radio', { name: '2 hours', checked: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Exit Time', value: { text: '01:00 PM' } })).toBeTruthy();
  });
});
