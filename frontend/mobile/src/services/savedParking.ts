import AsyncStorage from '@react-native-async-storage/async-storage';

export interface ParkingSummary {
  id: string;
  title: string;
  address?: string;
}

interface CompletedBooking {
  status?: string;
  listingId?: number | string;
  slotId?: number | string;
  slot?: { id?: number | string };
}

const keyFor = (accountId: string) => `parkpal_saved_parking:${accountId}`;
const writes = new Map<string, Promise<void>>();
type SavedParkingListener = (items: ParkingSummary[]) => void;
const listeners = new Map<string, Set<SavedParkingListener>>();

export function subscribeToSavedParking(accountId: string, listener: SavedParkingListener) {
  const accountListeners = listeners.get(accountId) ?? new Set<SavedParkingListener>();
  accountListeners.add(listener);
  listeners.set(accountId, accountListeners);
  return () => {
    accountListeners.delete(listener);
    if (accountListeners.size === 0) listeners.delete(accountId);
  };
}

export async function loadSavedParking(accountId: string): Promise<ParkingSummary[]> {
  await writes.get(accountId)?.catch(() => undefined);
  return readSavedParking(accountId);
}

async function readSavedParking(accountId: string): Promise<ParkingSummary[]> {
  const raw = await AsyncStorage.getItem(keyFor(accountId));
  if (!raw) return [];
  try {
    const items = JSON.parse(raw);
    return Array.isArray(items) ? items.filter((item) => typeof item?.id === 'string' && typeof item?.title === 'string') : [];
  } catch {
    return [];
  }
}

export function setParkingSaved(accountId: string, listing: ParkingSummary, saved: boolean) {
  const write = (writes.get(accountId) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const previous = await readSavedParking(accountId);
    const others = previous.filter((item) => item.id !== listing.id);
    const items = saved ? [listing, ...others] : others;
    await AsyncStorage.setItem(keyFor(accountId), JSON.stringify(items));
    listeners.get(accountId)?.forEach((listener) => listener(items));
  });
  writes.set(accountId, write);
  return write.finally(() => {
    if (writes.get(accountId) === write) writes.delete(accountId);
  });
}

export function completedParkingIds(bookings: CompletedBooking[]) {
  const ids = new Set<string>();
  for (const booking of bookings) {
    const id = booking.slotId ?? booking.slot?.id ?? booking.listingId;
    if (booking.status === 'completed' && id != null) ids.add(String(id));
  }
  return ids;
}
