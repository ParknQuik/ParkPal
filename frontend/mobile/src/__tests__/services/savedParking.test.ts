import AsyncStorage from '@react-native-async-storage/async-storage';
import { completedParkingIds, loadSavedParking, setParkingSaved, subscribeToSavedParking } from '../../services/savedParking';

const spot = (id: string) => ({ id, title: `Garage ${id}` });

describe('saved parking', () => {
  it('serializes changes for one account and isolates accounts', async () => {
    await Promise.all([
      setParkingSaved('driver-a', spot('1'), true),
      setParkingSaved('driver-a', spot('2'), true),
      setParkingSaved('driver-b', spot('3'), true),
    ]);
    expect(await loadSavedParking('driver-a')).toEqual([spot('2'), spot('1')]);
    expect(await loadSavedParking('driver-b')).toEqual([spot('3')]);
    await setParkingSaved('driver-a', spot('1'), false);
    expect(await loadSavedParking('driver-a')).toEqual([spot('2')]);
    await AsyncStorage.multiRemove(['parkpal_saved_parking:driver-a', 'parkpal_saved_parking:driver-b']);
  });

  it('matches every unique completed listing across booking response shapes', () => {
    const ids = completedParkingIds([
      { status: 'completed', listingId: 77, slotId: 1 },
      { status: 'completed', slotId: '2' },
      { status: 'completed', slot: { id: 3 } },
      { status: 'completed', slot: { id: 4 } },
      { status: 'completed', listingId: 5 },
      { status: 'completed', slotId: '1' },
      { status: 'completed' },
      { status: 'confirmed', listingId: 9 },
    ]);
    expect(ids).toEqual(new Set(['1', '2', '3', '4', '5']));
  });

  it('publishes committed saves and removals only to subscribers of that account', async () => {
    const notify = jest.fn();
    const unsubscribe = subscribeToSavedParking('updates-a', notify);
    await setParkingSaved('updates-b', spot('1'), true);
    expect(notify).not.toHaveBeenCalled();
    await setParkingSaved('updates-a', spot('2'), true);
    await setParkingSaved('updates-a', spot('2'), false);
    expect(notify.mock.calls).toEqual([[[spot('2')]], [[]]]);
    unsubscribe();
    await setParkingSaved('updates-a', spot('3'), true);
    expect(notify).toHaveBeenCalledTimes(2);
    await AsyncStorage.multiRemove(['parkpal_saved_parking:updates-a', 'parkpal_saved_parking:updates-b']);
  });
});
