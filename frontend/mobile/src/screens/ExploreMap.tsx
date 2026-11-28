import { useViewportDiscovery } from '../hooks/useViewportDiscovery';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  View,
  Text,
  TextInput,
  SectionList,
  StyleSheet,
  Dimensions,
  TouchableOpacity,
  ActivityIndicator,
  Linking,
  Platform,
  UIManager,
} from 'react-native';
import MapView, { Marker, Circle, PROVIDER_GOOGLE } from 'react-native-maps';
import { useNavigation, useRoute } from '@react-navigation/native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAppDispatch, useAppSelector } from '../store';
import { searchListings } from '../store/slices/marketplaceSlice';
import { fetchZoneAvailability } from '../store/slices/analyticsSlice';
import { useTheme } from '../context/ThemeContext';
import { analyticsService } from '../services/analytics';
import { ListingBottomSheet } from '../components/ListingBottomSheet';
import { ParkingSearchResults, PlaceSearchAttribution } from '../components/ParkingSearchResults';
import { FilterModal, FilterConfig } from '../components/FilterModal';
import { FilterChips, SortOption } from '../components/FilterChips';
import { useSearchHistory } from '../hooks/useSearchHistory';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { PLACE_LOADING_NOTICE, usePlaceSearch } from '../hooks/usePlaceSearch';
import { clusterMarkers, ClusteredMarker } from '../utils/clusterMarkers';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { haptics } from '../utils/haptics';
import type { MarketplaceListing, ParkingCandidateDiscoveryPin, PlaceSearchResult } from '../types';
import { getGoogleMapId } from '../utils/googleMapId';
import { marketplaceAPI } from '../services/api';
import { completedParkingIds, loadSavedParking, subscribeToSavedParking } from '../services/savedParking';

type MapSelection = { key: string; instance: number; entity: any; host: boolean };
type ParkingPinStatus = 'saved' | 'completed';
type Region = { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number };

const { width, height } = Dimensions.get('window');

const CACHE_KEY = 'parkpal_cached_listings';
const MAP_REFRESH_COOLDOWN_MS = 5000;
const MAP_RATE_LIMIT_NOTICE = 'Map refreshes are busy. Showing the latest parking results we already have.';
const LOCATION_UNAVAILABLE_NOTICE = 'Unable to resolve your GPS position. Enable location services or search an area.';
const GPS_WAIT_MS = 5000;
const LAST_FIX_MAX_AGE_MS = 300000;
const REGION_TOLERANCE = 0.00001;
const closeRegion = (latitude: number, longitude: number): Region =>
  ({ latitude, longitude, latitudeDelta: 0.01, longitudeDelta: 0.01 });

const sameCenter = (a: Region, b: Region) => Math.abs(a.latitude - b.latitude) < REGION_TOLERANCE
  && Math.abs(a.longitude - b.longitude) < REGION_TOLERANCE;

const sameRegion = (a: Region, b: Region | null) => b !== null && sameCenter(a, b)
  && Math.abs(a.latitudeDelta - b.latitudeDelta) < REGION_TOLERANCE
  && Math.abs(a.longitudeDelta - b.longitudeDelta) < REGION_TOLERANCE;

const hostPreview = (listing: any) => ({
  ...listing,
  latitude: listing.latitude ?? listing.lat,
  longitude: listing.longitude ?? listing.lon,
  pricePerHour: listing.pricePerHour ?? listing.price,
});

const NEUTRAL_REGION = {
  latitude: 0,
  longitude: 0,
  latitudeDelta: 80,
  longitudeDelta: 80,
};

const DARK_MAP_STYLE = [
  { elementType: 'geometry', stylers: [{ color: '#242f3e' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#242f3e' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#746855' }] },
  { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#d59563' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi', elementType: 'labels.text.stroke', stylers: [{ color: '#1d2c4d' }] },
  { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#838383' }] },
  { featureType: 'road', stylers: [{ visibility: 'simplified' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#9ca5b3' }] },
  { featureType: 'road.local', elementType: 'labels.text.fill', stylers: [{ color: '#9ca5b3' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', stylers: [{ color: '#0f1a14' }] },
];

const getOccupancyColor = (percentage: number): string => {
  if (percentage >= 80) return '#ef4444';
  if (percentage >= 50) return '#f59e0b';
  return '#10b77f';
};

const isRateLimitError = (error: unknown): boolean => {
  const err = error as any;
  const status = err?.response?.status || err?.status || err?.code;
  const message = String(err?.message || err?.error || '').toLowerCase();

  return status === 429 || message.includes('429') || message.includes('too many');
};

const getLocationCoords = (location: Location.LocationObject | null) => {
  if (!location?.coords) return null;

  return {
    latitude: location.coords.latitude,
    longitude: location.coords.longitude,
  };
};

const getDistanceKm = (
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number }
): number => {
  const earthRadiusKm = 6371;
  const dLat = ((to.latitude - from.latitude) * Math.PI) / 180;
  const dLon = ((to.longitude - from.longitude) * Math.PI) / 180;
  const lat1 = (from.latitude * Math.PI) / 180;
  const lat2 = (to.latitude * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const PriceMarker = React.memo(({ listing, selected, onPress, occupancyColor, parkingStatus }: {
  listing: any;
  selected: boolean;
  onPress: (id: any) => void;
  occupancyColor: string | null;
  parkingStatus?: ParkingPinStatus;
}) => {
  const [tracksChanges, setTracksChanges] = React.useState(true);
  useEffect(() => {
    setTracksChanges(true);
    const timer = setTimeout(() => setTracksChanges(false), 150);
    return () => clearTimeout(timer);
  }, [selected, listing.pricePerHour, occupancyColor, parkingStatus]);
  const price = listing.pricePerHour != null ? `₱${listing.pricePerHour}` : '₱—';
  const bg = selected ? '#075f43' : '#10b77f';
  const textColor = '#ffffff';
  const borderColor = selected ? '#ffffff' : '#075f43';
  const statusLabel = parkingStatus === 'saved' ? ', saved parking'
    : parkingStatus === 'completed' ? ', previously booked' : '';
  const label = `${listing.title || listing.address}: bookable host space, ${price} per hour${statusLabel}${selected ? ', selected' : ''}`;

  return (
    <Marker
      coordinate={{ latitude: listing.latitude, longitude: listing.longitude }}
      onPress={() => onPress(listing.id)}
      tracksViewChanges={tracksChanges}
      accessible
      accessibilityLabel={label}
      accessibilityRole="button"
      anchor={{ x: 0.5, y: 0.5 }}
    >
      <View
        accessible
        accessibilityLabel={label}
        accessibilityRole="button"
        collapsable={false}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          backgroundColor: bg,
          borderWidth: selected ? 3 : 2,
          borderColor,
          borderRadius: 10,
          paddingHorizontal: selected ? 13 : 10,
          paddingVertical: selected ? 6 : 4,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: selected ? 0.38 : 0.24,
          shadowRadius: 3,
          elevation: selected ? 6 : 4,
        }}
      >
        {parkingStatus && (
          <MaterialCommunityIcons
            name={parkingStatus === 'saved' ? 'bookmark' : 'history'}
            size={15}
            color={textColor}
            accessible={false}
          />
        )}
        <Text
          style={{
            color: textColor,
            fontSize: 13,
            fontWeight: 'bold',
            textAlign: 'center',
          }}
        >
          {price}
        </Text>
        {occupancyColor && (
          <View
            style={{
              position: 'absolute',
              top: -3,
              right: -3,
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: occupancyColor,
              borderWidth: 1,
              borderColor: '#fff',
            }}
          />
        )}
      </View>
    </Marker>
  );
});

const ClusterMarker = React.memo(({ cluster, onPress }: {
  cluster: ClusteredMarker;
  onPress: () => void;
}) => (
  <Marker
    coordinate={{ latitude: cluster.latitude, longitude: cluster.longitude }}
    onPress={onPress}
    tracksViewChanges={false}
    anchor={{ x: 0.5, y: 0.5 }}
  >
    <View
      accessible
      accessibilityLabel={`${cluster.count} parking spots clustered. Tap to zoom in.`}
      accessibilityRole="button"
      collapsable={false}
      style={{
        backgroundColor: '#10b77f',
        borderWidth: 2,
        borderColor: '#ffffff',
        borderRadius: 20,
        width: 40,
        height: 40,
        justifyContent: 'center',
        alignItems: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.3,
        shadowRadius: 4,
        elevation: 4,
      }}
    >
      <Text style={{ color: '#fff', fontSize: 14, fontWeight: 'bold' }}>
        {cluster.count}
      </Text>
    </View>
  </Marker>
));

const CandidateMarker = React.memo(({ candidate, selected, onPress }: {
  candidate: ParkingCandidateDiscoveryPin;
  selected: boolean;
  onPress: (candidateKey: string) => void;
}) => {
  const [tracksChanges, setTracksChanges] = React.useState(true);
  useEffect(() => {
    setTracksChanges(true);
    const timer = setTimeout(() => setTracksChanges(false), 150);
    return () => clearTimeout(timer);
  }, [selected, candidate.isPreview, candidate.title]);
  const markerKey = `candidate-${candidate.id}`;
  const bg = selected ? '#475569' : candidate.isPreview ? '#f8f5ed' : '#f1f5f4';
  const iconColor = selected ? '#ffffff' : candidate.isPreview ? '#98764b' : '#64748b';
  const borderColor = selected ? '#ffffff' : candidate.isPreview ? '#b69d78' : '#94a3a8';

  return (
    <Marker
      coordinate={{ latitude: candidate.latitude, longitude: candidate.longitude }}
      onPress={() => onPress(markerKey)}
      tracksViewChanges={tracksChanges}
      anchor={{ x: 0.5, y: 0.5 }}
    >
      <View
        accessible
        accessibilityLabel={candidate.isPreview
          ? `${candidate.title}. Nearby facility preview, not bookable.`
          : `${candidate.title}. Verified parking facility guidance, not bookable.`}
        accessibilityRole="button"
        collapsable={false}
        style={{
          width: selected ? 38 : 32,
          height: selected ? 38 : 32,
          borderRadius: selected ? 19 : 16,
          backgroundColor: bg,
          borderWidth: 2,
          borderColor,
          justifyContent: 'center',
          alignItems: 'center',
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: selected ? 0.25 : 0.12,
          shadowRadius: 4,
          elevation: selected ? 4 : 2,
        }}
        onLayout={() => setTracksChanges(false)}
      >
        <MaterialCommunityIcons
          name={candidate.isPreview ? 'map-marker-question' : 'map-marker-radius'}
          size={selected ? 19 : 16}
          color={iconColor}
        />
      </View>
    </Marker>
  );
});

export const ExploreMap: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const { latitude, longitude, focusSpotId, candidateId, focusRequestId } = route.params || {};
  const hasRouteLocation = typeof latitude === 'number' && typeof longitude === 'number';
  const dispatch = useAppDispatch();
  const { colors, isDark } = useTheme();
  const usesGoogleMaps = Platform.OS === 'android'
    || (Platform.OS === 'ios' && UIManager.hasViewManagerConfig('AIRGoogleMap'));
  const googleMapId = usesGoogleMaps ? getGoogleMapId() : undefined;
  const mapRef = useRef<MapView>(null);
  const inputRef = useRef<React.ElementRef<typeof TextInput>>(null);
  const submitOnEndEditingRef = useRef(false);
  const selectedPlaceRef = useRef<PlaceSearchResult | null>(null);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const regionChangeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasFocusedRef = useRef(false);
  const centerOnDeviceLocationRef = useRef<(manual?: boolean) => void>(() => {});
  const interactionRef = useRef(0);
  const locationRunRef = useRef(0);
  const appliedRouteRef = useRef<string | null>(null);
  const pendingRouteSelectionRef = useRef<{ key: string; interaction: number } | null>(null);
  const listingFetchesRef = useRef(new Map<string, Promise<any[]>>());
  const deviceLocationRequestRef = useRef<Promise<Location.LocationObject | null> | null>(null);
  const activeListingKeyRef = useRef("");
  const lastListingFetchRef = useRef<{ key: string; timestamp: number } | null>(null);
  const lastManualRefreshRef = useRef(-Infinity);
  const [mapSelection, setSelection] = useState<MapSelection | null>(null);
  const [savedParking, setSavedParking] = useState<{ accountId: string; ids: Set<string> } | null>(null);
  const [completedParking, setCompletedParking] = useState<{ accountId: string; ids: Set<string> } | null>(null);
  const [nearbyResultsVisible, setNearbyResultsVisible] = useState(false);
  const [locating, setLocating] = useState(false);
  const [mapNotice, setMapNotice] = useState<string | null>(null);
  const [submittedSearch, setSubmittedSearch] = useState({ query: '' });
  const submittedQuery = submittedSearch.query;
  const [selectedPlace, setSelectedPlace] = useState<PlaceSearchResult | null>(null);
  const [hasMovedMap, setHasMovedMap] = useState(false);
  const [filterModalVisible, setFilterModalVisible] = useState(false);
  const [activeFilters, setActiveFilters] = useState<FilterConfig>({});
  const [activeSort, setActiveSort] = useState<SortOption>(null);
  const [zoneIndicatorVisible, setZoneIndicatorVisible] = useState(true);
  const [zoneOccupancyMap, setZoneOccupancyMap] = useState<Record<string, number>>({});
  const [zoneAvailabilityMap, setZoneAvailabilityMap] = useState<Record<string, any>>({});
  const [cachedListings, setCachedListings] = useState<any[]>([]);
  const [loadingCached, setLoadingCached] = useState(false);
  const insets = useSafeAreaInsets();
  const { history, addToHistory, removeFromHistory } = useSearchHistory();
  const { isConnected } = useNetworkStatus();
  const placeProvider = usesGoogleMaps ? 'google' : 'geoapify';
  const placeSearch = usePlaceSearch(placeProvider, isConnected);
  const { query: searchQuery, queryRef: searchQueryRef, open: searchOpen, close: closePlaceSearch } = placeSearch;

  const closeSearch = useCallback(() => {
    submitOnEndEditingRef.current = false;
    closePlaceSearch();
    inputRef.current?.blur();
  }, [closePlaceSearch]);

  const updateSelectedPlace = useCallback((place: PlaceSearchResult | null) => {
    selectedPlaceRef.current = place;
    setSelectedPlace(place);
  }, []);

  const [region, setRegion] = useState(hasRouteLocation ? {
    latitude,
    longitude,
    latitudeDelta: 0.01,
    longitudeDelta: 0.01,
  } : NEUTRAL_REGION);

  const [locationReady, setLocationReady] = useState(hasRouteLocation);
  const [hasLocationContext, setHasLocationContext] = useState(hasRouteLocation);
  const [submittedRegion, setSubmittedRegion] = useState<Region | null>(hasRouteLocation ? region : null);
  const submittedRegionRef = useRef(submittedRegion);
  const submittedCameraRegionRef = useRef(submittedRegion);
  const settlingSubmittedCameraRef = useRef(false);
  const submitRegion = useCallback((next: Region, moveToRegion = false) => {
    if (regionChangeDebounceRef.current) clearTimeout(regionChangeDebounceRef.current);
    submittedRegionRef.current = next;
    submittedCameraRegionRef.current = next;
    settlingSubmittedCameraRef.current = moveToRegion;
    setSubmittedRegion(next);
    setHasMovedMap(false);
    if (moveToRegion) {
      setRegion(next);
      mapRef.current?.animateToRegion(next, 500);
    }
  }, []);

  const facilityDiscovery = useViewportDiscovery(hasLocationContext && submittedRegion ? {
    south: Math.max(-90, submittedRegion.latitude - submittedRegion.latitudeDelta / 2),
    west: submittedRegion.longitudeDelta >= 360 ? -180 : ((submittedRegion.longitude - submittedRegion.longitudeDelta / 2 + 540) % 360) - 180,
    north: Math.min(90, submittedRegion.latitude + submittedRegion.latitudeDelta / 2),
    east: submittedRegion.longitudeDelta >= 360 ? 180 : ((submittedRegion.longitude + submittedRegion.longitudeDelta / 2 + 540) % 360) - 180,
  } : null, isConnected);
  const candidatePins = useMemo(
    () => usesGoogleMaps
      ? facilityDiscovery.pins
      : facilityDiscovery.pins.filter((pin) => pin.source !== 'google_candidate'),
    [facilityDiscovery.pins, usesGoogleMaps],
  );
  const facilityAttributions = [...new Set(candidatePins.map((pin) => pin.attribution).filter(Boolean))];
  const localFacilityStatus = facilityDiscovery.status === 'loading'
    ? 'Finding parking facilities…'
    : facilityDiscovery.notice || (candidatePins.length === 0
      ? 'No external parking facilities found in this area.'
      : 'Facility guidance · not bookable');
  const facilityStatus = usesGoogleMaps && facilityDiscovery.googleStatus === 'loading'
    ? 'Finding more facilities…'
    : (usesGoogleMaps && facilityDiscovery.googleNotice) || localFacilityStatus;

  const { listings: initialListings } = useAppSelector((state) => state.marketplace);
  const [viewportListings, setViewportListings] = useState<any[] | null>(null);
  const [unfilteredListings, setUnfilteredListings] = useState<{
    area: Region; filters: FilterConfig; listings: MarketplaceListing[];
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const listings = viewportListings ?? initialListings;
  const accountId = useAppSelector((state) => state.auth?.user?.id);
  const accountKey = accountId == null ? null : String(accountId);
  const accountKeyRef = useRef(accountKey);
  accountKeyRef.current = accountKey;
  const selection = mapSelection;
  const selectedMarker = selection?.key;
  const savedIds = savedParking?.accountId === accountKey ? savedParking.ids : undefined;
  const completedIds = completedParking?.accountId === accountKey ? completedParking.ids : undefined;
  const { zoneAvailability, activeZoneId } = useAppSelector((state) => state.analytics);

  const [analyticsZones, setAnalyticsZones] = useState<any[]>([]);

  useEffect(() => {
    const loadZones = async () => {
      const zones = await analyticsService.getZones();
      setAnalyticsZones(zones);
    };
    loadZones();
  }, []);

  useEffect(() => {
    const loadZoneMetrics = async () => {
      const metrics: Record<string, number> = {};
      const availabilityByZone: Record<string, any> = {};
      for (const zone of analyticsZones) {
        try {
          const result = await analyticsService.getZoneAvailability(zone.id);
          if (result) {
            availabilityByZone[zone.id] = result;
          }
          if (result?.occupancyPercentage != null) {
            metrics[zone.id] = result.occupancyPercentage;
          }
        } catch (e) {
          ;
        }
      }
      setZoneOccupancyMap(metrics);
      setZoneAvailabilityMap(availabilityByZone);
    };
    if (analyticsZones.length > 0) {
      loadZoneMetrics();
    }
  }, [analyticsZones]);

  const currentZone = activeZoneId == null ? null : analyticsZones.find((zone) => zone.id === activeZoneId) ?? null;

  useEffect(() => {
    if (currentZone) {
      setZoneIndicatorVisible(true);
      if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = setTimeout(() => {
        setZoneIndicatorVisible(false);
      }, 5000);
    }
    return () => {
      if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
    };
  }, [currentZone]);

  const resetZoneIndicatorTimer = useCallback(() => {
    if (currentZone) {
      setZoneIndicatorVisible(true);
      if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = setTimeout(() => {
        setZoneIndicatorVisible(false);
      }, 5000);
    }
  }, [currentZone]);

  const currentFacility = selection && !selection.host
    ? candidatePins.find((pin) => `candidate-${pin.id}` === selection.key)
    : null;
  const selectedMapEntity = selection?.host ? selection.entity : selection && {
    ...selection.entity,
    partnerAvailability: currentFacility?.partnerAvailability,
  };
  const selectedListing = selection?.host ? selectedMapEntity : null;

  useEffect(() => {
    if (selectedListing?.zoneId) {
      dispatch(fetchZoneAvailability(selectedListing.zoneId));
    }
  }, [dispatch, selectedListing?.zoneId]);

  const selectedZoneAvail = selectedListing?.zoneId ? zoneAvailability[selectedListing.zoneId] : null;

  const hasActiveFilters = Object.keys(activeFilters).length > 0;

  const getListingOccupancyColor = useCallback((listing: any): string | null => {
    if (!listing.zoneId) return null;
    const occupancy = zoneOccupancyMap[listing.zoneId];
    if (occupancy == null) return null;
    return getOccupancyColor(occupancy);
  }, [zoneOccupancyMap]);

  const displayListings = isConnected ? listings : cachedListings;

  const sortedListings = useMemo(() => {
    if (!activeSort || !displayListings.length) return displayListings;

    return [...displayListings].sort((a, b) => {
      switch (activeSort) {
        case 'cheapest':
          return (a.pricePerHour ?? Infinity) - (b.pricePerHour ?? Infinity);
        case 'nearest':
          return (a.distance ?? 0) - (b.distance ?? 0);
        case 'top_rated':
          const aRating = a.rating ?? -1;
          const bRating = b.rating ?? -1;
          return bRating - aRating;
        case 'available_now':
          return 0;
        default:
          return 0;
      }
    });
  }, [displayListings, activeSort]);

  const bookableListings = useMemo(
    () => sortedListings.filter((listing: any) => listing.canBook !== false && listing.source !== 'google_candidate'),
    [sortedListings]
  );

  const matchingListings = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return [];
    const localListings = isConnected && unfilteredListings && sameRegion(unfilteredListings.area, submittedRegion)
      && unfilteredListings.filters === activeFilters ? unfilteredListings.listings : [];
    const matches = new Map<string, MarketplaceListing>();
    for (const listing of [...bookableListings, ...localListings]) {
      if (!(listing.status === 'available' || (listing.status == null && listing.availability))) continue;
      if (!`${listing.title || ''} ${listing.address || ''}`.toLowerCase().includes(query)) continue;
      const id = String(listing.id);
      if (!matches.has(id)) matches.set(id, listing);
      if (matches.size === 5) break;
    }
    return [...matches.values()];
  }, [bookableListings, searchQuery, isConnected, submittedRegion, activeFilters, unfilteredListings]);

  const commercialZones = useMemo(() => {
    if (!isConnected || !hasLocationContext) return [];
    const needle = searchQuery.trim().toLowerCase();
    return analyticsZones
      .map((zone) => ({
        ...zone,
        kind: 'commercial' as const,
        distance: getDistanceKm(region, { latitude: zone.centroidLat, longitude: zone.centroidLon }),
        availability: zoneAvailabilityMap[zone.id] || null,
      }))
      .filter((zone) => zone.distance <= 3 && (!needle || `${zone.name} ${zone.address || ''}`.toLowerCase().includes(needle)))
      .sort((a, b) => {
        if (activeSort === 'nearest') return a.distance - b.distance;
        if (activeSort === 'cheapest') return (a.pricePerHour ?? Infinity) - (b.pricePerHour ?? Infinity);
        if (activeSort === 'available_now') return (b.availability?.available ?? 0) - (a.availability?.available ?? 0);
        return 0;
      });
  }, [analyticsZones, region, zoneAvailabilityMap, isConnected, hasLocationContext, searchQuery, activeSort]);

  const regionKey = useMemo(() => {
    const lat = Math.round(region.latitude * 1000);
    const lon = Math.round(region.longitude * 1000);
    const delta = Math.round(region.latitudeDelta * 1000);
    return `${lat}-${lon}-${delta}`;
  }, [region.latitude, region.longitude, region.latitudeDelta, region.longitudeDelta]);

  const clustered = useMemo(() => {
    return clusterMarkers(bookableListings, region);
  }, [bookableListings, regionKey]);

  const nearbySections = useMemo(() => {
    const sections = [
      { title: 'Bookable spaces', kind: 'listing' as const, data: bookableListings },
      { title: 'Commercial parking', kind: 'commercial' as const, data: commercialZones },
    ];
    return sections.filter((section) => section.data.length > 0);
  }, [bookableListings, commercialZones]);

  const refreshMapData = useCallback(async (filters: FilterConfig) => {
    const area = submittedRegionRef.current;
    if (!area && !submittedQuery) return;
    const isDestinationSearch = selectedPlaceRef.current != null;
    const params = {
      ...(area && {
        latitude: area.latitude,
        longitude: area.longitude,
        radius: 3,
        south: Math.max(-90, area.latitude - area.latitudeDelta / 2),
        north: Math.min(90, area.latitude + area.latitudeDelta / 2),
        west: Math.max(-180, area.longitude - area.longitudeDelta / 2),
        east: Math.min(180, area.longitude + area.longitudeDelta / 2),
      }),
      ...(submittedQuery ? { q: submittedQuery } : {}),
      ...(filters.minPrice != null && { minPrice: filters.minPrice }),
      ...(filters.maxPrice != null && { maxPrice: filters.maxPrice }),
      ...(filters.slotTypes?.length && { slotType: filters.slotTypes.join(',') }),
      ...(filters.amenities?.length && { amenities: filters.amenities }),
      ...((isDestinationSearch || submittedQuery || filters.availableNow) && { status: 'available' }),
    };

    const key = JSON.stringify(params);
    if (activeListingKeyRef.current === key && listingFetchesRef.current.has(key)) return;
    activeListingKeyRef.current = key;
    const lastFetch = lastListingFetchRef.current;
    if (lastFetch?.key === key && Date.now() - lastFetch.timestamp < 60000) {
      setLoading(false);
      return;
    }

    let request = listingFetchesRef.current.get(key);
    if (!request) {
      request = dispatch(searchListings(params)).unwrap().finally(() => listingFetchesRef.current.delete(key));
      listingFetchesRef.current.set(key, request);
    }

    setLoading(true);
    setMapNotice(null);
    const isCurrent = () => activeListingKeyRef.current === key && submittedRegionRef.current === area
      && searchQueryRef.current.trim() === submittedQuery;
    try {
      const result = await request;
      if (!isCurrent()) return;
      lastListingFetchRef.current = { key, timestamp: Date.now() };
      if (Array.isArray(result)) {
        if (area && !submittedQuery) setUnfilteredListings({ area, filters, listings: result });
        setViewportListings(result);
        if (result.some((item) => item.searchTruncated)) setMapNotice('Zoom in to see more host spaces.');
        if (area && !isDestinationSearch) {
          void AsyncStorage.setItem(CACHE_KEY, JSON.stringify({
            listings: result, timestamp: Date.now(), lat: area.latitude, lon: area.longitude,
          })).catch(() => undefined);
        }
      }
    } catch (err) {
      if (!isCurrent()) return;
      if (isRateLimitError(err)) {
        setMapNotice(MAP_RATE_LIMIT_NOTICE);
      } else {
        const error = err as any;
        const message = error?.response?.data?.error || error?.response?.data?.message
          || error?.message || (typeof err === 'string' ? err : null);
        setMapNotice(message ? `Unable to load parking: ${message}` : 'Unable to load parking. Please try again.');
      }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [dispatch, searchQueryRef, submittedQuery]);

  useEffect(() => {
    if (isConnected) return;
    let active = true;
    setLoadingCached(true);
    void AsyncStorage.getItem(CACHE_KEY).then((stored) => {
      if (active && stored) {
        const { listings: cached } = JSON.parse(stored);
        if (Array.isArray(cached)) setCachedListings(cached);
      }
    }).catch(() => undefined).finally(() => {
      if (active) setLoadingCached(false);
    });
    return () => { active = false; };
  }, [isConnected]);

  const handleApplyFilters = (filters: FilterConfig) => {
    if (!isConnected || !hasLocationContext) return;
    void haptics.light();
    setActiveFilters(filters);
  };

  const moveCamera = useCallback((next: Region) => {
    settlingSubmittedCameraRef.current = false;
    setRegion(next);
    mapRef.current?.animateToRegion(next, 500);
  }, []);

  const routeKey = hasRouteLocation || focusSpotId != null || candidateId != null
    ? JSON.stringify([latitude, longitude, focusSpotId, candidateId, focusRequestId])
    : null;

  const applyRoute = useCallback(() => {
    if (routeKey === appliedRouteRef.current) return;
    appliedRouteRef.current = routeKey;
    interactionRef.current += 1;
    pendingRouteSelectionRef.current = routeKey ? { key: routeKey, interaction: interactionRef.current } : null;

    if (hasRouteLocation) {
      updateSelectedPlace(null);
      locationRunRef.current += 1;
      const next = closeRegion(latitude, longitude);
      submitRegion(next, true);
      setHasLocationContext(true);
      setLocationReady(true);
      setLocating(false);
      setMapNotice(null);
    }
  }, [routeKey, hasRouteLocation, latitude, longitude, submitRegion, updateSelectedPlace]);

  const centerOnDeviceLocation = useCallback(async (manual = false) => {
    const run = ++locationRunRef.current;
    const interaction = interactionRef.current;
    const isCurrent = () => run === locationRunRef.current && interaction === interactionRef.current;
    let applied = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const apply = (fix: Location.LocationObject | null) => {
      const coords = getLocationCoords(fix);
      if (!coords || !isCurrent()) return;
      const next = closeRegion(coords.latitude, coords.longitude);
      applied = true;
      updateSelectedPlace(null);
      submitRegion(next, true);
      setHasLocationContext(true);
      setMapNotice(null);
    };

    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (!isCurrent()) return;
      if (status === 'granted') {
        let request = deviceLocationRequestRef.current;
        if (!request) {
          request = Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
            .catch(() => null).finally(() => {
              deviceLocationRequestRef.current = null;
            });
          deviceLocationRequestRef.current = request;
        }
        const freshResult = Promise.race([
          request,
          new Promise<null>((resolve) => {
            timeout = setTimeout(() => resolve(null), GPS_WAIT_MS);
          }),
        ]);

        let cachedFix: Location.LocationObject | null = null;
        let waitingForGps = true;
        void Location.getLastKnownPositionAsync({ maxAge: LAST_FIX_MAX_AGE_MS }).then((fix) => {
          cachedFix = fix;
          if (!manual && waitingForGps) apply(fix);
        }).catch(() => undefined);
        const fresh = await freshResult;
        waitingForGps = false;
        if (fresh) {
          apply(fresh);
        } else if (!applied) {
          apply(cachedFix);
        }
      }
      if (!applied && isCurrent()) setMapNotice(LOCATION_UNAVAILABLE_NOTICE);
    } catch {
      if (isCurrent()) setMapNotice(LOCATION_UNAVAILABLE_NOTICE);
    } finally {
      if (timeout) clearTimeout(timeout);
      if (run === locationRunRef.current) {
        setLocating(false);
        setLocationReady(true);
      }
    }
  }, [submitRegion, updateSelectedPlace]);

  const applyRouteRef = useRef(applyRoute);
  applyRouteRef.current = applyRoute;
  centerOnDeviceLocationRef.current = centerOnDeviceLocation;
  const routeContextRef = useRef({ routeKey, hasRouteLocation });
  routeContextRef.current = { routeKey, hasRouteLocation };

  useFocusEffect(useCallback(() => {
    const context = routeContextRef.current;
    const newRoute = context.routeKey !== appliedRouteRef.current;
    if (newRoute) applyRouteRef.current();
    if (!selectedPlaceRef.current && !(context.hasRouteLocation && (!hasFocusedRef.current || newRoute))) {
      void centerOnDeviceLocationRef.current();
    }
    hasFocusedRef.current = true;
    return () => {
      locationRunRef.current += 1;
      closeSearch();
    };
  }, [closeSearch]));

  useEffect(applyRoute, [applyRoute]);

  useEffect(() => {
    const debounce = setTimeout(() => setSubmittedSearch({ query: searchQuery.trim() }), 400);
    return () => clearTimeout(debounce);
  }, [searchQuery]);

  useEffect(() => {
    if (!isConnected) return;
    if (!hasLocationContext && !submittedQuery) {
      activeListingKeyRef.current = '';
      lastListingFetchRef.current = null;
      setViewportListings(null);
      setLoading(false);
      return;
    }
    void refreshMapData(activeFilters);
  }, [isConnected, hasLocationContext, refreshMapData, activeFilters, submittedQuery, submittedRegion, submittedSearch]);

  const handleRecenter = useCallback(() => {
    closeSearch();
    interactionRef.current += 1;
    void centerOnDeviceLocation(true);
  }, [centerOnDeviceLocation, closeSearch]);

  const selectParking = useCallback((entity: any, host: boolean) => {
    closeSearch();
    interactionRef.current += 1;
    pendingRouteSelectionRef.current = null;
    void haptics.medium();
    resetZoneIndicatorTimer();
    const key = host ? String(entity.id) : `candidate-${entity.id}`;
    setSelection({
      key,
      instance: interactionRef.current,
      host,
      entity: host ? entity : { ...entity, id: key, photos: [], amenities: [], canBook: false },
    });
    if (Number.isFinite(entity.latitude) && Number.isFinite(entity.longitude)) {
      moveCamera(closeRegion(entity.latitude, entity.longitude));
    }
  }, [closeSearch, moveCamera, resetZoneIndicatorTimer]);

  const handleMarkerPress = useCallback((id: string | number) => {
    const key = String(id);
    if (key.startsWith('candidate-')) {
      const facility = candidatePins.find((candidate) => `candidate-${candidate.id}` === key);
      if (facility) selectParking(facility, false);
    } else {
      const listing = displayListings.find((item) => String(item.id) === key);
      if (listing) selectParking(listing, true);
    }
  }, [candidatePins, displayListings, selectParking]);

  useEffect(() => {
    const pending = pendingRouteSelectionRef.current;
    if (pending?.key !== routeKey || pending?.interaction !== interactionRef.current) return;
    if (candidateId != null) handleMarkerPress(`candidate-${candidateId}`);
    else if (focusSpotId != null) handleMarkerPress(focusSpotId);
  }, [candidateId, focusSpotId, handleMarkerPress, routeKey]);

  useEffect(() => {
    const pending = pendingRouteSelectionRef.current;
    if (!isConnected || candidateId != null || focusSpotId == null || pending?.key !== routeKey) return;
    let active = true;
    void marketplaceAPI.getListingById(Number(focusSpotId)).then((response) => {
      const listing = response.data?.data ?? response.data;
      if (active && pendingRouteSelectionRef.current === pending && pending.interaction === interactionRef.current
        && String(listing?.id) === String(focusSpotId) && listing.isActive !== false) {
        selectParking(hostPreview(listing), true);
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [candidateId, focusSpotId, isConnected, routeKey, selectParking]);

  useFocusEffect(useCallback(() => {
    if (!accountKey) return;
    let active = true;
    let changed = false;
    const isCurrent = () => active && accountKeyRef.current === accountKey;
    const updateSaved = (items: Awaited<ReturnType<typeof loadSavedParking>>) => {
      if (isCurrent()) setSavedParking({ accountId: accountKey, ids: new Set(items.map(({ id }) => id)) });
    };
    const unsubscribe = subscribeToSavedParking(accountKey, (items) => {
      changed = true;
      updateSaved(items);
    });
    void loadSavedParking(accountKey).then((items) => {
      if (!changed) updateSaved(items);
    }).catch(() => undefined);
    if (isConnected) {
      void marketplaceAPI.getMyBookings().then((response) => {
        const bookings = response.data?.data ?? response.data;
        if (isCurrent() && Array.isArray(bookings)) {
          setCompletedParking({ accountId: accountKey, ids: completedParkingIds(bookings) });
        }
      }).catch(() => undefined);
    }
    return () => {
      active = false;
      unsubscribe();
    };
  }, [accountKey, isConnected]));

  const handleNearbyResultPress = useCallback((listing: any) => {
    setNearbyResultsVisible(false);
    handleMarkerPress(listing.id);
  }, [handleMarkerPress]);

  const handleViewDetails = () => {
    if (selectedListing) {
      navigation.navigate('ParkingDetail', { spotId: selectedListing.id });
    }
  };

  const handleDirections = () => {
    if (!selectedMapEntity) return;
    const lat = selectedMapEntity.latitude;
    const lng = selectedMapEntity.longitude;
    const scheme = Platform.select({ ios: 'maps:0,0?q=', android: 'geo:0,0?q=' });
    const latLng = `${lat},${lng}`;
    const label = selectedMapEntity.title || selectedMapEntity.address;
    const url = Platform.select({
      ios: `${scheme}${label}@${latLng}`,
      android: `${scheme}${latLng}(${label})`,
    });
    if (url) Linking.openURL(url);
  };

  const handleFilterPress = () => {
    if (!isConnected || !hasLocationContext) return;
    closeSearch();
    setFilterModalVisible(true);
  };

  const handleClearFilters = () => {
    if (!isConnected || !hasLocationContext) return;
    void haptics.light();
    setActiveFilters({});
  };

  const handleSortChange = (sort: SortOption) => {
    setActiveSort(sort);
  };

  const submitPlaceSearch = (query: string) => {
    const q = query.trim();
    inputRef.current?.blur();
    if (isConnected && placeProvider === 'geoapify' && q.length >= 2 && q.length <= 120) addToHistory(q);
    void placeSearch.submit(query);
  };

  const handlePlaceSearchButton = () => {
    if (inputRef.current?.isFocused()) {
      submitOnEndEditingRef.current = true;
      inputRef.current.blur();
    } else {
      void submitPlaceSearch(searchQueryRef.current);
    }
  };

  const handlePlacePress = (place: PlaceSearchResult) => {
    const next = closeRegion(place.latitude, place.longitude);
    interactionRef.current += 1;
    locationRunRef.current += 1;
    pendingRouteSelectionRef.current = null;
    activeListingKeyRef.current = '';
    lastListingFetchRef.current = null;
    placeSearch.change('');
    closeSearch();
    void haptics.light();
    setSelection(null);
    setNearbyResultsVisible(false);
    setSubmittedSearch({ query: '' });
    setViewportListings([]);
    setLoading(isConnected);
    setLocating(false);
    setLocationReady(true);
    setHasLocationContext(true);
    setMapNotice(null);
    updateSelectedPlace(place);
    submitRegion(next, true);
  };

  const handleListingMatchPress = (listing: MarketplaceListing) => {
    addToHistory(searchQuery.trim());
    selectParking(listing, true);
  };

  const handleRegionChange = useCallback((_next: Region, details?: { isGesture?: boolean }) => {
    if (details?.isGesture) {
      interactionRef.current += 1;
      settlingSubmittedCameraRef.current = false;
    }
  }, []);
  const handlePan = useCallback(() => {
    interactionRef.current += 1;
    settlingSubmittedCameraRef.current = false;
    if (searchOpen) closeSearch();
  }, [searchOpen, closeSearch]);
  const handleRegionChangeComplete = useCallback((r: Region, details?: { isGesture?: boolean }) => {
    handleRegionChange(r, details);
    setRegion(r);
    const submitted = submittedRegionRef.current;
    if (settlingSubmittedCameraRef.current && submitted && sameCenter(r, submitted)) {
      // Native maps can adjust the span of a programmatic camera move to fit the view.
      submittedCameraRegionRef.current = r;
    }
    settlingSubmittedCameraRef.current = false;
    if (regionChangeDebounceRef.current) clearTimeout(regionChangeDebounceRef.current);
    regionChangeDebounceRef.current = setTimeout(() => {
      setHasMovedMap(!sameRegion(r, submittedCameraRegionRef.current));
      resetZoneIndicatorTimer();
    }, 500);
  }, [handleRegionChange, resetZoneIndicatorTimer]);

  useEffect(() => () => {
    if (regionChangeDebounceRef.current) clearTimeout(regionChangeDebounceRef.current);
  }, []);

  const handleSearchAreaPress = () => {
    const now = Date.now();
    if (!isConnected || now - lastManualRefreshRef.current < MAP_REFRESH_COOLDOWN_MS) return;

    lastManualRefreshRef.current = now;
    interactionRef.current += 1;
    closeSearch();
    const place = selectedPlaceRef.current;
    if (place && (Math.abs(place.latitude - region.latitude) > region.latitudeDelta / 2
      || Math.abs(place.longitude - region.longitude) > region.longitudeDelta / 2)) {
      updateSelectedPlace(null);
    }
    void haptics.heavy();
    submitRegion(region);
    setHasLocationContext(true);
    if (searchQuery.trim()) addToHistory(searchQuery);
    setSubmittedSearch({ query: searchQuery.trim() });
  };

  const offlineBannerTop = insets.top + 60;
  const filterChipsTop = insets.top + (isConnected ? 64 : 96);
  const suggestionsTop = isConnected ? insets.top + 60 : offlineBannerTop + 32;
  const clearFiltersTop = hasActiveFilters ? filterChipsTop + 44 : undefined;
  const searchAreaTop = filterChipsTop + (hasActiveFilters ? 86 : 50);
  const parkingNotice = !searchQuery.trim() ? undefined
    : !isConnected ? 'Parking search needs an internet connection.'
    : loading || submittedQuery !== searchQuery.trim() ? 'Finding parking…'
    : mapNotice || 'No available parking matches your search.';
  const noParking = !loading && isConnected && hasLocationContext && !mapNotice
    && !listings.length && (selectedPlace
      || (facilityDiscovery.status === 'success' && !facilityDiscovery.notice && !candidatePins.length && !commercialZones.length));

  const styles = useMemo(() => StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    searchBarContainer: {
      position: 'absolute',
      left: 16,
      right: 16,
      zIndex: 105,
      flexDirection: 'row',
      gap: 8,
    },
    searchBar: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.white,
      borderRadius: 12,
      paddingHorizontal: 12,
      height: 48,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.15,
      shadowRadius: 4,
      elevation: 3,
    },
    searchInput: {
      flex: 1,
      fontSize: 15,
      color: colors.textPrimary,
    },
    searchAction: {
      width: 48,
      height: 48,
      alignItems: 'center',
      justifyContent: 'center',
    },
    selectedArea: {
      backgroundColor: colors.surface,
      padding: 10,
      borderRadius: 12,
    },
    selectedAreaLabel: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textPrimary,
      paddingHorizontal: 8,
    },
    nearbyResult: {
      backgroundColor: colors.white,
      borderRadius: 12,
      padding: 12,
      marginBottom: 8,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 4,
      elevation: 2,
    },
    nearbyResultHeading: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    nearbyResultTitle: {
      flex: 1,
      fontSize: 14,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    nearbyResultPrice: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.primary,
    },
    nearbyResultAddress: {
      marginTop: 4,
      fontSize: 12,
      color: colors.textSecondary,
    },
    nearbyResultFacts: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      marginTop: 8,
    },
    nearbyResultFact: {
      fontSize: 11,
      color: colors.textSecondary,
    },
    filterButton: {
      width: 48,
      height: 48,
      borderRadius: 12,
      backgroundColor: colors.white,
      justifyContent: 'center',
      alignItems: 'center',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.15,
      shadowRadius: 4,
      elevation: 3,
    },
    filterButtonDisabled: {
      opacity: 0.5,
    },
    offlineBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#6b7280',
      paddingHorizontal: 12,
      paddingVertical: 6,
      gap: 8,
      position: 'absolute',
      left: 16,
      right: 16,
      zIndex: 101,
      borderRadius: 8,
    },
    offlineBannerText: {
      color: colors.white,
      fontSize: 12,
      fontWeight: '600',
    },
    clearFiltersChip: {
      position: 'absolute',
      left: 16,
      right: 16,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.white,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 20,
      gap: 6,
      zIndex: 10,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.15,
      shadowRadius: 4,
      elevation: 3,
    },
    clearFiltersText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.error,
    },
    searchAreaButton: {
      position: 'absolute',
      alignSelf: 'center',
      backgroundColor: colors.primary,
      paddingHorizontal: 20,
      paddingVertical: 10,
      borderRadius: 20,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.2,
      shadowRadius: 4,
      elevation: 4,
    },
    searchAreaButtonDisabled: {
      backgroundColor: '#6b7280',
      opacity: 0.7,
    },
    searchAreaText: {
      color: colors.white,
      fontSize: 14,
      fontWeight: '600',
    },
    filterIcon: {
      fontSize: 20,
    },
    mapContainer: {
      ...StyleSheet.absoluteFill,
    },
    sortOverlay: {
      position: 'absolute',
      left: 0,
      right: 0,
      zIndex: 99,
    },
    previewOverlay: {
      ...StyleSheet.absoluteFill,
      zIndex: 110,
    },
    map: {
      width: '100%',
      height: '100%',
    },
    hostLoadingIndicator: {
      position: 'absolute',
      top: 100,
      left: 16,
      backgroundColor: colors.white,
      padding: 10,
      borderRadius: 24,
    },
    loadingOverlay: {
      ...StyleSheet.absoluteFill,
      backgroundColor: 'rgba(255,255,255,0.5)',
      justifyContent: 'center',
      alignItems: 'center',
    },
    emptyState: {
      position: 'absolute',
      top: height * 0.35,
      left: 0,
      right: 0,
      alignItems: 'center',
    },
    emptyStateText: {
      fontSize: 16,
      fontWeight: '600',
      color: colors.textSecondary,
      backgroundColor: colors.white,
      paddingHorizontal: 20,
      paddingVertical: 12,
      borderRadius: 12,
      overflow: 'hidden',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 4,
      elevation: 2,
    },
    mapControls: {
      position: 'absolute',
      right: 16,
      bottom: height * 0.45,
      gap: 8,
    },
    controlButton: {
      width: 48,
      height: 48,
      borderRadius: 12,
      backgroundColor: colors.white,
      justifyContent: 'center',
      alignItems: 'center',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.15,
      shadowRadius: 4,
      elevation: 3,
    },
    controlBorder: {
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    controlIcon: {
      fontSize: 24,
      color: colors.textSecondary,
      fontWeight: '500',
    },
    myLocationButton: {
      marginTop: 8,
      backgroundColor: colors.primary,
    },
    zoneIndicator: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: 'rgba(16, 183, 127, 0.9)',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 20,
      position: 'absolute',
      left: 16,
      zIndex: 100,
      gap: 6,
    },
    zoneOccBadge: {
      backgroundColor: 'rgba(255, 255, 255, 0.25)',
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 8,
    },
    zoneOccText: {
      color: '#fff',
      fontSize: 11,
      fontWeight: '600',
    },
    zoneIndicatorText: {
      color: '#fff',
      fontSize: 13,
      fontWeight: '600',
    },
    mapStatusStack: {
      position: 'absolute',
      left: 16,
      right: 16,
      bottom: 32,
      zIndex: 101,
      gap: 8,
    },
    mapNotice: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: '#4b5563',
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 8,
    },
    findFacilities: {
      alignSelf: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surface,
      minHeight: 44,
      paddingHorizontal: 16,
      borderRadius: 22,
    },
    mapNoticeText: {
      flex: 1,
      color: colors.white,
      fontSize: 12,
      fontWeight: '600',
    },
  }), [colors, insets.bottom]);

  const renderNearbyResult = useCallback(({ item }: { item: any }) => {
    const title = item.title || item.address || 'Parking space';
    const distance = typeof item.distance === 'number' ? `${item.distance.toFixed(1)} km` : 'Distance unavailable';
    const price = item.pricePerHour != null ? `₱${item.pricePerHour}/hr` : 'Price unavailable';
    const available = item.availability === true || item.status === 'available';
    const availabilityLabel = available ? 'Available' : 'Availability varies';
    const rating = typeof item.rating === 'number' ? item.rating.toFixed(1) : 'New';

    return (
      <TouchableOpacity
        style={styles.nearbyResult}
        onPress={() => handleNearbyResultPress(item)}
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${distance} away. ${price}. ${availabilityLabel}. Rating ${rating}. View on map.`}
      >
        <View style={styles.nearbyResultHeading}>
          <Text style={styles.nearbyResultTitle} numberOfLines={1}>{title}</Text>
          <Text style={styles.nearbyResultPrice}>{price}</Text>
        </View>
        {!!item.address && item.address !== title && (
          <Text style={styles.nearbyResultAddress} numberOfLines={1}>{item.address}</Text>
        )}
        <View style={styles.nearbyResultFacts}>
          <Text style={styles.nearbyResultFact}>{distance}</Text>
          <Text style={styles.nearbyResultFact}>{availabilityLabel}</Text>
          <Text style={styles.nearbyResultFact}>★ {rating}</Text>
        </View>
      </TouchableOpacity>
    );
  }, [handleNearbyResultPress, styles]);

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={[styles.searchBarContainer, { top: insets.top + 8 }]} shouldRasterizeIOS>
        <View style={styles.searchBar}>
          <TextInput
            ref={inputRef}
            style={styles.searchInput}
            placeholder="Search places or parking"
            placeholderTextColor={colors.textSecondary}
            value={searchQuery}
            onChangeText={placeSearch.change}
            returnKeyType="search"
            onFocus={placeSearch.openSearch}
            onSubmitEditing={(event) => { void submitPlaceSearch(event?.nativeEvent?.text ?? searchQueryRef.current); }}
            onEndEditing={(event) => {
              if (!submitOnEndEditingRef.current) return;
              submitOnEndEditingRef.current = false;
              void submitPlaceSearch(event.nativeEvent.text);
            }}
            accessibilityLabel="Search places or parking"
            accessibilityRole="search"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity
              style={styles.searchAction}
              onPress={() => { placeSearch.change(''); closeSearch(); }}
              activeOpacity={0.7}
              accessibilityLabel="Clear search"
              accessibilityRole="button"
            >
              <MaterialCommunityIcons name="close-circle" size={20} color={colors.textTertiary} />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={styles.searchAction}
            onPress={handlePlaceSearchButton}
            disabled={!searchQuery.trim() || placeSearch.notice === PLACE_LOADING_NOTICE}
            accessibilityLabel="Find places"
            accessibilityRole="button"
          >
            <MaterialCommunityIcons name="magnify" size={22} color={searchQuery.trim() ? colors.primary : colors.textTertiary} />
          </TouchableOpacity>
        </View>
        <TouchableOpacity
          style={[styles.filterButton, (!isConnected || !hasLocationContext) && styles.filterButtonDisabled]}
          onPress={handleFilterPress}
          activeOpacity={0.7}
          disabled={!isConnected || !hasLocationContext}
          accessibilityLabel={hasActiveFilters ? "Filter parking spots, filters active" : "Filter parking spots"}
          accessibilityRole="button"
        >
          <MaterialCommunityIcons
            name="tune"
            size={20}
            color={hasActiveFilters && isConnected && hasLocationContext ? colors.primary : (isConnected && hasLocationContext ? colors.textSecondary : colors.textTertiary)}
          />
        </TouchableOpacity>
      </View>

      {!isConnected && (
        <View style={[styles.offlineBanner, { top: offlineBannerTop }]} accessibilityLabel="Offline mode: showing cached results" accessible>
          <Text style={styles.offlineBannerText}>Offline — showing cached results</Text>
        </View>
      )}

      {searchOpen && (
        <ParkingSearchResults
          top={suggestionsTop}
          provider={placeProvider}
          places={placeSearch.places}
          placeNotice={placeSearch.notice}
          parkingNotice={parkingNotice}
          listings={matchingListings}
          history={searchQuery.trim() ? [] : history}
          onPlacePress={(place) => { void placeSearch.select(place, handlePlacePress); }}
          onListingPress={handleListingMatchPress}
          onHistoryPress={(query) => { void submitPlaceSearch(query); }}
          onHistoryRemove={removeFromHistory}
        />
      )}

      <View style={[styles.sortOverlay, { top: filterChipsTop }]} pointerEvents="box-none">
        <FilterChips activeSort={activeSort} onSortChange={handleSortChange} />
      </View>

      {hasActiveFilters && clearFiltersTop !== undefined && (
        <TouchableOpacity
          style={[styles.clearFiltersChip, { top: clearFiltersTop }]}
          onPress={handleClearFilters}
          activeOpacity={0.7}
          accessibilityLabel="Clear all filters"
          accessibilityRole="button"
        >
          <MaterialCommunityIcons name="close" size={14} color={colors.error} />
          <Text style={styles.clearFiltersText}>Clear Filters</Text>
        </TouchableOpacity>
      )}

      {currentZone && zoneIndicatorVisible && (
        <TouchableOpacity
          style={[styles.zoneIndicator, { top: searchAreaTop + (hasMovedMap ? 48 : 0) }]}
          onPress={() => { setZoneIndicatorVisible(false); if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current); }}
          activeOpacity={0.7}
          accessibilityLabel={`Currently in ${currentZone.name}, ${zoneOccupancyMap[currentZone.id] ?? 'unknown'}% occupancy`}
          accessibilityRole="button"
        >
          <MaterialCommunityIcons name="map-marker-radius" size={14} color={colors.white} />
          <Text style={styles.zoneIndicatorText}>{currentZone.name}</Text>
          {zoneOccupancyMap[currentZone.id] != null && (
            <View style={styles.zoneOccBadge}>
              <Text style={styles.zoneOccText}>{zoneOccupancyMap[currentZone.id]}%</Text>
            </View>
          )}
        </TouchableOpacity>
      )}

      <View style={styles.mapContainer}>
        <MapView
          key={`${Platform.OS}-${googleMapId || 'default'}-${isDark ? 'dark' : 'light'}`}
          ref={mapRef}
          provider={usesGoogleMaps ? PROVIDER_GOOGLE : undefined}
          style={styles.map}
          region={region}
          onRegionChangeStart={handleRegionChange}
          onRegionChange={handleRegionChange}
          onPanDrag={handlePan}
          onTouchStart={() => { settlingSubmittedCameraRef.current = false; }}
          onPress={searchOpen ? closeSearch : undefined}
          onRegionChangeComplete={handleRegionChangeComplete}
          showsUserLocation
          showsMyLocationButton={false}
          userInterfaceStyle={isDark ? 'dark' : 'light'}
          {...(usesGoogleMaps && {
            googleMapId,
            customMapStyle: googleMapId ? undefined : (isDark ? DARK_MAP_STYLE : []),
          })}
        >
          {clustered.map((cm: ClusteredMarker) => {
            if (cm.isCluster) {
              return (
                <ClusterMarker
                  key={cm.id}
                  cluster={cm}
                  onPress={() => {
                    interactionRef.current += 1;
                    const newRegion = {
                      ...region,
                      latitudeDelta: region.latitudeDelta * 0.5,
                      longitudeDelta: region.longitudeDelta * 0.5,
                    };
                    mapRef.current?.animateToRegion({
                      latitude: cm.latitude,
                      longitude: cm.longitude,
                      latitudeDelta: newRegion.latitudeDelta,
                      longitudeDelta: newRegion.longitudeDelta,
                    }, 400);
                  }}
                />
              );
            }
            const listing = cm.listings[0];
            const id = String(listing.id);
            const parkingStatus = savedIds?.has(id) ? 'saved'
              : completedIds?.has(id) ? 'completed' : undefined;
            return (
              <PriceMarker
                key={listing.id}
                listing={listing}
                selected={selectedMarker === id}
                parkingStatus={parkingStatus}
                onPress={handleMarkerPress}
                occupancyColor={getListingOccupancyColor(listing)}
              />
            );
          })}
          {isConnected && candidatePins.map((candidate) => (
            <CandidateMarker
              key={`candidate-${candidate.id}`}
              candidate={candidate}
              selected={selectedMarker === `candidate-${candidate.id}`}
              onPress={handleMarkerPress}
            />
          ))}
          {hasLocationContext && (
            <Circle
              center={{
                latitude: region.latitude,
                longitude: region.longitude,
              }}
              radius={3000}
              fillColor="rgba(16, 183, 127, 0.1)"
              strokeColor="rgba(16, 183, 127, 0.5)"
              strokeWidth={2}
            />
          )}
        </MapView>

        {hasMovedMap && (
          <TouchableOpacity
            style={[styles.searchAreaButton, !isConnected && styles.searchAreaButtonDisabled, { top: searchAreaTop }]}
            onPress={handleSearchAreaPress}
            activeOpacity={0.8}
            disabled={!isConnected}
            accessibilityLabel="Search this area for parking spots"
            accessibilityRole="button"
          >
            <Text style={styles.searchAreaText}>
              {isConnected ? 'Search this area' : 'Search unavailable offline'}
            </Text>
          </TouchableOpacity>
        )}

        {!isConnected && loadingCached && (
          <View style={styles.loadingOverlay} pointerEvents="none">
            <ActivityIndicator size="large" color={colors.textSecondary} />
          </View>
        )}

        {loading && isConnected && hasLocationContext && (
          <View style={styles.hostLoadingIndicator} pointerEvents="none">
            <ActivityIndicator size="small" color={colors.primary} />
          </View>
        )}

        {!loadingCached && !isConnected && displayListings.length === 0 && (
          <View style={styles.emptyState} accessibilityLabel="No cached data available" accessible>
            <Text style={styles.emptyStateText}>No cached data available</Text>
          </View>
        )}

        {!loading && locationReady && isConnected && !hasLocationContext && (
          <View style={styles.emptyState} accessibilityLabel="Location needed to find nearby parking" accessible>
            <Text style={styles.emptyStateText}>{mapNotice || 'Enable location or search an area to find nearby parking.'}</Text>
          </View>
        )}

        {noParking && (
          <View style={styles.emptyState} accessibilityLabel="No parking spots found in this area" accessible>
            <Text style={styles.emptyStateText}>{selectedPlace && hasActiveFilters
              ? 'No parking found in this area with your current filters.'
              : 'No parking spots found'}</Text>
          </View>
        )}

        {(selectedPlace || (isConnected && hasLocationContext)) && (
          <View style={styles.mapStatusStack} pointerEvents="box-none">
            {!!selectedPlace && (
              <View style={styles.selectedArea}>
                <Text accessibilityLiveRegion="polite" style={styles.selectedAreaLabel}>{selectedPlace.label}</Text>
                <PlaceSearchAttribution provider={placeProvider} attributions={selectedPlace.attributions} />
              </View>
            )}
            {isConnected && mapNotice && (
              <View style={styles.mapNotice} accessibilityLabel={mapNotice} accessible>
                <Text style={styles.mapNoticeText}>{mapNotice}</Text>
              </View>
            )}
            {isConnected && usesGoogleMaps && (
              <TouchableOpacity
                style={styles.findFacilities}
                onPress={facilityDiscovery.findMore}
                disabled={facilityDiscovery.googleLoading}
                accessibilityRole="button"
                accessibilityLabel="Find more facilities"
                accessibilityState={{ disabled: facilityDiscovery.googleLoading, busy: facilityDiscovery.googleLoading }}
              >
                <Text style={{ color: colors.textPrimary }}>{facilityDiscovery.googleLoading ? 'Finding facilities…' : 'Find more facilities'}</Text>
              </TouchableOpacity>
            )}
            {isConnected && (
              <View style={styles.mapNotice}>
                <Text style={styles.mapNoticeText} accessibilityLiveRegion="polite">
                  {[facilityStatus, ...facilityAttributions].join(' · ')}
                </Text>
                {(facilityDiscovery.status === 'error' || facilityDiscovery.notice?.includes('unavailable')) && (
                  <TouchableOpacity onPress={facilityDiscovery.retry} accessibilityRole="button" accessibilityLabel="Retry parking facility discovery" style={{ padding: 12, minHeight: 48 }}>
                    <Text style={styles.mapNoticeText}>Retry</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>
        )}

        <View style={styles.mapControls}>
          <TouchableOpacity
            style={[styles.controlButton, styles.myLocationButton, locating && styles.filterButtonDisabled]}
            onPress={handleRecenter}
            activeOpacity={0.7}
            disabled={locating}
            accessibilityLabel="Recenter map to GPS location"
            accessibilityRole="button"
          >
            <MaterialCommunityIcons name={locating ? "crosshairs-question" : "crosshairs-gps"} size={20} color={colors.white} />
          </TouchableOpacity>
        </View>
      </View>

      {selection && (
        <View style={styles.previewOverlay} pointerEvents="box-none">
          <ListingBottomSheet
            key={selection.instance}
            listing={selectedMapEntity}
            zoneAvailability={selectedZoneAvail}
            onViewDetails={handleViewDetails}
            onDirections={handleDirections}
            onQuickBook={() => {
              if (!selectedListing) return;
              void haptics.success();
              navigation.navigate('ParkingDetail', { spotId: selectedListing.id, quickBook: true });
            }}
            onClose={() => setSelection((current) => current === selection ? null : current)}
          />
        </View>
      )}

      <FilterModal
        visible={filterModalVisible}
        onClose={() => setFilterModalVisible(false)}
        onApply={handleApplyFilters}
        initialFilters={activeFilters}
      />
    </SafeAreaView>
  );
};
