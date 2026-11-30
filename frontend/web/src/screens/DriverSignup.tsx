import { FormEvent, useEffect, useState } from 'react';
import { Alert, Box, Button, Container, TextField, Typography } from '@mui/material';
import { Link, useLocation } from 'react-router-dom';
import api, { handleApiError } from '../api';

export function DriverInvitationRequest() {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get('email');
    setPending(true);
    setError('');
    try {
      const response = await api.post('/auth/driver-invitation', { email });
      setMessage(response.data.message);
    } catch (cause) {
      setError(handleApiError(cause));
    } finally {
      setPending(false);
    }
  }

  if (message) return <Alert severity="info" sx={{ mt: 3 }}>{message}</Alert>;
  return (
    <Box component="form" onSubmit={submit} sx={{ mt: 3 }}>
      {error && <Alert severity="error">{error}</Alert>}
      <TextField fullWidth required name="email" type="email" autoComplete="email" label="Invited email address" margin="normal" />
      <Button fullWidth variant="contained" type="submit" disabled={pending}>Email me a setup link</Button>
    </Box>
  );
}

export default function DriverSetup() {
  const location = useLocation();
  const [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get('token'));
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (token) window.history.replaceState(window.history.state, '', location.pathname + location.search);
  }, [token, location.pathname, location.search]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError('');
    setPending(true);
    try {
      await api.post('/auth/driver-setup', { token, name: form.get('name'), password: form.get('password') });
      setDone(true);
    } catch (cause) {
      setError(handleApiError(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <Container maxWidth="sm" sx={{ py: 7 }}>
      <Typography variant="h4" component="h1" gutterBottom>Set up your driver account</Typography>
      {done ? <Alert severity="success">Your account is ready. <Link to="/login">Sign in</Link></Alert>
        : !token ? <Alert severity="warning">Open the setup link from your invitation email.</Alert>
        : <Box component="form" onSubmit={submit}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField fullWidth required name="name" label="Your name" autoComplete="name" margin="normal" inputProps={{ minLength: 2, maxLength: 100 }} />
          <TextField fullWidth required name="password" type="password" label="Create password" autoComplete="new-password" margin="normal"
            inputProps={{ minLength: 8, maxLength: 72 }} helperText="Use 8–72 characters, including upper and lower case letters and a number." />
          <Button variant="contained" type="submit" disabled={pending}>Create driver account</Button>
        </Box>}
    </Container>
  );
}
