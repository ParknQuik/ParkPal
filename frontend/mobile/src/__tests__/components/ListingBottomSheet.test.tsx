import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { ListingBottomSheet } from '../../components/ListingBottomSheet';
import * as Haptics from 'expo-haptics';

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
}));

jest.mock('expo-image', () => ({ Image: 'Image' }));

jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({ colors: {
    border: '#ddd', surface: '#fff', textPrimary: '#111', textSecondary: '#555',
    textTertiary: '#777', primary: '#080', white: '#fff', warning: '#f90',
  } }),
}));

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

it('keeps sheet movement and closing working when selection haptics reject', async () => {
  (Haptics.selectionAsync as jest.Mock).mockRejectedValue(new Error('native haptics unavailable'));
  const onClose = jest.fn();
  const { getByLabelText, getByText, queryByText } = await render(
    <ListingBottomSheet
      listing={{ id: 1, title: 'Host Garage', pricePerHour: 50 }}
      zoneAvailability={null}
      onViewDetails={jest.fn()}
      onDirections={jest.fn()}
      onQuickBook={jest.fn()}
      onClose={onClose}
    />
  );

  expect(getByText('Host Garage')).toBeTruthy();
  expect(queryByText('Book Now')).toBeNull();
  await fireEvent.press(getByText('Expand preview'));
  expect(getByText('Book Now')).toBeTruthy();
  await waitFor(() => expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1));
  await fireEvent.press(getByLabelText('Close preview'));
  expect(onClose).toHaveBeenCalledTimes(1);
});
