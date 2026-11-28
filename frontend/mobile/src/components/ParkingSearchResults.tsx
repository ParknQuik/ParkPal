import React from 'react';
import { Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import type { MarketplaceListing, PlaceAttribution, PlaceSuggestion } from '../types';
import type { PlaceProvider } from '../hooks/usePlaceSearch';

export function PlaceSearchAttribution({ provider, attributions }: { provider: PlaceProvider; attributions?: PlaceAttribution[] }) {
  const { colors, isDark } = useTheme();
  const open = (url: string) => { void Linking.openURL(url).catch(() => undefined); };
  const linkStyle = { color: colors.textSecondary, textDecorationLine: 'underline' } as const;

  if (provider === 'google') {
    return (
      <View style={styles.attribution}>
        <Text numberOfLines={1} style={[styles.googleAttribution, { color: isDark ? '#fff' : '#5E5E5E' }]}>Google Maps</Text>
        {attributions?.map(({ provider: name, providerUri }) => (
          <Text
            key={name}
            style={[{ color: colors.textSecondary }, providerUri && linkStyle]}
            accessibilityRole={providerUri ? 'link' : undefined}
            onPress={providerUri ? () => open(providerUri) : undefined}
          >
            {name}
          </Text>
        ))}
      </View>
    );
  }

  return (
    <Text style={[styles.attribution, { color: colors.textSecondary }]}>
      Powered by <Text accessibilityRole="link" style={linkStyle} onPress={() => open('https://www.geoapify.com/')}>Geoapify</Text>
      {' · '}
      <Text accessibilityRole="link" style={linkStyle} onPress={() => open('https://www.openstreetmap.org/copyright')}>© OpenStreetMap contributors</Text>
    </Text>
  );
}

type Props = {
  top?: number;
  provider: PlaceProvider;
  places?: PlaceSuggestion[];
  placeNotice?: string;
  parkingNotice?: string;
  listings: MarketplaceListing[];
  history?: string[];
  onPlacePress: (place: PlaceSuggestion) => void;
  onListingPress: (listing: MarketplaceListing) => void;
  onHistoryPress?: (query: string) => void;
  onHistoryRemove?: (query: string) => void;
};

export function ParkingSearchResults({
  top, provider, places, placeNotice, parkingNotice, listings, history = [], onPlacePress, onListingPress, onHistoryPress, onHistoryRemove,
}: Props) {
  const { colors } = useTheme();
  const heading = [styles.heading, { color: colors.textSecondary }];
  const label = [styles.label, { color: colors.textPrimary }];
  const detail = [styles.detail, { color: colors.textSecondary }];

  if (!places && !placeNotice && !parkingNotice && !listings.length && !history.length) return null;

  return (
    <View style={[styles.panel, top != null && [styles.overlay, { top }], { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" keyboardDismissMode="none">
        {(places || placeNotice) && (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={heading}>Places</Text>
            {placeNotice && <Text accessibilityLiveRegion="polite" style={detail}>{placeNotice}</Text>}
            {places?.map((place) => (
              <TouchableOpacity
                key={place.id}
                style={styles.row}
                onPress={() => onPlacePress(place)}
                accessibilityRole="button"
                accessibilityLabel={place.label}
              >
                <MaterialCommunityIcons name="map-marker-outline" size={20} color={colors.primary} accessible={false} />
                <Text style={label}>{place.label}</Text>
              </TouchableOpacity>
            ))}
            {!!places?.length && <PlaceSearchAttribution provider={provider} />}
          </View>
        )}
        {Boolean(listings.length || parkingNotice) && (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={heading}>Available parking</Text>
            {!listings.length && parkingNotice && <Text accessibilityLiveRegion="polite" style={detail}>{parkingNotice}</Text>}
            {listings.map((listing) => {
              const title = listing.title || listing.address;
              const address = listing.address && listing.address !== title ? listing.address : null;
              const price = Number.isFinite(listing.pricePerHour) ? `₱${listing.pricePerHour.toFixed(2)}/hr` : null;
              return (
                <TouchableOpacity
                  key={listing.id}
                  style={styles.row}
                  onPress={() => onListingPress(listing)}
                  accessibilityRole="button"
                  accessibilityLabel={[title, address, price].filter(Boolean).join(', ')}
                >
                  <MaterialCommunityIcons name="parking" size={20} color={colors.primary} accessible={false} />
                  <View style={styles.label}>
                    <Text style={{ color: colors.textPrimary }}>{title}</Text>
                    {address && <Text style={{ color: colors.textSecondary }}>{address}</Text>}
                  </View>
                  {price && <Text style={{ color: colors.textPrimary }}>{price}</Text>}
                </TouchableOpacity>
              );
            })}
          </View>
        )}
        {!!history.length && onHistoryPress && onHistoryRemove && (
          <>
            <Text accessibilityRole="header" style={heading}>Recent searches</Text>
            {history.map((query) => (
              <View key={query} style={styles.historyRow}>
                <TouchableOpacity style={[styles.row, styles.label]} onPress={() => onHistoryPress(query)} accessibilityRole="button" accessibilityLabel={`Search for ${query}`}>
                  <Text style={label}>{query}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.remove} onPress={() => onHistoryRemove(query)} accessibilityRole="button" accessibilityLabel={`Remove ${query} from search history`}>
                  <MaterialCommunityIcons name="close" size={16} color={colors.textSecondary} accessible={false} />
                </TouchableOpacity>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 8,
    maxHeight: 248,
  },
  overlay: {
    position: 'absolute',
    left: 16,
    right: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    elevation: 5,
    zIndex: 104,
  },
  section: { paddingVertical: 4 },
  heading: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontSize: 12,
    fontWeight: '700',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingVertical: 6,
    paddingHorizontal: 8,
    gap: 8,
  },
  label: { flex: 1, fontSize: 14 },
  detail: { paddingHorizontal: 8, paddingVertical: 6, fontSize: 13 },
  historyRow: { flexDirection: 'row', alignItems: 'center' },
  remove: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  attribution: { marginHorizontal: 8, marginVertical: 4, fontSize: 11 },
  googleAttribution: { fontSize: 12, fontWeight: '400' },
});
