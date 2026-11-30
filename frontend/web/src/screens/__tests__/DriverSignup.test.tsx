import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '../../test/utils';
import userEvent from '@testing-library/user-event';
import DriverSetup from '../DriverSignup';
import api from '../../api';

vi.mock('../../api', () => ({
  default: { post: vi.fn() },
  handleApiError: (error: Error) => error.message,
}));

describe('driver setup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/driver-setup');
  });

  it('asks for an invitation when the fragment has no token', () => {
    render(<DriverSetup />);
    expect(screen.getByText(/open the setup link from your invitation email/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /create driver account/i })).toBeNull();
  });

  it('removes the fragment and submits the token only with the setup form', async () => {
    window.history.replaceState(null, '', '/driver-setup#token=setup-secret');
    vi.mocked(api.post).mockResolvedValueOnce({ data: {} });
    const user = userEvent.setup();
    render(<DriverSetup />);
    await waitFor(() => expect(window.location.hash).toBe(''));
    await user.type(screen.getByLabelText(/your name/i), 'Test Driver');
    await user.type(screen.getByLabelText(/create password/i), 'ExampleSecret953!');
    await user.click(screen.getByRole('button', { name: 'Create driver account' }));
    expect(api.post).toHaveBeenCalledWith('/auth/driver-setup', {
      token: 'setup-secret', name: 'Test Driver', password: 'ExampleSecret953!',
    });
    expect(await screen.findByText(/your account is ready/i)).toBeInTheDocument();
  });

  it('shows an API failure without losing the form', async () => {
    window.history.replaceState(null, '', '/driver-setup#token=setup-secret');
    vi.mocked(api.post).mockRejectedValueOnce(new Error('Setup failed'));
    const user = userEvent.setup();
    render(<DriverSetup />);
    await user.type(screen.getByLabelText(/your name/i), 'Test Driver');
    await user.type(screen.getByLabelText(/create password/i), 'ExampleSecret953!');
    await user.click(screen.getByRole('button', { name: 'Create driver account' }));
    expect(await screen.findByText('Setup failed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create driver account' })).toBeEnabled();
  });
});
