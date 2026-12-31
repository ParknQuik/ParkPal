import { configureStore } from '@reduxjs/toolkit';
import authReducer, {
  login,
  changeRequiredPassword,
  signup,
  logout,
  checkAuth,
  refreshCurrentProfile,
  updateUserProfile,
  applyUploadedProfile,
  clearError,
  setToken,
  setUser,
  sessionInvalidated,
} from '../authSlice';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { REHYDRATE } from 'redux-persist';
import { authAPI } from '../../../services/api';
import { sessionStorage } from '../../../services/sessionStorage';

// jest.Mock AsyncStorage
jest.mock('@react-native-async-storage/async-storage');
jest.mock('../../../services/sessionStorage', () => ({
  sessionStorage: {
    save: jest.fn().mockResolvedValue(undefined),
    updateUser: jest.fn().mockResolvedValue(undefined),
    getToken: jest.fn().mockResolvedValue(null),
    getUser: jest.fn().mockResolvedValue(null),
    clear: jest.fn().mockResolvedValue(undefined),
  },
}));

// jest.Mock API
jest.mock('../../../services/api', () => ({
  authAPI: {
    login: jest.fn(),
    changePassword: jest.fn(),
    signup: jest.fn(),
    updateProfile: jest.fn(),
    getCurrentUser: jest.fn(),
  },
}));

describe('authSlice', () => {
  let store: any;

  beforeEach(() => {
    store = configureStore({
      reducer: {
        auth: authReducer,
      },
    });
    jest.clearAllMocks();
  });

  describe('initial state', () => {
    it('should have correct initial state', () => {
      const state = store.getState().auth;
      expect(state).toEqual({
        user: null,
        token: null,
        isAuthenticated: false,
        loading: false,
        checkingAuth: false,
        error: null,
      });
    });
  });

  describe('refreshCurrentProfile', () => {
    const driver = {
      id: '7',
      name: 'Driver',
      email: 'driver@example.com',
      totalBookings: 2,
      totalSpent: 100,
      activeSince: '2026-01-01',
      profileImageUrl: 'old-photo.jpg',
    };

    beforeEach(() => {
      store.dispatch(setUser(driver));
      store.dispatch(setToken('driver-session'));
    });

    it('merges the server profile into Redux and storage without setting the global auth spinner', async () => {
      (authAPI.getCurrentUser as jest.Mock).mockResolvedValue({ data: { id: 7, name: 'Updated', profileImageUrl: null } });
      (sessionStorage.updateUser as jest.Mock).mockResolvedValueOnce(true);
      const refresh = store.dispatch(refreshCurrentProfile());
      expect(store.getState().auth.checkingAuth).toBe(false);

      await refresh.unwrap();
      const updated = { ...driver, name: 'Updated', profileImageUrl: null };
      expect(authAPI.getCurrentUser).toHaveBeenCalledTimes(1);
      expect(sessionStorage.updateUser).toHaveBeenCalledWith(updated, 'driver-session', driver);
      expect(store.getState().auth.user).toEqual(updated);
    });

    it('discards a response that arrives after account replacement', async () => {
      let finishRefresh!: (response: unknown) => void;
      (authAPI.getCurrentUser as jest.Mock).mockReturnValue(new Promise((resolve) => { finishRefresh = resolve; }));
      const refresh = store.dispatch(refreshCurrentProfile());
      const otherDriver = { ...driver, id: '8', name: 'Other driver' };
      store.dispatch(setUser(otherDriver));
      store.dispatch(setToken('replacement-session'));
      finishRefresh({ data: { id: 7, name: 'Previous driver profile' } });

      await expect(refresh.unwrap()).resolves.toBeNull();
      expect(sessionStorage.updateUser).not.toHaveBeenCalled();
      expect(store.getState().auth.user).toEqual(otherDriver);
    });

    it('returns a recoverable error without replacing logged-in state', async () => {
      (authAPI.getCurrentUser as jest.Mock).mockRejectedValue(new Error('Connection failed'));
      await expect(store.dispatch(refreshCurrentProfile()).unwrap()).rejects.toMatchObject({ message: 'Connection failed' });
      expect(store.getState().auth).toMatchObject({
        isAuthenticated: true, user: driver, error: null, checkingAuth: false,
      });
    });

    it('does not overwrite a newer profile photo in the same session', async () => {
      let finishRefresh!: (response: unknown) => void;
      (authAPI.getCurrentUser as jest.Mock).mockReturnValue(new Promise((resolve) => { finishRefresh = resolve; }));
      const refresh = store.dispatch(refreshCurrentProfile());
      await store.dispatch(applyUploadedProfile({ profileImageUrl: 'new-photo.jpg' })).unwrap();
      finishRefresh({ data: { id: 7, profileImageUrl: 'old-photo.jpg' } });

      await expect(refresh.unwrap()).resolves.toBeNull();
      expect(sessionStorage.updateUser).toHaveBeenCalledTimes(1);
      expect(store.getState().auth.user.profileImageUrl).toBe('new-photo.jpg');
    });

    it('preserves session invalidation when the request expires', async () => {
      (authAPI.getCurrentUser as jest.Mock).mockImplementation(async () => {
        store.dispatch(sessionInvalidated());
        throw { response: { status: 401 } };
      });
      await expect(store.dispatch(refreshCurrentProfile()).unwrap()).resolves.toBeNull();
      expect(store.getState().auth).toMatchObject({ isAuthenticated: false, user: null, token: null });
    });
  });

  describe('required password change', () => {
    const user = { id: '7', name: 'Bryan', email: 'bryan@example.com', mustChangePassword: true, canHost: true, totalBookings: 0, totalSpent: 0, activeSince: '2026-01-01' };
    const passwords = { oldPassword: 'Temporary7', newPassword: 'Replacement8' };
    beforeEach(() => {
      store.dispatch(setUser(user));
      store.dispatch(setToken('session'));
      (authAPI.changePassword as jest.Mock).mockResolvedValue({ data: {} });
      (sessionStorage.updateUser as jest.Mock).mockResolvedValue(true);
    });

    it('preserves required-change and hosting fields through login, restoration, and profile refresh', async () => {
      (authAPI.login as jest.Mock).mockResolvedValue({ data: { user, token: 'session' } });
      await store.dispatch(login({ email: user.email, password: passwords.oldPassword, remember: true })).unwrap();
      expect(sessionStorage.save).toHaveBeenCalledWith('session', user, true);
      (sessionStorage.getToken as jest.Mock).mockResolvedValueOnce('session');
      (sessionStorage.getUser as jest.Mock).mockResolvedValueOnce(JSON.stringify(user));
      await store.dispatch(checkAuth()).unwrap();
      (authAPI.getCurrentUser as jest.Mock).mockResolvedValue({ data: { id: '7', name: 'Updated' } });
      await store.dispatch(refreshCurrentProfile()).unwrap();
      expect(store.getState().auth.user).toMatchObject({ mustChangePassword: true, canHost: true, name: 'Updated' });
    });

    it('persists the successful change before releasing the gate', async () => {
      let finish!: (value: boolean) => void;
      (sessionStorage.updateUser as jest.Mock).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
      const pending = store.dispatch(changeRequiredPassword(passwords));
      await Promise.resolve();
      expect(store.getState().auth.user.mustChangePassword).toBe(true);
      finish(true);
      await pending.unwrap();
      expect(authAPI.changePassword).toHaveBeenCalledWith(passwords.oldPassword, passwords.newPassword);
      expect(sessionStorage.updateUser).toHaveBeenCalledWith({ ...user, mustChangePassword: false }, 'session', user);
      expect(store.getState().auth.user).toMatchObject({ mustChangePassword: false, canHost: true });
    });

    it.each([
      { response: { status: 401, data: { error: 'Current password is incorrect' } } },
      { response: { status: 400, data: { error: 'Password was exposed in a breach' } } },
      new Error('Network unavailable'),
    ])('retains the session and gate on rejected requests', async failure => {
      (authAPI.changePassword as jest.Mock).mockRejectedValueOnce(failure);
      await expect(store.dispatch(changeRequiredPassword(passwords)).unwrap()).rejects.toBeTruthy();
      expect(store.getState().auth.user.mustChangePassword).toBe(true);
      expect(sessionStorage.updateUser).not.toHaveBeenCalled();
    });

    it('retains the gate if local persistence fails', async () => {
      (sessionStorage.updateUser as jest.Mock).mockRejectedValueOnce(new Error('Storage unavailable'));
      await expect(store.dispatch(changeRequiredPassword(passwords)).unwrap()).rejects.toBeTruthy();
      expect(store.getState().auth.user.mustChangePassword).toBe(true);
    });

    it('discards completion after signing out', async () => {
      let finish!: (value: unknown) => void;
      (authAPI.changePassword as jest.Mock).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
      const pending = store.dispatch(changeRequiredPassword(passwords));
      await store.dispatch(logout()).unwrap();
      finish({ data: {} });
      await expect(pending.unwrap()).rejects.toBeTruthy();
      expect(store.getState().auth.isAuthenticated).toBe(false);
      expect(sessionStorage.updateUser).not.toHaveBeenCalled();
    });
  });

  describe('login', () => {
    const mockUser = {
      id: 1,
      name: 'Test User',
      email: 'test@example.com',
    };
    const mockToken = 'mock-jwt-token';

    it('should handle successful login', async () => {
      (authAPI.login as jest.Mock).mockResolvedValue({
        data: { user: mockUser, token: mockToken },
      });

      (AsyncStorage.setItem as jest.Mock).mockResolvedValue(undefined);

      await store.dispatch(
        login({ email: 'test@example.com', password: 'password123' })
      );

      const state = store.getState().auth;
      expect(state.isAuthenticated).toBe(true);
      expect(state.user).toEqual(mockUser);
      expect(state.token).toBe(mockToken);
      expect(state.loading).toBe(false);
      expect(state.error).toBe(null);

      expect(sessionStorage.save).toHaveBeenCalledWith(mockToken, mockUser, false);
    });

    it('should handle login failure', async () => {
      const errorMessage = 'Invalid credentials';
      (authAPI.login as jest.Mock).mockRejectedValue(new Error(errorMessage));

      await store.dispatch(
        login({ email: 'test@example.com', password: 'wrong' })
      );

      const state = store.getState().auth;
      expect(state.isAuthenticated).toBe(false);
      expect(state.user).toBe(null);
      expect(state.token).toBe(null);
      expect(state.loading).toBe(false);
      expect(state.error).toBe(errorMessage);
    });

    it('should set loading state during login', () => {
      const promise = store.dispatch(
        login({ email: 'test@example.com', password: 'password123' })
      );

      const state = store.getState().auth;
      expect(state.loading).toBe(true);
    });
  });

  describe('signup', () => {
    const mockUser = {
      id: 1,
      name: 'New User',
      email: 'new@example.com',
    };
    const mockToken = 'mock-jwt-token';

    it('should handle successful signup', async () => {
      (authAPI.signup as jest.Mock).mockResolvedValue({
        data: { user: mockUser, token: mockToken },
      });

      (AsyncStorage.setItem as jest.Mock).mockResolvedValue(undefined);

      await store.dispatch(
        signup({
          name: 'New User',
          email: 'new@example.com',
          password: 'password123',
        })
      );

      const state = store.getState().auth;
      expect(state.isAuthenticated).toBe(true);
      expect(state.user).toEqual(mockUser);
      expect(state.token).toBe(mockToken);
      expect(state.loading).toBe(false);
      expect(state.error).toBe(null);
    });

    it('should handle signup failure', async () => {
      const errorMessage = 'Email already exists';
      (authAPI.signup as jest.Mock).mockRejectedValue(new Error(errorMessage));

      await store.dispatch(
        signup({
          name: 'New User',
          email: 'existing@example.com',
          password: 'password123',
        })
      );

      const state = store.getState().auth;
      expect(state.isAuthenticated).toBe(false);
      expect(state.error).toBe(errorMessage);
    });

    it('should use backend signup error messages from 400 responses', async () => {
      (authAPI.signup as jest.Mock).mockRejectedValue({
        response: {
          status: 400,
          data: {
            error: 'User already exists',
          },
        },
        message: 'Request failed with status code 400',
      });

      await store.dispatch(
        signup({
          name: 'New User',
          email: 'existing@example.com',
          password: 'Password1',
        })
      );

      const state = store.getState().auth;
      expect(state.isAuthenticated).toBe(false);
      expect(state.error).toBe('User already exists');
    });

    it('should use backend signup validation detail messages from 400 responses', async () => {
      (authAPI.signup as jest.Mock).mockRejectedValue({
        response: {
          status: 400,
          data: {
            details: [
              { message: 'Name must be at least 2 characters' },
              { message: 'Password must contain at least one uppercase letter, one lowercase letter, and one number' },
            ],
          },
        },
        message: 'Request failed with status code 400',
      });

      await store.dispatch(
        signup({
          name: 'A',
          email: 'new@example.com',
          password: 'password123',
        })
      );

      const state = store.getState().auth;
      expect(state.isAuthenticated).toBe(false);
      expect(state.error).toBe(
        'Name must be at least 2 characters\nPassword must contain at least one uppercase letter, one lowercase letter, and one number'
      );
    });
  });

  describe('logout', () => {
    it('should clear user data on logout', async () => {
      // First set some user data
      const mockUser = {
        id: 1,
        name: 'Test User',
        email: 'test@example.com',
      };
      const mockToken = 'mock-jwt-token';

      (authAPI.login as jest.Mock).mockResolvedValue({
        data: { user: mockUser, token: mockToken },
      });

      await store.dispatch(
        login({ email: 'test@example.com', password: 'password123' })
      );

      // Then logout
      (AsyncStorage.removeItem as jest.Mock).mockResolvedValue(undefined);

      await store.dispatch(logout());

      const state = store.getState().auth;
      expect(state.user).toBe(null);
      expect(state.token).toBe(null);
      expect(state.isAuthenticated).toBe(false);

      expect(sessionStorage.clear).toHaveBeenCalled();
    });
  });

  describe('checkAuth', () => {
    it('should restore auth state from storage', async () => {
      const mockUser = {
        id: 1,
        name: 'Test User',
        email: 'test@example.com',
      };
      const mockToken = 'mock-jwt-token';

      (sessionStorage.getToken as jest.Mock).mockResolvedValue(mockToken);
      (sessionStorage.getUser as jest.Mock).mockResolvedValue(JSON.stringify(mockUser));

      await store.dispatch(checkAuth());

      const state = store.getState().auth;
      expect(state.isAuthenticated).toBe(true);
      expect(state.user).toEqual(mockUser);
      expect(state.token).toBe(mockToken);
      expect(state.checkingAuth).toBe(false);
    });

    it('should handle missing auth data', async () => {
      (sessionStorage.getToken as jest.Mock).mockResolvedValue(null);
      (sessionStorage.getUser as jest.Mock).mockResolvedValue(null);

      await store.dispatch(checkAuth());

      const state = store.getState().auth;
      expect(state.isAuthenticated).toBe(false);
      expect(state.user).toBe(null);
      expect(state.token).toBe(null);
      expect(state.checkingAuth).toBe(false);
    });

    it('should reset transient auth flags when persisted state rehydrates', () => {
      store.dispatch(
        {
          type: REHYDRATE,
          key: 'root',
          payload: {
            auth: {
              user: null,
              token: null,
              isAuthenticated: false,
              loading: true,
              checkingAuth: true,
              error: 'stale error',
            },
          },
        } as any
      );

      const state = store.getState().auth;
      expect(state.loading).toBe(false);
      expect(state.checkingAuth).toBe(false);
      expect(state.error).toBe(null);
    });

    it('should set checkingAuth while restoring auth state', () => {
      (AsyncStorage.getItem as jest.Mock).mockReturnValue(new Promise(() => {}));

      store.dispatch(checkAuth());

      const state = store.getState().auth;
      expect(state.checkingAuth).toBe(true);
      expect(state.loading).toBe(false);
      expect(state.error).toBe(null);
    });
  });

  describe('updateUserProfile', () => {
    it('should update user profile successfully', async () => {
      const updatedUser = {
        id: 1,
        name: 'Updated Name',
        email: 'test@example.com',
        phone: '+1234567890',
      };

      (authAPI.updateProfile as jest.Mock).mockResolvedValue({
        data: updatedUser,
      });
      (sessionStorage.getToken as jest.Mock).mockResolvedValue('mock-jwt-token');

      (AsyncStorage.setItem as jest.Mock).mockResolvedValue(undefined);

      await store.dispatch(
        updateUserProfile({ name: 'Updated Name', phone: '+1234567890' })
      );

      const state = store.getState().auth;
      expect(state.user).toEqual(updatedUser);
      expect(state.loading).toBe(false);
      expect(state.error).toBe(null);

      expect(sessionStorage.updateUser).toHaveBeenCalledWith(updatedUser);
    });

    it('should handle profile update failure', async () => {
      const errorMessage = 'Update failed';
      (authAPI.updateProfile as jest.Mock).mockRejectedValue(
        new Error(errorMessage)
      );

      await store.dispatch(
        updateUserProfile({ name: 'Updated Name', phone: null })
      );

      const state = store.getState().auth;
      expect(state.error).toBe(errorMessage);
      expect(state.loading).toBe(false);
    });
  });

  describe('applyUploadedProfile', () => {
    it('merges the confirmed profile into Redux and the active session', async () => {
      store.dispatch({ type: 'auth/setUser', payload: {
        id: '1', email: 'test@example.com', name: 'Original', totalBookings: 2,
      } });
      await store.dispatch(applyUploadedProfile({ name: 'Updated', profileImageUrl: 'https://cdn.example/photo.jpg' }));
      const expected = {
        id: '1', email: 'test@example.com', name: 'Updated', totalBookings: 2,
        profileImageUrl: 'https://cdn.example/photo.jpg',
      };
      expect(store.getState().auth.user).toEqual(expected);
      expect(sessionStorage.updateUser).toHaveBeenCalledWith(expected);
    });
  });

  describe('clearError', () => {
    it('should clear error state', async () => {
      // First create an error
      (authAPI.login as jest.Mock).mockRejectedValue(
        new Error('Login failed')
      );

      await store.dispatch(
        login({ email: 'test@example.com', password: 'wrong' })
      );

      let state = store.getState().auth;
      expect(state.error).toBe('Login failed');

      // Then clear it
      store.dispatch(clearError());

      state = store.getState().auth;
      expect(state.error).toBe(null);
    });
  });
});
