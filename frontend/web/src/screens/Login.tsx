import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Box, TextField, Button, Typography, Container, Alert, Tab, Tabs } from '@mui/material';
import { useAuth } from '../contexts/AuthContext';
import { loginSchema, registerSchema, LoginFormData, RegisterFormData } from '../schemas/auth.schema';
import { DriverInvitationRequest } from './DriverSignup';
import SocialSignIn from '../components/SocialSignIn';

const Login: React.FC = () => {
	const navigate = useNavigate();
	const location = useLocation();
	const { login, register: registerUser, socialLogin, isLoading } = useAuth();
	const [tab, setTab] = useState<number>(0);
	const [error, setError] = useState<string>('');

	const {
		register: registerLogin,
		handleSubmit: handleSubmitLogin,
		formState: { errors: loginErrors },
		reset: resetLogin,
	} = useForm<LoginFormData>({
		resolver: zodResolver(loginSchema),
		mode: 'onBlur',
	});

	const {
		register: registerRegister,
		handleSubmit: handleSubmitRegister,
		formState: { errors: registerErrors },
		reset: resetRegister,
	} = useForm<RegisterFormData>({
		resolver: zodResolver(registerSchema),
		mode: 'onBlur',
	});

	// Clear form when tab changes
	useEffect(() => {
		resetLogin();
		resetRegister();
		setError('');
	}, [tab, resetLogin, resetRegister]);

	const onLoginSubmit = async (data: LoginFormData) => {
		setError('');

		try {
			const nextStep = await login(data.email, data.password);
			navigate(nextStep === 'password' ? '/admin-password' : nextStep === 'mfa' ? '/admin-mfa' : (new URLSearchParams(location.search).get('returnTo') || '/'), { replace: true });
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Login failed');
		}
	};

	const onRegisterSubmit = async (data: RegisterFormData) => {
		setError('');

		try {
			await registerUser(data.name, data.email, data.password);
			navigate(new URLSearchParams(location.search).get('returnTo') || '/', { replace: true });
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Registration failed');
		}
	};

	const onSocialToken = async (provider: 'google' | 'apple' | 'facebook', token: string, profile?: { fullName?: string; email?: string }) => {
		setError('');
		try {
			const nextStep = await socialLogin(provider, token, profile);
			if (nextStep === 'password') { navigate('/admin-password', { replace: true }); return; }
			if (nextStep === 'mfa') { navigate('/admin-mfa', { replace: true }); return; }
			const returnTo = new URLSearchParams(location.search).get('returnTo');
			navigate(returnTo?.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/', { replace: true });
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Sign-in failed');
		}
	};

	return (
		<Container maxWidth="sm">
			<Box sx={{ mt: 8, mb: 4 }}>
				<Typography variant="h3" component="h1" align="center" gutterBottom>
					ParknQuik
				</Typography>
				<Typography variant="subtitle1" component="p" align="center" color="text.secondary" gutterBottom>
					Find and list parking spaces
				</Typography>

				<Box sx={{ borderBottom: 1, borderColor: 'divider', mt: 4 }}>
					<Tabs value={tab} onChange={(_e, v) => setTab(v)} centered>
						<Tab label="Login" />
						<Tab label="Register" />
					</Tabs>
				</Box>

				{error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}

				{tab === 0 ? (
					<Box component="form" onSubmit={handleSubmitLogin(onLoginSubmit)} sx={{ mt: 3 }}>
						<TextField
							fullWidth
							label="Email"
							type="email"
							{...registerLogin('email')}
							error={!!loginErrors.email}
							helperText={loginErrors.email?.message}
							margin="normal"
						/>
						<TextField
							fullWidth
							label="Password"
							type="password"
							{...registerLogin('password')}
							error={!!loginErrors.password}
							helperText={loginErrors.password?.message}
							margin="normal"
						/>
						<Button
							fullWidth
							type="submit"
							variant="contained"
							size="large"
							sx={{ mt: 3 }}
							disabled={isLoading}
						>
							{isLoading ? 'Logging in...' : 'Login'}
						</Button>
					</Box>
				) : import.meta.env.VITE_APP_ENV === 'development' ? <DriverInvitationRequest /> : (
					<Box component="form" onSubmit={handleSubmitRegister(onRegisterSubmit)} sx={{ mt: 3 }}>
						<TextField
							fullWidth
							label="Name"
							{...registerRegister('name')}
							error={!!registerErrors.name}
							helperText={registerErrors.name?.message}
							margin="normal"
						/>
						<TextField
							fullWidth
							label="Email"
							type="email"
							{...registerRegister('email')}
							error={!!registerErrors.email}
							helperText={registerErrors.email?.message}
			margin="normal"
						/>
						<TextField
							fullWidth
							label="Password"
							type="password"
							{...registerRegister('password')}
							error={!!registerErrors.password}
							helperText={registerErrors.password?.message}
							margin="normal"
						/>
						<Button
							fullWidth
							type="submit"
							variant="contained"
							size="large"
							sx={{ mt: 3 }}
							disabled={isLoading}
						>
							{isLoading ? 'Creating account...' : 'Register'}
						</Button>
					</Box>
				)}
				<SocialSignIn onToken={onSocialToken} onError={setError} disabled={isLoading} />
			</Box>
		</Container>
	);
};

export default Login;
