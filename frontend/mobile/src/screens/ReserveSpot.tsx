import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import DateTimePicker, {
  DateTimePickerAndroid,
} from '@react-native-community/datetimepicker';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { behaviorAPI, marketplaceAPI } from '../services/api';
import { useAppDispatch, useAppSelector } from '../store';
import { getVehicles } from '../store/slices/vehiclesSlice';
import { useTheme } from '../context/ThemeContext';
import { borderRadius, spacing, typography } from '../theme';
import { AppHeader } from '../components/AppHeader';
import { useStatusBarStyle } from '../hooks/useStatusBarStyle';
import { AccountStanding } from '../components/AccountStanding';
import { BehaviorStatus } from '../types';
import { formatSuspensionTime } from '../utils/behaviorStatus';

const formatDate = (date: Date): string => {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
};

const formatTime = (date: Date): string => {
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
};

type PickerMode = 'date' | 'time';
type PickerTarget = 'startDate' | 'endDate';
type InlinePicker = { target: PickerTarget; mode: PickerMode; value: Date; minimumDate: Date };

const durationPresets = [
  { minutes: 30, label: '30 mins' },
  { minutes: 60, label: '1 hour' },
  { minutes: 120, label: '2 hours' },
  { minutes: 180, label: '3 hours' },
  { minutes: 240, label: '4 hours' },
] as const;
type DurationMinutes = (typeof durationPresets)[number]['minutes'];
const defaultDuration = 60;

const addMinutes = (date: Date, minutes: DurationMinutes) =>
  new Date(date.getTime() + minutes * 60_000);

const mergePickerValue = (current: Date, selected: Date, mode: PickerMode) => {
  const merged = new Date(mode === 'date' ? selected : current);
  const time = mode === 'date' ? current : selected;
  merged.setHours(time.getHours(), time.getMinutes(), current.getSeconds(), current.getMilliseconds());
  return merged;
};

export const ReserveSpot: React.FC = () => {
  const navigation = useNavigation();
  const route = useRoute();
  const { spotId } = (route.params || {}) as { spotId?: string };
  const { colors, isDark } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const stackScheduleFields = width < 320 || fontScale >= 1.5;
  const stackDurationPresets = width < 320 || fontScale >= 1.3;
  const statusBarStyle = useStatusBarStyle();
  const dispatch = useAppDispatch();
  const { vehicles, loading: vehiclesLoading, error: vehiclesError } = useAppSelector((state) => state.vehicles);

  const [spot, setSpot] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [selectedVehicle, setSelectedVehicle] = useState<string | null>(null);

  const [startDate, setStartDate] = useState(() => new Date());
  const [endDate, setEndDate] = useState(() => addMinutes(startDate, defaultDuration));
  const [duration, setDuration] = useState<DurationMinutes | null>(defaultDuration);
  const [inlinePicker, setInlinePicker] = useState<InlinePicker | null>(null);
  const [isBooking, setIsBooking] = useState(false);
  const [rentalMode, setRentalMode] = useState<'fixed' | 'open'>('fixed');
  const [behaviorStatus, setBehaviorStatus] = useState<BehaviorStatus | null>(null);
  const MAX_DURATION_HOURS = 12;

  useEffect(() => {
    const fetchData = async () => {
      try {
        const spotRes = await marketplaceAPI.getListingById(Number(spotId));
        setSpot(spotRes.data?.data || spotRes.data);
        behaviorAPI.getStatus().then((res) => setBehaviorStatus(res.data)).catch(() => undefined);
      } catch (err) {
        ;
      } finally {
        setLoading(false);
      }
    };
    if (spotId) fetchData();
  }, [spotId]);

  useFocusEffect(
    useCallback(() => {
      dispatch(getVehicles());
    }, [dispatch])
  );

  useEffect(() => {
    setSelectedVehicle((current) =>
      vehicles.some((vehicle) => String(vehicle.id) === current)
        ? current
        : vehicles.length > 0 ? String(vehicles[0].id) : null
    );
  }, [vehicles]);

  const applyPickerValue = (target: PickerTarget, value: Date) => {
    if (target === 'startDate') {
      setStartDate(value);
      if (rentalMode === 'fixed' && duration !== null) {
        setEndDate(addMinutes(value, duration));
      }
      return;
    }

    if (value.getTime() !== endDate.getTime()) {
      setEndDate(value);
      setDuration(null);
    }
  };

  const openPicker = (target: PickerTarget, mode: PickerMode) => {
    const value = target === 'startDate' ? startDate : endDate;
    const minimumDate = target === 'startDate' ? new Date() : startDate;

    if (Platform.OS === 'android') {
      const openTime = (current: Date) => DateTimePickerAndroid.open({
        mode: 'time',
        value: current,
        onValueChange: (_event, selected) => applyPickerValue(target, mergePickerValue(current, selected, 'time')),
      });

      if (mode === 'time') {
        openTime(value);
        return;
      }

      DateTimePickerAndroid.open({
        mode: 'date',
        value,
        minimumDate,
        onValueChange: (_event, selected) => {
          const date = mergePickerValue(value, selected, 'date');
          applyPickerValue(target, date);
          openTime(date);
        },
      });
      return;
    }

    if (Platform.OS === 'ios') setInlinePicker({ target, mode, value, minimumDate });
  };

  const selectDuration = (minutes: DurationMinutes) => {
    setInlinePicker(null);
    setDuration(minutes);
    setEndDate(addMinutes(startDate, minutes));
  };

  const changeRentalMode = (mode: 'fixed' | 'open') => {
    setInlinePicker(null);
    setRentalMode(mode);
    if (mode === 'fixed' && duration !== null) setEndDate(addMinutes(startDate, duration));
  };

  const hours = rentalMode === 'fixed'
    ? Math.max(1, Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60)))
    : MAX_DURATION_HOURS; // Show max price estimate for open mode

  const pricePerHour = spot?.price || spot?.pricePerHour || 0;
  const parkingFee = hours * pricePerHour;
  const serviceFee = 25;
  const tax = parkingFee * 0.05;
  const total = parkingFee + serviceFee + tax;

  const priceLabel = rentalMode === 'open'
    ? `Estimated max (${MAX_DURATION_HOURS}hrs)`
    : 'Total';
  const noShowPolicyNote = rentalMode === 'open'
    ? 'Cancel at least 1 hour before start to avoid a strike. Cancellations close 30 minutes before start. For open-time bookings, check in within 30 minutes of your start time.'
    : 'Cancel at least 1 hour before start to avoid a strike. Cancellations close 30 minutes before start. Check in during your reserved time to keep the spot from expiring.';

  const handleProceedToPayment = async () => {
    const latestBehavior = await behaviorAPI.getStatus().then((res) => res.data).catch(() => behaviorStatus);
    if (latestBehavior) {
      setBehaviorStatus(latestBehavior);
    }
    if (latestBehavior?.isSuspended) {
      Alert.alert('Booking paused', `Booking is paused until ${formatSuspensionTime(latestBehavior.suspendedUntil)}.`);
      return;
    }

    if (startDate <= new Date()) {
      Alert.alert('Invalid Date', 'Start date/time must be in the future.');
      return;
    }
    if (rentalMode === 'fixed' && endDate <= startDate) {
      Alert.alert('Invalid Date', 'End date/time must be after start date/time.');
      return;
    }
    if (!selectedVehicle) {
      Alert.alert('No Vehicle', 'Please select a vehicle.');
      return;
    }

    setIsBooking(true);
    try {
      // Navigate to Payment first - booking will be created after payment
      (navigation as any).navigate('Payment', {
        bookingId: undefined, // Will be created after payment
        amount: total,
        spotId,
        spotName: spot?.title || spot?.address || 'Parking Spot',
        spotAddress: spot?.address || '',
        startTime: startDate.toISOString(),
        endTime: endDate.toISOString(),
        rentalMode,
        maxDuration: rentalMode === 'open' ? MAX_DURATION_HOURS : undefined,
        vehicleId: Number(selectedVehicle),
        createBookingOnSuccess: true, // Flag to create booking after payment
      });
    } catch (err: any) {
      ;
      const errorMessage = err.response?.data?.error || err.message || 'Unable to create booking';

      if (err.response?.status === 409) {
        Alert.alert(
          'Slot Unavailable',
          err.response?.data?.error || 'This slot is already booked for the selected time. Please choose a different time.',
          [{ text: 'OK' }]
        );
      } else if (err.response?.status === 400 && errorMessage.includes('not available')) {
        Alert.alert('Slot Unavailable', 'This slot is no longer available. Please choose another spot.');
      } else {
        Alert.alert('Booking Failed', 'Unable to create booking. Please try again.');
      }
    } finally {
      setIsBooking(false);
    }
  };

  const styles = React.useMemo(() => StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    safeArea: {
      backgroundColor: colors.appHeaderBackground,
    },
    contentArea: {
      flex: 1,
      backgroundColor: colors.background,
    },
    content: {
      flex: 1,
    },
    contentContainer: {
      padding: 16,
      paddingBottom: 120,
    },
    loadingContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    loadingText: {
      marginTop: 12,
      fontSize: 14,
      color: colors.textSecondary,
    },
    spotCard: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 16,
      marginBottom: 24,
      shadowColor: colors.black,
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.05,
      shadowRadius: 8,
      elevation: 2,
      borderWidth: 1,
      borderColor: colors.border,
    },
    spotInfo: {
      flexDirection: 'row',
      gap: 16,
    },
    spotDetails: {
      flex: 2,
    },
    spotLabel: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.primary,
      letterSpacing: 1,
      marginBottom: 4,
    },
    spotName: {
      fontSize: 18,
      fontWeight: '700',
      color: colors.textPrimary,
      marginBottom: 4,
    },
    spotLocation: {
      fontSize: 14,
      color: colors.textSecondary,
      marginBottom: 12,
    },
    viewMapButton: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: `${colors.primary}15`,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 8,
      alignSelf: 'flex-start',
    },
    viewMapText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.primary,
    },
    spotImage: {
      width: 100,
      height: 100,
      borderRadius: 12,
      backgroundColor: colors.surfaceSecondary,
    },
    spotImagePlaceholder: {
      width: 100,
      height: 100,
      borderRadius: 12,
      backgroundColor: colors.surfaceSecondary,
      justifyContent: 'center',
      alignItems: 'center',
    },
    section: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 24,
    },
    sectionTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.textPrimary,
      marginBottom: 12,
    },
    rentalModeContainer: {
      flexDirection: 'row',
      gap: 12,
      marginBottom: 20,
    },
    rentalModeOption: {
      flex: 1,
      backgroundColor: colors.surfaceSecondary,
      borderRadius: 12,
      padding: 16,
      borderWidth: 2,
      borderColor: colors.border,
      alignItems: 'center',
    },
    rentalModeOptionActive: {
      borderColor: colors.primary,
      backgroundColor: `${colors.primary}10`,
    },
    rentalModeIcon: {
      marginBottom: 8,
    },
    rentalModeText: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textPrimary,
      marginBottom: 4,
    },
    rentalModeTextActive: {
      color: colors.primary,
    },
    rentalModeDescription: {
      fontSize: 11,
      color: colors.textSecondary,
      textAlign: 'center',
    },
    dateTimeControls: {
      gap: spacing.lg,
    },
    scheduleGroup: {
      gap: spacing.sm,
    },
    scheduleHeading: {
      ...typography.h6,
      color: colors.textPrimary,
    },
    dateTimeRow: {
      flexDirection: 'row',
      gap: spacing.sm,
    },
    dateTimeStack: {
      gap: spacing.sm,
    },
    dateInputGroup: {
      flex: 2,
      minWidth: 0,
    },
    timeInputGroup: {
      flex: 1.5,
      minWidth: 0,
    },
    inputLabel: {
      ...typography.bodySmall,
      fontWeight: typography.weights.semibold,
      color: colors.textPrimary,
      marginBottom: spacing.xs,
    },
    inputContainer: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: borderRadius.xl,
      minHeight: 48,
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.sm,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.xs,
    },
    inputActive: {
      borderColor: colors.primary,
      borderWidth: 2,
      paddingHorizontal: spacing.sm - 1,
      paddingVertical: spacing.sm - 1,
    },
    inputText: {
      ...typography.bodySmall,
      flexShrink: 1,
      color: colors.textPrimary,
    },
    pickerPanel: {
      backgroundColor: colors.surfaceSecondary,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: borderRadius.md,
      overflow: 'hidden',
    },
    timePicker: {
      // Center the native wheel so narrow cards clip the outer margins evenly.
      width: 320,
      alignSelf: 'center',
    },
    pickerActions: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.sm,
      borderTopWidth: 1,
      borderColor: colors.border,
    },
    pickerAction: {
      minHeight: 48,
      flex: 1,
      paddingHorizontal: spacing.xs,
      paddingVertical: spacing.sm,
      justifyContent: 'center',
    },
    pickerActionText: {
      ...typography.buttonSmall,
      color: colors.textPrimary,
      textAlign: 'center',
    },
    durationGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      rowGap: spacing.sm,
      // Keep the outer tile edges aligned with the form while sharing an 8-point gutter.
      marginHorizontal: -spacing.sm / 2,
    },
    durationList: {
      gap: spacing.sm,
    },
    durationColumn: {
      width: '33.3333%',
      paddingHorizontal: spacing.sm / 2,
    },
    durationOption: {
      flex: 1,
      minWidth: 0,
      minHeight: 48,
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.sm,
      justifyContent: 'center',
      alignItems: 'center',
      borderRadius: borderRadius.xl,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surfaceSecondary,
    },
    durationOptionRow: {
      flexDirection: 'row',
      justifyContent: 'flex-start',
      gap: spacing.sm,
    },
    durationOptionSelected: {
      borderColor: colors.primary,
      backgroundColor: colors.authTabBackground,
    },
    durationLabel: {
      ...typography.bodySmall,
      fontWeight: typography.weights.medium,
      color: colors.textPrimary,
      textAlign: 'center',
    },
    durationRowLabel: {
      flexShrink: 1,
      textAlign: 'left',
    },
    durationLabelSelected: {
      fontWeight: typography.weights.semibold,
    },
    vehicleList: {
      gap: 10,
      marginBottom: 12,
    },
    vehicleItem: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.surfaceSecondary,
      borderWidth: 2,
      borderColor: colors.border,
      borderRadius: 12,
      padding: 14,
    },
    vehicleItemSelected: {
      borderColor: colors.primary,
      backgroundColor: `${colors.primary}08`,
    },
    vehicleIconContainer: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: `${colors.primary}12`,
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: 12,
    },
    vehicleInfo: {
      flex: 1,
    },
    vehicleName: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    vehiclePlate: {
      fontSize: 13,
      color: colors.textSecondary,
      marginTop: 2,
    },
    emptyText: {
      fontSize: 14,
      color: colors.textSecondary,
      textAlign: 'center',
      paddingVertical: 16,
    },
    retryButton: {
      alignSelf: 'center',
      paddingHorizontal: 20,
      paddingVertical: 14,
    },
    addVehicleButton: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surfaceSecondary,
      borderWidth: 1,
      borderColor: colors.primary,
      borderRadius: 12,
      paddingVertical: 14,
      borderStyle: 'dashed',
    },
    addVehicleIcon: {
      fontSize: 18,
      color: colors.primary,
      marginRight: 8,
      fontWeight: '600',
    },
    addVehicleText: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.primary,
    },
    priceBreakdown: {
      backgroundColor: colors.surface,
      borderRadius: 12,
      padding: 16,
      marginBottom: 24,
      borderWidth: 1,
      borderColor: colors.border,
    },
    priceRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: 10,
    },
    priceLabel: {
      fontSize: 14,
      color: colors.textSecondary,
    },
    priceValue: {
      fontSize: 14,
      fontWeight: '500',
      color: colors.textPrimary,
    },
    totalRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingTop: 12,
      marginTop: 8,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    totalLabel: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    totalValue: {
      fontSize: 22,
      fontWeight: '700',
      color: colors.primary,
    },
    bottomSpacer: {
      height: 20,
    },
    footer: {
      backgroundColor: colors.surface,
      paddingHorizontal: 16,
      paddingVertical: 16,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    confirmButton: {
      backgroundColor: colors.primary,
      paddingVertical: 18,
      borderRadius: 12,
      alignItems: 'center',
      shadowColor: colors.primary,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.3,
      shadowRadius: 8,
      elevation: 4,
    },
    confirmButtonDisabled: {
      opacity: 0.7,
    },
    confirmButtonText: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.white,
    },
    termsText: {
      fontSize: 11,
      color: colors.textSecondary,
      textAlign: 'center',
      marginTop: 12,
    },
    preAuthContainer: {
      backgroundColor: `${colors.warning}20`,
      padding: 12,
      borderRadius: 8,
      marginTop: 8,
      borderWidth: 1,
      borderColor: colors.warning,
    },
    preAuthLabel: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.warning,
      marginBottom: 4,
    },
    preAuthText: {
      fontSize: 18,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    preAuthNote: {
      fontSize: 12,
      color: colors.textSecondary,
      marginTop: 4,
    },
    policyNote: {
      flexDirection: 'row',
      backgroundColor: `${colors.warning}15`,
      borderWidth: 1,
      borderColor: `${colors.warning}80`,
      borderRadius: 12,
      padding: 14,
      marginBottom: 24,
    },
    policyNoteIcon: {
      marginRight: 10,
      marginTop: 1,
    },
    policyNoteContent: {
      flex: 1,
    },
    policyNoteTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.textPrimary,
      marginBottom: 4,
    },
    policyNoteText: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.textSecondary,
    },
    standingWrap: {
      marginBottom: 24,
    },
  }), [colors]);

  if (loading) {
    return (
      <View style={styles.container}>
        <StatusBar style={statusBarStyle} />
        <SafeAreaView style={styles.safeArea} edges={['top']}>
          <AppHeader title="Reserve Spot" onBack={() => navigation.goBack()} />
        </SafeAreaView>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={styles.loadingText}>Loading spot details...</Text>
        </View>
      </View>
    );
  }

  const spotName = spot?.name || spot?.title || 'Parking Spot';
  const spotAddress =
    spot?.address || spot?.location?.address || 'Address unavailable';
  const spotImage =
    spot?.photos?.[0] || spot?.image || spot?.imageUrl || null;
  const spotLevel = spot?.level || '';
  const spotNumber = spot?.spotNumber || spot?.slotNumber || '';

  const renderScheduleGroup = (target: PickerTarget, label: string, value: Date) => {
    const picker = inlinePicker?.target === target ? inlinePicker : null;
    const dateText = formatDate(value);
    const timeText = formatTime(value);

    return (
      <View style={styles.scheduleGroup}>
        <Text accessibilityRole="header" style={styles.scheduleHeading}>{label}</Text>
        <View style={stackScheduleFields ? styles.dateTimeStack : styles.dateTimeRow}>
          <View style={!stackScheduleFields && styles.dateInputGroup}>
            <Text style={styles.inputLabel}>Date</Text>
            <TouchableOpacity
              style={[styles.inputContainer, picker?.mode === 'date' && styles.inputActive]}
              accessibilityRole="button"
              accessibilityLabel={`${label} Date`}
              accessibilityValue={{ text: dateText }}
              accessibilityState={{ expanded: picker?.mode === 'date' }}
              onPress={() => openPicker(target, 'date')}
            >
              <Text style={styles.inputText}>{dateText}</Text>
              <MaterialCommunityIcons name="calendar-outline" size={16} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
          <View style={!stackScheduleFields && styles.timeInputGroup}>
            <Text style={styles.inputLabel}>Time</Text>
            <TouchableOpacity
              style={[styles.inputContainer, picker?.mode === 'time' && styles.inputActive]}
              accessibilityRole="button"
              accessibilityLabel={`${label} Time`}
              accessibilityValue={{ text: timeText }}
              accessibilityState={{ expanded: picker?.mode === 'time' }}
              onPress={() => openPicker(target, 'time')}
            >
              <Text style={styles.inputText}>{timeText}</Text>
              <MaterialCommunityIcons name="clock-outline" size={16} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        </View>
        {picker?.mode === 'date' && (
          <DateTimePicker
            testID={`${target}-date-picker`}
            value={value}
            mode="date"
            themeVariant={isDark ? 'dark' : 'light'}
            minimumDate={picker.minimumDate}
            onValueChange={(_event, selected) => applyPickerValue(target, mergePickerValue(value, selected, 'date'))}
            onDismiss={() => setInlinePicker(null)}
          />
        )}
        {picker?.mode === 'time' && (
          <View style={styles.pickerPanel}>
            <DateTimePicker
              testID={`${target}-time-picker`}
              value={picker.value}
              mode="time"
              display="spinner"
              style={styles.timePicker}
              themeVariant={isDark ? 'dark' : 'light'}
              minimumDate={picker.minimumDate}
              onValueChange={(_event, selected) => setInlinePicker((current) =>
                current?.target === target && current.mode === 'time'
                  ? { ...current, value: mergePickerValue(value, selected, 'time') }
                  : current
              )}
              onDismiss={() => setInlinePicker(null)}
            />
            <View style={styles.pickerActions}>
              <TouchableOpacity
                accessibilityRole="button"
                style={styles.pickerAction}
                onPress={() => setInlinePicker(null)}
              >
                <Text style={styles.pickerActionText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                style={styles.pickerAction}
                onPress={() => {
                  applyPickerValue(target, picker.value);
                  setInlinePicker(null);
                }}
              >
                <Text style={styles.pickerActionText}>Done</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <StatusBar style={statusBarStyle} />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <AppHeader title="Reserve Spot" onBack={() => navigation.goBack()} />
      </SafeAreaView>

      <View style={styles.contentArea}>
      <ScrollView
        style={styles.content}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.spotCard}>
          <View style={styles.spotInfo}>
            <View style={styles.spotDetails}>
              <Text style={styles.spotLabel}>PARKING SUMMARY</Text>
              <Text style={styles.spotName}>{spotName}</Text>
              <Text style={styles.spotLocation}>
                {[spotLevel, spotNumber].filter(Boolean).join(', ') ||
                  spotAddress}
              </Text>
              <TouchableOpacity style={styles.viewMapButton}>
                <MaterialCommunityIcons name="map-outline" size={16} color={colors.primary} style={{ marginRight: 6 }} />
                <Text style={styles.viewMapText}>View Map</Text>
              </TouchableOpacity>
            </View>
            {spotImage ? (
              <Image source={{ uri: spotImage }} style={styles.spotImage} />
            ) : (
              <View style={styles.spotImagePlaceholder}>
                <MaterialCommunityIcons name="parking" size={40} color={colors.textTertiary} />
              </View>
            )}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Rental Mode</Text>
          <View style={styles.rentalModeContainer}>
            <TouchableOpacity
              style={[
                styles.rentalModeOption,
                rentalMode === 'fixed' && styles.rentalModeOptionActive
              ]}
              onPress={() => changeRentalMode('fixed')}
            >
              <View style={styles.rentalModeIcon}>
                <MaterialCommunityIcons name="timer-outline" size={32} color={colors.textPrimary} />
              </View>
              <Text style={[
                styles.rentalModeText,
                rentalMode === 'fixed' && styles.rentalModeTextActive
              ]}>Fixed Duration</Text>
              <Text style={styles.rentalModeDescription}>
                Set specific start and end times
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.rentalModeOption,
                rentalMode === 'open' && styles.rentalModeOptionActive
              ]}
              onPress={() => changeRentalMode('open')}
            >
              <View style={styles.rentalModeIcon}>
                <MaterialCommunityIcons name="lock-open-outline" size={32} color={colors.textPrimary} />
              </View>
              <Text style={[
                styles.rentalModeText,
                rentalMode === 'open' && styles.rentalModeTextActive
              ]}>Open Time</Text>
              <Text style={styles.rentalModeDescription}>
                Pay when you checkout (max {MAX_DURATION_HOURS}hrs)
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Select Date & Time</Text>
          <View style={styles.dateTimeControls}>
            {renderScheduleGroup('startDate', 'Entry', startDate)}
            {rentalMode === 'fixed' && (
              <>
                <View style={styles.scheduleGroup} accessibilityRole="radiogroup" accessibilityLabel="Reservation duration">
                  <Text accessibilityRole="header" style={styles.scheduleHeading}>Duration</Text>
                  <View style={stackDurationPresets ? styles.durationList : styles.durationGrid}>
                    {durationPresets.map(({ minutes, label }) => {
                      const selected = duration === minutes;
                      return (
                        <View key={minutes} style={!stackDurationPresets && styles.durationColumn}>
                          <TouchableOpacity
                            accessibilityRole="radio"
                            accessibilityLabel={label}
                            accessibilityState={{ checked: selected }}
                            style={[
                              styles.durationOption,
                              stackDurationPresets && styles.durationOptionRow,
                              selected && styles.durationOptionSelected,
                            ]}
                            onPress={() => selectDuration(minutes)}
                          >
                            {stackDurationPresets && (
                              <MaterialCommunityIcons
                                name={selected ? 'radiobox-marked' : 'radiobox-blank'}
                                size={20}
                                color={selected ? colors.primary : colors.textSecondary}
                              />
                            )}
                            <Text style={[
                              styles.durationLabel,
                              stackDurationPresets && styles.durationRowLabel,
                              selected && styles.durationLabelSelected,
                            ]}>
                              {label}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      );
                    })}
                  </View>
                </View>
                {renderScheduleGroup('endDate', 'Exit', endDate)}
              </>
            )}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Select Vehicle</Text>
          <View style={styles.vehicleList}>
            {vehiclesLoading && vehicles.length === 0 && (
              <View style={styles.loadingContainer}>
                <ActivityIndicator color={colors.primary} />
                <Text style={styles.loadingText}>Loading vehicles...</Text>
              </View>
            )}
            {vehiclesError && (
              <View>
                <Text style={styles.emptyText}>Could not load vehicles. Please try again.</Text>
                <TouchableOpacity
                  style={styles.retryButton}
                  accessibilityRole="button"
                  accessibilityLabel="Retry loading vehicles"
                  onPress={() => dispatch(getVehicles())}
                >
                  <Text style={styles.addVehicleText}>Retry</Text>
                </TouchableOpacity>
              </View>
            )}
            {!vehiclesLoading && !vehiclesError && vehicles.length === 0 && (
              <Text style={styles.emptyText}>
                No vehicles found. Add a vehicle to continue.
              </Text>
            )}
            {vehicles.map((vehicle: any) => (
              <TouchableOpacity
                key={String(vehicle.id)}
                accessibilityRole="radio"
                accessibilityLabel={`${vehicle.make} ${vehicle.model}, ${vehicle.licensePlate}`}
                accessibilityState={{ selected: selectedVehicle === String(vehicle.id) }}
                style={[
                  styles.vehicleItem,
                  selectedVehicle === String(vehicle.id) &&
                    styles.vehicleItemSelected,
                ]}
                onPress={() => setSelectedVehicle(String(vehicle.id))}
              >
                <View style={styles.vehicleIconContainer}>
                  <MaterialCommunityIcons name="car-outline" size={22} color={colors.primary} />
                </View>
                <View style={styles.vehicleInfo}>
                  <Text style={styles.vehicleName}>
                    {vehicle.make} {vehicle.model}
                  </Text>
                  <Text style={styles.vehiclePlate}>
                    {vehicle.licensePlate || vehicle.plate}
                  </Text>
                </View>
                {selectedVehicle === String(vehicle.id) && (
                  <MaterialCommunityIcons name="check" size={18} color={colors.primary} />
                )}
              </TouchableOpacity>
            ))}
          </View>
          <TouchableOpacity
            style={styles.addVehicleButton}
            onPress={() => (navigation as any).navigate('MyVehicles')}
          >
            <Text style={styles.addVehicleIcon}>+</Text>
            <Text style={styles.addVehicleText}>Add New Vehicle</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.priceBreakdown}>
          <Text style={styles.sectionTitle}>Price Breakdown</Text>
          <View style={styles.priceRow}>
            <Text style={styles.priceLabel}>
              Parking Fee ({hours}h x ₱{pricePerHour})
            </Text>
            <Text style={styles.priceValue}>₱{parkingFee.toFixed(2)}</Text>
          </View>
          <View style={styles.priceRow}>
            <Text style={styles.priceLabel}>Service Fee</Text>
            <Text style={styles.priceValue}>₱{serviceFee.toFixed(2)}</Text>
          </View>
          <View style={styles.priceRow}>
            <Text style={styles.priceLabel}>Tax</Text>
            <Text style={styles.priceValue}>₱{tax.toFixed(2)}</Text>
          </View>
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>{priceLabel}</Text>
            <Text style={styles.totalValue}>₱{total.toFixed(2)}</Text>
          </View>
          {rentalMode === 'open' && (
            <View style={styles.preAuthContainer}>
              <Text style={styles.preAuthLabel}>Pre-Authorization Hold</Text>
              <Text style={styles.preAuthText}>
                ₱{(pricePerHour * MAX_DURATION_HOURS * 1.5).toFixed(0)} (estimated max × 1.5)
              </Text>
              <Text style={styles.preAuthNote}>
                You will be charged based on actual usage. This hold will be released after check-out.
              </Text>
            </View>
          )}
        </View>

        <View style={styles.policyNote}>
          <MaterialCommunityIcons
            name="alert-circle-outline"
            size={20}
            color={colors.warning}
            style={styles.policyNoteIcon}
          />
          <View style={styles.policyNoteContent}>
            <Text style={styles.policyNoteTitle}>Late cancellation and no-show policy</Text>
            <Text style={styles.policyNoteText}>{noShowPolicyNote}</Text>
          </View>
        </View>

        {behaviorStatus && (behaviorStatus.totalStrikes > 0 || behaviorStatus.isSuspended) ? (
          <View style={styles.standingWrap}>
            <AccountStanding status={behaviorStatus} surface="banner" testID="reserve-account-standing" />
          </View>
        ) : null}

        <View style={styles.bottomSpacer} />
      </ScrollView>

      <View style={styles.footer}>
        <TouchableOpacity
          style={[
            styles.confirmButton,
            (isBooking || behaviorStatus?.isSuspended) && styles.confirmButtonDisabled,
          ]}
          onPress={handleProceedToPayment}
          disabled={isBooking || behaviorStatus?.isSuspended}
        >
          {isBooking ? (
            <ActivityIndicator size="small" color={colors.white} />
          ) : (
            <Text style={styles.confirmButtonText}>
              Confirm & Pay ₱{total.toFixed(2)}
            </Text>
          )}
        </TouchableOpacity>
        <Text style={styles.termsText}>
          By clicking "Confirm & Pay", you agree to ParknQuik's Terms of Service
          and Cancellation Policy.
        </Text>
      </View>
      </View>
    </View>
  );
};
