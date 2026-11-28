import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  StatusBar,
  Animated,
  Dimensions,
  ActivityIndicator,
  TextInput,
  Easing,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, Camera } from 'expo-camera';
import * as Location from 'expo-location';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { marketplaceAPI, paymentAPI } from '../services/api';
import { useAppDispatch, useAppSelector } from '../store';
import { getVehicles } from '../store/slices/vehiclesSlice';
import { completePayMongoCheckout } from '../services/paymongoCheckout';
import { typography, spacing } from '../theme';
import { useTheme } from '../context/ThemeContext';
import { useStatusBarStyle } from '../hooks/useStatusBarStyle';
import { AppHeader } from '../components/AppHeader';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const SCAN_AREA_SIZE = SCREEN_WIDTH * 0.7;

type ScanMode = 'checkin' | 'checkout' | 'walkin' | 'generic';

type QRScannerParams = {
  QRScanner: {
    mode?: ScanMode;
    bookingId?: string | number;
    sessionId?: string | number;
    listingTitle?: string;
    listingAddress?: string;
    hourlyRate?: number;
    walkInSession?: any;
  };
};

function getScannerErrorMessage(error: any, fallback: string): string {
  const response = error?.response;
  const candidates = response ? [response.data?.error, response.data?.message] : [error?.message];
  const message = candidates.find((value): value is string => typeof value === 'string' && value.trim().length > 0);
  return message?.trim() || fallback;
}

export const QRScannerScreen: React.FC = () => {
  const route = useRoute<RouteProp<QRScannerParams, 'QRScanner'>>();
  const scanMode: ScanMode = route.params?.mode || 'generic';
  const isResumingWalkIn = scanMode === 'walkin' && !!route.params?.sessionId && route.params.walkInSession?.status === 'active';
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [scanned, setScanned] = useState(false);
  const [loading, setLoading] = useState(false);
  const [flashOn, setFlashOn] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [showManualEntry, setShowManualEntry] = useState(false);
  const [walkInPhase, setWalkInPhase] = useState<'scan' | 'preview' | 'confirmation' | 'active' | 'settlement'>(isResumingWalkIn ? 'active' : 'scan');
  const [walkInPreview, setWalkInPreview] = useState<any>(null);
  const [walkInRental, setWalkInRental] = useState<any>(null);
  const [walkInCheckoutScan, setWalkInCheckoutScan] = useState(false);
  const [selectedVehicleId, setSelectedVehicleId] = useState<number | null>(null);
  const [checkoutResult, setCheckoutResult] = useState<any>(null);
  const [settlementMethod, setSettlementMethod] = useState<'cash' | 'card' | 'gcash' | 'grab_pay' | 'paymaya' | null>(null);
  const [selectedCheckoutMethod, setSelectedCheckoutMethod] = useState<'cash' | 'digital'>('cash');
  const [paymentError, setPaymentError] = useState('');
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [scanResult, setScanResult] = useState<{
    type: 'success' | 'error' | null;
    title: string;
    message: string;
  }>({ type: null, title: '', message: '' });

  const scanLineAnim = useRef(new Animated.Value(0)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const scanAnimationRef = useRef<Animated.CompositeAnimation | null>(null);
  const navigation = useNavigation();
  const { colors } = useTheme();
  const dispatch = useAppDispatch();
  const vehicles = useAppSelector((state) => state.vehicles.vehicles);
  const statusBarStyle = useStatusBarStyle();

  const isCameraVisible = scanMode !== 'walkin' || walkInPhase === 'scan';
  const isWalkInConfirmation = walkInPhase === 'confirmation';
  const flashlightIcon = flashOn ? 'flashlight' : 'flashlight-off';
  const flashlightAccessibilityState = { checked: flashOn };
  const bookingId = route.params?.bookingId;
  const walkInVehicles = walkInPreview?.vehicles?.length ? walkInPreview.vehicles : vehicles;
  const activeWalkInVehicles = walkInVehicles.filter((vehicle: any) => vehicle.isActive !== false);
  const walkInSession = walkInRental?.session;
  const walkInBooking = walkInRental?.booking;
  const walkInStartTime = walkInSession?.checkInTime || walkInSession?.startedAt
    || walkInSession?.startTime || walkInBooking?.startTime;
  const walkInHourlyRate = walkInSession?.agreedHourlyRate ?? walkInSession?.hourlyRate ?? walkInBooking?.hourlyRate ?? 0;

  useEffect(() => {
    if (scanMode === 'walkin') dispatch(getVehicles());
  }, [dispatch, scanMode]);

  useEffect(() => {
    const resumedSession = route.params?.walkInSession;
    if (!isResumingWalkIn || !route.params) return;
    const resumedSessionId = Number(route.params.sessionId);
    setWalkInRental({
      booking: {
        id: Number(route.params.bookingId),
        sessionId: resumedSessionId,
        listingTitle: route.params.listingTitle,
        listingAddress: route.params.listingAddress,
        hourlyRate: route.params.hourlyRate,
      },
      session: { ...resumedSession, id: resumedSessionId },
      qrData: '',
    });
    setWalkInCheckoutScan(false);
    setWalkInPhase('active');
    setScanned(true);
  }, [route.params, isResumingWalkIn]);

  useEffect(() => {
    if (activeWalkInVehicles.length && selectedVehicleId == null) {
      const defaultVehicle = activeWalkInVehicles.find((vehicle: any) => vehicle.isDefault)
        || activeWalkInVehicles[0];
      if (defaultVehicle) setSelectedVehicleId(Number(defaultVehicle.id));
    }
  }, [activeWalkInVehicles, selectedVehicleId]);

  const requestCameraPermission = React.useCallback(async () => {
    const { status } = await Camera.requestCameraPermissionsAsync();
    setHasPermission(status === 'granted');
  }, []);

  useEffect(() => {
    if (isCameraVisible && hasPermission === null) requestCameraPermission();
  }, [isCameraVisible, hasPermission, requestCameraPermission]);

  useEffect(() => {
    startScanAnimation();

    return () => {
      scanAnimationRef.current?.stop();
    };
  }, []);

  const startScanAnimation = () => {
    scanLineAnim.setValue(0);
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(scanLineAnim, {
          toValue: 1,
          duration: 2000,
          useNativeDriver: true,
          easing: Easing.inOut(Easing.ease),
        }),
        Animated.timing(scanLineAnim, {
          toValue: 0,
          duration: 2000,
          useNativeDriver: true,
          easing: Easing.inOut(Easing.ease),
        }),
      ])
    );
    scanAnimationRef.current = anim;
    anim.start();
  };

  const startPulseAnimation = () => {
    Animated.sequence([
      Animated.timing(pulseAnim, {
        toValue: 1.3,
        duration: 300,
        useNativeDriver: true,
      }),
      Animated.timing(pulseAnim, {
        toValue: 1,
        duration: 300,
        useNativeDriver: true,
      }),
    ]).start();
  };

  const handleBarCodeScanned = async ({ data }: { data: string }) => {
    if (scanned || loading) return;

    setScanned(true);
    setLoading(true);
    startPulseAnimation();

    try {
      if (scanMode === 'walkin') {
        if (walkInCheckoutScan && walkInRental) await handleWalkInCheckout(data);
        else await handleWalkInPreview(data);
      } else if (scanMode === 'checkin') {
        await handleCheckIn(data);
      } else if (scanMode === 'checkout') {
        if (!bookingId) {
          setScanResult({
            type: 'error',
            title: 'Check-out Error',
            message: 'No booking ID provided. Please go back and try again.',
          });
          return;
        }
        await handleCheckOut(Number(bookingId), data);
      } else {
        await handleGenericScan(data);
      }
    } catch (error: any) {
      setScanResult({
        type: 'error',
        title: 'Error',
        message: error.message || 'Something went wrong. Please try again.',
      });
    } finally {
      setLoading(false);
    }
  };

  const getCurrentCoordinates = async () => {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (permission.status !== 'granted') throw new Error('Allow location access to verify you are at the parking space.');
    const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    return { userLat: location.coords.latitude, userLon: location.coords.longitude };
  };

  const handleWalkInPreview = async (qrData: string) => {
    try {
      const response = await marketplaceAPI.previewWalkIn({ qrData, ...(await getCurrentCoordinates()) });
      setWalkInPreview({ ...response.data, qrData });
      setSelectedVehicleId(null);
      setWalkInPhase('preview');
    } catch (error: any) {
      const code = error?.response?.data?.code;
      const spaceUnavailable = code === 'LISTING_PAUSED' || code === 'SLOT_UNAVAILABLE';
      setScanResult({
        type: 'error',
        title: spaceUnavailable ? 'Space unavailable' : 'Couldn’t verify this QR code',
        message: getScannerErrorMessage(error, 'Scan the QR code again or ask the host for help.'),
      });
    }
  };

  const handleStartWalkIn = async () => {
    if (!walkInPreview || !selectedVehicleId) return;
    setLoading(true);
    try {
      const response = await marketplaceAPI.startWalkIn({
        qrData: walkInPreview.qrData,
        ...(await getCurrentCoordinates()),
        vehicleId: selectedVehicleId,
        expectedHourlyRate: Number(walkInPreview.hourlyRate ?? walkInPreview.listing?.price ?? 0),
      });
      const { booking, session, hourlyRate } = response.data;
      const listing = booking?.slot ?? session?.slot;
      setWalkInRental({
        booking: {
          ...booking,
          listingTitle: booking?.listingTitle || listing?.title || walkInPreview.listing?.title,
          listingAddress: booking?.listingAddress || listing?.address || walkInPreview.listing?.address,
          hourlyRate: booking?.hourlyRate ?? hourlyRate ?? walkInPreview.hourlyRate ?? walkInPreview.listing?.price,
        },
        session,
      });
      setWalkInPreview(null);
      setWalkInPhase('confirmation');
      setWalkInCheckoutScan(false);
      setScanned(true);
    } catch (error: any) {
      setScanResult({
        type: 'error',
        title: 'Rental did not start',
        message: getScannerErrorMessage(error, 'The space could not be reserved. Scan again to check availability.'),
      });
    } finally {
      setLoading(false);
    }
  };

  const handleWalkInCheckout = async (qrData: string) => {
    try {
      const sessionId = Number(walkInRental?.session?.id || walkInRental?.booking?.sessionId);
      if (!sessionId) throw new Error('Could not find the active rental session. Refresh your bookings and try again.');
      const response = await marketplaceAPI.qrCheckOut({ sessionId, qrData, paymentMethod: selectedCheckoutMethod });
      setCheckoutResult(response.data);
      setWalkInPhase('settlement');
      setWalkInCheckoutScan(false);
    } catch (error: any) {
      setScanResult({ type: 'error', title: 'Check-out failed', message: getScannerErrorMessage(error, 'Could not check out. Please try again.') });
      setWalkInCheckoutScan(false);
    }
  };

  const handleWalkInPayment = async (method: 'card' | 'gcash' | 'grab_pay' | 'paymaya') => {
    if (!checkoutResult) return;
    setSettlementMethod(method);
    setPaymentError('');
    setPaymentLoading(true);
    try {
      const sessionId = Number(walkInRental?.session?.id || walkInRental?.booking?.sessionId);
      const intent = await paymentAPI.createPaymentIntent({ sessionId, paymentMethod: method });
      const result = await completePayMongoCheckout(intent.data, method);
      if (result.status !== 'completed') throw new Error('Payment is still pending. Retry when you are ready.');
      setCheckoutResult((current: any) => ({ ...current, payment: result.payment || result, cashDueAmount: 0 }));
    } catch (error: any) {
      setPaymentError(error.response?.data?.error || error.message || 'Payment failed. Your rental is checked out and the balance is still due. You can retry.');
    } finally {
      setPaymentLoading(false);
    }
  };

  const handleCheckIn = async (qrData: string) => {
    try {
      let permission;
      try {
        permission = await Location.requestForegroundPermissionsAsync();
      } catch {
        setScanResult({
          type: 'error', title: 'Location Unavailable',
          message: 'Could not access your current location. Check your location settings and try again.',
        });
        return;
      }
      if (permission.status !== 'granted') {
        setScanResult({
          type: 'error', title: 'Location Permission Needed',
          message: 'Allow location access to check in at the parking spot.',
        });
        return;
      }
      let location;
      try {
        location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      } catch {
        setScanResult({
          type: 'error', title: 'Location Unavailable',
          message: 'Could not get your current location. Check your location settings and try again.',
        });
        return;
      }
      const response = await marketplaceAPI.qrCheckIn({
        qrData,
        bookingId: bookingId ? Number(bookingId) : undefined,
        userLat: location.coords.latitude,
        userLon: location.coords.longitude,
      });

      setScanResult({
        type: 'success',
        title: 'Check-in Successful!',
        message: `Session ID: ${response.data.session.id}\nYou're all set. Enjoy your parking!`,
      });
    } catch (error: any) {
      const details = error?.response?.data?.details;
      const errorMessage = Array.isArray(details) && details.length
        ? details.map((detail: { message?: string }) => detail.message).filter(Boolean).join('\n')
        : '';
      setScanResult({
        type: 'error',
        title: 'Check-in Failed',
        message: errorMessage || getScannerErrorMessage(error, 'Failed to check in. Please try again.'),
      });
    }
  };

  const handleCheckOut = async (id: number, qrData: string) => {
    try {
      const response = await marketplaceAPI.qrCheckOut({ bookingId: id, qrData });
      const { totalAmount, durationMinutes } = response.data;

      setScanResult({
        type: 'success',
        title: 'Check-out Successful!',
        message: `Duration: ${durationMinutes} minutes\nTotal: ₱${totalAmount.toFixed(2)}\n\nThank you for using ParkPal!`,
      });
    } catch (error: any) {
      setScanResult({
        type: 'error',
        title: 'Check-out Failed',
        message: getScannerErrorMessage(error, 'Failed to check out. Please try again.'),
      });
    }
  };

  const handleGenericScan = async (data: string) => {
    try {
      const parsed = parseQRData(data);

      if (parsed.valid) {
        setScanResult({
          type: 'success',
          title: 'QR Code Scanned',
          message: `Slot ID: ${parsed.slotId}\n\nWould you like to check in to this parking spot?`,
        });
      } else {
        setScanResult({
          type: 'error',
          title: 'Invalid QR Code',
          message: 'This QR code is not a valid ParkPal parking code. Please try scanning a ParkPal QR code.',
        });
      }
    } catch (error: any) {
      setScanResult({
        type: 'error',
        title: 'Scan Error',
        message: 'Could not read QR code data. Please try again.',
      });
    }
  };

  const parseQRData = (data: string): { valid: boolean; slotId?: string; error?: string } => {
    if (!data || typeof data !== 'string') {
      return { valid: false, error: 'Empty or invalid QR data' };
    }

    // Format: PARKNQ:slotId:timestamp:signature
    const parts = data.split(':');

    if (parts[0] === 'PARKNQ' && parts.length >= 2) {
      return { valid: true, slotId: parts[1] };
    }

    // Try parsing as JSON
    try {
      const json = JSON.parse(data);
      if (json.slotId || json.parkingSlotId || json.slot_id) {
        return { valid: true, slotId: json.slotId || json.parkingSlotId || json.slot_id };
      }
    } catch {}

    // Try as a direct slot ID (numeric)
    if (/^\d+$/.test(data.trim())) {
      return { valid: true, slotId: data.trim() };
    }

    return { valid: false, error: 'Unrecognized QR format' };
  };

  const handleRetry = () => {
    setScanResult({ type: null, title: '', message: '' });
    setScanned(false);
    if (scanMode === 'walkin' && walkInRental && walkInCheckoutScan === false) {
      setWalkInPhase('active');
    }
  };

  const handleFlashToggle = () => {
    setFlashOn((isOn) => !isOn);
  };

  const handleManualSubmit = async () => {
    if (!manualCode.trim()) return;
    handleBarCodeScanned({ data: manualCode.trim() });
  };

  const getHeaderTitle = () => {
    switch (scanMode) {
      case 'checkin':
        return 'Scan to Check In';
      case 'checkout':
        return 'Scan to Check Out';
      case 'walkin':
        if (!isCameraVisible) return 'Walk-In Rental';
        return walkInCheckoutScan ? 'Scan to Check Out' : 'Scan QR Code';
      default:
        return 'Scan QR Code';
    }
  };

  const getInstructionText = () => {
    if (loading) {
      return scanMode === 'checkout' || walkInCheckoutScan ? 'Processing check-out...' : 'Checking in...';
    }
    if (scanResult.type) {
      return scanResult.type === 'success' ? 'Scan complete!' : 'Scan failed';
    }
    switch (scanMode) {
      case 'checkin':
        return 'Scan the QR code at your parking spot';
      case 'checkout':
        return 'Scan the QR code to end your session';
      case 'walkin':
        return walkInCheckoutScan ? 'Scan the QR code at this space to end your rental' : 'Scan the QR code at the parking space';
      default:
        return 'Align QR code within the frame';
    }
  };

  const styles = React.useMemo(() => StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: '#000',
      justifyContent: 'center',
      alignItems: 'center',
    },
    overlay: {
      ...StyleSheet.absoluteFill,
      backgroundColor: 'rgba(0, 0, 0, 0.6)',
    },
    headerSafeArea: {
      backgroundColor: colors.appHeaderBackground,
    },
    scannerContent: {
      flex: 1,
    },
    headerButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: colors.headerActionBackground,
      justifyContent: 'center',
      alignItems: 'center',
      shadowColor: colors.headerActionShadow,
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.15,
      shadowRadius: 4,
      elevation: 3,
    },
    viewfinderContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    viewfinder: {
      width: SCAN_AREA_SIZE,
      height: SCAN_AREA_SIZE,
      position: 'relative',
    },
    corner: {
      position: 'absolute',
      width: 30,
      height: 30,
      borderColor: colors.secondary,
    },
    cornerTL: {
      top: 0,
      left: 0,
      borderTopWidth: 4,
      borderLeftWidth: 4,
    },
    cornerTR: {
      top: 0,
      right: 0,
      borderTopWidth: 4,
      borderRightWidth: 4,
    },
    cornerBL: {
      bottom: 0,
      left: 0,
      borderBottomWidth: 4,
      borderLeftWidth: 4,
    },
    cornerBR: {
      bottom: 0,
      right: 0,
      borderBottomWidth: 4,
      borderRightWidth: 4,
    },
    scanLine: {
      position: 'absolute',
      left: 10,
      right: 10,
      height: 2,
      backgroundColor: colors.secondary,
      shadowColor: colors.secondary,
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0.8,
      shadowRadius: 4,
    },
    loadingContainer: {
      ...StyleSheet.absoluteFill,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: 'rgba(0, 0, 0, 0.3)',
    },
    resultContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: spacing.xl,
    },
    resultCard: {
      width: '100%',
      borderRadius: 20,
      padding: spacing.xl,
      alignItems: 'center',
    },
    resultSuccess: {
      backgroundColor: 'rgba(16, 183, 127, 0.95)',
    },
    resultError: {
      backgroundColor: 'rgba(239, 68, 68, 0.95)',
    },
    resultIcon: {
      marginBottom: spacing.md,
    },
    resultTitle: {
      ...typography.h3,
      color: '#fff',
      fontSize: 22,
      fontWeight: '700',
      marginBottom: spacing.sm,
      textAlign: 'center',
    },
    resultTitleSuccess: {
      color: '#fff',
    },
    resultTitleError: {
      color: '#fff',
    },
    resultMessage: {
      ...typography.body,
      color: 'rgba(255, 255, 255, 0.9)',
      fontSize: 14,
      textAlign: 'center',
      lineHeight: 22,
      marginBottom: spacing.xl,
    },
    resultActions: {
      width: '100%',
      gap: spacing.sm,
    },
    resultButton: {
      paddingVertical: spacing.md,
      borderRadius: 12,
      alignItems: 'center',
    },
    resultButtonPrimary: {
      backgroundColor: colors.surface,
    },
    resultButtonPrimaryText: {
      ...typography.button,
      fontSize: 16,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    resultButtonSecondary: {
      backgroundColor: 'rgba(255, 255, 255, 0.2)',
      borderWidth: 1,
      borderColor: 'rgba(255, 255, 255, 0.4)',
    },
    resultButtonSecondaryText: {
      ...typography.button,
      fontSize: 16,
      fontWeight: '600',
      color: '#fff',
    },
    instructionsContainer: {
      alignItems: 'center',
      paddingVertical: spacing.xl,
    },
    instructionsText: {
      ...typography.body,
      color: '#fff',
      fontSize: 14,
      textAlign: 'center',
    },
    bottomControls: {
      flexDirection: 'row',
      justifyContent: 'space-around',
      alignItems: 'center',
      paddingHorizontal: spacing.xl,
      paddingBottom: spacing.lg,
    },
    controlButton: {
      alignItems: 'center',
      justifyContent: 'center',
      width: 60,
      minHeight: 48,
    },
    controlIcon: {
      marginBottom: 4,
    },
    controlLabel: {
      color: '#fff',
      fontSize: 12,
    },
    mainScanButton: {
      width: 80,
      height: 80,
      borderRadius: 40,
      backgroundColor: colors.primary,
      justifyContent: 'center',
      alignItems: 'center',
      borderWidth: 4,
      borderColor: '#fff',
    },
    permissionText: {
      ...typography.body,
      color: '#fff',
      textAlign: 'center',
      marginBottom: spacing.sm,
      marginTop: spacing.lg,
    },
    permissionSubtext: {
      ...typography.body,
      color: 'rgba(255,255,255,0.6)',
      textAlign: 'center',
      marginBottom: spacing.lg,
      fontSize: 13,
    },
    permissionButton: {
      backgroundColor: colors.primary,
      paddingHorizontal: spacing.xl,
      paddingVertical: spacing.md,
      borderRadius: 25,
    },
    permissionButtonText: {
      ...typography.button,
      color: '#fff',
    },
    manualEntryContainer: {
      paddingHorizontal: spacing.xl,
      paddingBottom: spacing.lg,
      alignItems: 'center',
    },
    manualEntryToggle: {
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.lg,
      borderRadius: 8,
      backgroundColor: 'rgba(255, 255, 255, 0.15)',
    },
    manualEntryToggleText: {
      color: '#fff',
      fontSize: 14,
      fontWeight: '600',
      textAlign: 'center',
    },
    manualEntryForm: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: spacing.md,
      width: '100%',
      gap: spacing.sm,
    },
    manualEntryInput: {
      flex: 1,
      backgroundColor: 'rgba(255, 255, 255, 0.15)',
      borderRadius: 8,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      color: '#fff',
      fontSize: 16,
      borderWidth: 1,
      borderColor: 'rgba(255, 255, 255, 0.3)',
    },
    manualEntrySubmit: {
      backgroundColor: colors.primary,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      borderRadius: 8,
    },
    manualEntrySubmitText: {
      color: '#fff',
      fontSize: 16,
      fontWeight: '700',
    },
    walkInTitle: { ...typography.h3, fontSize: 21, fontWeight: '700', textAlign: 'center', marginBottom: spacing.md },
    walkInBody: { ...typography.body, fontSize: 14, lineHeight: 21, marginBottom: spacing.sm },
    walkInLabel: { ...typography.body, fontSize: 14, fontWeight: '700', marginTop: spacing.md, marginBottom: spacing.sm },
    walkInTotal: { fontSize: 28, fontWeight: '800', textAlign: 'center', marginVertical: spacing.md },
    vehicleOption: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderRadius: 12, padding: spacing.md, marginBottom: spacing.sm },
    paymentOption: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, padding: spacing.md, marginBottom: spacing.sm },
    walkInAction: { paddingVertical: spacing.md, paddingHorizontal: spacing.lg, borderRadius: 12, alignItems: 'center', marginTop: spacing.sm },
    walkInActionText: { ...typography.button, color: '#fff', fontSize: 15, fontWeight: '700' },
    walkInCancel: { paddingVertical: spacing.md, alignItems: 'center' },
    walkInCancelText: { ...typography.button, fontSize: 14, fontWeight: '600' },
    paymentError: { ...typography.body, fontSize: 13, lineHeight: 19, marginVertical: spacing.sm },
  }), [colors]);

  if (isCameraVisible && hasPermission === null) {
    return (
      <View style={styles.container}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.permissionText}>Requesting camera permission...</Text>
      </View>
    );
  }

  if (isCameraVisible && hasPermission === false) {
    return (
      <View style={styles.container}>
        <Text style={styles.permissionText}>No access to camera</Text>
        <Text style={styles.permissionSubtext}>
          Please enable camera permissions in your device settings.
        </Text>
        <TouchableOpacity style={styles.permissionButton} onPress={requestCameraPermission}>
          <Text style={styles.permissionButtonText}>Grant Permission</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle={`${statusBarStyle}-content`} />

      {isCameraVisible && (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={flashOn}
          onBarcodeScanned={scanned ? undefined : handleBarCodeScanned}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        />
      )}

      <View style={styles.overlay}>
        <SafeAreaView style={styles.headerSafeArea} edges={['top']}>
          <AppHeader
            title={getHeaderTitle()}
            onBack={() => navigation.goBack()}
            rightAction={isCameraVisible ? (
              <TouchableOpacity
                accessibilityRole="switch"
                accessibilityLabel="Camera flashlight"
                accessibilityState={flashlightAccessibilityState}
                onPress={handleFlashToggle}
                style={styles.headerButton}
                hitSlop={2}
              >
                <MaterialCommunityIcons name={flashlightIcon} size={24} color={colors.primaryDark} />
              </TouchableOpacity>
            ) : undefined}
          />
        </SafeAreaView>

        <View style={styles.scannerContent}>
          {scanMode === 'walkin' && walkInPhase === 'preview' && walkInPreview && (
            <View style={styles.resultContainer}>
              <View style={[styles.resultCard, { backgroundColor: colors.surface, alignItems: 'stretch' }]}>
                <Text style={[styles.walkInTitle, { color: colors.textPrimary }]}>Confirm this space</Text>
                <Text style={[styles.walkInBody, { color: colors.textPrimary, fontWeight: '700' }]}>{walkInPreview.listing?.title || walkInPreview.listing?.address || 'Bookable parking space'}</Text>
                {!!walkInPreview.listing?.address && <Text style={[styles.walkInBody, { color: colors.textSecondary }]}>{walkInPreview.listing.address}</Text>}
                <Text style={[styles.walkInBody, { color: colors.textPrimary, marginTop: spacing.md }]}>₱{Number(walkInPreview.hourlyRate ?? walkInPreview.listing?.price ?? 0).toFixed(2)} per hour · maximum 12 hours</Text>
                <Text style={[styles.walkInLabel, { color: colors.textPrimary }]}>Choose a saved vehicle</Text>
                {activeWalkInVehicles.map((vehicle: any) => (
                  <TouchableOpacity key={String(vehicle.id)} accessibilityRole="radio" accessibilityState={{ selected: Number(vehicle.id) === selectedVehicleId }} style={[styles.vehicleOption, { borderColor: Number(vehicle.id) === selectedVehicleId ? colors.primary : colors.border }]} onPress={() => setSelectedVehicleId(Number(vehicle.id))}>
                    <MaterialCommunityIcons name="car-outline" size={22} color={colors.primary} />
                    <Text style={[styles.walkInBody, { color: colors.textPrimary, flex: 1 }]}>{vehicle.make} {vehicle.model} · {vehicle.licensePlate || vehicle.plate}</Text>
                    {Number(vehicle.id) === selectedVehicleId && <MaterialCommunityIcons name="check-circle" size={20} color={colors.primary} />}
                  </TouchableOpacity>
                ))}
                {!activeWalkInVehicles.length && <Text style={[styles.walkInBody, { color: colors.textSecondary }]}>Add an active vehicle before starting a rental.</Text>}
                <TouchableOpacity disabled={!selectedVehicleId || loading} style={[styles.walkInAction, { backgroundColor: colors.primary, opacity: !selectedVehicleId || loading ? 0.55 : 1 }]} onPress={handleStartWalkIn}>
                  {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.walkInActionText}>Start rental now</Text>}
                </TouchableOpacity>
                <TouchableOpacity style={styles.walkInCancel} onPress={() => { setWalkInPreview(null); setWalkInPhase('scan'); setScanned(false); }}><Text style={[styles.walkInCancelText, { color: colors.textSecondary }]}>Cancel</Text></TouchableOpacity>
              </View>
            </View>
          )}

          {scanMode === 'walkin' && (walkInPhase === 'active' || isWalkInConfirmation) && walkInRental && (
            <View style={styles.resultContainer}>
              <View style={[styles.resultCard, { backgroundColor: colors.surface, alignItems: 'stretch' }]}>
                <MaterialCommunityIcons name="car-clock" size={42} color={colors.primary} style={{ alignSelf: 'center' }} />
                <Text style={[styles.walkInTitle, { color: colors.textPrimary }]}>Rental is active</Text>
                <Text style={[styles.walkInBody, { color: colors.textPrimary, fontWeight: '700' }]}>
                  {walkInBooking?.listingTitle || walkInBooking?.listingAddress || 'Parking space'}
                </Text>
                <Text style={[styles.walkInBody, { color: colors.textSecondary }]}>
                  Started {new Date(walkInStartTime || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ₱{Number(walkInHourlyRate).toFixed(2)}/hour
                </Text>
                {isWalkInConfirmation ? (
                  <>
                    <Text style={[styles.walkInBody, { color: colors.textSecondary }]}>Check out from My Bookings within 12 hours to stop billing and clear the space.</Text>
                    <TouchableOpacity accessibilityRole="button" style={[styles.walkInAction, { backgroundColor: colors.primary, minHeight: 48 }]} onPress={() => navigation.goBack()}>
                      <Text style={styles.walkInActionText}>Done</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <>
                    <Text style={[styles.walkInBody, { color: colors.textSecondary }]}>Checkout within 12 hours to stop billing and clear the space.</Text>
                    <TouchableOpacity style={[styles.walkInAction, { backgroundColor: colors.primary }]} onPress={() => { setSelectedCheckoutMethod('cash'); setWalkInCheckoutScan(true); setWalkInPhase('scan'); setScanned(false); }}><Text style={styles.walkInActionText}>Check out · Pay cash</Text></TouchableOpacity>
                    <TouchableOpacity style={[styles.walkInAction, { backgroundColor: colors.secondary }]} onPress={() => { setSelectedCheckoutMethod('digital'); setWalkInCheckoutScan(true); setWalkInPhase('scan'); setScanned(false); }}><Text style={styles.walkInActionText}>Check out · Pay digitally</Text></TouchableOpacity>
                  </>
                )}
              </View>
            </View>
          )}

          {scanMode === 'walkin' && walkInPhase === 'settlement' && checkoutResult && (
            <View style={styles.resultContainer}>
              <View style={[styles.resultCard, { backgroundColor: colors.surface, alignItems: 'stretch' }]}>
                <MaterialCommunityIcons name="check-circle-outline" size={42} color={colors.primaryDark} style={{ alignSelf: 'center' }} />
                <Text style={[styles.walkInTitle, { color: colors.textPrimary }]}>Checked out</Text>
                <Text style={[styles.walkInBody, { color: colors.textSecondary }]}>Actual use: {checkoutResult.durationMinutes ?? '—'} minutes</Text>
                <Text style={[styles.walkInTotal, { color: colors.textPrimary }]}>₱{Number(checkoutResult.totalAmount || 0).toFixed(2)}</Text>
                {selectedCheckoutMethod === 'cash' ? (
                  <Text style={[styles.walkInBody, { color: colors.textSecondary, textAlign: 'center' }]}>Cash due to the host: ₱{Number(checkoutResult.cashDueAmount ?? checkoutResult.totalAmount ?? 0).toFixed(2)}</Text>
                ) : (
                  <>
                    <Text style={[styles.walkInLabel, { color: colors.textPrimary }]}>Choose digital payment</Text>
                    {checkoutResult.payment?.status === 'completed' ? <Text style={[styles.walkInBody, { color: colors.primary, textAlign: 'center' }]}>Digital payment complete</Text> : (['card', 'gcash', 'grab_pay', 'paymaya'] as const).map((method) => <TouchableOpacity key={method} disabled={paymentLoading} style={[styles.paymentOption, { borderColor: settlementMethod === method ? colors.primary : colors.border }]} onPress={() => handleWalkInPayment(method)}><Text style={[styles.walkInBody, { color: colors.textPrimary, textTransform: 'capitalize', flex: 1 }]}>{method === 'grab_pay' ? 'GrabPay' : method === 'paymaya' ? 'Maya' : method === 'gcash' ? 'GCash' : 'Card'}</Text>{paymentLoading && settlementMethod === method ? <ActivityIndicator color={colors.primary} /> : <MaterialCommunityIcons name="chevron-right" size={20} color={colors.textSecondary} />}</TouchableOpacity>)}
                    {!!paymentError && <Text style={[styles.paymentError, { color: colors.error || '#ef4444' }]}>{paymentError}</Text>}
                    <Text style={[styles.walkInBody, { color: colors.textSecondary, textAlign: 'center' }]}>Unpaid balance stays due. Retry a digital method if payment does not complete.</Text>
                  </>
                )}
                <TouchableOpacity style={[styles.walkInAction, { backgroundColor: colors.primary, marginTop: spacing.md }]} onPress={() => navigation.navigate('MainTabs' as never)}><Text style={styles.walkInActionText}>Done</Text></TouchableOpacity>
              </View>
            </View>
          )}

          {!scanResult.type && (
            isCameraVisible ? <View style={styles.viewfinderContainer}>
              <Animated.View
                style={[
                  styles.viewfinder,
                  loading && { transform: [{ scale: pulseAnim }] },
                ]}
              >
                <View style={[styles.corner, styles.cornerTL]} />
                <View style={[styles.corner, styles.cornerTR]} />
                <View style={[styles.corner, styles.cornerBL]} />
                <View style={[styles.corner, styles.cornerBR]} />

                {!loading && (
                  <Animated.View
                    style={[
                      styles.scanLine,
                      {
                        transform: [
                          {
                            translateY: scanLineAnim.interpolate({
                              inputRange: [0, 1],
                              outputRange: [-SCAN_AREA_SIZE / 2, SCAN_AREA_SIZE / 2],
                            }),
                          },
                        ],
                      },
                    ]}
                  />
                )}

                {loading && (
                  <View style={styles.loadingContainer}>
                    <ActivityIndicator size="large" color={colors.secondary} />
                  </View>
                )}
              </Animated.View>
            </View> : null
          )}

          {scanResult.type && (
            <View style={styles.resultContainer}>
              <View
                style={[
                  styles.resultCard,
                  scanResult.type === 'success' ? styles.resultSuccess : styles.resultError,
                ]}
              >
                <MaterialCommunityIcons
                  name={scanResult.type === 'success' ? 'check-circle-outline' : 'alert-circle-outline'}
                  size={48}
                  color={colors.black}
                  style={styles.resultIcon}
                />
                <Text
                  style={[
                    styles.resultTitle,
                    scanResult.type === 'success' ? styles.resultTitleSuccess : styles.resultTitleError,
                  ]}
                >
                  {scanResult.title}
                </Text>
                <Text style={styles.resultMessage}>{scanResult.message}</Text>

                <View style={styles.resultActions}>
                  {scanResult.type === 'error' && (
                    <TouchableOpacity
                      style={[styles.resultButton, styles.resultButtonPrimary]}
                      onPress={handleRetry}
                    >
                      <Text style={styles.resultButtonPrimaryText}>Try Again</Text>
                    </TouchableOpacity>
                  )}

                  {scanResult.type === 'success' && scanMode === 'checkin' && (
                    <TouchableOpacity
                      style={[styles.resultButton, styles.resultButtonPrimary]}
                      onPress={() => navigation.goBack()}
                    >
                      <Text style={styles.resultButtonPrimaryText}>Done</Text>
                    </TouchableOpacity>
                  )}

                  {scanResult.type === 'success' && scanMode === 'checkout' && (
                    <TouchableOpacity
                      style={[styles.resultButton, styles.resultButtonPrimary]}
                      onPress={() => navigation.navigate('MainTabs' as never)}
                    >
                      <Text style={styles.resultButtonPrimaryText}>Back to Home</Text>
                    </TouchableOpacity>
                  )}

                  {scanResult.type === 'success' && scanMode === 'generic' && (
                    <TouchableOpacity
                      style={[styles.resultButton, styles.resultButtonPrimary]}
                      onPress={handleRetry}
                    >
                      <Text style={styles.resultButtonPrimaryText}>Scan Another</Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    style={[styles.resultButton, styles.resultButtonSecondary]}
                    onPress={() => navigation.goBack()}
                  >
                    <Text style={styles.resultButtonSecondaryText}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          )}

          {isCameraVisible && <View style={styles.instructionsContainer}>
            <Text style={styles.instructionsText}>{getInstructionText()}</Text>
          </View>}

          {!scanResult.type && isCameraVisible && (
            <View style={styles.bottomControls}>
              <TouchableOpacity
                accessibilityRole="switch"
                accessibilityLabel="Camera flashlight"
                accessibilityState={flashlightAccessibilityState}
                style={styles.controlButton}
                onPress={handleFlashToggle}
              >
                <MaterialCommunityIcons name={flashlightIcon} size={24} color={colors.white} style={styles.controlIcon} />
                <Text style={styles.controlLabel}>Flash</Text>
              </TouchableOpacity>

              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Scan QR code"
                accessibilityState={{ busy: loading }}
                style={styles.mainScanButton}
                onPress={() => setScanned(false)}
              >
                {loading
                  ? <ActivityIndicator color={colors.black} />
                  : <MaterialCommunityIcons name="qrcode-scan" size={32} color={colors.black} />}
              </TouchableOpacity>

              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Cancel"
                style={styles.controlButton}
                onPress={() => scanMode === 'walkin' && walkInCheckoutScan
                  ? (setWalkInCheckoutScan(false), setWalkInPhase('active'), setScanned(true))
                  : navigation.goBack()}
              >
                <MaterialCommunityIcons name="close" size={24} color={colors.white} style={styles.controlIcon} />
                <Text style={styles.controlLabel}>Cancel</Text>
              </TouchableOpacity>
            </View>
          )}

          {isCameraVisible && !scanResult.type && !loading && (
            <View style={styles.manualEntryContainer}>
              <TouchableOpacity
                style={styles.manualEntryToggle}
                onPress={() => setShowManualEntry(!showManualEntry)}
              >
                <Text style={styles.manualEntryToggleText}>
                  {showManualEntry ? 'Hide Manual Entry' : 'Enter Code Manually'}
                </Text>
              </TouchableOpacity>

              {showManualEntry && (
                <View style={styles.manualEntryForm}>
                  <TextInput
                    style={styles.manualEntryInput}
                    placeholder="Enter code or session ID"
                    placeholderTextColor="rgba(255,255,255,0.5)"
                    value={manualCode}
                    onChangeText={setManualCode}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <TouchableOpacity
                    style={styles.manualEntrySubmit}
                    onPress={handleManualSubmit}
                  >
                    <Text style={styles.manualEntrySubmitText}>Submit</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}
        </View>
      </View>
    </View>
  );
};
