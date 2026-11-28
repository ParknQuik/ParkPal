const marketplaceController = require('../controllers/marketplaceController');
const { searchPlaces } = require('../services/placeSearch');
const googleDestinationSearch = require('../services/googleDestinationSearch');
const { authenticate, optionalAuthenticate } = require('../services/auth');
const { isSeedInviteOnly } = require('../services/seedAccess');
const { paginate, validateSort } = require('../middleware/pagination');
const { validateBody, validateQuery, validateParams } = require('../middleware/validation');
const {
  createListingSchema,
  updateListingSchema,
  createBookingSchema,
  reviewSchema,
  searchListingsSchema,
  searchPlacesSchema,
  autocompleteDestinationSchema,
  resolveDestinationSchema,
  qrCheckinSchema,
  qrWalkInPreviewSchema,
  qrWalkInStartSchema,
  qrCheckoutSchema,
  idParamSchema,
  hostEarningsQuerySchema,
  discoveryCandidatesSchema
} = require('../validators/marketplace');
const { asyncHandler } = require('../middleware/errorHandler');

module.exports = (app) => {
  app.get('/marketplace/places/search', authenticate, validateQuery(searchPlacesSchema),
    asyncHandler(async (req, res) => {
      const places = await searchPlaces(req.query.q, req.user.id);
      res.json({ data: { places } });
    }));

  app.post('/marketplace/places/autocomplete', authenticate, validateBody(autocompleteDestinationSchema),
    asyncHandler(async (req, res) => {
      const suggestions = await googleDestinationSearch.autocomplete(req.body, req.user.id);
      res.set('Cache-Control', 'no-store').json({ data: { suggestions } });
    }));

  app.post('/marketplace/places/resolve', authenticate, validateBody(resolveDestinationSchema),
    asyncHandler(async (req, res) => {
      const place = await googleDestinationSearch.resolve(req.body, req.user.id);
      res.set('Cache-Control', 'no-store').json({ data: { place } });
    }));

  app.post('/marketplace/discovery/google', isSeedInviteOnly() ? authenticate : optionalAuthenticate,
    validateBody(discoveryCandidatesSchema.fork(['south', 'west', 'north', 'east'], schema => schema.required())),
    asyncHandler(marketplaceController.getGoogleDiscovery));
  const regional = require('../services/regionalParkingService');
  const db = require('../config/prisma');
  app.get('/marketplace/directory/:region', asyncHandler(async (req, res) => {
    regional.regionFor(req.params.region);
    const facilities = await db.regionalParkingFacility.findMany({ where: { regionCode: req.params.region, isActive: true }, include: { partner: true }, take: 1000, orderBy: { id: 'asc' } });
    res.json({ data: facilities.map(facility => regional.presentFacility(facility)) });
  }));
  app.put('/marketplace/directory/:id/availability', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid facility id' });
    try {
      res.json(await regional.updatePartner(db, req.get('authorization')?.replace(/^Bearer /, ''), id, req.body));
    } catch (error) {
      res.status(error.message === 'Invalid partner credentials' ? 401 : 400).json({ error: error.message });
    }
  }));

  /**
   * @swagger
   * /api/marketplace/listings:
   *   post:
   *     summary: Create a new marketplace listing with QR code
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
   *                 example: 14.5995
   *               lon:
   *                 type: number
   *                 example: 120.9842
   *               price:
   *                 type: number
   *                 example: 50
   *               address:
   *                 type: string
   *                 example: Manila City Hall, Manila
   *               slotType:
   *                 type: string
   *                 enum: [roadside_qr, commercial_manual, commercial_iot]
   *                 example: roadside_qr
   *               description:
   *                 type: string
   *                 example: Safe covered parking near the mall
   *               amenities:
   *                 type: array
   *                 items:
   *                   type: string
   *                 example: ["covered", "security", "cctv"]
   *               photos:
   *                 type: array
   *                 items:
   *                   type: string
   *                 example: ["https://example.com/photo1.jpg"]
   *               zoneId:
   *                 type: integer
   *                 example: 1
   *     responses:
   *       201:
   *         description: Listing created with QR code
   *       400:
   *         description: Invalid input
   */
  app.post(
    '/marketplace/listings',
    authenticate,
    validateBody(createListingSchema),
asyncHandler(marketplaceController.createListing));

  /**
   * Get signed URL for uploading a listing photo
   */
  app.get(
    '/marketplace/listings/:id/photos/upload-url',
    authenticate,
    asyncHandler(marketplaceController.getListingPhotoUploadUrl));

  /**
   * Confirm listing photo upload
   */
  app.post(
    '/marketplace/listings/:id/photos/confirm',
    authenticate,
    asyncHandler(marketplaceController.confirmListingPhotoUpload));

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
   *         description: User's latitude
   *         example: 14.5995
   *       - in: query
   *         name: lon
   *         schema:
   *           type: number
   *         description: User's longitude
   *         example: 120.9842
   *       - in: query
   *         name: radius
   *         schema:
   *           type: number
   *         description: Search radius in kilometers
   *         example: 5
   *       - in: query
   *         name: minPrice
   *         schema:
   *           type: number
   *         example: 20
   *       - in: query
   *         name: maxPrice
   *         schema:
   *           type: number
   *         example: 100
   *       - in: query
   *         name: amenities
   *         schema:
   *           type: string
   *         description: Comma-separated amenities
   *         example: "covered,security"
   *       - in: query
   *         name: slotType
   *         schema:
   *           type: string
   *         example: roadside_qr
   *       - in: query
   *         name: status
   *         schema:
   *           type: string
   *           enum: [available, occupied, reserved]
   *         example: available
   *     responses:
   *       200:
   *         description: List of matching parking slots
   */
app.get(
  '/marketplace/search',
  optionalAuthenticate,
  validateQuery(searchListingsSchema),
  paginate({ defaultLimit: 20, maxLimit: 100 }),
  validateSort(['price', 'createdAt', 'averageRating'], 'createdAt', 'desc'),
  asyncHandler(marketplaceController.searchListings));

  /**
   * @swagger
   * /api/marketplace/bookings:
   *   post:
   *     summary: Create a new booking for a parking slot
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
   *                 example: 1
   *               startTime:
   *                 type: string
   *                 format: date-time
   *                 example: 2025-10-05T10:00:00Z
   *               endTime:
   *                 type: string
   *                 format: date-time
   *                 example: 2025-10-05T14:00:00Z
   *     responses:
   *       201:
   *         description: Booking created successfully
   *       400:
   *         description: Slot not available
   *       404:
   *         description: Slot not found
   */
  app.post(
    '/marketplace/bookings',
    authenticate,
    validateBody(createBookingSchema),
    asyncHandler(marketplaceController.createBooking));

  /**
   * @swagger
   * /api/marketplace/bookings/{id}:
   *   get:
   *     summary: Get a single booking by ID
   *     tags: [Marketplace]
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *         description: Booking ID
   *     responses:
   *       200:
   *         description: Booking details
   *       403:
   *         description: Unauthorized access
   *       404:
   *         description: Booking not found
   */
  app.get(
    '/marketplace/bookings/:id',
    authenticate,
    validateParams(idParamSchema),
    asyncHandler(marketplaceController.getBookingById));

  /**
   * @swagger
   * /api/marketplace/bookings/{id}/cancel:
   *   patch:
   *     summary: Cancel a booking
   *     tags: [Marketplace]
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *         description: Booking ID
   *     responses:
   *       200:
   *         description: Booking cancelled successfully
   *       400:
   *         description: Booking already cancelled or completed
   *       403:
   *         description: Unauthorized
   *       404:
   *         description: Booking not found
   */
  app.patch(
    '/marketplace/bookings/:id/cancel',
    authenticate,
    validateParams(idParamSchema),
    asyncHandler(marketplaceController.cancelBooking));

  // Confirm booking without payment (cash payments)
  app.post(
    '/marketplace/bookings/:id/confirm',
    authenticate,
    validateParams(idParamSchema),
    asyncHandler(marketplaceController.confirmBooking));

  if (process.env.NODE_ENV === 'development') {
    app.post(
      '/marketplace/bookings/:id/dev-confirm',
      authenticate,
      validateParams(idParamSchema),
      asyncHandler(marketplaceController.devConfirmBooking));
  }

  /**
   * @swagger
   * /api/marketplace/bookings/{id}/extension-availability:
   *   get:
   *     summary: Check if booking can be extended
   *     tags: [Marketplace]
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *         description: Booking ID
   *       - in: query
   *         name: hours
   *         schema:
   *           type: integer
   *           minimum: 1
   *           maximum: 4
   *         description: Number of hours to extend (1-4)
   *         example: 1
   *     responses:
   *       200:
   *         description: Extension availability check result
   *       400:
   *         description: Invalid booking state for extension
   *       403:
   *         description: Unauthorized
   *       404:
   *         description: Booking not found
   */
  app.get(
    '/marketplace/bookings/:id/extension-availability',
    authenticate,
    validateParams(idParamSchema),
    asyncHandler(marketplaceController.checkExtensionAvailability));

  /**
   * @swagger
   * /api/marketplace/bookings/{id}/extend:
   *   post:
   *     summary: Extend an active booking
   *     tags: [Marketplace]
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *         description: Booking ID
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - hours
   *               - paymentIntentId
   *             properties:
   *               hours:
   *                 type: integer
   *                 minimum: 1
   *                 maximum: 4
   *                 example: 1
   *               paymentIntentId:
   *                 type: string
   *                 example: "pi_3AbCdEfGhIjKlMnO"
   *     responses:
   *       200:
   *         description: Booking extended successfully
   *       400:
   *         description: Invalid input or booking state
   *       403:
   *         description: Unauthorized
   *       404:
   *         description: Booking not found
   *       409:
   *         description: Slot conflict - no longer available for extension
   */
  app.post(
    '/marketplace/bookings/:id/extend',
    authenticate,
    validateParams(idParamSchema),
    asyncHandler(marketplaceController.extendBooking));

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
   *                 example: "PARKPAL:1:1696512000000:a1b2c3d4"
   *               bookingId:
   *                 type: integer
   *                 description: Optional for pre-booked slots
   *                 example: 5
   *               userLat:
   *                 type: number
   *                 description: Current latitude; check-in requires being within 100 meters of the slot
   *               userLon:
   *                 type: number
   *                 description: Current longitude; check-in requires being within 100 meters of the slot
   *     responses:
   *       200:
   *         description: Check-in successful
   *       400:
   *         description: Invalid QR code, missing location, booking status, or check-in timing. Fixed bookings allow check-in from 15 minutes before start until before end.
   *       403:
   *         description: Invalid booking
   *       404:
   *         description: Slot not found
   */
  app.post(
    '/marketplace/qr/checkin',
    authenticate,
    validateBody(qrCheckinSchema),
    asyncHandler(marketplaceController.qrCheckIn));

  app.post('/marketplace/qr/walk-in/preview', authenticate, validateBody(qrWalkInPreviewSchema),
    asyncHandler(marketplaceController.previewWalkInRental));
  app.post('/marketplace/qr/walk-in/start', authenticate, validateBody(qrWalkInStartSchema),
    asyncHandler(marketplaceController.startWalkInRental));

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
   *                 description: Booking ID used to find the active session. Provide this or sessionId.
   *               sessionId:
   *                 type: integer
   *                 example: 1
   *                 description: Existing session ID caller. Provide this or bookingId.
   *               qrData:
   *                 type: string
   *                 description: Signed parking-space QR data. Required for both ID paths.
   *     responses:
   *       200:
   *         description: Check-out successful with payment details
   *       400:
   *         description: Invalid QR or session not active
   *       403:
   *         description: Unauthorized
   *       404:
   *         description: Booking or active session not found
   */
  app.post(
    '/marketplace/qr/checkout',
    authenticate,
    validateBody(qrCheckoutSchema),
    asyncHandler(marketplaceController.qrCheckOut));

  app.post('/marketplace/host/sessions/:id/confirm-clear', authenticate, validateParams(idParamSchema),
    asyncHandler(marketplaceController.confirmOverdueWalkInClear));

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
   *                 example: 1
   *               bookingId:
   *                 type: integer
   *                 example: 5
   *               rating:
   *                 type: integer
   *                 minimum: 1
   *                 maximum: 5
   *                 example: 5
   *               comment:
   *                 type: string
   *                 example: "Great parking spot, very convenient!"
   *     responses:
   *       201:
   *         description: Review created successfully
   *       400:
   *         description: Invalid rating or review already exists
   *       403:
   *         description: Invalid booking
   *       404:
   *         description: Slot not found
   */
  app.post(
    '/marketplace/reviews',
    authenticate,
    validateBody(reviewSchema),
    asyncHandler(marketplaceController.createReview));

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
   *         example: "2025-01-01"
   *       - in: query
   *         name: endDate
   *         schema:
   *           type: string
   *           format: date
   *         example: "2025-12-31"
   *     responses:
   *       200:
   *         description: Host earnings data with summary and detailed bookings
   */
  app.get(
    '/marketplace/host/earnings',
    authenticate,
    validateQuery(hostEarningsQuerySchema),
    asyncHandler(marketplaceController.getHostEarnings));

  /**
   * @swagger
   * /api/marketplace/listings/:id:
   *   get:
   *     summary: Get a single listing by ID
   *     tags: [Marketplace]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *         example: 1
   *     responses:
   *       200:
   *         description: Listing details with owner and reviews
   *       404:
   *         description: Listing not found
   */
  app.get(
    '/marketplace/listings/:id',
    validateParams(idParamSchema),
    asyncHandler(marketplaceController.getListingById));

  /**
   * @swagger
   * /api/marketplace/host/listings:
   *   get:
   *     summary: Get host's own listings
   *     tags: [Marketplace]
   *     security:
   *       - bearerAuth: []
   *     responses:
   *       200:
   *         description: List of host's parking listings
   */
  app.get(
    '/marketplace/host/listings',
    authenticate,
    asyncHandler(marketplaceController.getHostListings));

  /**
   * @swagger
   * /api/marketplace/bookings:
   *   get:
   *     summary: Get user's marketplace bookings
   *     tags: [Marketplace]
   *     security:
   *       - bearerAuth: []
   *     responses:
   *       200:
   *         description: List of user's bookings
   */
  app.get(
    '/marketplace/bookings',
    authenticate,
    asyncHandler(marketplaceController.getUserBookings));

  /**
   * @swagger
   * /api/marketplace/bookings/upcoming:
   *   get:
   *     summary: Get upcoming bookings (for notifications)
   *     tags: [Marketplace]
   *     security:
   *       - bearerAuth: []
   *     responses:
   *       200:
   *         description: List of upcoming bookings
   */
  app.get(
    '/marketplace/bookings/upcoming',
    authenticate,
    asyncHandler(marketplaceController.getUpcomingBookings));

  /**
   * @swagger
   * /api/marketplace/listings/:id/reviews:
   *   get:
   *     summary: Get reviews for a specific listing
   *     tags: [Marketplace]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *         example: 1
   *     responses:
   *       200:
   *         description: List of reviews for the listing
   */
  app.get(
    '/marketplace/listings/:id/reviews',
    validateParams(idParamSchema),
    asyncHandler(marketplaceController.getListingReviews));

  /**
   * @swagger
   * /api/marketplace/discovery/candidates:
   *   get:
   *     summary: Get public parking candidate discovery pins
   *     tags: [Marketplace]
   *     parameters:
   *       - in: query
   *         name: lat
   *         required: false
   *         schema:
   *           type: number
   *           minimum: -90
   *           maximum: 90
   *         description: Centre latitude (required with lon when bounds are omitted)
   *         example: 14.5995
   *       - in: query
   *         name: lon
   *         required: false
   *         schema:
   *           type: number
   *           minimum: -180
   *           maximum: 180
   *         description: Centre longitude (required with lat when bounds are omitted)
   *         example: 120.9842
   *       - in: query
   *         name: radius
   *         required: false
   *         schema:
   *           type: number
   *           minimum: 0.1
   *           maximum: 50
   *         description: Search radius in kilometres
   *         example: 5
   *       - in: query
   *         name: south
   *         schema: { type: number, minimum: -90, maximum: 90 }
   *         description: Viewport south latitude; requires west, north and east
   *       - in: query
   *         name: west
   *         schema: { type: number, minimum: -180, maximum: 180 }
   *         description: Viewport west longitude; west greater than east crosses the antimeridian
   *       - in: query
   *         name: north
   *         schema: { type: number, minimum: -90, maximum: 90 }
   *         description: Viewport north latitude, greater than south
   *       - in: query
   *         name: east
   *         schema: { type: number, minimum: -180, maximum: 180 }
   *         description: Viewport east longitude
   *     responses:
   *       200:
   *         description: Non-bookable facilities in data, with additive discovery coverage metadata
   *       400:
   *         description: Missing or invalid query parameters
   */
  app.get(
    '/marketplace/discovery/candidates',
    validateQuery(discoveryCandidatesSchema),
    asyncHandler(marketplaceController.getDiscoveryCandidates));


  /**
   * @swagger
   * /api/v1/marketplace/listings/{id}:
   *   put:
   *     summary: Update a listing
   *     tags: [Marketplace]
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               title:
   *                 type: string
   *               description:
   *                 type: string
   *               address:
   *                 type: string
   *               lat:
   *                 type: number
   *               lon:
   *                 type: number
   *               price:
   *                 type: number
   *               slotType:
   *                 type: string
   *               amenities:
   *                 type: array
   *               photos:
   *                 type: array
   *     responses:
   *       200:
   *         description: Listing updated successfully
   *       404:
   *         description: Listing not found
   */
  app.put(
    '/marketplace/listings/:id',
    authenticate,
    validateParams(idParamSchema),
    validateBody(updateListingSchema),
    asyncHandler(marketplaceController.updateListing));

  /**
   * @swagger
   * /api/marketplace/listings/:id/toggle:
   *   patch:
   *     summary: Toggle listing availability (activate/pause)
   *     tags: [Marketplace]
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *         description: Listing ID
   *     responses:
   *       200:
   *         description: Listing availability toggled successfully
   *       403:
   *         description: Unauthorized (not the owner)
   *       404:
   *         description: Listing not found
   */
  app.patch(
    '/marketplace/listings/:id/toggle',
    authenticate,
    validateParams(idParamSchema),
    asyncHandler(marketplaceController.toggleListingAvailability));
  // Delete a listing
  app.delete(
    '/marketplace/listings/:id',
    authenticate,
    validateParams(idParamSchema),
    asyncHandler(marketplaceController.deleteListing));

};
