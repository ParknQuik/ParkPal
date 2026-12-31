import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';
import { ChangeRequiredPasswordScreen } from '../../screens/ChangeRequiredPasswordScreen';

const mockDispatch = jest.fn();
jest.mock('../../store', () => ({ useAppDispatch: () => mockDispatch }));
jest.mock('../../store/slices/authSlice', () => ({
  changeRequiredPassword: (payload: unknown) => ({ type: 'password', payload }),
  logout: () => ({ type: 'logout' }),
}));
jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({ colors: require('../../theme/colors').lightColors }),
}));
jest.mock('../../components/Button', () => ({
  Button: ({ title, onPress, disabled }: any) => {
    const { Pressable, Text } = require('react-native');
    return <Pressable onPress={onPress} disabled={disabled}><Text>{title}</Text></Pressable>;
  },
}));

const fill = async (screen: Awaited<ReturnType<typeof render>>, next = 'Replacement8', confirmation = next) => {
  await fireEvent.changeText(screen.getByPlaceholderText('Temporary password'), 'Temporary7');
  await fireEvent.changeText(screen.getByPlaceholderText('New password'), next);
  await fireEvent.changeText(screen.getByPlaceholderText('Confirm new password'), confirmation);
};

describe('required password screen', () => {
  beforeEach(() => { mockDispatch.mockReset(); });

  it('validates missing, weak, reused, and mismatched passwords before submitting', async () => {
    const screen = await render(<ChangeRequiredPasswordScreen />);
    await fireEvent.press(screen.getByText('Save password'));
    expect(screen.getByText('Enter your temporary password.')).toBeTruthy();
    await fill(screen, 'short');
    await fireEvent.press(screen.getByText('Save password'));
    expect(screen.getByText('Password must be at least 8 characters')).toBeTruthy();
    await fill(screen, 'Temporary7');
    await fireEvent.press(screen.getByText('Save password'));
    expect(screen.getByText('Choose a different password from your temporary password.')).toBeTruthy();
    await fill(screen, 'Replacement8', 'different');
    await fireEvent.press(screen.getByText('Save password'));
    expect(screen.getByText('Passwords do not match.')).toBeTruthy();
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it.each(['Current password is incorrect', 'Password was exposed in a breach', 'Network unavailable'])('shows a submission error and allows retry: %s', async error => {
    mockDispatch.mockReturnValue({ unwrap: () => Promise.reject(error) });
    const screen = await render(<ChangeRequiredPasswordScreen />);
    await fill(screen);
    await fireEvent.press(screen.getByText('Save password'));
    expect(screen.getByText(error)).toBeTruthy();
    expect(screen.getByText('Choose your own password')).toBeTruthy();
    mockDispatch.mockReturnValue({ unwrap: () => Promise.resolve() });
    await fireEvent.press(screen.getByText('Save password'));
    expect(mockDispatch).toHaveBeenLastCalledWith({ type: 'password', payload: { oldPassword: 'Temporary7', newPassword: 'Replacement8' } });
    expect(screen.getByPlaceholderText('New password').props.value).toBe('');
  });

  it('signs out and clears local password inputs', async () => {
    mockDispatch.mockReturnValue({ unwrap: () => Promise.resolve() });
    const screen = await render(<ChangeRequiredPasswordScreen />);
    await fill(screen);
    await fireEvent.press(screen.getByText('Sign out'));
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'logout' });
    expect(screen.getByPlaceholderText('Temporary password').props.value).toBe('');
  });
});
