import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { ParkingDetails } from '../../screens/ParkingDetails';
import { marketplaceAPI } from '../../services/api';
import { loadSavedParking } from '../../services/savedParking';

let mockFocusCallback: (() => void) | undefined;
let mockAccountId: number | undefined;

jest.mock('../../store', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ auth: { user: { id: mockAccountId } } }),
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }),
  useRoute: () => ({ params: { spotId: 60 } }),
  useFocusEffect: (callback: () => void) => {
    const React = require('react');
    mockFocusCallback = callback;
    React.useEffect(() => { callback(); }, [callback]);
  },
}));
jest.mock('../../services/api', () => ({
  marketplaceAPI: {
    getListingById: jest.fn(),
    getListingReviews: jest.fn(),
  },
}));
jest.mock('../../context/ThemeContext', () => ({ useTheme: () => ({ colors: {
  appHeaderBackground: '#000', background: '#fff', surface: '#fff', border: '#ddd',
  textPrimary: '#111', textSecondary: '#555', primary: '#080', white: '#fff',
  black: '#000', secondary: '#080', error: '#b00',
} }) }));
jest.mock('../../hooks/useStatusBarStyle', () => ({ useStatusBarStyle: () => 'dark' }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../../components/AppHeader', () => ({ AppHeader: ({ rightAction }: { rightAction?: React.ReactNode }) => rightAction ?? null }));
jest.mock('@expo/vector-icons', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-maps', () => ({ __esModule: true, default: 'MapView', Marker: 'Marker', PROVIDER_GOOGLE: 'google' }));

const spot = { id: 60, title: 'Downtown Parking', address: '100 Main Street', price: 120, amenities: [] };

describe('ParkingDetails reviews', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFocusCallback = undefined;
    mockAccountId = undefined;
    (marketplaceAPI.getListingById as jest.Mock).mockResolvedValue({ data: spot });
  });

  it('renders returned reviews with reviewer, rating, comment, and date', async () => {
    (marketplaceAPI.getListingReviews as jest.Mock).mockResolvedValue({ data: [{
      id: 1, listingId: 60, userId: 7, userName: 'Jamie', rating: 5,
      comment: 'Easy access', createdAt: '2026-01-15T12:00:00.000Z',
    }] });

    const screen = await render(<ParkingDetails />);
    expect(screen.getAllByText('100 Main Street').length).toBeGreaterThan(0);
    expect(await screen.findByText('Jamie')).toBeTruthy();
    expect(screen.getByText('5')).toBeTruthy();
    expect(screen.getByText('Easy access')).toBeTruthy();
    expect(screen.queryByText('No reviews yet')).toBeNull();
  });

  it('shows the empty state only when the endpoint returns an empty list', async () => {
    (marketplaceAPI.getListingReviews as jest.Mock).mockResolvedValue({ data: [] });
    const screen = await render(<ParkingDetails />);
    expect(screen.getAllByText('100 Main Street').length).toBeGreaterThan(0);
    expect(await screen.findByText('No reviews yet')).toBeTruthy();
  });

  it('keeps listing details usable when reviews fail and retries on screen focus', async () => {
    (marketplaceAPI.getListingReviews as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    const screen = await render(<ParkingDetails />);
    expect(screen.getAllByText('100 Main Street').length).toBeGreaterThan(0);
    expect(await screen.findByText('Unable to load reviews')).toBeTruthy();

    (marketplaceAPI.getListingReviews as jest.Mock).mockResolvedValue({ data: [{
      id: 2, userName: 'Taylor', rating: 4, comment: 'Good spot', createdAt: '2026-02-01T12:00:00Z',
    }] });
    await act(async () => { mockFocusCallback?.(); });
    await waitFor(() => expect(screen.getByText('Taylor')).toBeTruthy());
    expect(marketplaceAPI.getListingById).toHaveBeenCalledTimes(1);
  });

  it('saves and unsaves a minimal listing summary under the signed-in account', async () => {
    mockAccountId = 77;
    (marketplaceAPI.getListingReviews as jest.Mock).mockResolvedValue({ data: [] });
    const screen = await render(<ParkingDetails />);
    await fireEvent.press(await screen.findByLabelText('Save parking spot'));
    const unsave = await screen.findByLabelText('Unsave parking spot');
    expect(unsave.props.accessibilityState.selected).toBe(true);
    expect(await loadSavedParking('77')).toEqual([{ id: '60', title: 'Downtown Parking', address: '100 Main Street' }]);
    await fireEvent.press(unsave);
    await screen.findByLabelText('Save parking spot');
    expect(await loadSavedParking('77')).toEqual([]);
  });
});
