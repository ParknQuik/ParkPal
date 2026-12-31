import { createSlice, createAsyncThunk, original, PayloadAction } from '@reduxjs/toolkit';
import { REHYDRATE } from 'redux-persist';
import { AuthState, User } from '../../types';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { sessionStorage } from '../../services/sessionStorage';
import { authAPI } from '../../services/api';
import { notificationService } from '../../services/notifications';

const initialState: AuthState = {
  user: null,
  token: null,
  isAuthenticated: false,
  loading: false,
  checkingAuth: false,
  error: null,
};

const normalizeAuthError = (error: unknown, fallbackMessage: string): string => {
  const responseData = (error as { response?: { data?: unknown } })?.response?.data;

  if (responseData && typeof responseData === 'object') {
    const data = responseData as {
      error?: unknown;
      details?: Array<{ message?: unknown }>;
    };

    if (typeof data.error === 'string' && data.error.trim()) {
      return data.error;
    }

    if (Array.isArray(data.details)) {
      const detailMessages = data.details
        .map((detail) => detail.message)
        .filter((message): message is string => typeof message === 'string' && Boolean(message.trim()));

      if (detailMessages.length > 0) {
        return detailMessages.join('\n');
      }
    }
  }

  const message = (error as { message?: unknown })?.message;
  return typeof message === 'string' && message.trim() ? message : fallbackMessage;
};

export const login = createAsyncThunk(
  'auth/login',
  async (credentials: { email: string; password: string; remember?: boolean }, { rejectWithValue }) => {
    try {
      const response = await authAPI.login(credentials.email, credentials.password);

      const { token, user } = response.data;

      await sessionStorage.save(token, user, credentials.remember ?? false);

      return { user, token };
    } catch (error) {
      return rejectWithValue(normalizeAuthError(error, 'Login failed'));
    }
  }
);

export const signup = createAsyncThunk(
  'auth/signup',
  async (data: { email: string; password: string; name: string }, { rejectWithValue }) => {
    try {
      const response = await authAPI.signup(data.name, data.email, data.password);

      const { token, user } = response.data;

      await sessionStorage.save(token, user, true);

      return { user, token };
    } catch (error) {
      return rejectWithValue(normalizeAuthError(error, 'Signup failed'));
    }
  }
);

export const logout = createAsyncThunk('auth/logout', async () => {
  await sessionStorage.clear();
});

export const checkAuth = createAsyncThunk('auth/checkAuth', async () => {
  const token = await sessionStorage.getToken();
  const userStr = await sessionStorage.getUser();

  if (token && userStr) {
    const user = JSON.parse(userStr);
    return { user, token };
  }

  throw new Error('Not authenticated');
});

export const refreshCurrentProfile = createAsyncThunk(
  'auth/refreshCurrentProfile',
  async (_, { getState }) => {
    const { user, token } = (getState() as { auth: AuthState }).auth;
    if (!user || !token) return null;
    const currentUser = () => {
      const auth = (getState() as { auth: AuthState }).auth;
      return auth.token === token ? auth.user : null;
    };

    try {
      const response = await authAPI.getCurrentUser();
      if (currentUser() !== user || String(response.data?.id) !== String(user.id)) return null;
      const updatedUser = { ...user, ...response.data, id: user.id } as User;
      const stored = await sessionStorage.updateUser(updatedUser, token, user);
      return stored ? { user: updatedUser, token, previousUser: user } : null;
    } catch (error) {
      if (currentUser() !== user || (error as { response?: { status?: number } }).response?.status === 401) {
        return null;
      }
      throw new Error(normalizeAuthError(error, 'Unable to refresh your profile'));
    }
  }
);

// Persist before releasing the navigation gate; ignore completions from another session.
export const changeRequiredPassword = createAsyncThunk(
  'auth/changeRequiredPassword',
  async (data: { oldPassword: string; newPassword: string }, { getState, rejectWithValue }) => {
    const { user, token } = (getState() as { auth: AuthState }).auth;
    if (!user || !token) return rejectWithValue('Please sign in again.');
    try {
      await authAPI.changePassword(data.oldPassword, data.newPassword);
      const current = (getState() as { auth: AuthState }).auth;
      if (current.token !== token || current.user !== user) throw new Error('Your session changed. Please sign in again.');
      const updatedUser = { ...user, mustChangePassword: false };
      if (!await sessionStorage.updateUser(updatedUser, token, user)) throw new Error('Your session changed. Please sign in again.');
      return { user: updatedUser, token, previousUser: user };
    } catch (error) {
      return rejectWithValue(normalizeAuthError(error, 'Unable to change password. Please try again.'));
    }
  }
);

export const updateUserProfile = createAsyncThunk(
  'auth/updateProfile',
  async (data: { name: string; phone: string | null; profileImageUrl?: string }, { getState }) => {
    const response = await authAPI.updateProfile(data);
    const updatedUser = { ...(getState() as { auth: AuthState }).auth.user, ...response.data };

    await sessionStorage.updateUser(updatedUser);

    return updatedUser;
  }
);

export const applyUploadedProfile = createAsyncThunk(
  'auth/applyUploadedProfile',
  async (updatedFields: Partial<Omit<User, 'id'>> & { id?: string | number }, { getState }) => {
    const currentUser = (getState() as { auth: AuthState }).auth.user;
    if (!currentUser) throw new Error('No active user');
    const updatedUser = { ...currentUser, ...updatedFields,
      id: updatedFields.id == null ? currentUser.id : String(updatedFields.id) };
    await sessionStorage.updateUser(updatedUser);
    return updatedUser;
  }
);

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setUser: (state, action: PayloadAction<User>) => {
      state.user = action.payload;
      state.isAuthenticated = true;
    },
    setToken: (state, action: PayloadAction<string>) => {
      state.token = action.payload;
    },
    clearError: (state) => {
      state.error = null;
    },
    sessionInvalidated: (state) => {
      state.user = null;
      state.token = null;
      state.isAuthenticated = false;
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(REHYDRATE, (state) => {
      state.loading = false;
      state.checkingAuth = false;
      state.error = null;
    });

    // Login
    builder.addCase(login.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(login.fulfilled, (state, action) => {
      state.loading = false;
      state.isAuthenticated = true;
      state.user = action.payload.user;
      state.token = action.payload.token;

      (async () => {
        try {
          const pushToken = await notificationService.getPushToken();
          if (pushToken) {
            ;
            await AsyncStorage.setItem('pushToken', pushToken);
          }
        } catch (error) {
          ;
        }
      })();
    });
    builder.addCase(login.rejected, (state, action) => {
      state.loading = false;
      state.error = (action.payload as string | undefined) || action.error.message || 'Login failed';
    });

    // Signup
    builder.addCase(signup.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(signup.fulfilled, (state, action) => {
      state.loading = false;
      state.isAuthenticated = true;
      state.user = action.payload.user;
      state.token = action.payload.token;

      (async () => {
        try {
          const pushToken = await notificationService.getPushToken();
          if (pushToken) {
            ;
            await AsyncStorage.setItem('pushToken', pushToken);
          }
        } catch (error) {
          ;
        }
      })();
    });
    builder.addCase(signup.rejected, (state, action) => {
      state.loading = false;
      state.error = (action.payload as string | undefined) || action.error.message || 'Signup failed';
    });

    // Logout
    builder.addCase(logout.fulfilled, (state) => {
      state.user = null;
      state.token = null;
      state.isAuthenticated = false;
    });

    // Check Auth
    builder.addCase(checkAuth.pending, (state) => {
      state.checkingAuth = true;
      state.error = null;
    });
    builder.addCase(checkAuth.fulfilled, (state, action) => {
      state.checkingAuth = false;
      state.isAuthenticated = true;
      state.user = action.payload.user;
      state.token = action.payload.token;
    });
    builder.addCase(checkAuth.rejected, (state) => {
      state.checkingAuth = false;
      state.isAuthenticated = false;
      state.user = null;
      state.token = null;
    });

    builder.addCase(refreshCurrentProfile.fulfilled, (state, { payload }) => {
      if (payload && state.token === payload.token && original(state)?.user === payload.previousUser) {
        state.user = payload.user;
      }
    });

    builder.addCase(changeRequiredPassword.fulfilled, (state, { payload }) => {
      if (state.token === payload.token && original(state)?.user === payload.previousUser) state.user = payload.user;
    });

    // Update Profile
    builder.addCase(updateUserProfile.pending, (state) => {
      state.loading = true;
      state.error = null;
    });
    builder.addCase(updateUserProfile.fulfilled, (state, action) => {
      state.loading = false;
      state.user = action.payload;
    });
    builder.addCase(updateUserProfile.rejected, (state, action) => {
      state.loading = false;
      state.error = action.error.message || 'Failed to update profile';
    });
    builder.addCase(applyUploadedProfile.fulfilled, (state, action) => {
      state.user = action.payload;
    });
  },
});

export const { clearError, setUser, setToken, sessionInvalidated } = authSlice.actions;
export default authSlice.reducer;
