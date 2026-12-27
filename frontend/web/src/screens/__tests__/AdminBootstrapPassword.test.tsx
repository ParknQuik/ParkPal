import { beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { render, screen, waitFor } from '../../test/utils';
import api from '../../api';
import AdminBootstrapPassword from '../AdminBootstrapPassword';

vi.mock('../../api');

const renderPasswordChange = (user: { role: string; canHost?: boolean }) => {
  localStorage.setItem('token', 'test-token');
  localStorage.setItem('user', JSON.stringify({ id: 1, name: 'Test User', email: 'test@example.com', mustChangePassword: true, ...user }));
  window.history.replaceState({}, '', '/change-password');
  render(<Routes>
    <Route path="/change-password" element={<AdminBootstrapPassword />} />
    <Route path="/host-dashboard" element={<div>Host dashboard</div>} />
    <Route path="/search" element={<div>Driver search</div>} />
    <Route path="/admin-dashboard" element={<div>Admin dashboard</div>} />
    <Route path="/admin-mfa" element={<div>Admin MFA</div>} />
  </Routes>);
};

describe('required password change', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.clearAllMocks();
  });

  it.each([
    [{ role: 'driver', canHost: true }, 'Host dashboard'],
    [{ role: 'driver', canHost: false }, 'Driver search'],
    [{ role: 'host' }, 'Host dashboard'],
    [{ role: 'admin' }, 'Admin dashboard'],
  ])('changes a temporary password and routes %j to %s', async (account, destination) => {
    vi.mocked(api.put).mockResolvedValueOnce({ data: {} });
    renderPasswordChange(account);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Temporary password/i), 'Temporary123!');
    await user.type(screen.getByLabelText(/New password/i), 'Private123!');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    await waitFor(() => expect(screen.getByText(destination)).toBeInTheDocument());
    expect(api.put).toHaveBeenCalledWith('/auth/password', { oldPassword: 'Temporary123!', newPassword: 'Private123!' });
    expect(JSON.parse(localStorage.getItem('user') || '{}').mustChangePassword).toBe(false);
  });

  it('sends an admin to MFA after changing the password when MFA is required', async () => {
    sessionStorage.setItem('admin-mfa-required', 'true');
    vi.mocked(api.put).mockResolvedValueOnce({ data: {} });
    renderPasswordChange({ role: 'admin' });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Temporary password/i), 'Temporary123!');
    await user.type(screen.getByLabelText(/New password/i), 'Private123!');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    await waitFor(() => expect(screen.getByText('Admin MFA')).toBeInTheDocument());
  });
});
