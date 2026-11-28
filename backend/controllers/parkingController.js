const prisma = require('../config/prisma');
const { broadcast } = require('../services/websocket');

exports.getSlots = async (req, res, next) => {
  try {
    const { status, lat, lon, radius } = req.query;

    const where = {};
    if (status) where.status = status;

    const slots = await prisma.parkingSlot.findMany({
      where,
      include: {
        owner: {
          select: { id: true, name: true, email: true }
        }
      }
    });

    res.json(slots);
  } catch (error) {
    next(error);
  }
};

exports.getSlotById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const slot = await prisma.parkingSlot.findUnique({
      where: { id: parseInt(id) },
      include: {
        owner: {
          select: { id: true, name: true, email: true }
        }
      }
    });

    if (!slot) {
      return res.status(404).json({ error: 'Slot not found' });
    }

    res.json(slot);
  } catch (error) {
    next(error);
  }
};

exports.listSlot = async (req, res, next) => {
  try {
    const { lat, lon, price, address, slotType } = req.body;
    const ownerId = req.user.id;

    const slot = await prisma.parkingSlot.create({
      data: {
        lat: parseFloat(lat),
        lon: parseFloat(lon),
        price: parseFloat(price),
        address,
        slotType: slotType || 'roadside_qr',
        status: 'available',
        ownerId
      }
    });

    broadcast({ type: 'slot_listed', slot });
    res.status(201).json(slot);
  } catch (error) {
    next(error);
  }
};

exports.updateSlot = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, price, address } = req.body;
    const ownerId = req.user.id;

    const slot = await prisma.parkingSlot.findUnique({ where: { id: parseInt(id) } });

    if (!slot || slot.ownerId !== ownerId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    const updated = await prisma.parkingSlot.update({
      where: { id: parseInt(id) },
      data: { status, price, address }
    });

    broadcast({ type: 'slot_updated', slot: updated });
    res.json(updated);
  } catch (error) {
    next(error);
  }
};

exports.deleteSlot = async (req, res, next) => {
  try {
    const { id } = req.params;
    const ownerId = req.user.id;

    const slot = await prisma.parkingSlot.findUnique({ where: { id: parseInt(id) } });

    if (!slot || slot.ownerId !== ownerId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    await prisma.parkingSlot.delete({ where: { id: parseInt(id) } });

    broadcast({ type: 'slot_deleted', slotId: parseInt(id) });
    res.json({ message: 'Slot deleted successfully' });
  } catch (error) {
    next(error);
  }
};

exports.reserveSlot = async (req, res, next) => {
  try {
    const { slotId, vehicleId } = req.body;
    const startTime = req.body.startTime || req.body.startDate;
    const endTime = req.body.endTime || req.body.endDate;
    const userId = req.user.id;

    const slot = await prisma.parkingSlot.findUnique({
      where: { id: parseInt(slotId) }
    });

    if (!slot || !slot.isActive || slot.status !== 'available') {
      return res.status(400).json({ error: 'Slot not available' });
    }
    if (slot.ownerId === userId) return res.status(400).json({ error: 'Cannot book your own parking slot' });
    if (new Date(endTime) <= new Date(startTime)) return res.status(400).json({ error: 'End time must be after start time' });

    // Calculate platform fee and host earnings
    const hours = Math.ceil((new Date(endTime) - new Date(startTime)) / (1000 * 60 * 60));
    const totalPrice = slot.price * hours;
    const platformFee = totalPrice * 0.05;
    const hostEarnings = totalPrice - platformFee;

    const { lockBookingResources, bookingConflict } = require('../services/bookingGuards');
    const booking = await prisma.$transaction(async (tx) => {
      await lockBookingResources(tx, Number(slotId), Number(vehicleId));
      const currentSlot = await tx.parkingSlot.findUnique({ where: { id: Number(slotId) } });
      if (!currentSlot?.isActive || currentSlot.status !== 'available') throw new Error('SLOT_UNAVAILABLE');
      const vehicle = await tx.vehicle.findFirst({ where: { id: Number(vehicleId), userId, isActive: true } });
      if (!vehicle) throw new Error('INVALID_VEHICLE');
      const start = new Date(startTime);
      const end = new Date(endTime);
      if (await bookingConflict(tx, 'slotId', Number(slotId), start, end)) throw new Error('SLOT_CONFLICT');
      if (await bookingConflict(tx, 'vehicleId', Number(vehicleId), start, end)) throw new Error('VEHICLE_CONFLICT');
      const created = await tx.booking.create({ data: {
        slotId: Number(slotId), userId, vehicleId: Number(vehicleId), startTime: start, endTime: end,
        price: totalPrice, platformFee, hostEarnings, status: 'pending'
      } });
      await tx.parkingSlot.update({ where: { id: Number(slotId) }, data: { status: 'reserved' } });
      return created;
    });

    broadcast({ type: 'slot_reserved', booking });
    res.status(201).json(booking);
  } catch (error) {
    if (error.message === 'INVALID_VEHICLE') return res.status(400).json({ error: 'Select an active vehicle from your account' });
    if (error.message === 'VEHICLE_CONFLICT') return res.status(409).json({ error: 'Vehicle has another booking for this time period', code: 'VEHICLE_CONFLICT' });
    if (['SLOT_UNAVAILABLE', 'SLOT_CONFLICT'].includes(error.message)) return res.status(409).json({ error: 'Slot is not available for this time period' });
    next(error);
  }
};

exports.getUserBookings = async (req, res, next) => {
  try {
    const userId = req.user.id;

    const bookings = await prisma.booking.findMany({
      where: { userId },
      include: {
        slot: true,
        vehicle: true
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json(bookings);
  } catch (error) {
    next(error);
  }
};
