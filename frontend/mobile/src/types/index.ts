import type { NavigatorScreenParams } from '@react-navigation/native';

// User types
export interface User {
  id: string;
  email: string;
  name: string;
  phone?: string | null;
  avatar?: string;
  profileImageUrl?: string | null;
  totalBookings: number;
  totalSpent: number;
  activeSince: string;
  role?: string;
  canHost?: boolean;
  mustChangePassword?: boolean;
}

export interface BehaviorPolicySummary {
  warning: string;
  suspension: string;
  noShow: string;
  lateCancellation: string;
  reset: string;
}

export interface BehaviorStatus {
  noShowCount: number;
  lateCancelCount: number;
  totalStrikes: number;
  isSuspended: boolean;
  suspendedUntil: string | null;
  lastStrikeAt: string | null;
  strikeResetDays: number;
  policySummary: BehaviorPolicySummary;
}

export interface BehaviorState {
  status: BehaviorStatus | null;
  loading: boolean;
  error: string | null;
  lastFetchedAt: string | null;
}

// Parking Spot types
export interface ParkingSpot {
  id: string;
  title: string;
  address: string;
  city: string;
  state: string;
  zipCode: string;
  latitude: number;
  longitude: number;
  price: number;
  priceUnit: 'hour' | 'day';
  rating: number;
  reviews: number;
  distance?: number;
  availability: 'available' | 'occupied' | 'reserved';
  images: string[];
  amenities: string[];
  description: string;
  ownerId: string;
  ownerName: string;
  ownerRating: number;
  features: {
    covered: boolean;
    security: boolean;
    evCharging: boolean;
    accessible: boolean;
    lighting: boolean;
    cctv: boolean;
  };
}

// Booking types
export type BookingStatus = 'upcoming' | 'active' | 'completed' | 'cancelled' | 'expired';

export interface Booking {
  id: string;
  spotId: string;
  spotTitle: string;
  spotAddress: string;
  spotImage: string;
  userId: string;
  startDate: string;
  endDate: string;
  duration: number;
  price: number;
  status: BookingStatus;
  paymentMethod: string;
  qrCode?: string;
  createdAt: string;
}

// Payment types
export interface PaymentMethod {
  id: string;
  type: 'card' | 'paypal' | 'apple_pay' | 'google_pay';
  label: string;
  details: string;
  isDefault: boolean;
}

// PayMongo Payment types
export type PayMongoPaymentMethod = 'gcash' | 'card' | 'grab_pay' | 'paymaya';

export interface PaymentIntent {
  paymentId: number;
  paymentIntentId: string;
  clientKey: string;
  amount: number;
  status: string;
  message?: string;
}

export interface Payment {
  id: number;
  userId: number;
  bookingId: number;
  paymentMethod: string;
  amount: number;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  metadata: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

// Navigation types
export type RootStackParamList = {
  Auth: undefined;
  Main: undefined;
  MainTabs: NavigatorScreenParams<MainTabParamList> | undefined;
  ParkingDetail: { spotId: string };
  Reservation: { spotId: string };
  ListSpot: { listingId?: number; mode?: 'edit' } | undefined;
  QRScanner: {
    mode?: 'checkin' | 'checkout' | 'walkin';
    bookingId?: string | number;
    sessionId?: string | number;
    listingTitle?: string;
    listingAddress?: string;
    hourlyRate?: number;
    walkInSession?: { id: number; status: string; checkInTime?: string; checkOutTime?: string; agreedHourlyRate?: number; overdueAt?: string | null; totalAmount?: number; payments?: Array<{ id: number; amount: number; status: string; paymentMethod: string; purpose?: string }> };
  } | undefined;
  QRGenerator: undefined;
  WriteReview: { spotId: string | number };
  EditProfile: undefined;
  Payment: {
    bookingId?: number;
    amount: number;
    spotId?: number | string;
    spotName?: string;
    spotAddress?: string;
    startTime?: string;
    endTime?: string;
    createBookingOnSuccess?: boolean;
    rentalMode?: 'fixed' | 'open';
    maxDuration?: number;
    vehicleId?: number;
  };
  PaymentSuccess: {
    paymentId: number | string;
    bookingId: number;
    amount: number;
    spotName: string;
    spotAddress: string;
    startTime: string;
    endTime: string;
    paymentMethod: string;
    rentalMode?: 'fixed' | 'open';
  };
  PaymentFailed: { error: string; bookingId?: number };
  PaymentMethods: undefined;
  Earnings: undefined;
  MyListings: undefined;
  Notifications: undefined;
  MyVehicles: undefined;
  SecurityPrivacy: undefined;
  HelpCenter: undefined;
  AddVehicleWizard: { vehicleId?: number };
  Perks: undefined;
};

export type MainTabParamList = {
  Home: undefined;
  Explore: { candidateId?: number; latitude?: number; longitude?: number; focusSpotId?: number | string; focusRequestId?: number } | undefined;
  Map: { candidateId?: number; latitude?: number; longitude?: number; focusSpotId?: number | string } | undefined;
  MyBookings: undefined;
  Bookings: undefined;
  Profile: undefined;
};

// Redux State types
export interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  loading: boolean;
  checkingAuth: boolean;
  error: string | null;
}

export interface ParkingState {
  spots: ParkingSpot[];
  selectedSpot: ParkingSpot | null;
  loading: boolean;
  error: string | null;
  filters: {
    priceRange: [number, number];
    amenities: string[];
    sortBy: 'price' | 'distance' | 'rating';
  };
}

export interface BookingState {
  bookings: Booking[];
  activeBooking: Booking | null;
  loading: boolean;
  error: string | null;
}

export interface LocationState {
  currentLocation: {
    latitude: number;
    longitude: number;
  } | null;
  loading: boolean;
  error: string | null;
}

// Component Props types
export interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'outline' | 'text' | 'gradient';
  size?: 'small' | 'medium' | 'large';
  disabled?: boolean;
  loading?: boolean;
  icon?: string;
  style?: any;
}

export interface InputProps {
  label?: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  secureTextEntry?: boolean;
  error?: string;
  icon?: string;
  style?: any;
  keyboardType?: string;
  autoCapitalize?: string;
  autoComplete?: string;
  rightElement?: React.ReactNode;
}

export interface CardProps {
  children: React.ReactNode;
  style?: any;
  onPress?: () => void;
}

export interface BadgeProps {
  text: string;
  variant?: 'success' | 'warning' | 'error' | 'info' | 'default';
  style?: any;
}

export interface ChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  style?: any;
}

export interface AvatarProps {
  uri?: string;
  name: string;
  size?: number;
  style?: any;
}

// Marketplace types
export interface MarketplaceListing {
  id: number;
  title: string;
  description: string;
  address: string;
  latitude: number;
  longitude: number;
  pricePerHour: number;
  photos: string[];
  amenities: string[];
  hostId: number;
  hostName: string;
  hostAvatar?: string;
  rating: number;
  reviewCount: number;
  distance?: number;
  availability: boolean;
  status?: string;
  pauseBlocked?: boolean;
  pauseBlockedReason?: string | null;
  activeWalkInSessions?: Array<{ id: number; overdueAt?: string | null; user?: { id: number; name: string } }>;
  zoneId?: number;
}

export interface PlaceSuggestion {
  id: string;
  label: string;
}

export interface PlaceAttribution {
  provider: string;
  providerUri?: string;
}

export interface PlaceSearchResult extends PlaceSuggestion {
  latitude: number;
  longitude: number;
  attributions?: PlaceAttribution[];
}

export interface ParkingCandidateDiscoveryPin {
  id: number | string;
  source: 'google_candidate' | 'osm' | 'crowd_guidance';
  partnerAvailability?: { partner: string; availableCount: number; occupiedCount: number; expiresAt?: string; updatedAt: string } | null;
  sourceCapacity?: number | null;
  sourceAccess?: string | null;
  canBook: false;
  canShowAnalytics: boolean;
  zoneId?: number | null;
  crowdGuidance?: {
    circlingTimeSeconds: number;
    sampleCount: number;
    windowStart: string;
    windowEnd: string;
  } | null;
  isPreview: boolean;
  latitude: number;
  longitude: number;
  title: string;
  address: string | null;
  attribution: string;
  distance?: number;
}

export interface MarketplaceBooking {
  id: number;
  listingId: number;
  slotId: number;
  listingTitle: string;
  listingAddress: string;
  listingPhoto?: string;
  startTime: string;
  endTime: string;
  totalAmount: number;
  platformFee: number;
  status: 'pending' | 'confirmed' | 'active' | 'completed' | 'cancelled' | 'expired';
  vehicle?: Vehicle | null;
  rentalMode: 'fixed' | 'hourly';
  qrCode?: string;
  sessionId?: number;
  sessions?: Array<{ id: number; status: string; checkInTime?: string; checkOutTime?: string; agreedHourlyRate?: number; overdueAt?: string | null; totalAmount?: number; payments?: Array<{ id: number; amount: number; status: string; paymentMethod: string; purpose?: string }> }>;
  createdAt: string;
}

export interface Review {
  id: number;
  listingId: number;
  userId: number;
  userName: string;
  userAvatar?: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface HostEarnings {
  totalEarnings: number;
  pendingPayouts: number;
  completedPayouts: number;
  bookingsCount: number;
  listings: Array<{
    id: number;
    title: string;
    earnings: number;
    bookings: number;
  }>;
}

export interface SearchFilters {
  q?: string;
  latitude?: number;
  longitude?: number;
  radius?: number;
  minPrice?: number;
  maxPrice?: number;
  amenities?: string[];
  sortBy?: 'price' | 'distance' | 'rating';
}

export interface MarketplaceState {
  listings: MarketplaceListing[];
  selectedListing: MarketplaceListing | null;
  myListings: MarketplaceListing[];
  bookings: MarketplaceBooking[];
  activeBooking: MarketplaceBooking | null;
  reviews: Review[];
  hostEarnings: HostEarnings | null;
  filters: SearchFilters;
  loading: boolean;
  error: string | null;
}

export interface Vehicle {
  id: number;
  userId: number;
  make: string;
  model: string;
  year: number;
  color: string;
  licensePlate: string;
  imageUrl?: string | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VehiclesState {
  vehicles: Vehicle[];
  loading: boolean;
  error: string | null;
}

// Points & Rewards types
export type PointsTransactionType = 'EARNED' | 'SPENT' | 'EXPIRED' | 'ADJUSTMENT' | 'REFERRAL_BONUS' | 'REFERRAL_REWARD';

export interface PointsTransaction {
  id: number;
  userId: number;
  amount: number;
  balanceAfter: number;
  type: PointsTransactionType;
  source: string | null;
  referenceId: number | null;
  referenceType: string | null;
  description: string | null;
  expiresAt: string | null;
  isExpired: boolean;
  status: string;
  createdAt: string;
}

export interface PointsBalance {
  balance: number;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

export interface PointsHistoryResponse {
  transactions: PointsTransaction[];
  pagination: Pagination;
}

export interface ReferralStats {
  totalReferrals: number;
  pendingReferrals: number;
  activeReferrals: number;
  completedReferrals: number;
  totalPointsEarned: number;
}

export interface PointsState {
  balance: PointsBalance | null;
  transactions: PointsTransaction[];
  referralStats: ReferralStats | null;
  referralCode: string | null;
  pagination: Pagination | null;
  balanceLoading: boolean;
  balanceError: string | null;
  historyLoading: boolean;
  historyError: string | null;
  historyRequestedPage: number;
  referralStatsLoading: boolean;
  referralStatsError: string | null;
  codeLoading: boolean;
  codeError: string | null;
  requestIds: { balance: string | null; history: string | null; stats: string | null; code: string | null };
}

// Analytics types (Phase 6A)
export type ActivityType = 'IN_VEHICLE' | 'STILL' | 'ON_FOOT' | 'WALKING' | 'RUNNING' | 'ON_BICYCLE';

export interface Zone {
  id: number;
  name: string;
  geofencePolygon: Array<{ latitude: number; longitude: number }>;
  centroidLat: number;
  centroidLon: number;
  radiusMeters: number;
}

export interface ZoneAvailability {
  zoneId: number;
  name: string;
  totalSlots: number;
  occupied: number;
  available: number;
  occupancyPercentage: number;
  estimatedCirclingTime: number; // seconds
  dataFreshness: string | null;
  message: string;
}

export interface ParkingSession {
  id: number;
  userId: number;
  zoneId: number;
  circlingStartTime: string;
  circlingEndTime?: string;
  parked?: boolean;
}

export interface ActivityEvent {
  activityEventId: number;
  timestamp: string;
  status: 'logged';
}

export interface AnalyticsState {
  activeSession: ParkingSession | null;
  activeZoneId: number | null;
  zoneAvailability: Record<number, ZoneAvailability>;
  optedIn: boolean;
  loading: boolean;
  error: string | null;
}

export interface RootState {
  auth: AuthState;
  behavior: BehaviorState;
  parking: ParkingState;
  booking: BookingState;
  location: LocationState;
  marketplace: MarketplaceState;
  vehicles: VehiclesState;
  analytics: AnalyticsState;
  points: PointsState;
  settings: { themeMode: 'system' | 'light' | 'dark' };
}
