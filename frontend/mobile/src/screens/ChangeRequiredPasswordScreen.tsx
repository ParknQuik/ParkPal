import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Input } from '../components/Input';
import { Button } from '../components/Button';
import { useTheme } from '../context/ThemeContext';
import { useAppDispatch } from '../store';
import { changeRequiredPassword, logout } from '../store/slices/authSlice';
import { validatePassword } from '../utils/helpers';
import { spacing, typography } from '../theme';

export const ChangeRequiredPasswordScreen: React.FC = () => {
  const { colors } = useTheme();
  const dispatch = useAppDispatch();
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    const validation = validatePassword(newPassword);
    if (!oldPassword) return setError('Enter your temporary password.');
    if (!validation.valid) return setError(validation.message || 'Choose a stronger password.');
    if (oldPassword === newPassword) return setError('Choose a different password from your temporary password.');
    if (newPassword !== confirmation) return setError('Passwords do not match.');
    setError('');
    setBusy(true);
    try {
      await dispatch(changeRequiredPassword({ oldPassword, newPassword })).unwrap();
      setOldPassword(''); setNewPassword(''); setConfirmation('');
    } catch (failure) {
      setError(typeof failure === 'string' ? failure : 'Unable to change password. Please try again.');
    } finally { setBusy(false); }
  };

  const signOut = async () => {
    setBusy(true);
    try {
      await dispatch(logout()).unwrap();
      setOldPassword(''); setNewPassword(''); setConfirmation('');
    } catch { setError('Unable to sign out. Please try again.'); }
    finally { setBusy(false); }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, padding: spacing.xl, justifyContent: 'center' }}>
          <Text accessibilityRole="header" style={{ ...typography.h3, color: colors.textPrimary, marginBottom: spacing.lg }}>Choose your own password</Text>
          <Text style={{ ...typography.body, color: colors.textSecondary, marginBottom: spacing.xl }}>Before using ParknQuik, replace your temporary password. Use 8–72 characters with uppercase and lowercase letters and a number.</Text>
          <Input label="Temporary password" placeholder="Temporary password" value={oldPassword} onChangeText={setOldPassword} secureTextEntry autoCapitalize="none" autoComplete="off" />
          <Input label="New password" placeholder="New password" value={newPassword} onChangeText={setNewPassword} secureTextEntry autoCapitalize="none" autoComplete="off" />
          <Input label="Confirm new password" placeholder="Confirm new password" value={confirmation} onChangeText={setConfirmation} secureTextEntry autoCapitalize="none" autoComplete="off" />
          {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: colors.error, marginBottom: spacing.lg }}>{error}</Text>}
          <Button title="Save password" onPress={submit} loading={busy} disabled={busy} />
          <Button title="Sign out" variant="text" onPress={signOut} disabled={busy} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};
