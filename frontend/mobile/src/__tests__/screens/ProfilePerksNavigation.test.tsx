import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ProfileScreen } from '../../screens/ProfileScreen';

const mockNavigate = jest.fn();
const mockDispatch = jest.fn();

jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../../store', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) => selector({
    auth: { token: 'driver-session', user: { name: 'Driver', email: 'driver@example.com', totalBookings: 2 } },
    settings: { themeMode: 'system' },
  }),
}));
jest.mock('../../context/ThemeContext', () => ({ useTheme: () => ({ colors: {
  background: '#fff', surface: '#fff', primary: '#080', white: '#fff',
  textPrimary: '#111', textSecondary: '#555', textTertiary: '#777', border: '#ddd',
  accentYellow: '#fc0', accentOrange: '#f80', info: '#08f', error: '#c00',
} }) }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }));
jest.mock('../../services/profilePhotoUpload', () => ({ uploadProfilePhoto: jest.fn() }));
jest.mock('../../store/slices/authSlice', () => ({
  refreshCurrentProfile: () => ({ type: 'auth/refreshCurrentProfile' }),
}));
jest.mock('react-native/Libraries/Components/RefreshControl/RefreshControl', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: (props: object) => <View testID="refresh-control" {...props} /> };
});

it('opens the single Perks route from the profile entry and card', async () => {
  const screen = await render(<ProfileScreen />);
  const perks = screen.getAllByText('Perks');
  expect(perks).toHaveLength(2);
  expect(screen.queryByText('Points History')).toBeNull();
  expect(screen.queryByText('Referrals')).toBeNull();
  await fireEvent.press(perks[0]);
  await fireEvent.press(perks[1]);
  expect(mockNavigate).toHaveBeenNthCalledWith(1, 'Perks');
  expect(mockNavigate).toHaveBeenNthCalledWith(2, 'Perks');
});

it('shows local refresh progress and lets the driver retry after a recoverable failure', async () => {
  let fail!: (error: Error) => void;
  mockDispatch.mockReturnValueOnce({
    unwrap: () => new Promise((_, reject) => { fail = reject; }),
  }).mockReturnValueOnce({ unwrap: () => Promise.resolve() });

  const screen = await render(<ProfileScreen />);
  const refresh = () => screen.getByTestId('refresh-control');
  await act(() => { refresh().props.onRefresh(); });
  expect(refresh().props.refreshing).toBe(true);
  await act(() => fail(new Error('Network request failed')));
  expect(refresh().props.refreshing).toBe(false);
  expect(screen.getByRole('alert')).toHaveTextContent('Unable to refresh your profile.');
  expect(screen.getByText('driver@example.com')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: 'Retry profile refresh' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(mockDispatch).toHaveBeenCalledTimes(2);
});
