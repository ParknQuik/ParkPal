import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Platform, Text, UIManager, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as Haptics from 'expo-haptics';
import { ExploreMap } from '../../screens/ExploreMap';
import { useAppDispatch, useAppSelector } from '../../store';
import { searchListings } from '../../store/slices/marketplaceSlice';
import { marketplaceAPI } from '../../services/api';
import { setParkingSaved } from '../../services/savedParking';

const mockNavigate = jest.fn();
let mockRouteParams: any = {};
let mockIsDark = false;
let mockIsConnected = true;
let mockIsFocused = true;
let mockClosePreview: (() => void) | undefined;

jest.mock('../../store', () => ({
  useAppDispatch: jest.fn(),
  useAppSelector: jest.fn(),
}));

jest.mock('../../store/slices/marketplaceSlice', () => ({
  searchListings: jest.fn(),
}));

jest.mock('../../store/slices/analyticsSlice', () => ({
  fetchZoneAvailability: jest.fn((payload) => ({
    type: 'analytics/fetchZoneAvailability',
    payload,
    unwrap: jest.fn().mockResolvedValue(payload),
  })),
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
  }),
  useRoute: () => ({
    params: mockRouteParams,
  }),
  useFocusEffect: jest.fn((callback) => {
    const React = require('react');
    React.useEffect(() => mockIsFocused ? callback() : undefined, [callback, mockIsFocused]);
  }),
}));

jest.mock('react-native-maps', () => {
  const React = require('react');
  const { View } = require('react-native');

  const MockMapView = React.forwardRef(({ children, onMapReady, ...props }: any, ref: any) => {
    React.useImperativeHandle(ref, () => ({
      animateToRegion: jest.fn(),
    }));

    return (
      <View testID="map-view" onMapReady={onMapReady} {...props}>
        {children}
      </View>
    );
  });

  return {
    __esModule: true,
    default: MockMapView,
    Marker: ({ children, onPress }: any) => <View onTouchEnd={onPress}>{children}</View>,
    Circle: () => <View />,
    PROVIDER_GOOGLE: 'google',
  };
});

jest.mock('expo-location', () => ({
  Accuracy: {
    Balanced: 3,
  },
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
}));

jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({
    isDark: mockIsDark,
    colors: {
      background: '#ffffff',
      white: '#ffffff',
      primary: '#10b77f',
      textPrimary: '#111827',
      textSecondary: '#6b7280',
      textTertiary: '#9ca3af',
      border: '#e5e7eb',
      error: '#ef4444',
    },
  }),
}));

jest.mock('../../hooks/useNetworkStatus', () => ({
  useNetworkStatus: () => ({ isConnected: mockIsConnected }),
}));

jest.mock('../../hooks/useSearchHistory', () => ({
  useSearchHistory: () => ({
    history: [],
    addToHistory: jest.fn(),
    clearHistory: jest.fn(),
    removeFromHistory: jest.fn(),
  }),
}));

jest.mock('../../hooks/useAnalyticsGeofencing', () => ({
  useAnalyticsGeofencing: () => ({
    currentZone: null,
    sessionId: null,
  }),
}));

jest.mock('../../services/analytics', () => ({
  analyticsService: {
    getZones: jest.fn().mockResolvedValue([]),
    getZoneAvailability: jest.fn(),
  },
}));

jest.mock('../../services/api', () => ({
  marketplaceAPI: {
    getDiscoveryCandidates: jest.fn(),
    searchPlaces: jest.fn(),
    autocompletePlaces: jest.fn(),
    resolvePlace: jest.fn(),
    getGoogleDiscovery: jest.fn(),
    getListingById: jest.fn(),
    getMyBookings: jest.fn(),
  },
}));

jest.mock('../../components/FilterChips', () => ({
  FilterChips: ({ activeSort, onSortChange }: any) => {
    const { Text, TouchableOpacity } = require('react-native');
    return <TouchableOpacity accessibilityLabel="Sort by cheapest" onPress={() => onSortChange('cheapest')}>
      <Text>{activeSort || 'Default sort'}</Text>
    </TouchableOpacity>;
  },
}));

jest.mock('../../components/FilterModal', () => ({
  FilterModal: ({ visible, onApply, onClose }: any) => {
    const { TouchableOpacity } = require('react-native');
    return visible ? <TouchableOpacity accessibilityLabel="Apply max price filter" onPress={() => {
      onApply({ maxPrice: 100 });
      onClose();
    }} /> : null;
  },
}));

jest.mock('../../components/ListingBottomSheet', () => ({
  ListingBottomSheet: ({ listing, onClose, onViewDetails, onQuickBook }: any) => {
    mockClosePreview = onClose;
    const { Text, TouchableOpacity, View } = require('react-native');
    return <View testID="listing-preview-sheet">
      <Text>{listing.title}</Text>
      <TouchableOpacity accessibilityLabel="Close preview" onPress={onClose} />
      {listing.canBook !== false && <>
        <TouchableOpacity accessibilityLabel="Preview details" onPress={onViewDetails} />
        <TouchableOpacity accessibilityLabel="Preview book now" onPress={onQuickBook} />
      </>}
    </View>;
  },
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: {
    Light: 'light',
    Medium: 'medium',
    Heavy: 'heavy',
  },
  notificationAsync: jest.fn(),
  NotificationFeedbackType: {
    Success: 'success',
  },
}));

jest.mock('@expo/vector-icons', () => {
  const React = require('react');
  const { Text } = require('react-native');

  return {
    MaterialCommunityIcons: ({ name }: { name?: string }) => <Text>{name}</Text>,
  };
});

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const mockUseAppDispatch = useAppDispatch as jest.Mock;
const mockUseAppSelector = useAppSelector as jest.Mock;
const mockSearchListings = searchListings as unknown as jest.Mock;
const mockGetDiscoveryCandidates = marketplaceAPI.getDiscoveryCandidates as jest.Mock;
const mockSearchPlaces = marketplaceAPI.searchPlaces as jest.Mock;
const mockAutocompletePlaces = marketplaceAPI.autocompletePlaces as jest.Mock;
const mockResolvePlace = marketplaceAPI.resolvePlace as jest.Mock;
const mockGetGoogleDiscovery = marketplaceAPI.getGoogleDiscovery as jest.Mock;
const mockLocation = Location as jest.Mocked<typeof Location>;
const makati = { id: 'makati', label: 'Makati, Metro Manila, Philippines', latitude: 14.55, longitude: 121.03 };
const cebu = { id: 'cebu', label: 'Cebu City, Cebu, Philippines', latitude: 10.31, longitude: 123.89 };
const placeResponse = (...places: typeof makati[]) => ({ data: { data: { places } } });
const autocompleteResponse = (...places: typeof makati[]) => ({
  data: { data: { suggestions: places.map(({ id, label }) => ({ id, label })) } },
});

const createAction = (payload: unknown, unwrap?: jest.Mock) => ({
  type: 'marketplace/searchListings',
  payload,
  unwrap: unwrap || jest.fn().mockResolvedValue(payload),
});

const locationObject = (latitude: number, longitude: number) => ({
  coords: {
    latitude,
    longitude,
    altitude: null,
    accuracy: 5,
    altitudeAccuracy: null,
    heading: null,
    speed: null,
  },
  timestamp: Date.now(),
});

const baseState: any = {
  marketplace: {
    listings: [],
    loading: false,
    error: null,
  },
  analytics: {
    zoneAvailability: {},
  },
};

const setState = (state: any = baseState) => {
  mockUseAppSelector.mockImplementation((selector) => selector(state));
};

const renderExploreMap = async () => render(<ExploreMap />);

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};

describe('ExploreMap location and refresh behavior', () => {
  let mockDispatch: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(Platform, 'OS', 'ios');
    jest.spyOn(UIManager, 'hasViewManagerConfig').mockReturnValue(true);
    mockRouteParams = {};
    mockIsDark = false;
    mockIsConnected = true;
    mockIsFocused = true;
    setState();
    mockDispatch = jest.fn((action) => action);
    mockUseAppDispatch.mockReturnValue(mockDispatch);
    mockSearchListings.mockImplementation((payload) => createAction(payload));
    mockGetDiscoveryCandidates.mockResolvedValue({ data: { data: [] } });
    mockSearchPlaces.mockReset().mockResolvedValue(placeResponse(makati));
    mockAutocompletePlaces.mockReset().mockResolvedValue(autocompleteResponse(makati));
    mockResolvePlace.mockReset().mockResolvedValue({ data: { data: {
      place: { id: makati.id, latitude: makati.latitude, longitude: makati.longitude },
    } } });
    mockGetGoogleDiscovery.mockResolvedValue({ data: { data: [] } });
    (marketplaceAPI.getListingById as jest.Mock).mockResolvedValue({ data: null });
    (marketplaceAPI.getMyBookings as jest.Mock).mockResolvedValue({ data: [] });
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
    mockLocation.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
    mockLocation.getLastKnownPositionAsync.mockResolvedValue(locationObject(14.6, 120.98) as any);
    mockLocation.getCurrentPositionAsync.mockResolvedValue(locationObject(14.6, 120.98) as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('centers startup without route params on device GPS context', async () => {
    await renderExploreMap();

    await waitFor(() => expect(mockSearchListings).toHaveBeenCalledWith(expect.objectContaining({
      latitude: 14.6,
      longitude: 120.98,
      radius: 3,
    })));
  }, 15000);

  it('shows available parking while waiting for Google Places and opens the usual listing preview', async () => {
    const listing = { id: 1, title: 'Central Garage', address: '101 Ayala Avenue', latitude: 14.6, longitude: 120.98, pricePerHour: 50, status: 'available' };
    const reserved = { ...listing, id: 2, title: 'Central Reserved', status: 'reserved' };
    mockSearchListings.mockImplementation((params) => createAction(params, jest.fn().mockResolvedValue([listing, reserved])));
    const screen = await renderExploreMap();
    await waitFor(() => expect(screen.getByLabelText(/Central Garage: bookable host space/)).toBeTruthy());
    const input = screen.getByLabelText('Search places or parking');
    await fireEvent.changeText(input, '   Central  ');
    expect(screen.getByText('Available parking')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Central Garage, 101 Ayala Avenue, ₱50.00/hr' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Central Reserved, / })).toBeNull();
    expect(mockAutocompletePlaces).not.toHaveBeenCalled();

    expect(await screen.findByRole('button', { name: makati.label })).toBeTruthy();
    expect(mockAutocompletePlaces).toHaveBeenCalledWith('Central', expect.any(String));
    expect(mockSearchPlaces).not.toHaveBeenCalled();
    expect(screen.getByText('Google Maps')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Central Garage, 101 Ayala Avenue, ₱50.00/hr' }));
    expect(screen.getByTestId('listing-preview-sheet')).toHaveTextContent('Central Garage');
    expect(screen.queryByText('Places')).toBeNull();
  });

  it('keeps unfiltered local matches available when switching listing queries', async () => {
    const central = { id: 1, title: 'Central Garage', latitude: 14.6, longitude: 120.98, pricePerHour: 50, status: 'available' };
    const river = { ...central, id: 2, title: 'Riverside Parking' };
    const nextSearch = deferred<any[]>();
    mockSearchListings.mockImplementation((params) => createAction(params, jest.fn(() => {
      if (params.q === 'River') return nextSearch.promise;
      return Promise.resolve(params.q ? [central] : [central, river]);
    })));
    const screen = await renderExploreMap();
    await waitFor(() => expect(mockSearchListings).toHaveBeenCalled());
    const input = screen.getByLabelText('Search places or parking');
    await fireEvent.changeText(input, 'Central');
    await waitFor(() => expect(mockSearchListings).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'Central' })));

    await fireEvent.changeText(input, 'River');
    expect(screen.getByRole('button', { name: 'Riverside Parking, ₱50.00/hr' })).toBeTruthy();
    expect(mockSearchPlaces).not.toHaveBeenCalled();
  });

  it('ignores an older listing response as soon as the query changes', async () => {
    const old = deferred<any[]>();
    mockSearchListings.mockImplementation((params) => createAction(params,
      jest.fn().mockReturnValue(params.q === 'Old' ? old.promise : Promise.resolve([]))));
    const screen = await renderExploreMap();
    const input = screen.getByLabelText('Search places or parking');
    await fireEvent.changeText(input, 'Old');
    await waitFor(() => expect(mockSearchListings).toHaveBeenCalledWith(expect.objectContaining({ q: 'Old' })));
    await fireEvent.changeText(input, 'New');
    await act(async () => old.resolve([{
      id: 1, title: 'Old Garage', latitude: 14.6, longitude: 120.98, pricePerHour: 50, status: 'available',
    }]));
    expect(screen.queryByLabelText(/Old Garage: bookable host space/)).toBeNull();
  });

  it('ignores a pending Google resolution after leaving the tab', async () => {
    const old = deferred<{ data: { data: { place: typeof makati } } }>();
    mockResolvePlace.mockReturnValueOnce(old.promise);
    const screen = await renderExploreMap();
    await fireEvent.changeText(screen.getByLabelText('Search places or parking'), 'Makati');
    await fireEvent.press(await screen.findByRole('button', { name: makati.label }));

    mockIsFocused = false;
    await screen.rerender(<ExploreMap />);
    await act(async () => old.resolve({ data: { data: { place: makati } } }));
    expect(screen.queryByText(makati.label)).toBeNull();
    expect(mockSearchListings).not.toHaveBeenCalledWith(expect.objectContaining({ latitude: makati.latitude }));
  });

  it('ignores stale lookups after an edit and another submission', async () => {
    jest.spyOn(UIManager, 'hasViewManagerConfig').mockReturnValue(false);
    const old = deferred<ReturnType<typeof placeResponse>>();
    mockSearchPlaces.mockReturnValueOnce(old.promise).mockResolvedValueOnce(placeResponse(cebu));
    const screen = await renderExploreMap();
    const input = screen.getByLabelText('Search places or parking');
    await fireEvent.changeText(input, 'Makati');
    await fireEvent(input, 'submitEditing');
    await fireEvent.changeText(input, 'Cebu');
    expect(mockSearchPlaces).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByLabelText('Find places'));
    expect(await screen.findByText(cebu.label)).toBeTruthy();
    expect(screen.getByText('© OpenStreetMap contributors')).toBeTruthy();

    await act(async () => old.resolve(placeResponse(makati)));
    expect(screen.queryByText(makati.label)).toBeNull();
    expect(screen.getByText(cebu.label)).toBeTruthy();
  });

  it('submits the native input text when the final keystroke has not rendered yet', async () => {
    jest.spyOn(UIManager, 'hasViewManagerConfig').mockReturnValue(false);
    const screen = await renderExploreMap();
    const input = screen.getByLabelText('Search places or parking');
    await fireEvent.changeText(input, 'Ma');
    await fireEvent(input, 'submitEditing', { nativeEvent: { text: 'Makati' } });
    expect(mockSearchPlaces).toHaveBeenCalledWith('Makati');
    expect(screen.getByLabelText('Search places or parking').props.value).toBe('Makati');
  });

  it('loads the destination immediately with denied GPS and keeps it when returning to Explore', async () => {
    mockLocation.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied' } as any);
    mockSearchListings.mockImplementation((params) => createAction(params, jest.fn().mockResolvedValue([{
      id: 1, title: 'Ayala Garage', latitude: makati.latitude, longitude: makati.longitude, pricePerHour: 50,
    }])));
    const screen = await renderExploreMap();
    const input = screen.getByLabelText('Search places or parking');
    await fireEvent.changeText(input, 'Makati');
    await fireEvent.press(await screen.findByText(makati.label));
    expect(mockResolvePlace).toHaveBeenCalledWith(makati.id, mockAutocompletePlaces.mock.calls[0][1]);

    const destination = {
      latitude: makati.latitude, longitude: makati.longitude, latitudeDelta: 0.01, longitudeDelta: 0.01,
    };
    expect(screen.getByTestId('map-view').props.region).toEqual(destination);
    expect(screen.getByText(makati.label)).toBeTruthy();
    expect(input.props.value).toBe('');
    await waitFor(() => expect(mockSearchListings).toHaveBeenCalledWith(expect.objectContaining({
      latitude: makati.latitude, longitude: makati.longitude, status: 'available',
      south: makati.latitude - 0.005, north: makati.latitude + 0.005,
    })));
    expect(mockSearchListings.mock.calls.at(-1)?.[0]).not.toHaveProperty('q');
    expect(screen.getByLabelText(/Ayala Garage: bookable host space/)).toBeTruthy();
    expect(mockGetDiscoveryCandidates).toHaveBeenCalledTimes(1);
    expect(mockGetGoogleDiscovery).not.toHaveBeenCalled();

    mockIsFocused = false;
    await screen.rerender(<ExploreMap />);
    mockIsFocused = true;
    await screen.rerender(<ExploreMap />);
    expect(mockLocation.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('map-view').props.region).toEqual(destination);

    mockLocation.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
    await fireEvent.press(screen.getByLabelText('Recenter map to GPS location'));
    await waitFor(() => expect(screen.getByTestId('map-view').props.region).toEqual({
      latitude: 14.6, longitude: 120.98, latitudeDelta: 0.01, longitudeDelta: 0.01,
    }));
    expect(screen.queryByText(makati.label)).toBeNull();
  });

  it('keeps active filters and sort when a place replaces the listing keyword', async () => {
    mockSearchListings.mockImplementation((params) => createAction(params, jest.fn().mockResolvedValue([])));
    const screen = await renderExploreMap();
    await waitFor(() => expect(mockSearchListings).toHaveBeenCalled());
    await fireEvent.press(screen.getByLabelText('Filter parking spots'));
    await fireEvent.press(screen.getByLabelText('Apply max price filter'));
    await fireEvent.press(screen.getByLabelText('Sort by cheapest'));
    const input = screen.getByLabelText('Search places or parking');

    await fireEvent.changeText(input, 'Makati');
    await waitFor(() => expect(mockSearchListings).toHaveBeenCalledWith(expect.objectContaining({ q: 'Makati', maxPrice: 100 })));
    await fireEvent.press(await screen.findByText(makati.label));

    await waitFor(() => expect(mockSearchListings).toHaveBeenLastCalledWith(expect.objectContaining({
      latitude: makati.latitude, longitude: makati.longitude, maxPrice: 100,
    })));
    expect(mockSearchListings.mock.calls.at(-1)?.[0]).not.toHaveProperty('q');
    expect(screen.getByText('cheapest')).toBeTruthy();
    expect(await screen.findByText('No parking found in this area with your current filters.')).toBeTruthy();
  });

  it('ignores Apple Maps camera normalization and still allows a manual zoom to be searched', async () => {
    jest.spyOn(UIManager, 'hasViewManagerConfig').mockReturnValue(false);
    const screen = await renderExploreMap();
    const input = screen.getByLabelText('Search places or parking');
    await fireEvent.changeText(input, 'Makati');
    await fireEvent(input, 'submitEditing');
    await fireEvent.press(await screen.findByText(makati.label));
    const normalized = { latitude: makati.latitude, longitude: makati.longitude, latitudeDelta: 0.01, longitudeDelta: 0.017 };

    jest.useFakeTimers();
    try {
      await fireEvent(screen.getByTestId('map-view'), 'onRegionChangeComplete', normalized);
      await act(async () => { jest.advanceTimersByTime(500); });
      expect(screen.queryByText('Search this area')).toBeNull();

      await fireEvent(screen.getByTestId('map-view'), 'onRegionChangeComplete', { ...normalized, latitudeDelta: 0.02 });
      await act(async () => { jest.advanceTimersByTime(500); });
      await fireEvent.press(screen.getByText('Search this area'));
      expect(mockSearchListings).toHaveBeenLastCalledWith(expect.objectContaining({ south: makati.latitude - 0.01 }));
      expect(screen.getByText(makati.label)).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('gives distinct feedback for no places, lookup failure, and offline use', async () => {
    jest.spyOn(UIManager, 'hasViewManagerConfig').mockReturnValue(false);
    mockSearchPlaces.mockResolvedValueOnce(placeResponse()).mockRejectedValueOnce(new Error('Provider unavailable'));
    const screen = await renderExploreMap();
    const input = screen.getByLabelText('Search places or parking');
    await fireEvent.changeText(input, 'Unknown location');
    await fireEvent(input, 'submitEditing');
    expect(await screen.findByText(/No places found/)).toBeTruthy();

    await fireEvent(input, 'submitEditing');
    expect(await screen.findByText(/Unable to look up places/)).toBeTruthy();

    mockIsConnected = false;
    await screen.rerender(<ExploreMap />);
    await fireEvent(input, 'submitEditing');
    expect(screen.getByText('Place search needs an internet connection.')).toBeTruthy();
    expect(mockSearchPlaces).toHaveBeenCalledTimes(2);
  });

  it('focuses route coordinates once, while the location button recenters to GPS', async () => {
    mockRouteParams = {
      latitude: 14.51,
      longitude: 121.01,
      focusSpotId: 55,
    };

    const { getByLabelText } = await renderExploreMap();

    await waitFor(() => expect(mockSearchListings).toHaveBeenCalledWith(expect.objectContaining({
      latitude: 14.51,
      longitude: 121.01,
      radius: 3,
    })));
    expect(mockLocation.getCurrentPositionAsync).not.toHaveBeenCalled();

    mockLocation.getCurrentPositionAsync.mockResolvedValue(locationObject(14.7, 120.99) as any);
    await fireEvent.press(getByLabelText('Recenter map to GPS location'));

    await waitFor(() => expect(mockSearchListings).toHaveBeenCalledWith(expect.objectContaining({ latitude: 14.7 })));
  });

  it('uses a recent cached viewport before GPS and preserves a pan made while GPS is pending', async () => {
    const gps = deferred<any>();
    mockLocation.getCurrentPositionAsync.mockReturnValue(gps.promise);
    const screen = await renderExploreMap();

    await waitFor(() => expect(mockSearchListings).toHaveBeenCalledWith(expect.objectContaining({ latitude: 14.6 })));
    expect(mockLocation.getLastKnownPositionAsync).toHaveBeenCalledWith({ maxAge: 300000 });
    const panned = { latitude: 15, longitude: 121, latitudeDelta: 0.01, longitudeDelta: 0.01 };
    await fireEvent(screen.getByTestId('map-view'), 'onRegionChange', panned, { isGesture: true });
    await fireEvent(screen.getByTestId('map-view'), 'onRegionChangeComplete', panned, { isGesture: true });
    await act(async () => gps.resolve(locationObject(14.7, 120.99)));
    expect(screen.getByTestId('map-view').props.region.latitude).toBe(15);
    expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
  });

  it('ends a slow GPS wait after five seconds and ignores the eventual fix', async () => {
    jest.useFakeTimers();
    try {
      const gps = deferred<any>();
      mockLocation.getCurrentPositionAsync.mockReturnValue(gps.promise);
      mockLocation.getLastKnownPositionAsync.mockResolvedValue(null);
      const screen = await renderExploreMap();
      await act(async () => { jest.advanceTimersByTime(5000); });
      expect(screen.getByText(/Unable to resolve your GPS position/)).toBeTruthy();
      await act(async () => gps.resolve(locationObject(14.7, 120.99)));
      expect(screen.getByTestId('map-view').props.region.latitude).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('reuses pending GPS when manual recenter follows an expired startup wait', async () => {
    jest.useFakeTimers();
    try {
      const gps = deferred<any>();
      mockLocation.getCurrentPositionAsync.mockReturnValue(gps.promise);
      mockLocation.getLastKnownPositionAsync.mockResolvedValue(null);
      const screen = await renderExploreMap();
      await act(async () => { jest.advanceTimersByTime(5000); });
      await fireEvent.press(screen.getByLabelText('Recenter map to GPS location'));
      await act(async () => gps.resolve(locationObject(14.7, 120.99)));
      expect(screen.getByTestId('map-view').props.region.latitude).toBe(14.7);
      expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows a clear state when location permission is denied', async () => {
    mockLocation.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied' } as any);

    const { getByText } = await renderExploreMap();

    await waitFor(() => {
      expect(getByText('Unable to resolve your GPS position. Enable location services or search an area.')).toBeTruthy();
    });
  });

  it('coalesces repeated search-area refresh taps during the cooldown window', async () => {
    mockRouteParams = {
      latitude: 14.51,
      longitude: 121.01,
    };
    const { getByLabelText, getByTestId } = await renderExploreMap();

    await waitFor(() => expect(mockSearchListings).toHaveBeenCalledTimes(1));
    jest.useFakeTimers();
    try {
      await fireEvent(getByTestId('map-view'), 'onRegionChangeComplete', {
        latitude: 14.52,
        longitude: 121.02,
        latitudeDelta: 0.01,
        longitudeDelta: 0.01,
      });
      await act(() => { jest.advanceTimersByTime(500); });
      const searchAreaButton = getByLabelText('Search this area for parking spots');
      await fireEvent.press(searchAreaButton);
      await fireEvent.press(searchAreaButton);

      expect(mockSearchListings).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps existing markers visible and shows a soft notice when refresh is rate limited', async () => {
    setState({
      ...baseState,
      marketplace: {
        ...baseState.marketplace,
        listings: [{
          id: 1,
          title: 'Existing Garage',
          address: 'Existing Garage',
          latitude: 14.51,
          longitude: 121.01,
          pricePerHour: 50,
        }],
      },
    });
    mockSearchListings.mockImplementation((payload) => createAction(
      payload,
      jest.fn().mockRejectedValue(new Error('Request failed with status code 429'))
    ));

    const { getByLabelText, getByText } = await renderExploreMap();

    await waitFor(() => expect(getByLabelText('Existing Garage: bookable host space, ₱50 per hour')).toBeTruthy());
    await waitFor(() => {
      expect(getByText('Map refreshes are busy. Showing the latest parking results we already have.')).toBeTruthy();
    });
  });
  const externalFacility = {
    id: 8, title: 'External Garage', latitude: 14.6, longitude: 120.98,
    source: 'google_candidate', isPreview: true, canBook: false, canShowAnalytics: false,
    attribution: 'Google Maps',
  };
  const localFacility = {
    ...externalFacility,
    id: 'osm-8',
    title: 'OpenStreetMap Garage',
    source: 'osm',
    attribution: '© OpenStreetMap contributors',
  };

  it('discovers external facilities on open despite a failed host search', async () => {
    mockSearchListings.mockImplementation((payload) => createAction(payload, jest.fn().mockRejectedValue(new Error('host failed'))));
    mockGetDiscoveryCandidates.mockResolvedValue({ data: { data: [externalFacility] } });
    const { getByLabelText, getByText } = await renderExploreMap();
    await waitFor(() => expect(getByLabelText('External Garage. Nearby facility preview, not bookable.')).toBeTruthy(), { timeout: 2000 });
    expect(mockGetDiscoveryCandidates).toHaveBeenCalledWith(expect.objectContaining({ south: expect.closeTo(14.595), north: expect.closeTo(14.605) }));
    expect(getByText(/Google Maps/)).toBeTruthy();
  });

  it('uses Apple Maps when the iOS Google view is missing and keeps local guidance available', async () => {
    jest.mocked(UIManager.hasViewManagerConfig).mockReturnValue(false);
    jest.replaceProperty(process, 'env', { ...process.env, EXPO_PUBLIC_GOOGLE_MAP_ID_IOS: 'ios-map-id' });
    mockIsDark = true;
    setState({ ...baseState, marketplace: { ...baseState.marketplace, listings: [{
      id: 1, title: 'Host Garage', latitude: 14.6, longitude: 120.98, pricePerHour: 50,
    }] } });
    mockGetDiscoveryCandidates.mockResolvedValue({ data: { data: [externalFacility, localFacility] } });

    const { getByLabelText, getByTestId, getByText, queryByLabelText, queryByTestId, queryByText } = await renderExploreMap();
    expect(UIManager.hasViewManagerConfig).toHaveBeenCalledWith('AIRGoogleMap');
    const props = getByTestId('map-view').props;
    expect(props.provider).toBeUndefined();
    expect(props.googleMapId).toBeUndefined();
    expect(props.customMapStyle).toBeUndefined();
    expect(props.userInterfaceStyle).toBe('dark');
    expect(props.showsUserLocation).toBe(true);

    const pin = await waitFor(() => getByLabelText('OpenStreetMap Garage. Nearby facility preview, not bookable.'));
    expect(getByLabelText('Host Garage: bookable host space, ₱50 per hour')).toBeTruthy();
    expect(getByText(/© OpenStreetMap contributors/)).toBeTruthy();
    expect(queryByText(/Google Maps/)).toBeNull();
    expect(queryByLabelText('External Garage. Nearby facility preview, not bookable.')).toBeNull();
    expect(queryByLabelText('Find more facilities')).toBeNull();
    expect(mockGetGoogleDiscovery).not.toHaveBeenCalled();

    await fireEvent(pin.parent as any, 'onTouchEnd');
    expect(getByTestId('listing-preview-sheet')).toBeTruthy();
    await fireEvent.press(getByLabelText('Close preview'));
    expect(queryByTestId('listing-preview-sheet')).toBeNull();
    expect(getByLabelText('Recenter map to GPS location')).toBeTruthy();
    expect(getByLabelText('Filter parking spots')).toBeTruthy();
    expect(queryByLabelText('Zoom in')).toBeNull();
    expect(queryByLabelText('Refresh local parking')).toBeNull();
    expect(queryByLabelText('Show zone overlays')).toBeNull();
  });

  it('keeps discovery stable during camera movement until Search this area', async () => {
    const { getByTestId, getByText } = await renderExploreMap();
    await waitFor(() => expect(mockGetDiscoveryCandidates).toHaveBeenCalledTimes(1), { timeout: 2000 });
    const region = { latitude: 14.62, longitude: 120.99, latitudeDelta: 0.02, longitudeDelta: 0.03 };
    await fireEvent(getByTestId('map-view'), 'onRegionChangeComplete', region);
    expect(mockGetDiscoveryCandidates).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(getByText('Search this area')).toBeTruthy());
    await fireEvent.press(getByText('Search this area'));
    await waitFor(() => expect(mockGetDiscoveryCandidates).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(mockGetDiscoveryCandidates).toHaveBeenLastCalledWith(expect.objectContaining({ south: expect.closeTo(14.61), north: expect.closeTo(14.63) }));
    await fireEvent(getByTestId('map-view'), 'onRegionChangeComplete', { ...region });
    expect(mockGetDiscoveryCandidates).toHaveBeenCalledTimes(2);
  });

  it('retains host pins on discovery failure and distinguishes retry success from failure', async () => {
    setState({ ...baseState, marketplace: { ...baseState.marketplace, listings: [{
      id: 1, title: 'Host Garage', latitude: 14.6, longitude: 120.98, pricePerHour: 50,
    }] } });
    mockGetDiscoveryCandidates.mockRejectedValueOnce(new Error('provider failed')).mockResolvedValue({ data: { data: [] } });
    const { getByLabelText, getByText, queryByText } = await renderExploreMap();
    expect(queryByText(/No external parking facilities/)).toBeNull();
    await waitFor(() => expect(getByLabelText('Retry parking facility discovery')).toBeTruthy(), { timeout: 2000 });
    expect(getByLabelText('Host Garage: bookable host space, ₱50 per hour')).toBeTruthy();
    expect(queryByText(/No external parking facilities/)).toBeNull();
    await fireEvent.press(getByLabelText('Retry parking facility discovery'));
    await waitFor(() => expect(getByText(/No external parking facilities found/)).toBeTruthy(), { timeout: 2000 });
    expect(getByLabelText('Host Garage: bookable host space, ₱50 per hour')).toBeTruthy();
  });

  it('uses Google Maps and the configured map ID when the iOS Google view is available', async () => {
    const previousAndroid = process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_ANDROID;
    const previousIos = process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_IOS;
    process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_ANDROID = 'android-map-id';
    process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_IOS = 'ios-map-id';
    mockIsDark = true;
    try {
      const { getByTestId } = await renderExploreMap();
      const props = getByTestId('map-view').props;
      expect(UIManager.hasViewManagerConfig).toHaveBeenCalledWith('AIRGoogleMap');
      expect(props.provider).toBe('google');
      expect(props.googleMapId).toBe('ios-map-id');
      expect(props.userInterfaceStyle).toBe('dark');
      expect(props.customMapStyle).toBeUndefined();
      expect(props.showsUserLocation).toBe(true);
    } finally {
      if (previousAndroid === undefined) delete process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_ANDROID;
      else process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_ANDROID = previousAndroid;
      if (previousIos === undefined) delete process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_IOS;
      else process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_IOS = previousIos;
    }
  });

  it('keeps Google Maps and its dark inline style on Android without an iOS capability check', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.mocked(UIManager.hasViewManagerConfig).mockReturnValue(false);
    const previousAndroid = process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_ANDROID;
    const previousIos = process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_IOS;
    delete process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_ANDROID;
    delete process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_IOS;
    mockIsDark = true;
    try {
      const { getByTestId } = await renderExploreMap();
      const props = getByTestId('map-view').props;
      expect(UIManager.hasViewManagerConfig).not.toHaveBeenCalledWith('AIRGoogleMap');
      expect(props.provider).toBe('google');
      expect(props.googleMapId).toBeUndefined();
      expect(props.userInterfaceStyle).toBe('dark');
      expect(props.customMapStyle).toEqual(expect.arrayContaining([expect.objectContaining({ featureType: 'poi' })]));
    } finally {
      if (previousAndroid !== undefined) process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_ANDROID = previousAndroid;
      if (previousIos !== undefined) process.env.EXPO_PUBLIC_GOOGLE_MAP_ID_IOS = previousIos;
    }
  });

  it('keeps bookable hosts distinct from facility guidance and previews', async () => {
    setState({ ...baseState, marketplace: { ...baseState.marketplace, listings: [{
      id: 1, title: 'Host Garage', latitude: 14.6, longitude: 120.98, pricePerHour: 50,
    }] } });
    mockGetDiscoveryCandidates.mockResolvedValue({ data: { data: [
      externalFacility,
      { ...externalFacility, id: 9, title: 'Verified Garage', isPreview: false },
    ] } });
    const { getByLabelText } = await renderExploreMap();
    const host = await waitFor(() => getByLabelText('Host Garage: bookable host space, ₱50 per hour'));
    expect(host.props.style.backgroundColor).toBe('#10b77f');
    await waitFor(() => expect(getByLabelText('External Garage. Nearby facility preview, not bookable.')).toBeTruthy());
    const guidance = getByLabelText('Verified Garage. Verified parking facility guidance, not bookable.');
    expect(guidance.props.style.width).toBe(32);
    expect(host.props.style.borderColor).not.toBe(guidance.props.style.borderColor);
    await fireEvent(host.parent as any, 'onTouchEnd');
    const selected = getByLabelText('Host Garage: bookable host space, ₱50 per hour, selected');
    expect(selected.props.style.backgroundColor).toBe('#075f43');
  });

  it('opens and closes the listing preview, preserving details and Book Now', async () => {
    setState({ ...baseState, marketplace: { ...baseState.marketplace, listings: [{
      id: 1, title: 'Host Garage', latitude: 14.6, longitude: 120.98, pricePerHour: 50,
    }] } });
    const { getByLabelText, getByTestId, queryByTestId } = await renderExploreMap();
    expect(queryByTestId('listing-preview-sheet')).toBeNull();
    await fireEvent(getByLabelText('Host Garage: bookable host space, ₱50 per hour').parent as any, 'onTouchEnd');
    expect(getByTestId('listing-preview-sheet')).toBeTruthy();
    await fireEvent.press(getByLabelText('Preview details'));
    expect(mockNavigate).toHaveBeenCalledWith('ParkingDetail', { spotId: 1 });
    await fireEvent.press(getByLabelText('Preview book now'));
    expect(mockNavigate).toHaveBeenCalledWith('ParkingDetail', { spotId: 1, quickBook: true });
    await fireEvent.press(getByLabelText('Close preview'));
    expect(queryByTestId('listing-preview-sheet')).toBeNull();
  });

  it('opens and closes the listing preview when native haptics reject', async () => {
    (Haptics.impactAsync as jest.Mock).mockRejectedValue(new Error('native haptics unavailable'));
    setState({ ...baseState, marketplace: { ...baseState.marketplace, listings: [{
      id: 1, title: 'Host Garage', latitude: 14.6, longitude: 120.98, pricePerHour: 50,
    }] } });

    const { getByLabelText, getByTestId, queryByTestId } = await renderExploreMap();
    await fireEvent(getByLabelText('Host Garage: bookable host space, ₱50 per hour').parent as any, 'onTouchEnd');
    expect(getByTestId('listing-preview-sheet')).toBeTruthy();
    await waitFor(() => expect(Haptics.impactAsync).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Medium));
    await fireEvent.press(getByLabelText('Close preview'));
    expect(queryByTestId('listing-preview-sheet')).toBeNull();
  });

  it('matches a numeric route ID to a string pin and retains the preview across refreshes', async () => {
    mockRouteParams = { focusSpotId: 1, latitude: 14.6, longitude: 120.98 };
    setState({ ...baseState, marketplace: { ...baseState.marketplace, listings: [{
      id: '1', title: 'Route Garage', latitude: 14.6, longitude: 120.98, pricePerHour: 50,
    }] } });
    mockSearchListings.mockImplementation((payload) => createAction(payload, jest.fn().mockResolvedValue([])));
    const screen = await renderExploreMap();
    expect(screen.getByTestId('listing-preview-sheet')).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText(/Route Garage: bookable host space/)).toBeNull());
    expect(screen.getByText('Route Garage')).toBeTruthy();
  });

  it('keeps a newer preview open if a previous instance finishes closing', async () => {
    setState({ ...baseState, marketplace: { ...baseState.marketplace, listings: [{
      id: 1, title: 'Host Garage', latitude: 14.6, longitude: 120.98, pricePerHour: 50,
    }] } });
    const screen = await renderExploreMap();
    await fireEvent(screen.getByLabelText(/Host Garage: bookable host space/).parent as any, 'onTouchEnd');
    const closeFirst = mockClosePreview;
    await fireEvent(screen.getByLabelText(/Host Garage: bookable host space/).parent as any, 'onTouchEnd');
    await act(async () => closeFirst?.());
    expect(screen.getByTestId('listing-preview-sheet')).toBeTruthy();
  });

  it('reuses the original host search when the query changes and then changes back', async () => {
    jest.useFakeTimers();
    try {
      const original = deferred<any[]>();
      const alternative = deferred<any[]>();
      mockSearchListings.mockImplementation((payload) => createAction(payload, jest.fn(() =>
        payload.q ? alternative.promise : original.promise)));
      const screen = await renderExploreMap();
      await waitFor(() => expect(mockSearchListings).toHaveBeenCalledTimes(1));
      const input = screen.getByRole('search');
      await fireEvent.changeText(input, 'other parking');
      await act(async () => { jest.advanceTimersByTime(400); });
      expect(mockSearchListings).toHaveBeenCalledTimes(2);
      await fireEvent.changeText(input, '');
      await act(async () => { jest.advanceTimersByTime(400); });
      expect(mockSearchListings).toHaveBeenCalledTimes(2);
      const listing = { id: 1, title: 'Original result', latitude: 14.6, longitude: 120.98, pricePerHour: 50 };
      await act(async () => original.resolve([listing]));
      await act(async () => alternative.resolve([{ ...listing, title: 'Outdated result' }]));
      expect(screen.getByLabelText(/Original result: bookable host space/)).toBeTruthy();
      expect(screen.queryByLabelText(/Outdated result: bookable host space/)).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  const personalParkingListings = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => ({
    id, title: `Garage ${id}`, latitude: 14.6, longitude: 120.98, pricePerHour: 50,
  }));
  const setParkingAccount = (id: number) => setState({
    ...baseState,
    auth: { user: { id } },
    marketplace: { ...baseState.marketplace, listings: personalParkingListings },
  });

  it('marks every matching host pin, gives saved parking precedence, and opens the regular preview', async () => {
    setParkingAccount(42);
    (AsyncStorage.getItem as jest.Mock).mockImplementation((key) => Promise.resolve(
      key === 'parkpal_saved_parking:42' ? JSON.stringify([1, 2, 3, 4].map((id) => ({ id: String(id), title: 'Saved name' }))) : null,
    ));
    (marketplaceAPI.getMyBookings as jest.Mock).mockResolvedValue({ data: [1, 5, 6, 7, 8, 9].map((id) => ({
      status: id === 9 ? 'confirmed' : 'completed', slotId: id,
    })) });
    const screen = await renderExploreMap();
    expect(await screen.findAllByLabelText(/₱50 per hour, saved parking/)).toHaveLength(4);
    expect(await screen.findAllByLabelText(/₱50 per hour, previously booked/)).toHaveLength(4);
    expect(screen.getAllByText('bookmark')).toHaveLength(4);
    expect(screen.getAllByText('history')).toHaveLength(4);
    expect(screen.getByLabelText('Garage 9: bookable host space, ₱50 per hour')).toBeTruthy();
    const pin = screen.getByLabelText('Garage 1: bookable host space, ₱50 per hour, saved parking');
    await fireEvent(pin.parent as any, 'onTouchEnd');
    expect(screen.getByTestId('listing-preview-sheet')).toHaveTextContent('Garage 1');
    expect(marketplaceAPI.getListingById).not.toHaveBeenCalled();

    await act(async () => setParkingSaved('42', { id: '1', title: 'Garage 1' }, false));
    expect(screen.getByLabelText(/Garage 1: .*previously booked, selected/)).toBeTruthy();
    await act(async () => setParkingSaved('42', { id: '1', title: 'Garage 1' }, true));
    expect(screen.getByLabelText(/Garage 1: .*saved parking, selected/)).toBeTruthy();
  });

  it('ignores completed booking responses from a prior account', async () => {
    const bookings = deferred<any>();
    setParkingAccount(42);
    (AsyncStorage.getItem as jest.Mock).mockImplementation((key) => Promise.resolve(
      key === 'parkpal_saved_parking:42' ? JSON.stringify([{ id: '1', title: 'Garage 1' }]) : null,
    ));
    (marketplaceAPI.getMyBookings as jest.Mock).mockReturnValueOnce(bookings.promise);

    const screen = await renderExploreMap();
    expect(await screen.findByLabelText(/Garage 1: .*saved parking/)).toBeTruthy();
    setParkingAccount(43);
    await screen.rerender(<ExploreMap />);
    await act(async () => bookings.resolve({ data: [{ status: 'completed', slotId: 2 }] }));
    expect(screen.queryByLabelText(/saved parking|previously booked/)).toBeNull();
    expect(screen.getByLabelText('Garage 2: bookable host space, ₱50 per hour')).toBeTruthy();
  });

  it('applies saved markers to cached host pins offline', async () => {
    setParkingAccount(42);
    mockIsConnected = false;
    (AsyncStorage.getItem as jest.Mock).mockImplementation((key) => Promise.resolve(
      key === 'parkpal_cached_listings' ? JSON.stringify({ listings: personalParkingListings, timestamp: Date.now() })
        : JSON.stringify([{ id: '1', title: 'Garage 1' }]),
    ));
    const screen = await renderExploreMap();
    expect(await screen.findByLabelText('Garage 1: bookable host space, ₱50 per hour, saved parking')).toBeTruthy();
    expect(marketplaceAPI.getMyBookings).not.toHaveBeenCalled();
  });

  it('shows Google pins and a tappable guidance preview after Find more facilities', async () => {
    mockGetGoogleDiscovery.mockResolvedValue({ data: { data: [externalFacility] } });
    const { getByLabelText, getByText, getByTestId, queryByLabelText } = await renderExploreMap();
    await fireEvent.press(getByLabelText('Find more facilities'));
    await waitFor(() => expect(getByText(/1 more facility shown on map/)).toBeTruthy());
    const pin = getByLabelText('External Garage. Nearby facility preview, not bookable.');
    await fireEvent(pin.parent as any, 'onTouchEnd');
    expect(getByTestId('listing-preview-sheet')).toBeTruthy();
    expect(queryByLabelText('Preview book now')).toBeNull();
  });

  it('distinguishes empty Google results from failure and allows immediate retry', async () => {
    mockGetGoogleDiscovery.mockRejectedValueOnce(new Error('provider failed'))
      .mockResolvedValueOnce({ data: { data: [] } });
    mockGetDiscoveryCandidates.mockResolvedValue({ data: { data: [externalFacility] } });
    const { getByLabelText, getByText } = await renderExploreMap();
    await waitFor(() => expect(getByLabelText('External Garage. Nearby facility preview, not bookable.')).toBeTruthy());
    await fireEvent.press(getByLabelText('Find more facilities'));
    await waitFor(() => expect(getByText(/Unable to find more facilities/)).toBeTruthy());
    expect(getByLabelText('External Garage. Nearby facility preview, not bookable.')).toBeTruthy();
    await fireEvent.press(getByLabelText('Find more facilities'));
    await waitFor(() => expect(getByText(/No more facilities found in this area/)).toBeTruthy());
    expect(mockGetGoogleDiscovery).toHaveBeenCalledTimes(2);
    expect(getByLabelText('External Garage. Nearby facility preview, not bookable.')).toBeTruthy();
  });

});
