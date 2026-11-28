import { createSlice, createAsyncThunk, PayloadAction } from '@reduxjs/toolkit';
import {
  MarketplaceState,
  MarketplaceListing,
  MarketplaceBooking,
  Review,
  HostEarnings,
  SearchFilters,
} from '../../types';
import { marketplaceAPI } from '../../services/api';
import type { QRCheckoutRequest } from '../../services/api';

const initialState: MarketplaceState & { searchRequestId?: string } = {
  listings: [],
  selectedListing: null,
  myListings: [],
  bookings: [],
  activeBooking: null,
  reviews: [],
  hostEarnings: null,
  filters: {
    sortBy: 'distance',
  },
  loading: false,
  error: null,
};

const getApiErrorMessage = (error: any, fallback: string) => {
  const details = error?.response?.data?.details;
  if (Array.isArray(details) && details[0]?.message) {
    return details[0].message;
  }

  return error?.response?.data?.error
    || error?.response?.data?.message
    || error?.message
    || fallback;
};

const getHostListingAvailability = (listing: any) => {
  if (typeof listing.availability === 'boolean') {
    return listing.availability;
  }

  if (typeof listing.isActive === 'boolean') {
    return listing.isActive;
  }

  return listing.status === 'available';
};

// Session-only cache. Google previews never enter this listing path.
const searchCache = new Map<string, { at: number; listings: any[] }>();
const searchRequests = new Map<string, Promise<any[]>>();

type ListingSearchParams = Omit<SearchFilters, 'amenities'> & {
  amenities?: string[] | string;
  slotType?: string;
  status?: string;
  forceRefresh?: boolean;
};

const fetchListings = async (params?: ListingSearchParams) => {
  const { forceRefresh, ...input } = params || {};
  const key = JSON.stringify(input);
  const cached = searchCache.get(key);
  if (!forceRefresh && cached && Date.now() - cached.at < 60000) return cached.listings;
  const existing = searchRequests.get(key);
  if (existing) return existing;

  const request = (async () => {
    // Map frontend field names to backend API expected params
    const { latitude, longitude, amenities, ...rest } = input;
    const apiParams: Record<string, any> = { ...rest, ...(forceRefresh ? { refresh: true } : {}) };
    if (latitude !== undefined) apiParams.lat = latitude;
    if (longitude !== undefined) apiParams.lon = longitude;
    if (amenities) apiParams.amenities = Array.isArray(amenities) ? amenities.join(',') : amenities;
    const response = await marketplaceAPI.searchListings(apiParams);

    // Handle v1 API response format: { data: [...], pagination: {...} }
    const listings = response.data?.data || response.data || [];

    // Transform API response to match mobile app interface
    const transformed = listings.map((listing: any) => ({
      id: listing.id,
      title: listing.title || listing.address,
      description: listing.description || '',
      address: listing.address,
      latitude: listing.lat,
      longitude: listing.lon,
      lat: listing.lat,
      lon: listing.lon,
      price: listing.price,
      pricePerHour: listing.price,
      photos: listing.photos || [],
      amenities: listing.amenities || [],
      hostId: listing.ownerId || listing.owner?.id,
      hostName: listing.owner?.name || 'Unknown Host',
      hostAvatar: listing.owner?.profileImageUrl,
      owner: listing.owner,
      rating: listing.rating || 0,
      reviewCount: 0, // API doesn't return this, would need separate query
      reviews: listing.reviews || [],
      distance: listing.distance,
      availability: listing.status === 'available',
      status: listing.status,
      slotType: listing.slotType,
      searchTruncated: response.data?.discovery?.truncated || false,
    }));

    searchCache.delete(key);
    searchCache.set(key, { at: Date.now(), listings: transformed });
    while (searchCache.size > 8) searchCache.delete(searchCache.keys().next().value!);
    return transformed;
  })();
  searchRequests.set(key, request);
  try {
    return await request;
  } finally {
    if (searchRequests.get(key) === request) searchRequests.delete(key);
  }
};

export const searchListings = createAsyncThunk('marketplace/searchListings', fetchListings);

// Home owns its results and request lifecycle independently of the map.
export const searchHomeListings = createAsyncThunk('marketplace/searchHomeListings', fetchListings);

export const getListingById = createAsyncThunk(
  'marketplace/getListingById',
  async (listingId: number, { getState }) => {
    // Check if listing already exists in state from search results
    const state = getState() as any;
    const existingListing = state.marketplace.listings.find((l: any) => l.id === listingId);
    if (existingListing) {
      return existingListing;
    }

    // Fetch from API - backend now has /marketplace/listings/:id endpoint
    const response = await marketplaceAPI.getListingById(listingId);
    const listing = response.data;

    // Transform to match mobile interface
    return {
      id: listing.id,
      title: listing.address,
      description: listing.description || '',
      address: listing.address,
      latitude: listing.lat,
      longitude: listing.lon,
      lat: listing.lat,
      lon: listing.lon,
      price: listing.price,
      pricePerHour: listing.price,
      photos: listing.photos || [],
      amenities: listing.amenities || [],
      hostId: listing.ownerId || listing.owner?.id,
      hostName: listing.owner?.name || 'Unknown Host',
      hostAvatar: listing.owner?.profileImageUrl,
      owner: listing.owner,
      rating: listing.rating || 0,
      reviewCount: listing.reviews?.length || 0,
      reviews: listing.reviews || [],
      distance: listing.distance,
      availability: listing.status === 'available',
      status: listing.status,
    };
  }
);

export const createListing = createAsyncThunk(
  'marketplace/createListing',
  async (params: {
    title: string;
    description: string;
    address: string;
    latitude: number;
    longitude: number;
    pricePerHour: number;
    photos?: string[];
    amenities?: string[];
    slotType?: string;
  }, { rejectWithValue }) => {
    const apiParams = {
      title: params.title,
      description: params.description,
      address: params.address,
      lat: params.latitude,
      lon: params.longitude,
      price: params.pricePerHour,
      slotType: params.slotType as 'roadside_qr' | 'commercial_manual' | 'commercial_iot',
      amenities: params.amenities,
      photos: params.photos,
    };
    try {
      const response = await marketplaceAPI.createListing(apiParams);
      return response.data;
    } catch (error: any) {
      return rejectWithValue(getApiErrorMessage(error, 'Failed to create listing'));
    }
  }
);

export const updateListing = createAsyncThunk(
  'marketplace/updateListing',
  async (params: {
    listingId: number;
    title: string;
    description: string;
    address: string;
    latitude: number;
    longitude: number;
    pricePerHour: number;
    photos?: string[];
    amenities?: string[];
    slotType: string;
  }) => {
    const apiParams = {
      title: params.title,
      description: params.description,
      address: params.address,
      lat: params.latitude,
      lon: params.longitude,
      price: params.pricePerHour,
      slotType: params.slotType as 'roadside_qr' | 'commercial_manual' | 'commercial_iot',
      amenities: params.amenities,
      photos: params.photos,
    };
    const response = await marketplaceAPI.updateListing(params.listingId, apiParams);
    return response.data;
  }
);

export const createBooking = createAsyncThunk(
  'marketplace/createBooking',
  async (data: {
    slotId: number;
    startTime: string;
    endTime: string;
  }) => {
    const response = await marketplaceAPI.createBookingMarketplace(data);
    return response.data;
  }
);

export const getMyBookings = createAsyncThunk(
  'marketplace/getMyBookings',
  async () => {
    const response = await marketplaceAPI.getMyBookings();
    return response.data;
  }
);

export const qrCheckIn = createAsyncThunk(
  'marketplace/qrCheckIn',
  async (data: { qrData: string; bookingId?: number; userLat: number; userLon: number }) => {
    const response = await marketplaceAPI.qrCheckIn(data);
    return response.data;
  }
);

export const qrCheckOut = createAsyncThunk(
  'marketplace/qrCheckOut',
  async (data: QRCheckoutRequest) => {
    const response = await marketplaceAPI.qrCheckOut(data);
    return response.data;
  }
);

export const getListingReviews = createAsyncThunk(
  'marketplace/getListingReviews',
  async (listingId: number) => {
    const response = await marketplaceAPI.getListingReviews(listingId);
    return response.data;
  }
);

export const createReview = createAsyncThunk(
  'marketplace/createReview',
  async (data: {
    slotId: number;
    bookingId: number;
    rating: number;
    comment: string;
  }) => {
    const response = await marketplaceAPI.createReview(data);
    return response.data;
  }
);

export const getHostEarnings = createAsyncThunk(
  'marketplace/getHostEarnings',
  async (params?: { startDate?: string; endDate?: string }) => {
    const response = await marketplaceAPI.getHostEarnings(params);
    return response.data;
  }
);

export const getMyListings = createAsyncThunk(
  'marketplace/getMyListings',
  async () => {
    const response = await marketplaceAPI.getMyListings();
    const listings = response.data?.data || response.data || [];

    return listings.map((listing: any) => ({
      id: listing.id,
      title: listing.address,
      description: listing.description || '',
      address: listing.address,
      latitude: listing.lat,
      longitude: listing.lon,
      lat: listing.lat,
      lon: listing.lon,
      price: listing.price,
      pricePerHour: listing.price,
      photos: listing.photos || [],
      amenities: listing.amenities || [],
      slotType: listing.slotType,
      hostId: listing.ownerId || listing.owner?.id,
      hostName: listing.owner?.name || 'Unknown Host',
      hostAvatar: listing.owner?.profileImageUrl,
      owner: listing.owner,
      rating: listing.rating || 0,
      reviewCount: listing.reviews?.length || 0,
      reviews: listing.reviews || [],
      distance: listing.distance,
      availability: getHostListingAvailability(listing),
      pauseBlocked: listing.pauseBlocked,
      pauseBlockedReason: listing.pauseBlockedReason,
      activeWalkInSessions: listing.activeWalkInSessions || [],
      status: listing.status,
    }));
  }
);

export const cancelBooking = createAsyncThunk(
  'marketplace/cancelBooking',
  async (bookingId: number) => {
    await marketplaceAPI.cancelBooking(bookingId);
    return bookingId;
  }
);

const marketplaceSlice = createSlice({
  name: 'marketplace',
  initialState,
  reducers: {
    setSelectedListing: (state, action: PayloadAction<MarketplaceListing | null>) => {
      state.selectedListing = action.payload;
    },
    updateFilters: (state, action: PayloadAction<Partial<SearchFilters>>) => {
      state.filters = { ...state.filters, ...action.payload };
    },
    clearFilters: (state) => {
      state.filters = { sortBy: 'distance' };
    },
    setActiveBooking: (state, action: PayloadAction<MarketplaceBooking | null>) => {
      state.activeBooking = action.payload;
    },
    clearError: (state) => {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    // Search listings
    builder.addCase(searchListings.pending, (state, action) => {
      state.searchRequestId = action.meta.requestId;
      state.loading = true;
      state.error = null;
    });
    builder.addCase(searchListings.fulfilled, (state, action) => {
      if (state.searchRequestId !== action.meta.requestId) return;
      state.loading = false;
      state.listings = action.payload.map((listing: any) => state.listings.find(old =>
        old.id === listing.id && JSON.stringify(old) === JSON.stringify(listing)) || listing);
    });
    builder.addCase(searchListings.rejected, (state, action) => {
      if (state.searchRequestId !== action.meta.requestId) return;
      state.loading = false;
      state.error = action.error.message || 'Failed to search listings';
    });

    // Get listing by ID
    builder.addCase(getListingById.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(getListingById.fulfilled, (state, action) => {
      state.loading = false;
      state.selectedListing = action.payload;
    });
    builder.addCase(getListingById.rejected, (state, action) => {
      state.loading = false;
      state.error = action.error.message || 'Failed to fetch listing';
    });

    // Create listing
    builder.addCase(createListing.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(createListing.fulfilled, (state, action) => {
      state.loading = false;
      state.myListings.push(action.payload);
    });
    builder.addCase(createListing.rejected, (state, action) => {
      state.loading = false;
      state.error = (action.payload as string) || action.error.message || 'Failed to create listing';
    });

    // Update listing
    builder.addCase(updateListing.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(updateListing.fulfilled, (state, action) => {
      state.loading = false;
      const index = state.myListings.findIndex((l) => l.id === action.payload.id);
      if (index !== -1) {
        state.myListings[index] = action.payload;
      }
    });
    builder.addCase(updateListing.rejected, (state, action) => {
      state.loading = false;
      state.error = action.error.message || 'Failed to update listing';
    });

    // Create booking
    builder.addCase(createBooking.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(createBooking.fulfilled, (state, action) => {
      state.loading = false;
      state.bookings.push(action.payload.booking);
      state.activeBooking = action.payload.booking;
    });
    builder.addCase(createBooking.rejected, (state, action) => {
      state.loading = false;
      state.error = action.error.message || 'Failed to create booking';
    });

    // Get my bookings
    builder.addCase(getMyBookings.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(getMyBookings.fulfilled, (state, action) => {
      state.loading = false;
      state.bookings = action.payload;
    });
    builder.addCase(getMyBookings.rejected, (state, action) => {
      state.loading = false;
      state.error = action.error.message || 'Failed to fetch bookings';
    });

    // QR check-in
    builder.addCase(qrCheckIn.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(qrCheckIn.fulfilled, (state, action) => {
      state.loading = false;
      // Update active booking with session info
      if (state.activeBooking && action.payload.session) {
        state.activeBooking.sessionId = action.payload.session.id;
        state.activeBooking.status = 'active';
      }
    });
    builder.addCase(qrCheckIn.rejected, (state, action) => {
      state.loading = false;
      state.error = action.error.message || 'Check-in failed';
    });

    // QR check-out
    builder.addCase(qrCheckOut.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(qrCheckOut.fulfilled, (state, action) => {
      state.loading = false;
      // Update active booking status
      if (state.activeBooking) {
        state.activeBooking.status = 'completed';
        state.activeBooking = null;
      }
    });
    builder.addCase(qrCheckOut.rejected, (state, action) => {
      state.loading = false;
      state.error = action.error.message || 'Check-out failed';
    });

    // Get listing reviews
    builder.addCase(getListingReviews.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(getListingReviews.fulfilled, (state, action) => {
      state.loading = false;
      state.reviews = action.payload;
    });
    builder.addCase(getListingReviews.rejected, (state, action) => {
      state.loading = false;
      state.error = action.error.message || 'Failed to fetch reviews';
    });

    // Create review
    builder.addCase(createReview.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(createReview.fulfilled, (state, action) => {
      state.loading = false;
      state.reviews.unshift(action.payload);
    });
    builder.addCase(createReview.rejected, (state, action) => {
      state.loading = false;
      state.error = action.error.message || 'Failed to create review';
    });

    // Get host earnings
    builder.addCase(getHostEarnings.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(getHostEarnings.fulfilled, (state, action) => {
      state.loading = false;
      state.hostEarnings = action.payload;
    });
    builder.addCase(getHostEarnings.rejected, (state, action) => {
      state.loading = false;
      state.error = action.error.message || 'Failed to fetch earnings';
    });

    // Get my listings
    builder.addCase(getMyListings.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(getMyListings.fulfilled, (state, action) => {
      state.loading = false;
      state.myListings = action.payload;
    });
    builder.addCase(getMyListings.rejected, (state, action) => {
      state.loading = false;
      state.error = action.error.message || 'Failed to fetch listings';
    });

    // Cancel booking
    builder.addCase(cancelBooking.fulfilled, (state, action) => {
      state.bookings = state.bookings.filter((b) => b.id !== action.payload);
    });
  },
});

export const {
  setSelectedListing,
  updateFilters,
  clearFilters,
  setActiveBooking,
  clearError,
} = marketplaceSlice.actions;

export default marketplaceSlice.reducer;
