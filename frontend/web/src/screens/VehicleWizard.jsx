import React, { useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { YEARS, CAR_MAKES, CAR_COLORS, COUNTRY_FORMATS } from './vehicleWizardData';

const optionsWithCurrent = (options, current) => current && !options.includes(current) ? [current, ...options] : options;

export default function VehicleWizard({ vehicle, editing, onCancel, onSave }) {
  const [values, setValues] = useState({ ...vehicle });
  const [step, setStep] = useState(1);
  const [country, setCountry] = useState(() => COUNTRY_FORMATS.find((item) => item.validation(vehicle.licensePlate))?.code || 'PH');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const format = COUNTRY_FORMATS.find((item) => item.code === country);
  const models = CAR_MAKES.find((item) => item.name === values.make)?.models || [];
  const legacyPlate = editing && values.licensePlate === vehicle.licensePlate;
  const valid = step === 1 ? Boolean(values.year && values.make && values.model) : step === 2 ? Boolean(values.color) : Boolean(values.licensePlate && (legacyPlate || format.validation(values.licensePlate)));
  const update = (key, value) => setValues((current) => ({ ...current, [key]: value }));
  const handlePlate = (text) => {
    const upper = text.toUpperCase();
    if (country === 'PH') {
      const clean = upper.replace(/[^A-Z0-9]/g, '').slice(0, 7);
      update('licensePlate', clean.length > 3 ? `${clean.slice(0, 3)}-${clean.slice(3)}` : clean);
    } else if (country === 'US') update('licensePlate', upper.replace(/[^A-Z0-9]/g, ''));
    else update('licensePlate', upper.replace(/[^A-Z0-9-]/g, ''));
  };
  const submit = async (event) => {
    event.preventDefault();
    if (!valid || submitting.current) return;
    if (step < 3) { setStep(step + 1); setError(''); return; }
    submitting.current = true;
    setSaving(true);
    setError('');
    try { await onSave(values); }
    catch (err) {
      const detail = err?.response?.data?.error || err?.response?.data?.message;
      setError(typeof detail === 'string' ? detail : detail?.message || 'Could not save this vehicle.');
    } finally { submitting.current = false; setSaving(false); }
  };
  return <Dialog open onClose={() => !saving && onCancel()} fullWidth maxWidth="sm">
    <Box component="form" onSubmit={submit}>
      <DialogTitle>{editing ? 'Edit vehicle' : 'Add a vehicle'}</DialogTitle>
      <DialogContent>
        <Typography color="text.secondary" sx={{ mb: 2 }}>Step {step} of 3 · {['Vehicle details', 'Color', 'License details'][step - 1]}</Typography>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {step === 1 && <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField select required label="Year" value={values.year} onChange={(e) => update('year', e.target.value)}>{optionsWithCurrent(YEARS.map(String), values.year).map((year) => <MenuItem key={year} value={year}>{year}</MenuItem>)}</TextField>
          <TextField select required label="Make" value={values.make} onChange={(e) => setValues((current) => ({ ...current, make: e.target.value, model: '' }))}>{optionsWithCurrent(CAR_MAKES.map((item) => item.name), values.make).map((make) => <MenuItem key={make} value={make}>{make}</MenuItem>)}</TextField>
          <TextField select required label="Model" value={values.model} disabled={!values.make} onChange={(e) => update('model', e.target.value)}>{optionsWithCurrent(models, values.model).map((model) => <MenuItem key={model} value={model}>{model}</MenuItem>)}</TextField>
        </Stack>}
        {step === 2 && <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography>Choose your vehicle’s color.</Typography>
          <TextField select required label="Color" value={values.color} onChange={(e) => update('color', e.target.value)}>{optionsWithCurrent(CAR_COLORS.map((item) => item.name), values.color).map((color) => <MenuItem key={color} value={color}>{color}</MenuItem>)}</TextField>
        </Stack>}
        {step === 3 && <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField select label="Plate country" value={country} onChange={(e) => setCountry(e.target.value)}>{COUNTRY_FORMATS.map((item) => <MenuItem key={item.code} value={item.code}>{item.name}</MenuItem>)}</TextField>
          <TextField required label="License plate" value={values.licensePlate} onChange={(e) => handlePlate(e.target.value)} inputProps={{ maxLength: 15 }} error={Boolean(values.licensePlate && !legacyPlate && !format.validation(values.licensePlate))} helperText={values.licensePlate && !legacyPlate && !format.validation(values.licensePlate) ? `Enter a valid plate for ${format.name}. Format: ${format.placeholder}` : `Format: ${format.placeholder}`} />
          <FormControlLabel control={<Checkbox checked={Boolean(values.isDefault)} onChange={(e) => update('isDefault', e.target.checked)} />} label="Set as default vehicle" />
          <Typography variant="body2" color="text.secondary">Your default vehicle is pre-selected when booking.</Typography>
        </Stack>}
      </DialogContent>
      <DialogActions sx={{ p: 2, flexWrap: 'wrap' }}>
        <Button onClick={step === 1 ? onCancel : () => { setStep(step - 1); setError(''); }} disabled={saving}>{step === 1 ? 'Cancel' : 'Back'}</Button>
        <Button type="submit" variant="contained" disabled={!valid || saving}>{saving ? 'Saving…' : step === 3 ? 'Save vehicle' : 'Next'}</Button>
      </DialogActions>
    </Box>
  </Dialog>;
}
