const Joi = require('joi');

exports.createListingSchema = Joi.object({
  title: Joi.string()
    .min(3)
    .max(200)
    .required()
    .messages({
      'string.min': 'Title must be at least 3 characters',
      'string.max': 'Title must be less than 200 characters',
      'any.required': 'Title is required'
    }),

  address: Joi.string()
    .min(10)
    .max(500)
    .required()
    .messages({
      'string.min': 'Address must be at least 10 characters',
      'string.max': 'Address must be less than 500 characters',
      'any.required': 'Address is required'
    }),

  lat: Joi.number()
    .min(-90)
    .max(90)
    .required()
    .messages({
      'number.min': 'Latitude must be between -90 and 90',
      'number.max': 'Latitude must be between -90 and 90',
      'any.required': 'Latitude is required'
    }),

  lon: Joi.number()
    .min(-180)
    .max(180)
    .required()
    .messages({
      'number.min': 'Longitude must be between -180 and 180',
      'number.max': 'Longitude must be between -180 and 180',
      'any.required': 'Longitude is required'
    }),

  price: Joi.number()
    .min(0)
    .max(10000)
    .required()
    .messages({
      'number.min': 'Price must be at least 0',
      'number.max': 'Price must be less than 10,000',
      'any.required': 'Price is required'
    }),

  description: Joi.string()
    .max(2000)
    .optional()
    .allow(null, '')
    .messages({
      'string.max': 'Description must be less than 2000 characters'
    }),

  amenities: Joi.array()
    .items(Joi.string().max(100))
    .max(20)
    .optional()
    .messages({
      'array.max': 'Maximum 20 amenities allowed'
    }),

  photos: Joi.array()
    .items(Joi.string().uri())
    .max(10)
    .optional()
    .messages({
      'array.max': 'Maximum 10 photos allowed',
      'string.uri': 'Photo must be a valid URL'
    }),

  availableFrom: Joi.date()
    .iso()
    .optional(),

  availableTo: Joi.date()
    .iso()
    .greater(Joi.ref('availableFrom'))
    .optional()
    .messages({
      'date.greater': 'Available to date must be after available from date'
    }),

  vehicleType: Joi.string()
    .valid('car', 'motorcycle', 'suv', 'van', 'truck')
    .optional(),

  accessType: Joi.string()
    .valid('24/7', 'scheduled', 'on-demand')
    .optional(),

  maxHeight: Joi.number()
    .min(0)
    .max(10)
    .optional()
    .messages({
      'number.min': 'Max height must be positive',
      'number.max': 'Max height must be less than 10 meters'
    }),

  zoneId: Joi.number()
    .integer()
    .positive()
    .optional(),

  slotType: Joi.string()
    .valid('roadside_qr', 'commercial_manual', 'commercial_iot')
    .optional()
});

exports.updateListingSchema = Joi.object({
  title: Joi.string().min(3).max(200).optional(),
  address: Joi.string().min(10).max(500).optional(),
  lat: Joi.number().min(-90).max(90).optional(),
  lon: Joi.number().min(-180).max(180).optional(),
  price: Joi.number().min(0).max(10000).optional(),
  slotType: Joi.string().valid('roadside_qr', 'commercial_manual', 'commercial_iot').optional(),
  description: Joi.string().max(2000).optional().allow(null, ''),
  amenities: Joi.array().items(Joi.string().max(100)).max(20).optional(),
  photos: Joi.array().items(Joi.string().uri()).max(10).optional(),
  availableFrom: Joi.date().iso().optional(),
  availableTo: Joi.date().iso().optional(),
  vehicleType: Joi.string().valid('car', 'motorcycle', 'suv', 'van', 'truck').optional(),
  accessType: Joi.string().valid('24/7', 'scheduled', 'on-demand').optional(),
  maxHeight: Joi.number().min(0).max(10).optional(),
  status: Joi.string().valid('available', 'unavailable', 'pending').optional()
}).min(1).messages({
  'object.min': 'At least one field must be provided'
});

exports.createBookingSchema = Joi.object({
  slotId: Joi.number()
    .integer()
    .positive()
    .required()
    .messages({
      'number.base': 'Slot ID must be a number',
      'number.positive': 'Slot ID must be positive',
      'any.required': 'Slot ID is required'
    }),

  startTime: Joi.date()
    .iso()
    .min('now')
    .required()
    .messages({
      'date.min': 'Start time must be in the future',
      'any.required': 'Start time is required'
    }),

  endTime: Joi.date()
    .iso()
    .optional()
    .messages({
      'date.base': 'End time must be a valid date'
    }),

  rentalMode: Joi.string()
    .valid('fixed', 'open')
    .default('fixed'),

  maxDuration: Joi.number()
    .integer()
    .positive()
    .max(12)
    .optional()
    .messages({
      'number.positive': 'Max duration must be a positive number',
      'number.max': 'Open-time bookings are limited to 12 hours'
    }),

  vehicleType: Joi.string()
    .valid('car', 'motorcycle', 'suv', 'van', 'truck')
    .optional(),

  licensePlate: Joi.string()
    .pattern(/^[A-Z0-9\-]+$/)
    .max(15)
    .optional()
    .messages({
      'string.pattern.base': 'Invalid license plate format (use uppercase letters, numbers, and hyphens only)',
      'string.max': 'License plate must be less than 15 characters'
    }),
  vehicleId: Joi.number().integer().positive().required()
});

exports.reviewSchema = Joi.object({
  rating: Joi.number()
    .integer()
    .min(1)
    .max(5)
    .required()
    .messages({
      'number.min': 'Rating must be between 1 and 5',
      'number.max': 'Rating must be between 1 and 5',
      'any.required': 'Rating is required'
    }),

  comment: Joi.string()
    .max(1000)
    .optional()
    .allow(null, '')
    .messages({
      'string.max': 'Comment must be less than 1000 characters'
    }),

  slotId: Joi.number()
    .integer()
    .positive()
    .required()
    .messages({
      'any.required': 'Slot ID is required'
    }),

  bookingId: Joi.number()
    .integer()
    .positive()
    .optional()
});

exports.searchPlacesSchema = Joi.object({
  q: Joi.string().trim().min(2).max(120).required(),
});

const destinationSessionToken = Joi.string().max(36).pattern(/^[a-zA-Z0-9_-]+$/).required();

exports.autocompleteDestinationSchema = Joi.object({
  q: Joi.string().trim().min(3).max(120).required(),
  sessionToken: destinationSessionToken,
}).required();

exports.resolveDestinationSchema = Joi.object({
  placeId: Joi.string().trim().pattern(/^[a-zA-Z0-9_-]+$/).required(),
  sessionToken: destinationSessionToken,
}).required();

exports.searchListingsSchema = Joi.object({
  refresh: Joi.boolean().optional(),
  q: Joi.string().optional(),  // Add search query
  lat: Joi.number().min(-90).max(90).optional(),
  lon: Joi.number().min(-180).max(180).optional(),
  south: Joi.number().min(-90).max(90).optional(),
  west: Joi.number().min(-180).max(180).optional(),
  north: Joi.number().min(-90).max(90).optional(),
  east: Joi.number().min(-180).max(180).optional(),
  radius: Joi.number().min(0).max(50).default(5).optional(),
  minPrice: Joi.number().min(0).optional(),
  maxPrice: Joi.number().max(10000).optional(),
  vehicleType: Joi.string().valid('car', 'motorcycle', 'suv', 'van', 'truck').optional(),
  amenities: Joi.alternatives().try(
    Joi.array().items(Joi.string()),
    Joi.string() // Allow comma-separated string from query params
  ).optional(),
  availableFrom: Joi.date().iso().optional(),
  availableTo: Joi.date().iso().optional(),
  slotType: Joi.string().optional(),
  status: Joi.string().valid('available', 'occupied', 'reserved').optional(),
  page: Joi.number().integer().min(1).default(1).optional(),
  limit: Joi.number().integer().min(1).max(100).default(20).optional()
}).custom((query, helpers) => {
  const bounds = ['south', 'west', 'north', 'east'];
  const supplied = bounds.filter((key) => query[key] !== undefined);
  if (supplied.length > 0 && supplied.length !== bounds.length) {
    return helpers.error('any.invalid', { message: 'All four viewport bounds are required' });
  }
  if (supplied.length === bounds.length && (query.south >= query.north || query.west >= query.east)) {
    return helpers.error('any.invalid', { message: 'Viewport bounds must be ordered south < north and west < east' });
  }
  return query;
}, 'viewport bounds validation');

// QR Code validation schemas
exports.qrCheckinSchema = Joi.object({
  qrData: Joi.string()
    .pattern(/^PARKPAL:[0-9]+:[0-9]+:[a-zA-Z0-9]+$/)
    .required()
    .messages({
      'string.pattern.base': 'Invalid QR code format',
      'any.required': 'QR code data is required'
    }),
  bookingId: Joi.number()
    .integer()
    .positive()
    .optional(),
  userLat: Joi.number()
    .min(-90)
    .max(90)
    .required()
    .messages({
      'any.required': 'User latitude is required'
    }),
  userLon: Joi.number()
    .min(-180)
    .max(180)
    .required()
    .messages({
      'any.required': 'User longitude is required'
    })
});

const walkInLocationFields = {
  qrData: Joi.string().pattern(/^PARKPAL:[0-9]+:[0-9]+:[a-zA-Z0-9]+$/).required(),
  userLat: Joi.number().min(-90).max(90).required(),
  userLon: Joi.number().min(-180).max(180).required(),
};
exports.qrWalkInPreviewSchema = Joi.object(walkInLocationFields);
exports.qrWalkInStartSchema = Joi.object({
  ...walkInLocationFields,
  vehicleId: Joi.number().integer().positive().required(),
  expectedHourlyRate: Joi.number().min(0).required(),
});

exports.qrCheckoutSchema = Joi.object({
  sessionId: Joi.number()
    .integer()
    .positive()
    .optional()
    .messages({
      'number.base': 'Session ID must be a number',
      'number.positive': 'Session ID must be positive'
    }),
  bookingId: Joi.number().integer().positive().optional(),
  paymentMethod: Joi.string().valid('cash', 'digital').optional(),
  qrData: Joi.string().pattern(/^PARKPAL:[0-9]+:[0-9]+:[a-zA-Z0-9]+$/).required()
    .messages({ 'string.pattern.base': 'Invalid QR code format', 'any.required': 'QR code data is required' })
}).xor('sessionId', 'bookingId');

// ID parameter validation
exports.idParamSchema = Joi.object({
  id: Joi.number()
    .integer()
    .positive()
    .required()
    .messages({
      'number.base': 'ID must be a number',
      'number.positive': 'ID must be positive',
      'any.required': 'ID is required'
    })
});

// Host earnings query parameters
exports.hostEarningsQuerySchema = Joi.object({
  startDate: Joi.date()
    .iso()
    .optional()
    .messages({
      'date.format': 'Start date must be in ISO format (YYYY-MM-DD)'
    }),
  endDate: Joi.date()
    .iso()
    .min(Joi.ref('startDate'))
    .optional()
    .messages({
      'date.format': 'End date must be in ISO format (YYYY-MM-DD)',
      'date.min': 'End date must be after start date'
    })
});

/**
 * Query schema for the public discovery endpoint.
 * Accepts a complete viewport or a centre point (lat/lon) and radius in kilometres.
 */
exports.discoveryCandidatesSchema = Joi.object({
  lat: Joi.number().min(-90).max(90),
  lon: Joi.number().min(-180).max(180),
  radius: Joi.number().min(0.1).max(50),
  south: Joi.number().min(-90).max(90),
  west: Joi.number().min(-180).max(180),
  north: Joi.number().min(-90).max(90).greater(Joi.ref('south')),
  east: Joi.number().min(-180).max(180),
}).and('south', 'west', 'north', 'east').and('lat', 'lon').custom((value, helpers) => {
  if (value.south === undefined && value.lat === undefined) return helpers.error('any.invalid');
  if (value.west !== undefined && value.west === value.east) return helpers.error('any.invalid');
  // west > east describes a viewport crossing the antimeridian.
  return value;
});
