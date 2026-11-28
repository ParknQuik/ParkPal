import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { AddVehicleWizardScreen } from '../../screens/AddVehicleWizardScreen';
import { vehiclesAPI } from '../../services/api';
import { darkColors, lightColors } from '../../theme';

let mockColors: typeof lightColors | typeof darkColors = lightColors;
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn() }),
  useRoute: () => ({ params: { vehicleId: 1 } }),
}));
jest.mock('../../services/api', () => ({ vehiclesAPI: { getVehicle: jest.fn() } }));
jest.mock('../../store', () => ({ useAppDispatch: () => jest.fn(), useAppSelector: () => ([]) }));
jest.mock('../../context/ThemeContext', () => ({ useTheme: () => ({ colors: mockColors }) }));
jest.mock('../../hooks/useStatusBarStyle', () => ({ useStatusBarStyle: () => 'dark' }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'MaterialCommunityIcons' }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Circle: 'Circle', Path: 'Path' }));

it.each([
  { theme: 'light', colors: lightColors },
  { theme: 'dark', colors: darkColors },
])('updates the preview and swatch selection in the $theme theme', async ({ colors }) => {
  mockColors = colors;
  jest.mocked(vehiclesAPI.getVehicle).mockResolvedValue({ data: {
    make: 'Toyota', model: 'Vios', year: 2025, color: 'White', licensePlate: 'ABC-1234', isDefault: false,
  } } as never);
  const screen = await render(<AddVehicleWizardScreen />);
  await waitFor(() => expect(screen.getByLabelText('Brand: Toyota')).toBeTruthy());
  await fireEvent.press(screen.getByText('Continue'));
  const getPreviewBody = () => screen.getByTestId('vehicle-preview-body', { includeHiddenElements: true });

  expect(screen.getByRole('button', { name: 'White', selected: true })).toBeTruthy();
  expect(screen.getByText('White')).toBeVisible();
  expect(getPreviewBody().props).toMatchObject({ fill: '#FFFFFF', stroke: colors.textSecondary });
  expect(screen.queryByTestId('vehicle-preview-body')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Black' }));
  expect(screen.getByRole('button', { name: 'Black', selected: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'White', selected: false })).toBeTruthy();
  expect(screen.getByText('Black')).toBeVisible();
  expect(getPreviewBody().props.fill).toBe('#000000');

  await fireEvent.press(screen.getByRole('button', { name: 'White' }));
  expect(screen.getByRole('button', { name: 'White', selected: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Black', selected: false })).toBeTruthy();
  expect(screen.getByText('White')).toBeVisible();
  expect(getPreviewBody().props.fill).toBe('#FFFFFF');
});
