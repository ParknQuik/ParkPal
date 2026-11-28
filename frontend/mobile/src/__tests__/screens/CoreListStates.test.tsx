import React from 'react';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { Keyboard } from 'react-native';
import { usePanGesture } from 'react-native-gesture-handler';
import { HomeDashboard } from '../../screens/HomeDashboard';
import { MyBookingsScreen } from '../../screens/MyBookingsScreen';
import { MyVehiclesScreen } from '../../screens/MyVehiclesScreen';
import { useAppDispatch, useAppSelector } from '../../store';
import { searchHomeListings, getMyBookings } from '../../store/slices/marketplaceSlice';
import { fetchBehaviorStatus } from '../../store/slices/behaviorSlice';
import { getCurrentLocation } from '../../store/slices/locationSlice';
import { getVehicles, setDefaultVehicle } from '../../store/slices/vehiclesSlice';
import { borderRadius } from '../../theme';
import { lightColors } from '../../theme/colors';

const mockNavigate = jest.fn();
let mockIsConnected = true;

jest.mock('../../hooks/useNetworkStatus', () => ({
  useNetworkStatus: () => ({ isConnected: mockIsConnected }),
}));

jest.mock('../../store', () => ({
  useAppDispatch: jest.fn(),
  useAppSelector: jest.fn(),
}));

jest.mock('../../store/slices/marketplaceSlice', () => ({
  searchHomeListings: jest.fn(),
  getMyBookings: jest.fn(),
}));

jest.mock('../../store/slices/behaviorSlice', () => ({
  fetchBehaviorStatus: jest.fn(),
}));

jest.mock('../../store/slices/locationSlice', () => ({
  getCurrentLocation: jest.fn(),
}));

jest.mock('../../store/slices/vehiclesSlice', () => ({
  getVehicles: jest.fn(),
  deleteVehicle: jest.fn(),
  setDefaultVehicle: jest.fn(),
}));


jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    goBack: jest.fn(),
    navigate: mockNavigate,
  }),
  useFocusEffect: jest.fn(),
}));

jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: require('react-native').View,
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
  usePanGesture: jest.fn((gesture) => gesture),
  useTapGesture: (gesture: unknown) => gesture,
  useCompetingGestures: (...gestures: unknown[]) => gestures,
}));

jest.mock('../../services/api', () => ({
  marketplaceAPI: {
    getDiscoveryCandidates: jest.fn(),
    autocompletePlaces: jest.fn(),
    resolvePlace: jest.fn(),
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, left: 0, bottom: 0, right: 0 }),
}));

jest.mock('expo-status-bar', () => ({
  StatusBar: () => null,
}));

jest.mock('expo-image', () => ({
  Image: 'Image',
}));

jest.mock('react-native/Libraries/Components/RefreshControl/RefreshControl', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: (props: object) => <View testID="refresh-control" {...props} /> };
});

jest.mock('@expo/vector-icons', () => {
  const React = require('react');
  const { Text } = require('react-native');

  const Icon = ({ name, color }: { name?: string; color?: string }) => (
    <Text style={{ color }}>{name}</Text>
  );

  return {
    MaterialIcons: Icon,
    MaterialCommunityIcons: Icon,
  };
});

jest.mock('../../components/SkeletonLoader', () => {
  const React = require('react');
  const { View } = require('react-native');

  return {
    SkeletonLoader: ({ style }: { style?: object }) => <View style={style} />,
  };
});

jest.mock('../../utils/haptics', () => ({
  haptics: {
    light: jest.fn(),
    medium: jest.fn(),
  },
}));

const mockUseAppDispatch = useAppDispatch as jest.Mock;
const mockUseAppSelector = useAppSelector as jest.Mock;
const mockSearchHomeListings = searchHomeListings as unknown as jest.Mock;
const mockGetMyBookings = getMyBookings as unknown as jest.Mock;
const mockFetchBehaviorStatus = fetchBehaviorStatus as unknown as jest.Mock;
const mockGetCurrentLocation = getCurrentLocation as unknown as jest.Mock;
const mockGetVehicles = getVehicles as unknown as jest.Mock;
const mockSetDefaultVehicle = setDefaultVehicle as unknown as jest.Mock;
const { marketplaceAPI } = require('../../services/api');
const mockGetDiscoveryCandidates = marketplaceAPI.getDiscoveryCandidates as jest.Mock;
const mockAutocompletePlaces = marketplaceAPI.autocompletePlaces as jest.Mock;
const mockResolvePlace = marketplaceAPI.resolvePlace as jest.Mock;
const makati = { id: 'makati', label: 'Makati, Metro Manila, Philippines', latitude: 14.55, longitude: 121.03 };
const suggestions = (...matches: { id: string; label: string }[]) => ({
  data: { data: { suggestions: matches.map(({ id, label }) => ({ id, label })) } },
});

const createAction = (type: string, payload?: unknown) => ({
  type,
  payload,
  unwrap: jest.fn().mockResolvedValue(payload),
});

const createRejectedAction = (type: string, error: Error) => ({
  type,
  unwrap: jest.fn().mockRejectedValue(error),
});

const homeListing = {
  id: 10,
  title: 'Bookable Garage',
  address: 'Bookable Garage',
  latitude: 14.5995,
  longitude: 120.9842,
  pricePerHour: 120,
  photos: [],
  amenities: ['cctv'],
  rating: 4.5,
  distance: 0.2,
  availability: true,
};

const baseState: any = {
  auth: {
    user: {
      id: 'user-1',
      name: 'Test User',
      totalSpent: 0,
    },
  },
  behavior: {
    status: null,
    loading: false,
    error: null,
    lastFetchedAt: null,
  },
  location: {
    currentLocation: {
      latitude: 14.5995,
      longitude: 120.9842,
    },
  },
  marketplace: {
    listings: [],
    bookings: [],
    myListings: [],
    filters: {
      sortBy: 'distance',
    },
    loading: false,
    error: null,
  },
  vehicles: {
    vehicles: [],
    loading: false,
    error: null,
  },
};

const setState = (overrides: Partial<typeof baseState>) => {
  const state = {
    ...baseState,
    ...overrides,
    auth: {
      ...baseState.auth,
      ...overrides.auth,
    },
    behavior: {
      ...baseState.behavior,
      ...overrides.behavior,
    },
    location: {
      ...baseState.location,
      ...overrides.location,
    },
    marketplace: {
      ...baseState.marketplace,
      ...overrides.marketplace,
    },
    vehicles: {
      ...baseState.vehicles,
      ...overrides.vehicles,
    },
  };

  mockUseAppSelector.mockImplementation((selector) => selector(state));
};

describe('core mobile list loading and failure states', () => {
  let mockDispatch: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsConnected = true;
    mockAutocompletePlaces.mockReset().mockResolvedValue(suggestions());
    mockResolvePlace.mockReset().mockResolvedValue({ data: { data: { place: {
      id: makati.id, latitude: makati.latitude, longitude: makati.longitude,
      attributions: [{ provider: 'Map data partner' }],
    } } } });

    mockDispatch = jest.fn((action) => action);
    mockUseAppDispatch.mockReturnValue(mockDispatch);

    mockSearchHomeListings.mockImplementation(() => createAction('marketplace/searchHomeListings', []));
    mockGetMyBookings.mockImplementation(() => createAction('marketplace/getMyBookings'));
    mockFetchBehaviorStatus.mockImplementation(() => createAction('behavior/fetchStatus'));
    mockGetCurrentLocation.mockImplementation(() => createAction('location/getCurrentLocation', {
      latitude: 14.5995,
      longitude: 120.9842,
    }));
    mockGetVehicles.mockImplementation(() => createAction('vehicles/getVehicles'));
    mockSetDefaultVehicle.mockImplementation((payload) => createAction('vehicles/setDefaultVehicle', payload));
    mockGetDiscoveryCandidates.mockReturnValue(new Promise(() => {}));
  });

  it('opens the walk-in scanner from the Home header', async () => {
    setState({});

    const { getByRole } = await render(<HomeDashboard />);
    const scanButton = getByRole('button', { name: 'Scan parking QR code' });

    expect(scanButton).toHaveStyle({ width: 48, height: 48 });
    await fireEvent.press(scanButton);
    expect(mockNavigate).toHaveBeenCalledWith('QRScanner', { mode: 'walkin' });
  });

  it('keeps matching bookable listings actionable while Places loads or fails', async () => {
    setState({});
    const listing = { ...homeListing, address: '101 Ayala Avenue', status: 'available' };
    const reserved = { ...listing, id: 99, title: 'Reserved Garage', status: 'reserved' };
    mockSearchHomeListings.mockReturnValue(createAction('marketplace/searchHomeListings', [listing, reserved]));
    mockAutocompletePlaces.mockRejectedValue(new Error('Provider unavailable'));
    const screen = await render(<HomeDashboard />);
    await fireEvent.changeText(screen.getByLabelText('Search places or parking'), 'garage');
    expect(screen.getByText('Looking up places…')).toBeTruthy();
    const name = 'Bookable Garage, 101 Ayala Avenue, ₱120.00/hr';
    expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Reserved Garage,/ })).toBeNull();
    expect(await screen.findByText('Unable to look up places. Please try again.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name }));
    expect(mockNavigate).toHaveBeenCalledWith('ParkingDetail', { spotId: String(homeListing.id) });
  });

  it('loads a destination on Home with GPS denied and retains filters on Near me', async () => {
    setState({ location: { currentLocation: null } });
    mockGetCurrentLocation.mockReturnValueOnce(createRejectedAction('location/getCurrentLocation', new Error('Denied')));
    mockSearchHomeListings.mockReturnValue(createAction('marketplace/searchHomeListings', [homeListing]));
    mockAutocompletePlaces.mockResolvedValue(suggestions(makati));
    const screen = await render(<HomeDashboard />);
    await fireEvent.press(screen.getByRole('button', { name: 'Filter parking' }));
    await fireEvent.press(screen.getByRole('button', { name: 'CCTV' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Apply filters' }));
    await fireEvent.changeText(screen.getByLabelText('Search places or parking'), 'Makati');
    await fireEvent.press(await screen.findByRole('button', { name: makati.label }));

    expect(mockResolvePlace).toHaveBeenCalledWith(makati.id, mockAutocompletePlaces.mock.calls[0][1]);
    expect(screen.getByText(`Parking near ${makati.label}`)).toBeTruthy();
    expect(screen.getByText('Map data partner')).toBeTruthy();
    expect(screen.getByLabelText('Search places or parking')).toHaveProp('value', '');
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockSearchHomeListings).toHaveBeenLastCalledWith({
      latitude: makati.latitude, longitude: makati.longitude, radius: 3, status: 'available', amenities: ['cctv'],
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Near me' }));
    await waitFor(() => expect(mockSearchHomeListings).toHaveBeenLastCalledWith({
      latitude: 14.5995, longitude: 120.9842, radius: 3, amenities: ['cctv'],
    }));
    expect(screen.getByText('Parking near you')).toBeTruthy();
  });

  it('ignores older predictions and resolutions and starts a fresh Google session after selection', async () => {
    setState({});
    let finishOldQuery!: (response: ReturnType<typeof suggestions>) => void;
    let finishOldSelection!: (response: any) => void;
    const cebu = { id: 'cebu', label: 'Cebu City, Cebu, Philippines' };
    mockAutocompletePlaces
      .mockReturnValueOnce(new Promise((resolve) => { finishOldQuery = resolve; }))
      .mockResolvedValueOnce(suggestions(cebu))
      .mockResolvedValueOnce(suggestions(makati));
    mockResolvePlace.mockReturnValueOnce(new Promise((resolve) => { finishOldSelection = resolve; }));
    const screen = await render(<HomeDashboard />);
    const input = screen.getByLabelText('Search places or parking');

    await fireEvent.changeText(input, 'Ma');
    expect(mockAutocompletePlaces).not.toHaveBeenCalled();
    await fireEvent.changeText(input, 'Makati');
    await waitFor(() => expect(mockAutocompletePlaces).toHaveBeenCalledTimes(1));
    await fireEvent.changeText(input, 'Cebu');
    await fireEvent.press(await screen.findByRole('button', { name: cebu.label }));
    expect(mockAutocompletePlaces.mock.calls[1][1]).toBe(mockAutocompletePlaces.mock.calls[0][1]);
    await act(async () => finishOldQuery(suggestions(makati)));
    expect(screen.queryByRole('button', { name: makati.label })).toBeNull();

    await fireEvent.changeText(input, 'Makati CBD');
    await fireEvent.press(await screen.findByRole('button', { name: makati.label }));
    expect(mockAutocompletePlaces.mock.calls[2][1]).not.toBe(mockAutocompletePlaces.mock.calls[1][1]);
    await act(async () => finishOldSelection({ data: { data: { place: { id: 'cebu', latitude: 10.31, longitude: 123.89 } } } }));
    expect(screen.getByText(`Parking near ${makati.label}`)).toBeTruthy();
    expect(screen.queryByText(`Parking near ${cebu.label}`)).toBeNull();
  });

  it('keeps walk-in checkout available in Bookings', async () => {
    const session = { id: 31, status: 'active', agreedHourlyRate: 40 };
    const booking = {
      id: 21,
      slotId: 7,
      listingTitle: 'Market Street',
      listingAddress: '100 Market Street',
      startTime: new Date(Date.now() - 30 * 60_000).toISOString(),
      endTime: new Date(Date.now() + 30 * 60_000).toISOString(),
      rentalMode: 'walkin',
      status: 'active',
      totalAmount: 0,
      sessions: [session],
    };
    setState({ marketplace: { bookings: [booking] } });

    const { getByText, queryByText, queryByRole } = await render(<MyBookingsScreen />);

    expect(queryByText('Start a walk-in rental')).toBeNull();
    expect(queryByRole('button', { name: 'Scan parking QR code' })).toBeNull();
    await fireEvent.press(getByText('Check-Out'));
    expect(mockNavigate).toHaveBeenCalledWith('QRScanner', {
      mode: 'walkin',
      bookingId: booking.id,
      sessionId: session.id,
      listingTitle: booking.listingTitle,
      listingAddress: booking.listingAddress,
      hourlyRate: session.agreedHourlyRate,
      walkInSession: session,
    });
  });

  it('shows parking skeletons and retries loading nearby parking', async () => {
    mockGetDiscoveryCandidates.mockResolvedValue({ data: { data: [] } });
    setState({});
    let rejectSearch!: (error: Error) => void;
    mockSearchHomeListings.mockReturnValueOnce({
      unwrap: () => new Promise((_, reject) => { rejectSearch = reject; }),
    });

    const { getByLabelText, getAllByTestId, getByText } = await render(<HomeDashboard />);

    expect(getByLabelText('Loading nearby parking')).toBeTruthy();
    expect(getAllByTestId('parking-skeleton-card')).toHaveLength(3);
    await act(() => rejectSearch(new Error('Network request failed')));
    expect(getByText('Network request failed')).toBeTruthy();

    await fireEvent.press(getByLabelText('Retry loading parking spots'));

    expect(mockSearchHomeListings).toHaveBeenLastCalledWith({
      latitude: 14.5995,
      longitude: 120.9842,
      radius: 3,
      forceRefresh: true,
    });
  });

  it('shows a location-needed state without fetching nearby parking when location is unavailable', async () => {
    setState({
      location: {
        currentLocation: null,
      },
    });
    mockGetCurrentLocation.mockImplementation(() =>
      createRejectedAction('location/getCurrentLocation/rejected', new Error('permission denied'))
    );

    const { getByText } = await render(<HomeDashboard />);

    await waitFor(() => expect(getByText('Enable location or search an area to find nearby parking.')).toBeTruthy());
    expect(mockSearchHomeListings).not.toHaveBeenCalled();
    expect(mockGetDiscoveryCandidates).not.toHaveBeenCalled();
  });

  it('fetches nearby listings and candidates when location resolves from the device', async () => {
    setState({
      location: {
        currentLocation: null,
      },
    });
    mockGetCurrentLocation.mockImplementation(() => createAction('location/getCurrentLocation', {
      latitude: 37.3323,
      longitude: -122.0312,
    }));
    mockGetDiscoveryCandidates.mockResolvedValue({
      data: {
        data: [],
      },
    });

    await render(<HomeDashboard />);

    await waitFor(() => expect(mockSearchHomeListings).toHaveBeenCalledWith({
      latitude: 37.3323,
      longitude: -122.0312,
      radius: 3,
    }));
    expect(mockGetDiscoveryCandidates).toHaveBeenCalledWith({
      lat: 37.3323,
      lon: -122.0312,
      radius: 3,
    });
  });

  it('renders ParkPal listings before preview candidates in nearby parking', async () => {
    setState({});
    mockSearchHomeListings.mockReturnValue(createAction('marketplace/searchHomeListings', [homeListing]));
    mockGetDiscoveryCandidates.mockResolvedValue({
      data: {
        data: [
          {
            id: 99,
            source: 'google_candidate',
            canBook: false,
            canShowAnalytics: false,
            isPreview: true,
            latitude: 14.6,
            longitude: 120.985,
            title: 'Candidate Lot',
            address: 'Candidate Address',
          },
        ],
      },
    });

    const { getByText, getAllByText } = await render(<HomeDashboard />);

    await waitFor(() => expect(getByText('Candidate Lot')).toBeTruthy());
    expect(getByText('Bookable Garage')).toBeTruthy();
    expect(getByText('Available')).toBeTruthy();
    expect(getByText('Not bookable yet')).toBeTruthy();
    expect(getAllByText('Preview')).toHaveLength(1);
    expect(getByText('2')).toBeTruthy();
  });

  it('shows account-standing warning on Home when renter has strikes', async () => {
    setState({
      behavior: {
        ...baseState.behavior,
        status: {
          noShowCount: 1,
          lateCancelCount: 0,
          totalStrikes: 1,
          isSuspended: false,
          suspendedUntil: null,
          lastStrikeAt: '2026-05-25T00:00:00.000Z',
          strikeResetDays: 30,
          policySummary: {
            warning: '1 strike triggers warning status.',
            suspension: '3 strikes pause booking access.',
            noShow: 'No-show bookings add one strike.',
            lateCancellation: 'Late cancellations add one strike.',
            reset: 'Strikes reset after 30 days.',
          },
        },
      },
    });

    const { getByTestId, getByText } = await render(<HomeDashboard />);

    expect(getByTestId('home-account-standing-banner')).toBeTruthy();
    expect(getByText('Warning')).toBeTruthy();
    expect(getByText('1 strike on record. Cancel early and check in on time to avoid booking pauses.')).toBeTruthy();
  });

  it('navigates listing rows to detail and candidate rows to Explore focus params', async () => {
    setState({});
    mockSearchHomeListings.mockReturnValue(createAction('marketplace/searchHomeListings', [homeListing]));
    mockGetDiscoveryCandidates.mockResolvedValue({
      data: {
        data: [
          {
            id: 99,
            source: 'google_candidate',
            canBook: false,
            canShowAnalytics: false,
            isPreview: true,
            latitude: 14.6,
            longitude: 120.985,
            title: 'Candidate Lot',
            address: 'Candidate Address',
          },
        ],
      },
    });

    const { getByLabelText } = await render(<HomeDashboard />);

    await fireEvent.press(getByLabelText('Bookable Garage'));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ParkingDetail', { spotId: '10' }));

    await waitFor(() => expect(getByLabelText('Candidate Lot. Preview parking candidate, not bookable')).toBeTruthy());
    await fireEvent.press(getByLabelText('Candidate Lot. Preview parking candidate, not bookable'));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('Explore', {
      candidateId: 99,
      latitude: 14.6,
      longitude: 120.985,
      focusRequestId: expect.any(Number),
    }));
  });

  it('drags both Home price thumbs, applies both bounds, and retains all filters on search and refresh', async () => {
    setState({});
    const makeListing = (id: number, pricePerHour: number) => ({ ...homeListing, id, title: `Listing at ${pricePerHour}`, pricePerHour });
    mockSearchHomeListings.mockImplementation((params) => createAction('marketplace/searchHomeListings',
      params.minPrice != null ? [makeListing(11, 49), homeListing, makeListing(12, 151)]
        : [makeListing(1, 0), homeListing, makeListing(2, 200)]));
    mockGetDiscoveryCandidates.mockResolvedValue({ data: { data: [{
      id: 99, title: 'Candidate Lot', address: 'Candidate Address', latitude: 14.6, longitude: 120.985, pricePerHour: 999,
    }] } });
    const dismissKeyboard = jest.spyOn(Keyboard, 'dismiss');
    const screen = await render(<HomeDashboard />);
    expect(screen.getByTestId('home-dashboard-scroll').props.keyboardShouldPersistTaps).toBe('handled');
    await fireEvent.press(screen.getByRole('button', { name: 'Filter parking' }));
    expect(dismissKeyboard).toHaveBeenCalledTimes(1);
    dismissKeyboard.mockRestore();
    const minControl = () => screen.getByRole('adjustable', { name: 'Minimum price per hour' });
    const maxControl = () => screen.getByRole('adjustable', { name: 'Maximum price per hour' });
    expect(minControl().props.accessibilityValue.now).toBe(0);
    expect(maxControl().props.accessibilityValue.now).toBe(200);

    const track = screen.getByTestId('hourly-price-slider-track');
    await fireEvent.layout(track, { x: 0, y: 0, width: 248, height: 48 });
    const drag = async (start: number, end: number) => {
      const gesture = (usePanGesture as jest.Mock).mock.lastCall?.[0];
      expect(gesture.enabled).toBe(true);
      await act(() => gesture.onBegin({ x: start }));
      await act(() => gesture.onUpdate({ translationX: end - start }));
      await act(() => gesture.onFinalize());
    };
    await drag(24, 74);
    await drag(224, 174);
    expect(minControl().props.accessibilityValue.text).toBe('₱50');
    expect(maxControl().props.accessibilityValue.text).toBe('₱150');
    expect(mockSearchHomeListings).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'QR Entry' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Commercial' }));
    await fireEvent.press(screen.getByRole('button', { name: 'CCTV' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Apply filters' }));

    const filteredParams = { minPrice: 50, maxPrice: 150, slotType: 'commercial_manual', amenities: ['cctv'] };
    expect(mockSearchHomeListings).toHaveBeenLastCalledWith(expect.objectContaining(filteredParams));
    expect(screen.getByText('Bookable Garage')).toBeTruthy();
    expect(screen.queryByText('Listing at 49')).toBeNull();
    expect(screen.queryByText('Listing at 151')).toBeNull();
    expect(screen.getByText('Commercial parking guidance')).toBeTruthy();
    expect(screen.getByText('Candidate Lot')).toBeTruthy();

    jest.useFakeTimers();
    try {
      await fireEvent.changeText(screen.getByLabelText('Search places or parking'), ' garage ');
      await act(() => { jest.advanceTimersByTime(500); });
    } finally {
      jest.useRealTimers();
    }
    expect(mockSearchHomeListings).toHaveBeenLastCalledWith(expect.objectContaining({
      ...filteredParams, q: 'garage',
    }));
    await act(() => { screen.getByTestId('refresh-control').props.onRefresh(); });
    expect(mockSearchHomeListings).toHaveBeenLastCalledWith(expect.objectContaining({
      ...filteredParams, q: 'garage', forceRefresh: true,
    }));

    await fireEvent.press(screen.getByRole('button', { name: 'Filter parking' }));
    expect(await screen.findByRole('adjustable', { name: 'Minimum price per hour' })).toBeTruthy();
    expect(mockSearchHomeListings).toHaveBeenLastCalledWith({
      q: 'garage', latitude: 14.5995, longitude: 120.9842, radius: 3, status: 'available',
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Clear all filters' }));
    expect(minControl().props.accessibilityValue.now).toBe(0);
    expect(maxControl().props.accessibilityValue.now).toBe(200);
    await fireEvent.press(screen.getByRole('button', { name: 'Close filter modal' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Filter parking' }));
    expect(minControl().props.accessibilityValue.now).toBe(50);
    expect(maxControl().props.accessibilityValue.now).toBe(150);
    await fireEvent.press(screen.getByRole('button', { name: 'Clear all filters' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Apply filters' }));
    expect(mockSearchHomeListings).toHaveBeenLastCalledWith({
      q: 'garage', latitude: 14.5995, longitude: 120.9842, radius: 3, status: 'available',
    });
    expect(screen.getByText('Commercial parking guidance')).toBeTruthy();
  });

  it('keeps out-of-range applied prices until the slider changes or the draft clears', async () => {
    setState({});
    const prices = (min: number, max: number) => [
      { ...homeListing, id: 1, pricePerHour: min },
      { ...homeListing, id: 2, pricePerHour: max },
    ];
    mockSearchHomeListings.mockImplementation((params) => createAction('marketplace/searchHomeListings',
      params.q ? prices(150, 170) : prices(0, 200)));
    const screen = await render(<HomeDashboard />);
    const open = () => fireEvent.press(screen.getByRole('button', { name: 'Filter parking' }));
    const apply = () => fireEvent.press(screen.getByRole('button', { name: 'Apply filters' }));
    const min = () => screen.getByRole('adjustable', { name: 'Minimum price per hour' });
    const max = () => screen.getByRole('adjustable', { name: 'Maximum price per hour' });
    await open();
    await fireEvent(min(), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    await fireEvent(max(), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
    await apply();
    jest.useFakeTimers();
    try {
      await fireEvent.changeText(screen.getByLabelText('Search places or parking'), 'new area');
      await act(() => { jest.advanceTimersByTime(500); });
    } finally {
      jest.useRealTimers();
    }
    expect(mockSearchHomeListings).toHaveBeenLastCalledWith(expect.objectContaining({
      q: 'new area', minPrice: 10, maxPrice: 190,
    }));
    await open();
    expect(await screen.findByText('Current filter · ₱10 – ₱190')).toBeTruthy();
    expect(min().props.accessibilityValue.now).toBe(150);
    expect(max().props.accessibilityValue.now).toBe(170);
    await fireEvent.press(screen.getByRole('button', { name: 'CCTV' }));
    await apply();
    expect(mockSearchHomeListings).toHaveBeenLastCalledWith(expect.objectContaining({
      q: 'new area', minPrice: 10, maxPrice: 190, amenities: ['cctv'],
    }));

    await open();
    for (let count = 0; count < 21; count++) {
      await fireEvent(min(), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    }
    expect(min().props.accessibilityValue.now).toBe(170);
    expect(max().props.accessibilityValue.now).toBe(170);
    await apply();
    expect(mockSearchHomeListings).toHaveBeenLastCalledWith(expect.objectContaining({
      q: 'new area', minPrice: 170, maxPrice: 170,
    }));
  });

  it.each([
    [[120, 120, -1, NaN], '₱120'],
    [[-1, NaN, Infinity, 10001], 'Hourly prices unavailable'],
  ])('opens Home filters while prices load and renders a static price state', async (prices, expected) => {
    setState({});
    let finishSearch!: (listings: unknown[]) => void;
    const pending = new Promise<unknown[]>((resolve) => { finishSearch = resolve; });
    mockSearchHomeListings.mockReturnValue({ unwrap: jest.fn(() => pending) });
    const screen = await render(<HomeDashboard />);
    await fireEvent.press(screen.getByRole('button', { name: 'Filter parking' }));
    expect(screen.getByText('Loading hourly prices…')).toBeTruthy();
    expect(mockSearchHomeListings).toHaveBeenCalledTimes(1);
    await act(async () => finishSearch(prices.map((pricePerHour, index) => ({ ...homeListing, id: index, pricePerHour }))));
    expect(await screen.findByText(expected, { exact: true })).toBeTruthy();
    expect(screen.queryByRole('adjustable')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'CCTV' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Apply filters' }));
    expect(mockSearchHomeListings).toHaveBeenLastCalledWith(expect.objectContaining({ amenities: ['cctv'] }));
  });

  it('opens and applies Home filters while the location request is pending', async () => {
    setState({ location: { currentLocation: null } });
    mockGetCurrentLocation.mockReturnValue({ unwrap: jest.fn(() => new Promise(() => {})) });
    const screen = await render(<HomeDashboard />);
    await fireEvent.press(screen.getByRole('button', { name: 'Filter parking' }));
    expect(screen.getByText('Hourly prices unavailable')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Covered' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Apply filters' }));
    expect(screen.getByRole('button', { name: 'Filter parking', selected: true })).toBeTruthy();
    expect(mockSearchHomeListings).not.toHaveBeenCalled();
  });

  it('keeps genuinely free listings and excludes missing prices under a zero minimum', async () => {
    setState({});
    const free = { ...homeListing, id: 1, title: 'Free parking', pricePerHour: 0 };
    const missing = { ...homeListing, id: 2, title: 'Missing price', pricePerHour: null };
    mockSearchHomeListings.mockReturnValue(createAction('marketplace/searchHomeListings', [free, missing, homeListing]));
    const screen = await render(<HomeDashboard />);
    await fireEvent.press(screen.getByRole('button', { name: 'Filter parking' }));
    await fireEvent(screen.getByRole('adjustable', { name: 'Maximum price per hour' }),
      'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
    await fireEvent.press(screen.getByRole('button', { name: 'Apply filters' }));
    expect(mockSearchHomeListings).toHaveBeenLastCalledWith(expect.objectContaining({ minPrice: 0, maxPrice: 114 }));
    expect(screen.getByText('Free parking')).toBeTruthy();
    expect(screen.queryByText('Missing price')).toBeNull();
  });

  it('ignores an older Home request and marketplace search results from Explore', async () => {
    let finishFirstSearch!: (listings: unknown[]) => void;
    mockSearchHomeListings.mockReturnValueOnce({
      unwrap: () => new Promise((resolve) => { finishFirstSearch = resolve; }),
    });
    mockSearchHomeListings.mockReturnValue(createAction('marketplace/searchHomeListings', [homeListing]));
    setState({});
    const { getByLabelText, getByRole, queryByText, findByRole, rerender } = await render(<HomeDashboard />);
    await fireEvent.changeText(getByLabelText('Search places or parking'), 'garage');
    expect(await findByRole('button', { name: 'Bookable Garage' }, { timeout: 2000 })).toBeTruthy();
    await act(() => finishFirstSearch([{ ...homeListing, title: 'Older Home result' }]));
    setState({ marketplace: {
      listings: [{ ...homeListing, title: 'Explore result' }],
      loading: false,
      error: 'Explore failed',
    } });
    await rerender(<HomeDashboard />);
    expect(getByRole('button', { name: 'Bookable Garage' })).toBeTruthy();
    expect(queryByText('Older Home result')).toBeNull();
    expect(queryByText('Explore result')).toBeNull();
    expect(queryByText('Explore failed')).toBeNull();
  });

  it('keeps bookable listings visible when candidate discovery fails', async () => {
    setState({});
    mockSearchHomeListings.mockReturnValue(createAction('marketplace/searchHomeListings', [homeListing]));
    mockGetDiscoveryCandidates.mockRejectedValue(new Error('candidate fetch failed'));

    const { getByText, queryByText } = await render(<HomeDashboard />);

    await waitFor(() => expect(mockGetDiscoveryCandidates).toHaveBeenCalled());
    expect(getByText('Bookable Garage')).toBeTruthy();
    expect(queryByText('Not bookable yet')).toBeNull();
  });

  it('shows booking skeletons and retries loading bookings', async () => {
    setState({
      marketplace: {
        ...baseState.marketplace,
        loading: true,
      },
    });

    const { getByLabelText, getAllByTestId, rerender } = await render(<MyBookingsScreen />);

    expect(getByLabelText('Loading bookings')).toBeTruthy();
    expect(getAllByTestId('booking-skeleton-card')).toHaveLength(3);

    setState({
      marketplace: {
        ...baseState.marketplace,
        error: 'Network request failed',
      },
    });
    await rerender(<MyBookingsScreen />);

    await fireEvent.press(getByLabelText('Retry loading bookings'));

    expect(mockGetMyBookings).toHaveBeenCalled();
  });

  it('groups expired bookings under completed without completed-only actions', async () => {
    setState({
      marketplace: {
        ...baseState.marketplace,
        bookings: [
          {
            id: 42,
            slotId: 7,
            listingTitle: 'Expired Garage',
            listingAddress: '42 Past St',
            listingPhoto: null,
            startTime: '2026-05-25T08:00:00.000Z',
            endTime: '2026-05-25T10:00:00.000Z',
            rentalMode: 'fixed',
            status: 'expired',
            totalAmount: 150,
          },
        ],
      },
    });

    const { getByText, queryByText } = await render(<MyBookingsScreen />);

    await fireEvent.press(getByText('Completed'));

    expect(getByText('Expired Garage')).toBeTruthy();
    expect(getByText('Expired')).toBeTruthy();
    expect(getByText('View Details')).toBeTruthy();
    expect(queryByText('Rate')).toBeNull();
    expect(queryByText('Extend')).toBeNull();
    expect(queryByText('Cancel Booking')).toBeNull();
    expect(queryByText(/Cancellation unavailable/)).toBeNull();
  });

  it('shows one details action and one rate action for a completed rental', async () => {
    const booking = {
      id: 42,
      slotId: 7,
      listingTitle: 'Completed Garage',
      listingAddress: '42 Past St',
      startTime: '2026-05-25T08:00:00.000Z',
      endTime: '2026-05-25T10:00:00.000Z',
      rentalMode: 'fixed',
      status: 'completed',
      totalAmount: 150,
    };
    setState({ marketplace: { ...baseState.marketplace, bookings: [booking] } });

    const { getByText, getAllByText } = await render(<MyBookingsScreen />);
    await fireEvent.press(getByText('Completed'));

    expect(getAllByText('View Details')).toHaveLength(1);
    expect(getAllByText('Rate')).toHaveLength(1);

    await fireEvent.press(getByText('View Details'));
    expect(mockNavigate).toHaveBeenCalledWith('ParkingDetail', {
      spotId: booking.slotId,
      fromBooking: true,
      bookingId: booking.id,
      bookingStatus: booking.status,
      startTime: booking.startTime,
      endTime: booking.endTime,
      totalAmount: booking.totalAmount,
      rentalMode: booking.rentalMode,
    });

    await fireEvent.press(getByText('Rate'));
    expect(mockNavigate).toHaveBeenCalledWith('WriteReview', { spotId: booking.slotId });
  });

  it('shows archived vehicle details and a neutral fallback for old bookings', async () => {
    const booking = {
      id: 42, slotId: 7, listingTitle: 'Garage', listingAddress: '42 Past St',
      startTime: '2026-05-25T08:00:00.000Z', endTime: '2026-05-25T10:00:00.000Z',
      rentalMode: 'fixed', status: 'completed', totalAmount: 150,
    };
    setState({ marketplace: { ...baseState.marketplace, bookings: [
      { ...booking, vehicle: { year: 2023, make: 'Toyota', model: 'Vios', color: 'Silver', licensePlate: 'ABC-1234', isActive: false } },
      { ...booking, id: 43, vehicle: null },
    ] } });
    const { getByText } = await render(<MyBookingsScreen />);
    await fireEvent.press(getByText('Completed'));
    expect(getByText('2023 Toyota Vios · Silver · ABC-1234')).toBeTruthy();
    expect(getByText('Vehicle details unavailable')).toBeTruthy();
  });

  it('does not show expired bookings under cancelled', async () => {
    setState({
      marketplace: {
        ...baseState.marketplace,
        bookings: [
          {
            id: 42,
            slotId: 7,
            listingTitle: 'Expired Garage',
            listingAddress: '42 Past St',
            listingPhoto: null,
            startTime: '2026-05-25T08:00:00.000Z',
            endTime: '2026-05-25T10:00:00.000Z',
            rentalMode: 'fixed',
            status: 'expired',
            totalAmount: 150,
          },
        ],
      },
    });

    const { getByText, queryByText } = await render(<MyBookingsScreen />);

    await fireEvent.press(getByText('Cancelled'));

    expect(queryByText('Expired Garage')).toBeNull();
    expect(queryByText('Expired')).toBeNull();
  });

  it('shows vehicle skeletons and retries loading vehicles', async () => {
    setState({
      vehicles: {
        ...baseState.vehicles,
        loading: true,
      },
    });

    const { getByLabelText, getByRole, getAllByTestId, queryByRole, rerender } = await render(<MyVehiclesScreen />);

    expect(getByLabelText('Loading vehicles')).toBeTruthy();
    expect(getAllByTestId('vehicle-skeleton-card')).toHaveLength(3);
    expect(getByRole('button', { name: 'Add Vehicle' })).toHaveStyle({ minHeight: 48 });
    expect(queryByRole('button', { name: 'Add Your First Vehicle' })).toBeNull();
    await fireEvent.press(getByRole('button', { name: 'Add Vehicle' }));
    expect(mockNavigate).toHaveBeenLastCalledWith('AddVehicleWizard', {});

    setState({
      vehicles: {
        ...baseState.vehicles,
        error: 'Network request failed',
      },
    });
    await rerender(<MyVehiclesScreen />);

    expect(getByRole('button', { name: 'Add Vehicle' })).toBeTruthy();
    expect(queryByRole('button', { name: 'Add Your First Vehicle' })).toBeNull();
    mockNavigate.mockClear();
    await fireEvent.press(getByRole('button', { name: 'Add Vehicle' }));
    expect(mockNavigate).toHaveBeenCalledWith('AddVehicleWizard', {});

    mockGetVehicles.mockClear();
    await fireEvent.press(getByLabelText('Retry loading vehicles'));
    expect(mockGetVehicles).toHaveBeenCalledTimes(1);
  });

  it('shows the My Vehicles empty state action', async () => {
    setState({
      vehicles: {
        ...baseState.vehicles,
        vehicles: [],
      },
    });

    const { getByText, getByRole, queryByRole } = await render(<MyVehiclesScreen />);

    expect(getByText('No vehicles yet')).toBeTruthy();
    expect(queryByRole('button', { name: 'Add Vehicle' })).toBeNull();
    await fireEvent.press(getByRole('button', { name: 'Add Your First Vehicle' }));
    expect(mockNavigate).toHaveBeenCalledWith('AddVehicleWizard', {});
  });

  it('renders vehicle cards with details and actions followed by Add Vehicle', async () => {
    setState({
      vehicles: {
        ...baseState.vehicles,
        vehicles: [
          {
            id: 1,
            userId: 1,
            year: 2024,
            make: 'Toyota',
            model: 'Corolla Hybrid',
            color: 'Silver',
            licensePlate: 'ABC-1234',
            imageUrl: null,
            isDefault: true,
            createdAt: '2026-05-24T00:00:00.000Z',
            updatedAt: '2026-05-24T00:00:00.000Z',
          },
          {
            id: 2,
            userId: 1,
            year: 2020,
            make: 'Honda',
            model: 'Civic',
            color: 'Blue',
            licensePlate: 'LONG-PLATE-777',
            imageUrl: null,
            isDefault: false,
            createdAt: '2026-05-24T00:00:00.000Z',
            updatedAt: '2026-05-24T00:00:00.000Z',
          },
        ],
      },
    });

    const { getByText, getAllByText, queryAllByText, getAllByRole, getByRole, queryByRole } = await render(<MyVehiclesScreen />);

    expect(getByText('2024 Toyota Corolla Hybrid')).toBeTruthy();
    expect(getByText('ABC-1234')).toBeTruthy();
    expect(getByText('Silver')).toBeTruthy();
    expect(getByText('Default')).toBeTruthy();
    expect(getByText('2020 Honda Civic')).toBeTruthy();
    expect(getByText('LONG-PLATE-777')).toBeTruthy();
    expect(getByText('Blue')).toBeTruthy();
    expect(getAllByText('Edit')).toHaveLength(2);
    expect(getAllByText('Delete')).toHaveLength(2);
    expect(queryAllByText('Set Default')).toHaveLength(1);
    const addVehicle = getByRole('button', { name: 'Add Vehicle' });
    expect(getAllByRole('button').at(-1)).toBe(addVehicle);
    expect(addVehicle).toHaveStyle({
      backgroundColor: lightColors.primary,
      borderRadius: borderRadius.xl,
      justifyContent: 'center',
      minHeight: 48,
      width: '100%',
    });
    const addVehicleContent = within(addVehicle);
    expect(addVehicleContent.getByText('Add Vehicle')).toHaveStyle({ color: lightColors.white });
    expect(addVehicleContent.queryByText('plus')).toBeNull();
    expect(addVehicleContent.getByText('plus', { includeHiddenElements: true }))
      .toHaveStyle({ color: lightColors.white });
    expect(queryByRole('button', { name: 'Add Your First Vehicle' })).toBeNull();
    await fireEvent.press(addVehicle);
    expect(mockNavigate).toHaveBeenCalledWith('AddVehicleWizard', {});
  });

  it('sets a non-default vehicle as default through the existing thunk', async () => {
    setState({
      vehicles: {
        ...baseState.vehicles,
        vehicles: [
          {
            id: 2,
            userId: 1,
            year: 2020,
            make: 'Honda',
            model: 'Civic',
            color: 'Blue',
            licensePlate: 'ABC-123',
            imageUrl: null,
            isDefault: false,
            createdAt: '2026-05-24T00:00:00.000Z',
            updatedAt: '2026-05-24T00:00:00.000Z',
          },
        ],
      },
    });

    const { getByText } = await render(<MyVehiclesScreen />);

    await fireEvent.press(getByText('Set Default'));

    expect(mockSetDefaultVehicle).toHaveBeenCalledWith(2);
  });

});
