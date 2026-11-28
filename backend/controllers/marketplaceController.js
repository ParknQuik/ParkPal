const prisma = require('../config/prisma');
const { getDriverDiscoveryCandidates, isInsideViewport } = require('../services/parkingCandidateScanService');
const { applyStrike, checkSuspension } = require('../services/penaltyService');
const { broadcast } = require('../services/websocket');
const { generateQRCodeImage, generateQRCodeData, validateQRCode } = require('../services/qrcode');
const { fixedCheckInError } = require('../services/checkInWindow');
const cache = require('../services/cache');
const mediaService = require('../services/mediaService');
const paymongoService = require('../services/paymongo');
const logger = require('../config/logger');
const { lockBookingResources, bookingConflict, pauseBlocker, extensionError } = require('../services/bookingGuards');
const { requestExtensionRefund, paidPaymentId } = require('../services/extensionRefunds');
const { readCapturedPayment, captureAmounts, checkoutQuote } = require('../services/capturedPayment');
const { billableMinutes, billableHours, walkInAmount } = require('../services/walkInBilling');

// Safe JSON parse that returns a fallback on invalid JSON
function safeJsonParse(str, fallback = []) {
  try {
    const parsed = JSON.parse(str);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

/**
 * @swagger
 * /api/marketplace/listings:
 *   post:
 *     summary: Create a new marketplace listing
 *     tags: [Marketplace]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - lat
 *               - lon
 *               - price
 *               - address
 *               - slotType
 *             properties:
 *               lat:
 *                 type: number
 *               lon:
 *                 type: number
 *               price:
 *                 type: number
 *               address:
 *                 type: string
 *               slotType:
 *                 type: string
 *                 enum: [roadside_qr, commercial_manual, commercial_iot]
 *               description:
 *                 type: string
 *               amenities:
 *                 type: array
 *                 items:
 *                   type: string
 *               photos:
 *                 type: array
 *                 items:
 *                   type: string
 *               zoneId:
 *                 type: integer
 *     responses:
 *       201:
 *         description: Listing created successfully
 */
exports.createListing = async (req, res, next) => {
  try {
    const {
      title,
      lat,
      lon,
      price,
      address,
      slotType,
      description,
      amenities,
      photos,
      zoneId,
    } = req.body;
    const ownerId = req.user.id;

    // Validate required fields
    if (!lat || !lon || !price || !address || !slotType || !title) {
      return res.status(400).json({
        error: 'Missing required fields: lat, lon, price, address, slotType, title',
      });
    }

    // Create parking slot
    const slot = await prisma.parkingSlot.create({
      data: {
        title,
        lat: parseFloat(lat),
        lon: parseFloat(lon),
        price: parseFloat(price),
        address,
        status: 'available',
        ownerId,
        slotType,
        description: description || null,
        amenities: amenities ? JSON.stringify(amenities) : null,
        photos: photos ? JSON.stringify(photos) : null,
        rating: 0,
        zoneId: zoneId ? parseInt(zoneId) : null,
      },
    });

    // Generate QR code for the slot
    const qrCodeImage = await generateQRCodeImage(slot.id.toString());

    // Update slot with QR code
    const updatedSlot = await prisma.parkingSlot.update({
      where: { id: slot.id },
      data: { qrCode: qrCodeImage },
      include: {
        owner: {
          select: { id: true, name: true, email: true },
        },
        zone: true,
      },
    });

    // Invalidate listings cache when new listing is created
    await cache.invalidateListingsCache();

    broadcast({ type: 'listing_created', listing: updatedSlot });
    const owner = await prisma.user.update({
      where: { id: ownerId },
      data: { canHost: true },
      select: { canHost: true },
    });

    res.status(201).json({ ...updatedSlot, canHost: owner.canHost });
   } catch (error) {
     next(error);
   }
};

/**
 * Get signed URL for uploading a listing photo
 */
exports.getListingPhotoUploadUrl = async (req, res, next) => {
  try {
    const listingId = parseInt(req.params.id);
    const { fileName, contentType = 'image/jpeg' } = req.query;
    
    if (!fileName) {
      return res.status(400).json({ error: 'fileName is required' });
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) {
      return res.status(400).json({ error: 'contentType must be JPEG, PNG, or WebP' });
    }

    // Verify slot exists and user owns it
    const slot = await prisma.parkingSlot.findUnique({
      where: { id: listingId },
    });

    if (!slot) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    if (slot.ownerId !== req.user.id) {
      return res.status(403).json({ error: 'You can only upload photos to your own listings' });
    }

    const result = await mediaService.generateListingPhotoUploadUrl(
      listingId,
      fileName,
      contentType
    );

    res.json(result);
  } catch (error) {
     next(error);
   }
};

/**
 * Confirm listing photo upload and process it
 */
exports.confirmListingPhotoUpload = async (req, res, next) => {
  try {
    const listingId = parseInt(req.params.id);
    const { fileName } = req.body;
    
    if (!fileName) {
      return res.status(400).json({ error: 'fileName is required' });
    }

    // Verify slot exists and user owns it
    const slot = await prisma.parkingSlot.findUnique({
      where: { id: listingId },
    });

    if (!slot) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    if (slot.ownerId !== req.user.id) {
      return res.status(403).json({ error: 'You can only upload photos to your own listings' });
    }

    const result = await mediaService.processListingPhoto(
      fileName,
      listingId
    );

    res.json(result);
  } catch (error) {
     next(error);
   }
};

/**
 * Update a parking slot listing
 */
exports.updateListing = async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      title,
      description,
      address,
      lat,
      lon,
      price,
      slotType,
      amenities,
      photos,
    } = req.body;
    const userId = req.user.id;

    const existingListing = await prisma.parkingSlot.findUnique({
      where: { id: parseInt(id) },
    });

    if (!existingListing) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    if (existingListing.ownerId !== userId) {
      return res.status(403).json({ error: 'You can only edit your own listings' });
    }

    const updatedListing = await prisma.parkingSlot.update({
      where: { id: parseInt(id) },
      data: {
        ...(title !== undefined && { title }),
        ...(description !== undefined && { description }),
        ...(address !== undefined && { address }),
        ...(lat !== undefined && { lat: parseFloat(lat) }),
        ...(lon !== undefined && { lon: parseFloat(lon) }),
        ...(price !== undefined && { price: parseFloat(price) }),
        ...(slotType !== undefined && { slotType }),
        ...(amenities !== undefined && { amenities: JSON.stringify(amenities) }),
        ...(photos !== undefined && { photos: JSON.stringify(photos) }),
      },
      include: {
        owner: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    await cache.invalidateListingsCache();

    res.json(updatedListing);
   } catch (error) {
     next(error);
   }
};

/**
 * @swagger
 * /api/marketplace/search:
 *   get:
 *     summary: Search marketplace listings with filters
 *     tags: [Marketplace]
 *     parameters:
 *       - in: query
 *         name: lat
 *         schema:
 *           type: number
 *       - in: query
 *         name: lon
 *         schema:
 *           type: number
 *       - in: query
 *         name: radius
 *         schema:
 *           type: number
 *           description: Search radius in kilometers
 *       - in: query
 *         name: minPrice
 *         schema:
 *           type: number
 *       - in: query
 *         name: maxPrice
 *         schema:
 *           type: number
 *       - in: query
 *         name: amenities
 *         schema:
 *           type: string
 *           description: Comma-separated amenities
 *       - in: query
 *         name: slotType
 *         schema:
 *           type: string
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [available, occupied, reserved]
 *     responses:
 *       200:
 *         description: List of matching parking slots
 */
exports.searchListings = async (req, res, next) => {
  try {
    const {
      lat,
      lon,
      radius,
      minPrice,
      maxPrice,
      amenities,
      slotType,
      status,
      q,
      availableFrom,
      availableTo,
      south,
      west,
      north,
      east,
    } = req.query;

    const hasViewportBounds = [south, west, north, east].every((value) => value !== undefined);



    // Get pagination and sort info
    const { skip, take } = req.pagination || { skip: 0, take: 20 };
    const sortOptions = req.sort?.prisma || { createdAt: 'desc' };

    // Generate cache key
    const cacheKey = cache.getListingsCacheKey({
      lat,
      lon,
      radius,
      minPrice,
      maxPrice,
      amenities,
      slotType,
      status,
      q,
      availableFrom,
      availableTo,
      south,
      west,
      north,
      east,
      offset: skip,
      limit: take,
      sort: JSON.stringify(sortOptions),
    });

    // Try to get from cache first (5 minute TTL)
    const cachedResult = req.query.refresh ? null : await cache.get(cacheKey);
    if (cachedResult) {

      return res.json(cachedResult);
    }



     const where = {};

     // Only active listings can be discovered or booked.
     where.isActive = true;

     // Exclude current user's own listings if authenticated
     if (req.user) {
       where.ownerId = { not: req.user.id };
     }

     // Filter by status
    if (status) {
      where.status = status;
    } else {
      where.status = 'available'; // Default to available slots
    }

    // Text search by address or title (case-insensitive)
    if (q) {
      where.OR = [
        { address: { contains: q, mode: 'insensitive' } },
        { title: { contains: q, mode: 'insensitive' } },
      ];
    }

    // Availability is filtered in SQL before pagination. Adjacent bookings are
    // allowed because booking intervals use half-open [start, end) semantics.
    if (availableFrom || availableTo) {
      const requestedStart = new Date(availableFrom);
      const requestedEnd = new Date(availableTo);
      if (!availableFrom || !availableTo || !Number.isFinite(requestedStart.getTime()) ||
          !Number.isFinite(requestedEnd.getTime()) || requestedEnd <= requestedStart) {
        return res.status(400).json({ error: 'A valid availableFrom/availableTo interval is required' });
      }
      where.bookings = {
        none: {
          status: { in: ['pending', 'confirmed', 'active'] },
          startTime: { lt: requestedEnd },
          OR: [{ endTime: null }, { endTime: { gt: requestedStart } }],
        },
      };
      // A prior booking marks the shared slot row as reserved. A non-overlapping
      // time interval may still be booked, so let the booking relation decide.
      where.status = { in: ['available', 'reserved'] };
    }



    // Filter by slot type
    if (slotType) {
      where.slotType = slotType;
    }

    // Filter by price range
    if (minPrice || maxPrice) {
      where.price = {};
      if (minPrice) where.price.gte = parseFloat(minPrice);
      if (maxPrice) where.price.lte = parseFloat(maxPrice);
    }

     // Apply viewport bounds in SQL so pagination only sees matching listings.
    if (hasViewportBounds) {
      where.lat = { gte: parseFloat(south), lte: parseFloat(north) };
      where.lon = { gte: parseFloat(west), lte: parseFloat(east) };
    }

    // Radius searches retain their existing post-query distance filtering.
    if (!hasViewportBounds && lat !== undefined && lon !== undefined && radius) {
      const userLat = parseFloat(lat);
      const userLon = parseFloat(lon);
      const radiusKm = parseFloat(radius);



      // Calculate approximate lat/lon bounds (much faster than filtering all records)
      // Use 2x radius to capture edge cases, then filter precisely in post-processing
      // 1 degree latitude ≈ 111km, 1 degree longitude ≈ 111km * cos(latitude)
      const boundsMultiplier = 2;
      const latDelta = (radiusKm * boundsMultiplier) / 111;
      const lonDelta = (radiusKm * boundsMultiplier) / (111 * Math.cos((userLat * Math.PI) / 180));

      // Skip Prisma lat/lon bounds - filter by distance in post-processing instead
      // This ensures accurate distance-based filtering



    }




    // Query with pagination - MUCH more efficient
    const [slots, totalCount] = await prisma.$transaction([
      prisma.parkingSlot.findMany({
        where,
        skip,
        take: take * 2, // Get extra records to account for distance filtering
        orderBy: sortOptions,
        select: {
          id: true,
          title: true,
          address: true,
          lat: true,
          lon: true,
          price: true,
          slotType: true,
          status: true,
          description: true,
          amenities: true,
          photos: true,
          rating: true,
          createdAt: true,
          isActive: true,
          owner: {
            select: { id: true, name: true, email: true },
          },
          zone: true,
          reviews: {
            select: {
              id: true,
              rating: true,
              comment: true,
              createdAt: true,
              author: {
                select: { id: true, name: true },
              },
            },
            orderBy: { createdAt: 'desc' },
            take: 5,
          },
        },
      }),
      prisma.parkingSlot.count({ where }),
    ]);


    if (slots.length > 0) {
    }

    // Auto-expand radius fallback configuration
    const RADIUS_FALLBACK_STEPS = [3, 5, 10, 15];
    const requestedRadius = radius ? parseFloat(radius) : null;
    let expandedRadius = null;
    let radiusExpanded = false;

    // Post-process: precise distance filtering and calculation
    let processedSlots = slots;
    let currentRadius = requestedRadius;

    const performDistanceFilter = (slotsToFilter, radiusValue) => {
      const userLat = parseFloat(lat);
      const userLon = parseFloat(lon);

      return slotsToFilter
        .map((slot) => ({
          ...slot,
          distance: calculateDistance(userLat, userLon, slot.lat, slot.lon),
        }))
        .filter((slot) => slot.distance <= radiusValue)
        .sort((a, b) => a.distance - b.distance)
        .slice(0, take);
    };

    if (!hasViewportBounds && lat !== undefined && lon !== undefined && currentRadius) {
      processedSlots = performDistanceFilter(slots, currentRadius);
      if (processedSlots.length > 0) {
      }
    }

    // Auto-expand radius fallback: if no results, expand radius and re-query
    if (!hasViewportBounds && lat !== undefined && lon !== undefined && requestedRadius && processedSlots.length === 0) {

      for (const fallbackRadius of RADIUS_FALLBACK_STEPS) {
        if (fallbackRadius <= requestedRadius) continue;


        // Calculate new bounds for larger radius
        const userLat = parseFloat(lat);
        const userLon = parseFloat(lon);
        const boundsMultiplier = 2;
        const latDelta = (fallbackRadius * boundsMultiplier) / 111;
        const lonDelta = (fallbackRadius * boundsMultiplier) / (111 * Math.cos((userLat * Math.PI) / 180));

        // Re-query with expanded radius bounds
        const expandedCacheKey = cache.getListingsCacheKey({
          lat,
          lon,
          radius: fallbackRadius.toString(),
          minPrice,
          maxPrice,
          amenities,
          slotType,
          status,
          q,
          availableFrom,
          availableTo,
          offset: skip,
          limit: take,
          sort: JSON.stringify(sortOptions),
        });

        // Check expanded cache first
        const cachedExpanded = await cache.get(expandedCacheKey);
        if (cachedExpanded) {
          processedSlots = cachedExpanded.data;
          expandedRadius = fallbackRadius;
          radiusExpanded = true;
          break;
        }

        // Re-execute database query with expanded bounds
        const [expandedSlots, expandedCount] = await prisma.$transaction([
          prisma.parkingSlot.findMany({
            where,
            skip,
            take: take * 2,
            orderBy: sortOptions,
            select: {
              id: true,
              title: true,
              address: true,
              lat: true,
              lon: true,
              price: true,
              slotType: true,
              status: true,
              description: true,
              amenities: true,
              photos: true,
              rating: true,
              createdAt: true,
              isActive: true,
              owner: {
                select: { id: true, name: true, email: true },
              },
              zone: true,
              reviews: {
                select: {
                  id: true,
                  rating: true,
                  comment: true,
                  createdAt: true,
                  author: {
                    select: { id: true, name: true },
                  },
                },
                orderBy: { createdAt: 'desc' },
                take: 5,
              },
            },
          }),
          prisma.parkingSlot.count({ where }),
        ]);


        // Filter with expanded radius
        processedSlots = performDistanceFilter(expandedSlots, fallbackRadius);

        if (processedSlots.length > 0) {
          expandedRadius = fallbackRadius;
          radiusExpanded = true;

          // Cache expanded results with different key (shorter TTL for expanded)
          const expandedResponse = {
            data: processedSlots,
            pagination: { page: 1, limit: take, total: processedSlots.length, totalPages: Math.ceil(processedSlots.length / take), hasNextPage: false, hasPrevPage: null, nextPage: null, prevPage: null },
          };
          await cache.set(expandedCacheKey, expandedResponse, cache.CACHE_TTL.SHORT);
          break;
        }
      }
    }

    // Filter by amenities if specified (only if not already expanded)
    if (amenities && !radiusExpanded) {
      const requiredAmenities = amenities.split(',').map((a) => a.trim());
      processedSlots = processedSlots.filter((slot) => {
        if (!slot.amenities) return false;
        const slotAmenities = safeJsonParse(slot.amenities);
        return requiredAmenities.every((amenity) =>
          slotAmenities.includes(amenity)
        );
      });
    }

    // Parse JSON fields for response
    processedSlots = processedSlots.map((slot) => ({
      ...slot,
      amenities: safeJsonParse(slot.amenities),
      photos: safeJsonParse(slot.photos),
    }));

    // Use the actual filtered count for pagination
    const actualTotal = (!hasViewportBounds && lat !== undefined && lon !== undefined && (currentRadius || expandedRadius)) ? processedSlots.length : totalCount;
    const response = req.buildPaginatedResponse
      ? req.buildPaginatedResponse(processedSlots, actualTotal)
      : {
          data: processedSlots,
          pagination: { page: 1, limit: take, total: actualTotal, totalPages: Math.ceil(actualTotal / take), hasNextPage: false, hasPrevPage: null, nextPage: null, prevPage: null },
          requestedRadius: requestedRadius,
          radiusExpanded: radiusExpanded,
          expandedRadius: expandedRadius,
        };

    // Browsing uses a one-minute local-data freshness window.
    response.discovery = { truncated: skip + processedSlots.length < actualTotal };
    await cache.set(cacheKey, response, cache.CACHE_TTL.SHORT);

    res.json(response);
  } catch (error) {
    logger.error('Search listings error:', error);
    next(error);
  }
};

/**
 * @swagger
 * /api/marketplace/bookings:
 *   post:
 *     summary: Create a new booking
 *     tags: [Marketplace]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - slotId
 *               - startTime
 *               - endTime
 *             properties:
 *               slotId:
 *                 type: integer
 *               startTime:
 *                 type: string
 *                 format: date-time
 *               endTime:
 *                 type: string
 *                 format: date-time
 *     responses:
 *       201:
 *         description: Booking created successfully
 */
exports.createBooking = async (req, res, next) => {
  try {
    const { slotId, startTime, endTime, rentalMode = 'fixed', maxDuration, vehicleId } = req.body;
    const userId = req.user.id;

    // Check if user is suspended from booking
    const suspendedUntil = await checkSuspension(userId);
    if (suspendedUntil) {
      const until = new Date(suspendedUntil).toLocaleString('en-PH', { timeZone: 'Asia/Manila' });
      return res.status(403).json({
        error: `Your account is suspended until ${until} due to repeated no-shows or late cancellations.`,
        code: 'ACCOUNT_SUSPENDED',
        suspendedUntil: suspendedUntil,
      });
    }

    // Parse time inputs
    const start = new Date(startTime);
    let end;
    let hours, totalPrice, authAmount;

    // Validate required fields based on rental mode
    if (!slotId || !startTime) {
      return res.status(400).json({ 
        error: 'Missing required fields: slotId, startTime' 
      });
    }

    if (rentalMode === 'fixed' && !endTime) {
      return res.status(400).json({ 
        error: 'endTime is required for fixed rental mode' 
      });
    }

    if (rentalMode === 'open' && !maxDuration) {
      return res.status(400).json({ 
        error: 'maxDuration is required for open rental mode' 
      });
    }

    if (rentalMode === 'open' && Number(maxDuration) > 12) {
      return res.status(400).json({ error: 'Open-time bookings are limited to 12 hours' });
    }

    // Validate rental mode value
    if (rentalMode !== 'fixed' && rentalMode !== 'open') {
      return res.status(400).json({ 
        error: 'rentalMode must be either "fixed" or "open"' 
      });
    }

    // Validate slot exists and is available
    const slot = await prisma.parkingSlot.findUnique({
      where: { id: parseInt(slotId) },
    });

    if (!slot) {
      return res.status(404).json({ error: 'Parking slot not found' });
    }

    if (vehicleId !== undefined) {
      const vehicle = await prisma.vehicle.findFirst({
        where: { id: Number(vehicleId), userId, isActive: true },
        select: { id: true },
      });
      if (!vehicle) return res.status(400).json({ error: 'Select an active vehicle from your account' });
    }

    if (slot.ownerId === req.user.id) {
      return res.status(400).json({ error: 'Cannot book your own parking slot' });
    }

    if (!slot.isActive) return res.status(409).json({ error: 'Listing is paused', code: 'LISTING_PAUSED' });

    if (slot.status !== 'available' && !(rentalMode === 'fixed' && slot.status === 'reserved')) {
      return res.status(400).json({ error: 'Slot is not available' });
    }

    // For open mode, check if there's any active booking
    if (rentalMode === 'open') {
      const activeOpenBookings = await prisma.booking.findMany({
        where: {
          slotId: parseInt(slotId),
          status: 'active',
          rentalMode: 'open'
        }
      });

      if (activeOpenBookings.length > 0) {
        return res.status(409).json({ 
          error: 'Slot already has an active open-time booking',
        });
      }
    }

    // Calculate price based on rental mode
    hours = 0;
    totalPrice = 0;
    authAmount = 0;

    if (rentalMode === 'fixed') {
      // Fixed mode: calculate exact price
      end = new Date(endTime);
      if (end <= start) return res.status(400).json({ error: 'End time must be after start time' });
      hours = Math.ceil((end - start) / (1000 * 60 * 60));
      totalPrice = slot.price * hours;
      authAmount = null;
    } else {
      // Open mode: calculate authorization amount for max duration
      end = null;
      hours = maxDuration;
      // Pre-auth amount = price per hour × max duration × 1.5 (buffer)
      const estimatedMaxPrice = slot.price * hours;
      authAmount = Math.ceil(estimatedMaxPrice * 1.5);
      totalPrice = authAmount; // Initial charge is the pre-auth amount
    }

    // Keep an open-mode authorization at exactly 1.5x the maximum parking price.
    // Its platform fee is settled from actual usage at QR checkout.
    const platformFeeRate = 0.05;
    const platformFee = rentalMode === 'open' ? 0 : totalPrice * platformFeeRate;
    const hostEarnings = totalPrice - platformFee;

    // Create booking within transaction to prevent TOCTOU race conditions
    const result = await prisma.$transaction(async (tx) => {
      await lockBookingResources(tx, Number(slotId), Number(vehicleId));
      const currentSlot = await tx.parkingSlot.findUnique({ where: { id: Number(slotId) } });
      if (!currentSlot?.isActive) throw new Error('LISTING_PAUSED');
      const currentVehicle = await tx.vehicle.findFirst({ where: { id: Number(vehicleId), userId, isActive: true } });
      if (!currentVehicle) throw new Error('INVALID_VEHICLE');
      // Re-check for conflicting bookings within transaction
      const slotConflict = await bookingConflict(tx, 'slotId', Number(slotId), start, end);
      if (slotConflict) {
        throw new Error('CONFLICT');
      }
      const vehicleConflict = await bookingConflict(tx, 'vehicleId', Number(vehicleId), start, end);
      if (vehicleConflict) throw new Error('VEHICLE_CONFLICT');

      // Create booking
      const booking = await tx.booking.create({
        data: {
          slotId: parseInt(slotId),
          userId,
          vehicleId: Number(vehicleId),
          startTime: start,
          endTime: end, // null for open mode
          rentalMode,
          maxDuration: rentalMode === 'open' ? maxDuration : null,
          authAmount: authAmount,
          price: totalPrice,
          platformFee,
          hostEarnings,
          status: 'pending',
        },
        include: {
          slot: {
            include: {
              owner: {
                select: { id: true, name: true, email: true },
              },
            },
          },
          user: {
            select: { id: true, name: true, email: true },
          },
          vehicle: true,
        },
      });

      // Update slot status
      await tx.parkingSlot.update({
        where: { id: parseInt(slotId) },
        data: { status: 'reserved' },
      });

      // Create notification for user booking confirmation
      const userNotification = await tx.notification.create({
        data: {
          userId: booking.userId,
          title: 'Booking Confirmed! 🎉',
          body: rentalMode === 'open' 
            ? `Your parking at ${booking.slot?.address || 'the parking spot'} is confirmed. Pre-auth hold: ₱${authAmount}. You'll be charged based on actual usage.`
            : `Your parking booking at ${booking.slot?.address || 'the parking spot'} is confirmed for ${new Date(booking.startTime).toLocaleDateString()}.`,
          type: 'booking_confirmation',
          data: JSON.stringify({ bookingId: booking.id }),
        },
      });

      // Create notification for host new booking
      await tx.notification.create({
        data: {
          userId: booking.slot.ownerId,
          title: 'New Booking! 💰',
          body: `You have a new booking from ${booking.user?.name || 'a driver'} for ${booking.slot?.address || 'your parking spot'}.`,
          type: 'new_booking',
          data: JSON.stringify({ bookingId: booking.id }),
        },
      });

      return booking;
    });

    const booking = result;
    broadcast({ type: 'booking_created', booking });
    res.status(201).json({
      message: rentalMode === 'open' 
        ? 'Booking created. Payment will be authorized for maximum duration.' 
        : 'Booking created successfully',
      booking,
      rentalMode,
      estimatedAmount: rentalMode === 'open' ? authAmount : totalPrice,
    });
  } catch (error) {
    logger.error('Create booking error:', error);
    if (error.message === 'CONFLICT') {
      return res.status(409).json({ 
        error: 'Slot is already booked for this time period' 
      });
    }
    if (error.message === 'VEHICLE_CONFLICT') return res.status(409).json({ error: 'Vehicle has another booking for this time period', code: 'VEHICLE_CONFLICT' });
    if (error.message === 'LISTING_PAUSED') return res.status(409).json({ error: 'Listing is paused', code: 'LISTING_PAUSED' });
    if (error.message === 'INVALID_VEHICLE') return res.status(400).json({ error: 'Select an active vehicle from your account' });
    next(error);
  }
};

/**
 * @swagger
 * /api/marketplace/qr/checkin:
 *   post:
 *     summary: Check in to a parking slot using QR code
 *     tags: [Marketplace]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - qrData
 *               - userLat
 *               - userLon
 *             properties:
 *               qrData:
 *                 type: string
 *               bookingId:
 *                 type: integer
 *                 description: Optional for pre-booked slots
 *               userLat:
 *                 type: number
 *                 description: User's current latitude; required within 100 meters of the slot
 *               userLon:
 *                 type: number
 *                 description: User's current longitude; required within 100 meters of the slot
 *     responses:
 *       200:
 *         description: Check-in successful
 *       400:
 *         description: Validation, status, or booking timing error. Fixed booking check-in opens 15 minutes before start and closes at end.
 */
function isWalkInQrListing(slot) {
  return slot?.ownerId != null &&
    (slot.slotType === 'roadside_qr' || slot.slotType === 'commercial_manual');
}

async function validateWalkInQrLocation(qrData, userLat, userLon) {
  const qrValidation = await validateQRCode(qrData);
  if (!qrValidation.valid) return { error: { status: 400, message: qrValidation.error } };
  const slot = await prisma.parkingSlot.findUnique({
    where: { id: Number(qrValidation.slotId) },
    include: { owner: { select: { id: true, name: true } } },
  });
  if (!slot) return { error: { status: 404, message: 'Parking listing not found' } };
  if (!isWalkInQrListing(slot)) {
    return { error: { status: 400, message: 'This QR code is not for a bookable host parking space' } };
  }
  const distanceKm = calculateDistance(userLat, userLon, slot.lat, slot.lon);
  if (distanceKm > 0.1) return { error: { status: 403, message: 'You must be within 100 meters of the parking space', distanceMeters: Number((distanceKm * 1000).toFixed(1)) } };
  return { slot };
}

exports.previewWalkInRental = async (req, res, next) => {
  try {
    const { qrData, userLat, userLon } = req.body;
    const result = await validateWalkInQrLocation(qrData, userLat, userLon);
    if (result.error) return res.status(result.error.status).json(result.error);
    const { slot } = result;
    const user = await prisma.user.findUnique({ where: { id: req.user.id }, select: { id: true, isActive: true, suspendedUntil: true } });
    if (!user?.isActive) return res.status(403).json({ error: 'Account is inactive' });
    if (user.suspendedUntil && new Date(user.suspendedUntil) > new Date()) return res.status(403).json({ error: 'Your account is currently suspended', code: 'ACCOUNT_SUSPENDED', suspendedUntil: user.suspendedUntil });
    if (!slot.isActive || slot.status !== 'available') return res.status(409).json({ error: !slot.isActive ? 'Listing is paused' : 'Parking space is not available', code: !slot.isActive ? 'LISTING_PAUSED' : 'SLOT_UNAVAILABLE' });
    const vehicles = await prisma.vehicle.findMany({ where: { userId: req.user.id, isActive: true }, orderBy: [{ isDefault: 'desc' }, { id: 'asc' }], select: { id: true, make: true, model: true, year: true, color: true, licensePlate: true, isDefault: true } });
    return res.json({
      listing: { id: slot.id, title: slot.title, address: slot.address, lat: slot.lat, lon: slot.lon, price: slot.price, owner: slot.owner },
      hourlyRate: slot.price,
      currency: 'PHP',
      maxDurationHours: 12,
      vehicles,
      available: slot.isActive && slot.status === 'available',
    });
  } catch (error) { next(error); }
};

exports.startWalkInRental = async (req, res, next) => {
  try {
    const { qrData, userLat, userLon, vehicleId, expectedHourlyRate } = req.body;
    const userId = req.user.id;
    const result = await validateWalkInQrLocation(qrData, userLat, userLon);
    if (result.error) return res.status(result.error.status).json(result.error);
    const { slot } = result;
    if (slot.ownerId === userId) return res.status(400).json({ error: 'You cannot rent your own parking space' });
    if (Number(slot.price) !== Number(expectedHourlyRate)) return res.status(409).json({ error: 'The hourly rate changed. Preview this space again before starting.', code: 'RATE_CHANGED' });
    const suspendedUntil = await checkSuspension(userId);
    if (suspendedUntil) return res.status(403).json({ error: 'Your account is currently suspended', code: 'ACCOUNT_SUSPENDED', suspendedUntil });
    const startTime = new Date();
    const endTime = new Date(startTime.getTime() + 12 * 60 * 60 * 1000);
    const hourlyRate = Number(slot.price);
    const resultRental = await prisma.$transaction(async (tx) => {
      await lockBookingResources(tx, slot.id, Number(vehicleId));
      const [freshSlot, user, vehicle] = await Promise.all([
        tx.parkingSlot.findUnique({ where: { id: slot.id } }),
        tx.user.findUnique({ where: { id: userId }, select: { isActive: true, suspendedUntil: true } }),
        tx.vehicle.findFirst({ where: { id: Number(vehicleId), userId, isActive: true } }),
      ]);
      if (!isWalkInQrListing(freshSlot)) throw new Error('NOT_BOOKABLE');
      if (!freshSlot.isActive) throw new Error('LISTING_PAUSED');
      if (freshSlot.status !== 'available') throw new Error('SLOT_UNAVAILABLE');
      if (Number(freshSlot.price) !== Number(expectedHourlyRate)) throw new Error('RATE_CHANGED');
      if (!user?.isActive) throw new Error('ACCOUNT_INACTIVE');
      if (user.suspendedUntil && new Date(user.suspendedUntil) > new Date()) throw new Error('ACCOUNT_SUSPENDED');
      if (!vehicle) throw new Error('INVALID_VEHICLE');
      if (await bookingConflict(tx, 'slotId', slot.id, startTime, endTime)) throw new Error('CONFLICT');
      if (await bookingConflict(tx, 'vehicleId', Number(vehicleId), startTime, endTime)) throw new Error('VEHICLE_CONFLICT');

      const price = Number((hourlyRate * 12).toFixed(2));
      const fee = Number((price * 0.05).toFixed(2));
      const booking = await tx.booking.create({ data: {
        slotId: slot.id, userId, vehicleId: Number(vehicleId), startTime, endTime,
        rentalMode: 'open', maxDuration: 12, price, authAmount: null,
        platformFee: fee, hostEarnings: Number((price - fee).toFixed(2)), status: 'active',
      }, include: { slot: true, vehicle: true } });
      const session = await tx.parkingSession.create({ data: {
        userId, slotId: slot.id, bookingId: booking.id, sessionType: 'walkin_qr',
        checkInTime: startTime, agreedHourlyRate: hourlyRate, status: 'active',
      }, include: { slot: true, booking: true } });
      await tx.parkingSlot.update({ where: { id: slot.id }, data: { status: 'occupied' } });
      return { booking, session };
    });
    broadcast({ type: 'qr_walkin_started', session: resultRental.session });
    return res.status(201).json({ message: 'Walk-in rental started', ...resultRental, hourlyRate, maxDurationHours: 12 });
  } catch (error) {
    const status = error.message === 'INVALID_VEHICLE' ? 400 : error.message === 'ACCOUNT_SUSPENDED' || error.message === 'ACCOUNT_INACTIVE' ? 403 : error.message === 'NOT_BOOKABLE' ? 400 : 409;
    const messages = { INVALID_VEHICLE: 'Select an active vehicle from your account', ACCOUNT_SUSPENDED: 'Your account is currently suspended', ACCOUNT_INACTIVE: 'Account is inactive', NOT_BOOKABLE: 'This QR code is not for a bookable host parking space', LISTING_PAUSED: 'Listing is paused', SLOT_UNAVAILABLE: 'Parking space is not available', RATE_CHANGED: 'The hourly rate changed. Preview this space again before starting.', CONFLICT: 'Parking space is no longer available', VEHICLE_CONFLICT: 'Vehicle has another booking during the rental window' };
    if (messages[error.message]) return res.status(status).json({ error: messages[error.message], code: error.message });
    next(error);
  }
};

exports.qrCheckIn = async (req, res, next) => {
  try {
    const { qrData, bookingId, userLat, userLon } = req.body;
    const userId = req.user.id;

    // Validate location parameters
    if (userLat === undefined || userLon === undefined) {
      return res.status(400).json({ 
        error: 'Location required: userLat and userLon must be provided' 
      });
    }

    // Validate QR code
    const qrValidation = await validateQRCode(qrData);

    if (!qrValidation.valid) {
      return res.status(400).json({ error: qrValidation.error });
    }

    const { slotId } = qrValidation;

    // Verify slot exists
    const slot = await prisma.parkingSlot.findUnique({
      where: { id: parseInt(slotId) },
    });

    if (!slot) {
      return res.status(404).json({ error: 'Parking slot not found' });
    }

    // Verify user is within reasonable distance of the slot (100 meters)
    const distanceKm = calculateDistance(userLat, userLon, slot.lat, slot.lon);
    const maxDistanceKm = 0.1; // 100 meters
    if (distanceKm > maxDistanceKm) {
      return res.status(403).json({ 
        error: `You must be within ${maxDistanceKm * 1000} meters of the parking slot to check in`,
        distance: `${(distanceKm * 1000).toFixed(1)} meters away`
      });
    }

    const activeSession = await prisma.parkingSession.findFirst({
      where: { userId, slotId: slot.id, status: 'active' },
    });
    if (activeSession) {
      return res.status(400).json({
        error: 'User already checked in to this parking slot',
        code: 'ALREADY_CHECKED_IN',
      });
    }

    // If booking ID provided, verify booking
    if (bookingId) {
      const booking = await prisma.booking.findUnique({
        where: { id: parseInt(bookingId) },
      });

      if (!booking || booking.userId !== userId || booking.slotId !== slot.id) {
        return res.status(403).json({ error: 'Invalid booking' });
      }

      if (booking.status !== 'confirmed') {
        return res.status(400).json({
          error: `Cannot check in. Booking must be confirmed (current status: '${booking.status}').`
        });
      }

      const now = new Date();
      const startTime = new Date(booking.startTime);
      const windowStart = new Date(startTime.getTime() - 15 * 60 * 1000);

      if (booking.rentalMode === 'fixed') {
        const timingError = fixedCheckInError(booking, now);
        if (timingError) return res.status(400).json({ error: timingError });
      } else if (booking.rentalMode === 'open') {
        
        // Check if within allowed time window (start time should be close to now, within maxDuration)
        const maxDuration = booking.maxDuration || 4;
        const windowEnd = new Date(startTime.getTime() + maxDuration * 60 * 60 * 1000);
        
        if (now < windowStart) {
          return res.status(400).json({ error: 'Check-in not allowed yet. You can check in up to 15 minutes before your booking time.' });
        }
        
        if (now > windowEnd) {
          return res.status(400).json({ error: 'Your booking window has expired. Please create a new booking.' });
        }
      }

    }

    const session = await prisma.$transaction(async (tx) => {
      await lockBookingResources(tx, slot.id);
      if (bookingId) {
        const checkIn = await tx.booking.updateMany({
          where: { id: parseInt(bookingId), status: 'confirmed' },
          data: { status: 'active' },
        });
        if (!checkIn.count) return null;
      }
      const checkedIn = await tx.parkingSession.create({
        data: {
          userId,
          slotId: slot.id,
          bookingId: bookingId ? parseInt(bookingId) : null,
          sessionType: 'roadside_qr',
          checkInTime: new Date(),
          status: 'active',
        },
      });
      await tx.parkingSlot.update({ where: { id: slot.id }, data: { status: 'occupied' } });
      if (slot.ownerId && slot.ownerId !== userId) {
        await tx.notification.create({
          data: {
            userId: slot.ownerId,
            title: 'Driver Checked In 🚗',
            body: `A driver has checked in to your parking spot at ${slot.address}.`,
            type: 'check_in',
            data: JSON.stringify({ sessionId: checkedIn.id }),
          },
        });
      }
      return checkedIn;
    });
    if (!session) return res.status(409).json({ error: 'Booking is no longer confirmed' });

    broadcast({ type: 'qr_checkin', session });
    res.json({ message: 'Check-in successful', session });
  } catch (error) {
    logger.error('QR check-in error:', error);
    next(error);
  }
};

/**
 * @swagger
 * /api/marketplace/qr/checkout:
 *   post:
 *     summary: Check out from a parking slot
 *     tags: [Marketplace]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - qrData
 *             properties:
 *               bookingId:
 *                 type: integer
 *                 description: Booking to resolve to its active session. Provide this or sessionId.
 *               sessionId:
 *                 type: integer
 *                 description: Existing session ID caller. Provide this or bookingId.
 *               qrData:
 *                 type: string
 *                 description: Signed QR data for the parking space being checked out.
 *     responses:
 *       200:
 *         description: Check-out successful
 */
exports.qrCheckOut = async (req, res, next) => {
  try {
    const { bookingId, sessionId, qrData } = req.body;
    const userId = req.user.id;

    if (bookingId) {
      const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
      if (!booking) return res.status(404).json({ error: 'Booking not found' });
      if (booking.userId !== userId) return res.status(403).json({ error: 'Unauthorized' });
    }

    const session = bookingId
      ? await prisma.parkingSession.findFirst({
        where: { bookingId, status: 'active' }, include: { slot: true, booking: true },
      })
      : await prisma.parkingSession.findUnique({
        where: { id: sessionId }, include: { slot: true, booking: true },
      });

    if (!session) {
      return res.status(404).json({ error: bookingId ? 'No active session found for this booking' : 'Session not found' });
    }

    if (session.userId !== userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    if (session.status !== 'active') {
      return res.status(400).json({ error: 'Session is not active' });
    }

    const qrValidation = await validateQRCode(qrData);
    if (!qrValidation.valid) return res.status(400).json({ error: qrValidation.error });
    if (Number(qrValidation.slotId) !== session.slotId) {
      return res.status(400).json({ error: 'QR code does not match this parking space' });
    }

    const hostedSeed = process.env.APP_ENV === 'development';
    const isWalkInRental = session.sessionType === 'walkin_qr';
    const authId = session.booking?.rentalMode === 'open' && session.booking.authId;
    let quote = null;
    if (hostedSeed && !isWalkInRental && authId) {
      quote = await prisma.$transaction(async (tx) => {
        await lockBookingResources(tx, session.slotId);
        const active = await tx.parkingSession.findFirst({ where: { id: session.id, status: 'active' }, select: { id: true } });
        if (!active) return null;
        const payment = await tx.payment.findFirst({ where: { bookingId: session.bookingId, purpose: 'booking', transactionId: authId } });
        if (!payment) throw new Error('CHECKOUT_PAYMENT_FAILED');
        const existing = checkoutQuote(payment);
        if (existing) return existing;
        const requestedAt = new Date();
        const minutes = Math.max(1, Math.ceil((requestedAt - session.checkInTime) / 60000));
        const parkingDue = Number((session.slot.price * Math.ceil(minutes / 60)).toFixed(2));
        const captureAmount = Number(Math.min(parkingDue + Number((parkingDue * 0.05).toFixed(2)), session.booking.authAmount || 0).toFixed(2));
        if (captureAmount <= 0) throw new Error('CHECKOUT_PAYMENT_FAILED');
        return checkoutQuote(await tx.payment.update({ where: { id: payment.id }, data: {
          checkoutCaptureRequestedAt: requestedAt, checkoutCaptureAmount: captureAmount, checkoutParkingDue: parkingDue,
        } }));
      });
      if (!quote) return res.status(409).json({ error: 'This parking session has already been checked out' });
    }

    // A retry uses the original checkout time and amounts.
    const checkOutTime = quote?.requestedAt || new Date();
    const durationMinutes = isWalkInRental ? billableMinutes(session.checkInTime, checkOutTime) : Math.max(1, Math.ceil((checkOutTime - session.checkInTime) / (1000 * 60)));
    const hours = isWalkInRental ? billableHours(session.checkInTime, checkOutTime) : Math.ceil(durationMinutes / 60);
    const totalAmount = isWalkInRental
      ? walkInAmount(session.agreedHourlyRate || session.slot.price, session.checkInTime, checkOutTime)
      : quote?.parkingDue ?? Number((session.slot.price * hours).toFixed(2));

    const settleCheckout = async (db) => {
      // Handle payment capture for open rental mode bookings
      let settledAuthorization = false;
      if (authId) {
        try {
          const paymongoService = require('../services/paymongo');
          const actualAmount = totalAmount;
          const maxAmount = session.booking.authAmount || 0;
          const actualPlatformFee = Number((actualAmount * 0.05).toFixed(2));
          const actualCaptureAmount = actualAmount + actualPlatformFee;

          // Capture only the actual amount (up to authorized max)
          const requestedAmount = quote?.captureAmount ?? Math.min(actualCaptureAmount, maxAmount);
          let captured;
          if (hostedSeed) {
            // Recover an earlier capture before submitting a potentially changed amount.
            const prior = await paymongoService.getPaymentIntent(authId);
            if (!prior.success || prior.paymentIntent?.id !== authId) throw new Error('Unable to verify checkout authorization');
            captured = readCapturedPayment(prior.paymentIntent, authId, maxAmount);
            if (!captured && prior.paymentIntent.attributes?.status === 'succeeded') throw new Error('Captured checkout payment requires reconciliation');
          }
          const alreadyCaptured = Boolean(captured);
          if (!captured) {
            if (quote && Date.now() - quote.requestedAt.getTime() > 23 * 60 * 60 * 1000) {
              throw new Error('Checkout capture outcome uncertain after idempotency window');
            }
            const result = await paymongoService.capturePaymentIntent(authId, requestedAmount);
            captured = readCapturedPayment(result.paymentIntent, authId, maxAmount);
            if (!captured && (!result.success || hostedSeed)) {
              const verification = await paymongoService.getPaymentIntent(authId);
              captured = verification.success && readCapturedPayment(verification.paymentIntent, authId, maxAmount);
              if (!captured) throw new Error('Failed to verify captured payment');
            }
          }
          const captureAmount = captured ? captured.amount : requestedAmount;
          if (quote && captureAmount !== requestedAmount) throw new Error('Captured checkout amount differs from the persisted quote');

          // Update payment record to completed
          // Complete the existing authorization payment for this booking.
          const existingPayment = await db.payment.findFirst({
            where: {
              bookingId: session.bookingId,
              transactionId: session.booking.authId
            }
          });

          if (existingPayment) {
            await db.payment.update({
              where: { id: existingPayment.id },
              data: {
                status: 'completed',
                ...captureAmounts(captureAmount, actualAmount),
                ...(captured ? { providerPaymentId: captured.providerPaymentId } : {}),
              }
            });
          }

          // If actual amount exceeds authorized max, log overstay charge needed
          if ((quote || !alreadyCaptured) && captureAmount === requestedAmount && actualCaptureAmount > maxAmount) {
            const overstayAmount = actualCaptureAmount - maxAmount;

            // TODO: Create additional charge or add to user balance
            // For now, we'll create a notification for the user
            await db.notification.create({
              data: {
                userId: session.userId,
                title: 'Additional Payment Required ⚠️',
                body: `Your parking exceeded the prepaid duration. Additional charge: ₱${overstayAmount.toFixed(2)}. Please settle this amount.`,
                type: 'payment_required',
                data: JSON.stringify({
                  sessionId: session.id,
                  bookingId: session.bookingId,
                  overstayAmount: overstayAmount
                }),
              },
            });
          }
          settledAuthorization = true;
        } catch (paymentError) {
          throw new Error('CHECKOUT_PAYMENT_FAILED', { cause: paymentError });
        }
      }

      // Update session
      let updatedSession;
      if (isWalkInRental) {
        updatedSession = await db.$transaction(async (tx) => {
          const claimed = await tx.parkingSession.updateMany({
            where: { id: session.id, status: 'active' },
            data: { checkOutTime, durationMinutes, totalAmount, status: 'completed' },
          });
          if (claimed.count !== 1) throw new Error('WALKIN_ALREADY_CHECKED_OUT');
          await tx.parkingSlot.update({ where: { id: session.slotId }, data: { status: 'available' } });
          if (session.bookingId) await tx.booking.update({ where: { id: session.bookingId }, data: {
            status: 'completed', endTime: checkOutTime, price: totalAmount,
            platformFee: Number((totalAmount * 0.05).toFixed(2)),
            hostEarnings: Number((totalAmount * 0.95).toFixed(2)),
          } });
          return tx.parkingSession.findUnique({ where: { id: session.id }, include: { slot: true, booking: true } });
        });
      } else {
        updatedSession = await db.parkingSession.update({
        where: { id: session.id },
        data: {
          checkOutTime,
          durationMinutes,
          totalAmount,
          status: 'completed',
        },
        include: { slot: true, booking: true },
        });
      }

      // Checkout releases the space; overdue rentals keep it occupied until this point or host resolution.
      if (!isWalkInRental) await db.parkingSlot.update({ where: { id: session.slotId }, data: { status: 'available' } });

      // Update booking to completed if it exists
      if (session.bookingId && !isWalkInRental) {
          await db.booking.update({
          where: { id: session.bookingId },
          data: {
            status: 'completed',
              endTime: checkOutTime,
              ...(session.booking?.rentalMode === 'open' ? {
                price: totalAmount,
                platformFee: Number((totalAmount * 0.05).toFixed(2)),
                hostEarnings: Number((totalAmount * 0.95).toFixed(2)),
              } : {}),
          },
        });
      }

      // Reconcile the reservation payment with the completed QR checkout.
      let payment = null;
      if (!settledAuthorization) {
        const existingBookingPayment = session.bookingId
          ? await db.payment.findFirst({
            where: { bookingId: session.bookingId, purpose: 'booking' },
            orderBy: { createdAt: 'desc' },
          })
          : null;
        if (existingBookingPayment?.paymentMethod === 'cash') {
          const actualPlatformFee = Number((totalAmount * 0.05).toFixed(2));
          payment = await db.payment.update({
            where: { id: existingBookingPayment.id },
            data: {
              sessionId: session.id,
              ...(session.booking?.rentalMode === 'open' ? {
                amount: Number((totalAmount + actualPlatformFee).toFixed(2)),
                capturedParkingAmount: totalAmount,
                platformFeeAmount: actualPlatformFee,
              } : {}),
            },
          });
          if (session.booking?.rentalMode === 'open') {
            await db.booking.update({
              where: { id: session.bookingId },
              data: {
                price: totalAmount,
                platformFee: actualPlatformFee,
                hostEarnings: Number((totalAmount - actualPlatformFee).toFixed(2)),
              },
            });
          }
        } else if (existingBookingPayment) {
          payment = await db.payment.update({
            where: { id: existingBookingPayment.id },
            data: { sessionId: session.id },
          });
        } else {
          const paymentMethod = isWalkInRental && req.body.paymentMethod === 'cash' ? 'cash' : 'pending';
          const platformFee = Number((totalAmount * 0.05).toFixed(2));
          payment = await db.payment.create({
            data: {
              userId,
              sessionId: session.id,
              bookingId: session.bookingId,
              amount: Number((totalAmount + (isWalkInRental ? platformFee : 0)).toFixed(2)),
              capturedParkingAmount: isWalkInRental ? totalAmount : null,
              platformFeeAmount: isWalkInRental ? platformFee : null,
              paymentMethod,
              status: 'pending',
              purpose: isWalkInRental ? 'walkin_checkout' : 'booking',
            },
          });
          if (isWalkInRental && session.bookingId) {
            await db.booking.update({ where: { id: session.bookingId }, data: {
              price: totalAmount, platformFee, hostEarnings: Number((totalAmount - platformFee).toFixed(2)),
            } });
          }
        }
      } else {
        // Find the existing payment that was captured
        payment = await db.payment.findFirst({
          where: {
            bookingId: session.bookingId,
            transactionId: session.booking.authId
          }
        });
      }

      // Notify user of check-out completion and payment
      if (session.booking?.userId) {
        await db.notification.create({
          data: {
            userId: session.booking.userId,
            title: 'Check-out Complete ✅',
            body: `Your parking session is complete. Total: ₱${totalAmount.toFixed(2)}`,
            type: 'check_out',
            data: JSON.stringify({ sessionId: session.id, amount: totalAmount }),
          },
        });
      }

      // Notify host of check-out
      if (session.slot?.ownerId) {
        await db.notification.create({
          data: {
            userId: session.slot.ownerId,
            title: 'Driver Checked Out 💵',
            body: `Parking session ended. Your earnings: ₱${(updatedSession.booking?.hostEarnings || 0).toFixed(2)}`,
            type: 'check_out',
            data: JSON.stringify({ sessionId: session.id }),
          },
        });
      }
      return { updatedSession, payment };
    };

    // Serialize standard checkout with the worker before capturing an open-time authorization.
    const result = isWalkInRental ? await settleCheckout(prisma) : await prisma.$transaction(async (tx) => {
      await lockBookingResources(tx, session.slotId);
      const active = await tx.parkingSession.findFirst({ where: { id: session.id, status: 'active' }, select: { id: true } });
      if (!active) return null;
      return settleCheckout(tx);
    }, { timeout: 35000 });
    if (!result) return res.status(409).json({ error: 'This parking session has already been checked out' });
    const { updatedSession, payment } = result;

    broadcast({ type: 'qr_checkout', session: updatedSession });
    res.json({
      message: 'Check-out successful',
      session: updatedSession,
      payment,
      totalAmount,
      cashDueAmount: payment?.paymentMethod === 'cash' && payment.status === 'pending' ? payment.amount : null,
      durationMinutes,
    });
  } catch (error) {
    logger.error('QR check-out error:', error);
    if (error.message === 'CHECKOUT_PAYMENT_FAILED') return res.status(500).json({ error: 'Failed to process payment' });
    if (error.message === 'WALKIN_ALREADY_CHECKED_OUT') return res.status(409).json({ error: 'This walk-in rental has already been checked out' });
    next(error);
  }
};

exports.confirmOverdueWalkInClear = async (req, res, next) => {
  try {
    const sessionId = Number(req.params.id);
    const session = await prisma.parkingSession.findUnique({ where: { id: sessionId }, include: { slot: true, booking: true } });
    if (!session) return res.status(404).json({ error: 'Rental session not found' });
    if (!session.slot || session.slot.ownerId !== req.user.id) return res.status(403).json({ error: 'Only the listing owner can confirm this space is clear' });
    if (session.sessionType !== 'walkin_qr' || session.status !== 'active' || !session.overdueAt) return res.status(409).json({ error: 'Only an active overdue walk-in rental can be cleared' });
    const cappedOutTime = new Date(new Date(session.checkInTime).getTime() + 12 * 60 * 60 * 1000);
    const totalAmount = Number(((session.agreedHourlyRate || session.slot.price) * 12).toFixed(2));
    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.parkingSession.updateMany({ where: { id: sessionId, status: 'active', overdueAt: { not: null } }, data: {
        status: 'completed', checkOutTime: cappedOutTime, durationMinutes: 12 * 60, totalAmount,
      } });
      if (claimed.count !== 1) throw new Error('SESSION_NOT_CLEARABLE');
      const fresh = session;
      await tx.parkingSlot.update({ where: { id: fresh.slotId }, data: { status: 'available' } });
      if (fresh.bookingId) await tx.booking.update({ where: { id: fresh.bookingId }, data: {
        status: 'completed', endTime: cappedOutTime, price: totalAmount,
        platformFee: Number((totalAmount * 0.05).toFixed(2)), hostEarnings: Number((totalAmount * 0.95).toFixed(2)),
      } });
      const existingDue = await tx.payment.findFirst({ where: { sessionId, status: { not: 'completed' } } });
      if (!existingDue) {
        const platformFee = Number((totalAmount * 0.05).toFixed(2));
        await tx.payment.create({ data: {
          userId: fresh.userId, sessionId, bookingId: fresh.bookingId,
          amount: Number((totalAmount + platformFee).toFixed(2)), paymentMethod: 'pending',
          status: 'pending', purpose: 'walkin_checkout', capturedParkingAmount: totalAmount,
          platformFeeAmount: platformFee,
        } });
      }
      await tx.notification.create({ data: {
        userId: fresh.userId, title: 'Overdue rental cleared',
        body: `The host confirmed your space is clear. The rental charge was capped at ₱${totalAmount.toFixed(2)}.`,
        type: 'walkin_overdue_cleared', data: JSON.stringify({ sessionId }),
      } });
      return tx.parkingSession.findUnique({ where: { id: sessionId } });
    });
    broadcast({ type: 'qr_walkin_overdue_cleared', session: updated });
    return res.json({ message: 'Parking space marked clear', session: updated, totalAmount });
  } catch (error) {
    if (error.message === 'SESSION_NOT_CLEARABLE') return res.status(409).json({ error: 'This rental has already been cleared' });
    next(error);
  }
};

/**
 * @swagger
 * /api/marketplace/reviews:
 *   post:
 *     summary: Leave a review for a parking slot
 *     tags: [Marketplace]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - slotId
 *               - rating
 *             properties:
 *               slotId:
 *                 type: integer
 *               bookingId:
 *                 type: integer
 *               rating:
 *                 type: integer
 *                 minimum: 1
 *                 maximum: 5
 *               comment:
 *                 type: string
 *     responses:
 *       201:
 *         description: Review created successfully
 */
exports.createReview = async (req, res, next) => {
  try {
    const { slotId, bookingId, rating, comment } = req.body;
    const userId = req.user.id;

    // Validate rating
    if (!rating || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Rating must be between 1 and 5' });
    }

    // Verify slot exists
    const slot = await prisma.parkingSlot.findUnique({
      where: { id: parseInt(slotId) },
    });

    if (!slot) {
      return res.status(404).json({ error: 'Parking slot not found' });
    }

    // If bookingId provided, verify it exists and belongs to user
    if (bookingId) {
      const booking = await prisma.booking.findUnique({
        where: { id: parseInt(bookingId) },
      });

      if (!booking || booking.userId !== userId) {
        return res.status(403).json({ error: 'Invalid booking' });
      }

      // Check if review already exists for this booking
      const existingReview = await prisma.review.findUnique({
        where: { bookingId: parseInt(bookingId) },
      });

      if (existingReview) {
        return res.status(400).json({ error: 'Review already exists for this booking' });
      }
    }

    // Create review
    const review = await prisma.review.create({
      data: {
        authorId: userId,
        targetId: slot.ownerId,
        slotId: parseInt(slotId),
        bookingId: bookingId ? parseInt(bookingId) : null,
        rating: parseInt(rating),
        comment: comment || null,
      },
      include: {
        author: {
          select: { id: true, name: true },
        },
        slot: {
          select: { id: true, address: true },
        },
      },
    });

    // Update slot average rating
    const reviews = await prisma.review.findMany({
      where: { slotId: parseInt(slotId) },
    });

    const avgRating = reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length;

    await prisma.parkingSlot.update({
      where: { id: parseInt(slotId) },
      data: { rating: avgRating },
    });

    res.status(201).json(review);
  } catch (error) {
    logger.error('Create review error:', error);
    next(error);
  }
};

/**
 * @swagger
 * /api/marketplace/host/earnings:
 *   get:
 *     summary: Get host earnings and payout information
 *     tags: [Marketplace]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: startDate
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           format: date
 *     responses:
 *       200:
 *         description: Host earnings data
 */
exports.getHostEarnings = async (req, res, next) => {
  try {
    const hostId = req.user.id;
    const { startDate, endDate } = req.query;

    // Build date filter
    const dateFilter = {};
    if (startDate) {
      dateFilter.gte = new Date(startDate);
    }
    if (endDate) {
      dateFilter.lte = new Date(endDate);
    }

    const where = {
      slot: {
        ownerId: hostId,
      },
      status: 'completed',
    };

    if (Object.keys(dateFilter).length > 0) {
      where.createdAt = dateFilter;
    }

    // Get all completed bookings for host's slots
    const bookings = await prisma.booking.findMany({
      where,
      include: {
        slot: {
          select: { id: true, address: true },
        },
        user: {
          select: { id: true, name: true, email: true },
        },
        vehicle: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    // Calculate totals
    const totalEarnings = bookings.reduce((sum, b) => sum + b.hostEarnings, 0);
    const totalBookings = bookings.length;
    const platformFeesTotal = bookings.reduce((sum, b) => sum + b.platformFee, 0);

    // Get payout history
    const payouts = await prisma.payout.findMany({
      where: { hostId },
      orderBy: { createdAt: 'desc' },
    });

    // Calculate pending payout (total earnings - total paid out)
    const totalPaidOut = payouts
      .filter((p) => p.status === 'completed')
      .reduce((sum, p) => sum + p.amount, 0);

    const pendingPayout = totalEarnings - totalPaidOut;

    res.json({
      summary: {
        totalEarnings,
        totalBookings,
        platformFeesTotal,
        totalPaidOut,
        pendingPayout,
      },
      bookings,
      payouts,
    });
  } catch (error) {
    logger.error('Get host earnings error:', error);
    next(error);
  }
};

/**
 * Get a single listing by ID
 */
exports.getListingById = async (req, res, next) => {
  try {
    const { id } = req.params;

    const listing = await prisma.parkingSlot.findUnique({
      where: { id: parseInt(id) },
      include: {
        owner: {
          select: { id: true, name: true, email: true },
        },
        zone: true,
        reviews: {
          include: {
            author: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!listing) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    // Generate QR code data for mobile app
    const qrCodeData = await generateQRCodeData(listing.id.toString());

    res.json({
      ...listing,
      amenities: safeJsonParse(listing.amenities),
      photos: safeJsonParse(listing.photos),
      qrCodeData, // Add QR code data string for mobile app
    });
  } catch (error) {
    logger.error('Get listing by ID error:', error);
    next(error);
  }
};

/**
 * Get host's own listings
 */
exports.getHostListings = async (req, res, next) => {
  try {
    const hostId = req.user.id;
    const now = new Date();

    const listings = await prisma.parkingSlot.findMany({
      where: { ownerId: hostId },
      include: {
        zone: true,
        parkingSessions: { where: { sessionType: 'walkin_qr', status: 'active' }, select: {
          id: true, userId: true, checkInTime: true, agreedHourlyRate: true, overdueAt: true,
          user: { select: { id: true, name: true } },
        } },
        bookings: { where: { OR: [
          { status: 'active' },
          { status: 'confirmed', OR: [{ endTime: null }, { endTime: { gt: now } }] },
        ] }, select: { id: true }, take: 1 },
        reviews: {
          select: { id: true, rating: true, comment: true, createdAt: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(
      listings.map((l) => ({
        ...l,
        activeWalkInSessions: l.parkingSessions,
        parkingSessions: undefined,
        bookings: undefined,
        pauseBlocked: l.bookings.length > 0,
        pauseBlockedReason: l.bookings.length > 0 ? 'A confirmed future booking or active rental prevents pausing this listing' : null,
        amenities: safeJsonParse(l.amenities),
        photos: safeJsonParse(l.photos),
        availability: l.isActive, // Map isActive to availability for frontend
        pricePerHour: l.price, // Map price to pricePerHour for frontend
        rating: l.averageRating || 0, // Map averageRating to rating for frontend
        reviewCount: l.reviews.length, // Add review count
      }))
    );
  } catch (error) {
    logger.error('Get host listings error:', error);
    next(error);
  }
};

/**
 * Get user's marketplace bookings
 */
exports.getUserBookings = async (req, res, next) => {
  try {
    const userId = req.user.id;

    const bookings = await prisma.booking.findMany({
      where: { userId },
      include: {
        vehicle: true,
        sessions: {
          where: { sessionType: 'walkin_qr' },
          select: {
            id: true, status: true, checkInTime: true, checkOutTime: true,
            agreedHourlyRate: true, overdueAt: true, totalAmount: true,
            payments: {
              where: { status: { not: 'completed' } },
              select: { id: true, amount: true, status: true, paymentMethod: true, purpose: true },
              orderBy: { createdAt: 'desc' }, take: 1,
            },
          },
        },
        slot: {
          include: {
            owner: { select: { id: true, name: true, email: true } },
            zone: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(bookings);
  } catch (error) {
    logger.error('Get user bookings error:', error);
    next(error);
  }
};

/**
 * Get reviews for a specific listing
 */
exports.getListingReviews = async (req, res, next) => {
  try {
    const { id } = req.params;

    const reviews = await prisma.review.findMany({
      where: { slotId: parseInt(id) },
      include: {
        author: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(reviews);
  } catch (error) {
    logger.error('Get listing reviews error:', error);
    next(error);
  }
};

/**
 * Get a single booking by ID
 */
exports.getBookingById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const booking = await prisma.booking.findUnique({
      where: { id: parseInt(id) },
      include: {
        slot: {
          select: {
            id: true,
            address: true,
            lat: true,
            lon: true,
            price: true,
            slotType: true,
            status: true,
          },
        },
        user: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
        vehicle: true,
        payments: {
          where: { purpose: 'booking' },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    // Ensure user can only access their own bookings
    if (booking.userId !== userId) {
      return res.status(403).json({ error: 'Unauthorized access to this booking' });
    }

    res.json(booking);
  } catch (error) {
    logger.error('Get booking error:', error);
    next(error);
  }
};

/**
 * Cancel a booking
 */
exports.cancelBooking = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    // Find the booking
    const booking = await prisma.booking.findUnique({
      where: { id: parseInt(id) },
      include: {
        slot: true,
      },
    });

    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    // Ensure user can only cancel their own bookings
    if (booking.userId !== userId) {
      return res.status(403).json({ error: 'Unauthorized to cancel this booking' });
    }

    // Determine if this is a late cancellation (within 1 hour of start, for confirmed bookings)
    const now = new Date();
    const bookingStartTime = new Date(booking.startTime);
    const hardDeadline = new Date(bookingStartTime.getTime() - 30 * 60 * 1000);   // 30 min — hard block
    const penaltyDeadline = new Date(bookingStartTime.getTime() - 60 * 60 * 1000); // 1 hour — strike zone

    if (now >= hardDeadline) {
      return res.status(400).json({
        error: 'Cannot cancel booking within 30 minutes of start time or after it has started',
        code: 'CANCELLATION_DEADLINE_PASSED',
      });
    }

    const isLateCancellation = booking.status === 'confirmed' && now >= penaltyDeadline && now < hardDeadline;

    // Cannot cancel if already checked in
    if (booking.status === 'active') {
      return res.status(400).json({ 
        error: 'Cannot cancel an active booking. Please check out first.',
        code: 'BOOKING_ALREADY_ACTIVE'
      });
    }

    // Check if booking is already cancelled or completed
    if (booking.status === 'cancelled') {
      return res.status(400).json({ 
        error: 'Booking is already cancelled',
        code: 'ALREADY_CANCELLED'
      });
    }

    if (booking.status === 'completed') {
      return res.status(400).json({ 
        error: 'Cannot cancel a completed booking',
        code: 'BOOKING_COMPLETED'
      });
    }

    // Update booking status to cancelled
    const updatedBooking = await prisma.booking.update({
      where: { id: parseInt(id) },
      data: {
        status: 'cancelled',
        cancelledAt: new Date(),
      },
      include: {
        slot: {
          select: {
            id: true,
            address: true,
            status: true,
          },
        },
      },
    });

    // If slot was reserved for this booking, make it available again
    if (booking.slot.status === 'reserved') {
      await prisma.parkingSlot.update({
        where: { id: booking.slotId },
        data: { status: 'available' },
      });
    }

    const hostBody = isLateCancellation
      ? `A booking for ${booking.slot.address} was cancelled within 1 hour of start time.`
      : `A booking for ${booking.slot.address} has been cancelled.`;

    await prisma.notification.create({
      data: {
        userId: booking.slot.ownerId,
        title: 'Booking Cancelled',
        body: hostBody,
        type: 'booking_cancelled',
        data: JSON.stringify({ bookingId: booking.id, isLateCancellation }),
      },
    });

    let penaltyInfo = null;
    if (isLateCancellation) {
      penaltyInfo = await applyStrike(booking.userId, 'late_cancel', booking.id, booking.slot.address);
      logger.info(`Late cancellation strike applied to user ${booking.userId} — total strikes: ${penaltyInfo.totalStrikes}`);
    }

    res.json({
      message: 'Booking cancelled successfully',
      booking: updatedBooking,
      ...(isLateCancellation && {
        warning: 'This was a late cancellation (within 1 hour of start). A strike has been recorded on your account.',
        penaltyInfo: {
          totalStrikes: penaltyInfo.totalStrikes,
          suspendedUntil: penaltyInfo.suspendedUntil,
        },
      }),
    });
  } catch (error) {
    logger.error('Cancel booking error:', error);
    next(error);
  }
};

/**
 * Confirm booking without payment (for cash payments)
 * POST /marketplace/bookings/:id/confirm
 */
exports.confirmBooking = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    // Find the booking
    const booking = await prisma.booking.findUnique({
      where: { id: parseInt(id) },
      include: { slot: true },
    });

    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    // Ensure user can only confirm their own bookings
    if (booking.userId !== userId) {
      return res.status(403).json({ error: 'Unauthorized to confirm this booking' });
    }

    // Check booking status
    if (booking.status !== 'pending') {
      return res.status(400).json({ 
        error: `Cannot confirm booking with status '${booking.status}'. Only pending bookings can be confirmed.` 
      });
    }

    // Update booking status to confirmed
    const updatedBooking = await prisma.booking.update({
      where: { id: parseInt(id) },
      data: { status: 'confirmed' },
      include: {
        slot: {
          select: { id: true, address: true, status: true }
        }
      }
    });

    // Update slot status to reserved
    if (booking.slot.status === 'available') {
      await prisma.parkingSlot.update({
        where: { id: booking.slotId },
        data: { status: 'reserved' },
      });
    }

    // Notify host
    await prisma.notification.create({
      data: {
        userId: booking.slot.ownerId,
        title: 'Booking Confirmed - Cash Payment',
        body: `A booking at ${booking.slot.address} has been confirmed. Guest will pay in cash.`,
        type: 'booking_confirmed',
        data: JSON.stringify({ bookingId: booking.id, paymentMethod: 'cash' }),
      },
    });

    res.json({
      message: 'Booking confirmed successfully with cash payment',
      booking: updatedBooking,
    });
  } catch (error) {
    logger.error('Confirm booking error:', error);
    next(error);
  }
};

/**
 * Confirm an owned pending booking for local development without a payment.
 * POST /marketplace/bookings/:id/dev-confirm
 */
exports.devConfirmBooking = async (req, res, next) => {
  try {
    const bookingId = Number.parseInt(req.params.id, 10);
    const userId = req.user.id;

    const booking = await prisma.$transaction(async (tx) => {
      const current = await tx.booking.findUnique({
        where: { id: bookingId },
        include: { slot: true },
      });

      if (!current) {
        const error = new Error('BOOKING_NOT_FOUND');
        error.code = 'BOOKING_NOT_FOUND';
        throw error;
      }
      if (current.userId !== userId) {
        const error = new Error('BOOKING_FORBIDDEN');
        error.code = 'BOOKING_FORBIDDEN';
        throw error;
      }
      if (current.status !== 'pending') {
        const error = new Error('BOOKING_NOT_PENDING');
        error.code = 'BOOKING_NOT_PENDING';
        throw error;
      }

      const result = await tx.booking.updateMany({
        where: { id: bookingId, userId, status: 'pending' },
        data: { status: 'confirmed' },
      });
      if (result.count !== 1) {
        const error = new Error('BOOKING_NOT_PENDING');
        error.code = 'BOOKING_NOT_PENDING';
        throw error;
      }

      await tx.parkingSlot.update({
        where: { id: current.slotId },
        data: { status: 'reserved' },
      });

      return tx.booking.findUnique({
        where: { id: bookingId },
        include: { slot: { select: { id: true, address: true, status: true } } },
      });
    });

    res.json({ message: 'Development booking confirmed', booking });
  } catch (error) {
    if (error.code === 'BOOKING_NOT_FOUND') return res.status(404).json({ error: 'Booking not found' });
    if (error.code === 'BOOKING_FORBIDDEN') return res.status(403).json({ error: 'Unauthorized to confirm this booking' });
    if (error.code === 'BOOKING_NOT_PENDING') return res.status(400).json({ error: 'Only pending bookings can be confirmed' });
    next(error);
  }
};

/**
 * Get reviews for a specific listing
 */
exports.toggleListingAvailability = async (req, res, next) => {
  try {
    const listingId = parseInt(req.params.id);
    const userId = req.user.id;

    // Check if listing exists and belongs to user
    const listing = await prisma.parkingSlot.findUnique({
      where: { id: listingId },
    });

    if (!listing) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    if (listing.ownerId !== userId) {
      return res.status(403).json({ error: 'You do not own this listing' });
    }

    const hasRequestedState = Object.prototype.hasOwnProperty.call(req.body || {}, 'isActive');
    if (hasRequestedState && typeof req.body.isActive !== 'boolean') {
      return res.status(400).json({ error: 'isActive must be a boolean' });
    }

    const nextIsActive = hasRequestedState ? req.body.isActive : !listing.isActive;

    const updatedListing = await prisma.$transaction(async (tx) => {
      await lockBookingResources(tx, listingId);
      const current = await tx.parkingSlot.findUnique({ where: { id: listingId } });
      if (!current || current.ownerId !== userId) throw new Error('LISTING_NOT_OWNED');
      if (!nextIsActive && await pauseBlocker(tx, listingId)) throw new Error('PAUSE_BLOCKED');
      return tx.parkingSlot.update({ where: { id: listingId }, data: { isActive: nextIsActive } });
    });

    // Invalidate listings cache
    await cache.invalidateListingsCache();

    res.json({
      message: `Listing ${updatedListing.isActive ? 'activated' : 'paused'} successfully`,
      listing: {
        ...updatedListing,
        availability: updatedListing.isActive,
      },
    });
  } catch (error) {
    if (error.message === 'PAUSE_BLOCKED') return res.status(409).json({ error: 'A confirmed future booking or active rental prevents pausing this listing', code: 'PAUSE_BLOCKED' });
    if (error.message === 'LISTING_NOT_OWNED') return res.status(403).json({ error: 'You do not own this listing' });
    logger.error('Toggle listing availability error:', error);
    next(error);
  }
};

// Helper function to calculate distance between two coordinates (Haversine formula)
function calculateDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; // Earth's radius in km
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const dist = R * c;
  return dist;
}

function toRad(degrees) {
  return degrees * (Math.PI / 180);
}

exports.deleteListing = async (req, res, next) => {
  try {
    const listingId = parseInt(req.params.id);
    const userId = req.user.id;

    // Check if listing exists and belongs to user
    const listing = await prisma.parkingSlot.findUnique({
      where: { id: listingId },
    });

    if (!listing) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    if (listing.ownerId !== userId) {
      return res.status(403).json({ error: 'You do not own this listing' });
    }

    // Soft-delete by setting isActive to false, or hard delete
    // Hard delete: remove the listing
    await prisma.parkingSlot.delete({
      where: { id: listingId },
    });

    // Invalidate listings cache
    await cache.invalidateListingsCache();

    res.json({ message: 'Listing deleted successfully' });
  } catch (error) {
    logger.error('Delete listing error:', error);
    next(error);
  }
};

/**
 * Get upcoming bookings (for reservation reminders)
 */
exports.getUpcomingBookings = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const now = new Date();

    const bookings = await prisma.booking.findMany({
      where: {
        userId,
        startTime: { gte: now },
        status: { in: ['confirmed', 'pending'] },
      },
      include: {
        slot: {
          select: { id: true, address: true, lat: true, lon: true },
        },
      },
      orderBy: { startTime: 'asc' },
      take: 10,
    });

    // Trigger notifications for bookings starting in next 2 hours
    const upcomingSoon = bookings.filter(b => {
      const hoursUntil = (new Date(b.startTime) - now) / (1000 * 60 * 60);
      return hoursUntil > 0 && hoursUntil <= 2;
    });

    // Create reminder notifications if needed
    for (const booking of upcomingSoon) {
      // Check if we already sent a reminder in last hour
      const existingNotif = await prisma.notification.findFirst({
        where: {
          userId,
          type: 'upcoming_reminder',
          data: JSON.stringify({ bookingId: booking.id }),
          createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
        },
      });

      if (!existingNotif) {
        await prisma.notification.create({
          data: {
            userId,
            title: 'Upcoming Reservation ⏰',
            body: `Your parking reservation starts in less than 2 hours at ${booking.slot.address}.`,
            type: 'upcoming_reminder',
            data: JSON.stringify({ bookingId: booking.id }),
          },
        });
      }
    }

    res.json({ bookings });
  } catch (error) {
    logger.error('Get upcoming bookings error:', error);
    next(error);
  }
};

/**
 * Check if booking can be extended
 * GET /marketplace/bookings/:id/extension-availability
 */
exports.checkExtensionAvailability = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { hours } = req.query; // Requested extension hours
    const userId = req.user.id;

    // Get booking details
    const booking = await prisma.booking.findUnique({
      where: { id: parseInt(id) },
      include: { slot: true },
    });

    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    // Verify ownership
    if (booking.userId !== userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    const now = new Date();
    const eligibilityError = extensionError(booking, now);
    if (eligibilityError) return res.status(400).json({ error: eligibilityError, code: booking.rentalMode !== 'fixed' ? 'INVALID_RENTAL_MODE' : booking.status === 'completed' ? 'BOOKING_COMPLETED' : booking.status === 'cancelled' ? 'BOOKING_CANCELLED' : ['confirmed', 'active'].includes(booking.status) ? 'BOOKING_ENDED' : 'EXTENSION_INELIGIBLE' });
    const currentEndTime = new Date(booking.endTime);

    // Calculate new end time
    const requestedHours = hours === undefined ? 1 : Number(hours);
    if (!Number.isInteger(requestedHours) || requestedHours < 1 || requestedHours > 4) return res.status(400).json({ error: 'Extension hours must be between 1 and 4' });
    const newEndTime = new Date(currentEndTime.getTime() + (requestedHours * 60 * 60 * 1000));

    // Check for conflicting bookings
    const conflict = await bookingConflict(prisma, 'slotId', booking.slotId, currentEndTime, newEndTime, booking.id)
      || (booking.vehicleId && await bookingConflict(prisma, 'vehicleId', booking.vehicleId, currentEndTime, newEndTime, booking.id));
    const isAvailable = !conflict;

    // Calculate extension cost
    const extensionCost = booking.slot.price * requestedHours;
    const serviceFee = 10; // Lower service fee for extensions
    const tax = extensionCost * 0.05;
    const totalCost = extensionCost + serviceFee + tax;

    res.json({
      available: isAvailable,
      currentEndTime: currentEndTime.toISOString(),
      requestedEndTime: newEndTime.toISOString(),
      extensionHours: requestedHours,
      pricing: {
        extensionCost,
        serviceFee,
        tax,
        total: totalCost,
      },
      conflictingBooking: conflict ? {
        startTime: conflict.startTime,
      } : null,
    });
  } catch (error) {
    logger.error('Check extension availability error:', error);
    next(error);
  }
};

/**
 * Extend booking
 * POST /marketplace/bookings/:id/extend
 */
exports.extendBooking = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { hours, paymentIntentId } = req.body;
    const userId = req.user.id;

    // Validate input
    if (!hours || !paymentIntentId) {
      return res.status(400).json({ 
        error: 'Missing required fields: hours, paymentIntentId' 
      });
    }

    const extensionHours = Number(hours);
    if (!Number.isInteger(extensionHours) || extensionHours < 1 || extensionHours > 4) {
      return res.status(400).json({ 
        error: 'Extension hours must be between 1 and 4' 
      });
    }

    // Verify payment intent with PayMongo
    const verifyResult = await paymongoService.getPaymentIntent(paymentIntentId);
    if (!verifyResult.success) {
      return res.status(500).json({
        error: 'Failed to verify payment',
        details: verifyResult.error?.message || 'PayMongo verification failed'
      });
    }

    const paymentIntent = verifyResult.paymentIntent;
    const piStatus = paymentIntent.attributes.status;
    if (piStatus !== 'succeeded') {
      return res.status(400).json({
        error: 'Invalid payment status',
        details: `Payment intent must be succeeded or authorized, but is ${piStatus}`
      });
    }

    // Get booking with slot details
    const booking = await prisma.booking.findUnique({
      where: { id: parseInt(id) },
      include: { slot: true },
    });

    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    // Verify ownership
    if (booking.userId !== userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    const extensionPayment = await prisma.payment.findFirst({ where: {
      transactionId: paymentIntentId, bookingId: booking.id, userId,
      purpose: 'extension', extensionHours, status: 'completed'
    } });
    const providerAttrs = paymentIntent.attributes;
    if (!extensionPayment || Math.round(extensionPayment.amount * 100) !== Number(providerAttrs.amount) || String(providerAttrs.currency).toUpperCase() !== 'PHP') {
      return res.status(409).json({ error: 'A completed, matching extension payment is required' });
    }
    if (extensionPayment.extensionAppliedAt) return res.json({ message: 'Booking already extended', booking });
    if (extensionPayment.refundStatus) return res.status(409).json({ error: 'Extension failed; refund is being handled', refundStatus: extensionPayment.refundStatus });
    const providerPaymentId = paidPaymentId(paymentIntent);
    if (!providerPaymentId) {
      const refundStatus = await requestExtensionRefund(extensionPayment, paymentIntent);
      if (refundStatus === 'extension_applied') {
        return res.json({ message: 'Booking already extended', booking: await prisma.booking.findUnique({ where: { id: booking.id } }) });
      }
      return res.status(409).json({ error: 'Extension failed; the paid transaction needs operator refund follow-up', code: 'PAYMENT_ID_UNAVAILABLE', refundStatus });
    }

    // Update booking with extension in a transaction
    let result;
    try {
      result = await prisma.$transaction(async (tx) => {
      await lockBookingResources(tx, booking.slotId, booking.vehicleId);
      const freshPayment = await tx.payment.findUnique({ where: { id: extensionPayment.id } });
      if (freshPayment.extensionAppliedAt) return { alreadyApplied: true, booking: await tx.booking.findUnique({ where: { id: booking.id } }) };
      if (freshPayment.refundStatus) throw new Error('REFUND_STARTED');
      const fresh = await tx.booking.findUnique({ where: { id: booking.id }, include: { slot: true } });
      if (extensionError(fresh)) throw new Error('EXTENSION_INELIGIBLE');
      const currentEndTime = new Date(fresh.endTime);
      const newEndTime = new Date(currentEndTime.getTime() + extensionHours * 3600000);
      if (await bookingConflict(tx, 'slotId', fresh.slotId, currentEndTime, newEndTime, fresh.id)
        || (fresh.vehicleId && await bookingConflict(tx, 'vehicleId', fresh.vehicleId, currentEndTime, newEndTime, fresh.id))) throw new Error('SLOT_CONFLICT');
      const extensionCost = fresh.slot.price * extensionHours;
      const totalCost = Number((extensionCost + 10 + extensionCost * 0.05).toFixed(2));
      if (Math.round(totalCost * 100) !== Number(providerAttrs.amount)) throw new Error('PAYMENT_AMOUNT_CHANGED');
      const claimedPayment = await tx.payment.updateMany({
        where: { id: extensionPayment.id, extensionAppliedAt: null, refundStatus: null },
        data: { extensionAppliedAt: new Date(), providerPaymentId },
      });
      if (!claimedPayment.count) throw new Error('REFUND_STARTED');

      // Update booking with extension
      const updatedBooking = await tx.booking.update({
        where: { id: parseInt(id) },
        data: {
          originalEndTime: fresh.originalEndTime || fresh.endTime,
          endTime: newEndTime,
          extensionCount: { increment: 1 },
          totalExtensionHrs: { increment: extensionHours },
          lastExtendedAt: new Date(),
          price: { increment: totalCost }, // Add extension cost to total price
        },
      });

      // Extension payment is created and verified before this transaction.

      // Create notification
      await tx.notification.create({
        data: {
          userId: booking.slot.ownerId,
          title: 'Booking Extended',
          body: `A booking at ${booking.slot.address} has been extended by ${extensionHours} hour(s).`,
          type: 'booking_extended',
          data: JSON.stringify({ 
            bookingId: booking.id,
            extensionHours,
            newEndTime,
          }),
        },
      });

      return { booking: updatedBooking, newEndTime, totalCost };
    });
    } catch (error) {
      if (error.message === 'REFUND_STARTED') {
        return res.status(409).json({ error: 'Extension failed; refund is being handled' });
      }
      if (['SLOT_CONFLICT', 'EXTENSION_INELIGIBLE', 'PAYMENT_AMOUNT_CHANGED'].includes(error.message)) {
        const refundStatus = await requestExtensionRefund(extensionPayment, paymentIntent);
        if (refundStatus === 'extension_applied') {
          return res.json({ message: 'Booking already extended', booking: await prisma.booking.findUnique({ where: { id: booking.id } }) });
        }
        const reason = error.message === 'SLOT_CONFLICT'
          ? 'Slot is no longer available for the requested extension time'
          : 'Extension could not be applied';
        const refundMessage = refundStatus === 'manual_review'
          ? 'refund requires operator follow-up'
          : 'a full refund has been requested';
        return res.status(409).json({ error: `${reason}; ${refundMessage}`, code: error.message, refundStatus });
      }
      throw error;
    }
    if (result.alreadyApplied) return res.json({ message: 'Booking already extended', booking: result.booking });

    res.json({
      message: 'Booking extended successfully',
      booking: result.booking,
      extension: {
        hours: extensionHours,
        cost: result.totalCost,
        newEndTime: result.newEndTime.toISOString(),
      },
    });
  } catch (error) {
    logger.error('Extend booking error:', error);
    if (error.message === 'SLOT_CONFLICT') {
      return res.status(409).json({ 
        error: 'Slot is no longer available for the requested extension time',
        code: 'SLOT_CONFLICT'
      });
    }
    next(error);
  }
};

/**
 * Read-only local facility and eligible community guidance discovery.
 * Google previews are available only through the explicit POST action below.
 */
exports.getDiscoveryCandidates = async (req, res, next) => {
  try {
    const regional = require('../services/regionalParkingService');
    const area = require('../services/parkingCandidateScanService').getDiscoveryArea(req.query);
    const directory = await regional.discoverRegional(prisma, area);
    const bounds = area.bounds || { south: area.lat - area.radiusMeters / 111000, north: area.lat + area.radiusMeters / 111000,
      west: area.lon - area.radiusMeters / (111000 * Math.cos(area.lat * Math.PI / 180)), east: area.lon + area.radiusMeters / (111000 * Math.cos(area.lat * Math.PI / 180)) };
    const candidates = await prisma.parkingCandidate.findMany({ where: { candidateStatus: { in: ['geofence_verified', 'commercial_verified'] },
      linkedZone: { isActive: true, centerLat: { gte: bounds.south, lte: bounds.north },
        ...(bounds.west <= bounds.east ? { centerLon: { gte: bounds.west, lte: bounds.east } }
          : { OR: [{ centerLon: { gte: bounds.west } }, { centerLon: { lte: bounds.east } }] }) } },
      include: { linkedZone: true }, take: 26, orderBy: { id: 'asc' } });
    const end = new Date(); end.setUTCMinutes(0, 0, 0);
    const inBounds = candidates.filter(candidate => candidate.linkedZone && isInsideViewport(bounds, candidate.linkedZone.centerLat, candidate.linkedZone.centerLon));
    const communityTruncated = inBounds.length > 25;
    const metrics = inBounds.length ? await prisma.crowdParkingMetric.findMany({ where: {
      zoneId: { in: inBounds.slice(0, 25).map(c => c.linkedZoneId) }, windowEnd: end, sampleCount: { gte: 3 } } }) : [];
    const pins = inBounds.slice(0, 25).flatMap(candidate => {
      const zone = candidate.linkedZone;
      if (!zone || !isInsideViewport(bounds, zone.centerLat, zone.centerLon)) return [];
      const metric = metrics.find(m => m.zoneId === zone.id);
      return [{ id: 'zone-' + zone.id, source: 'crowd_guidance', category: 'commercial_guidance', canBook: false,
        canShowAnalytics: true, isPreview: false, zoneId: zone.id, latitude: zone.centerLat, longitude: zone.centerLon,
        title: zone.name, address: zone.address, attribution: 'ParkPal community',
        crowdGuidance: metric ? { circlingTimeSeconds: metric.avgCirclingTimeSeconds,
          sampleCount: metric.sampleCount, windowStart: metric.windowStart, windowEnd: metric.windowEnd } : null }];
    });
    res.json({ data: [...pins, ...directory], discovery: { provider: 'local', truncated: directory.truncated || communityTruncated } });
  } catch (error) { next(error); }
};

exports.getGoogleDiscovery = async (req, res, next) => {
  try {
    const identity = req.user?.id ? 'account:' + req.user.id : 'ip:' + req.ip;
    const result = await getDriverDiscoveryCandidates(req.body, identity);
    res.set('Cache-Control', 'no-store');
    res.json({ data: result.candidates, discovery: result.metadata });
  } catch (error) { next(error); }
};
