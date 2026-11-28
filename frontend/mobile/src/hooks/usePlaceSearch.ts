import { useCallback, useEffect, useRef, useState } from 'react';
import { marketplaceAPI } from '../services/api';
import type { PlaceSearchResult, PlaceSuggestion } from '../types';

export type PlaceProvider = 'google' | 'geoapify';
type PlaceMatch = PlaceSuggestion | PlaceSearchResult;
export const PLACE_LOADING_NOTICE = 'Looking up places…';
const EMPTY_NOTICE = 'No places found. Try adding a city or province.';
const OFFLINE_NOTICE = 'Place search needs an internet connection.';

// These tokens group requests for billing and are never used for authentication.
const createSessionToken = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
  const value = Math.floor(Math.random() * 16);
  return (char === 'x' ? value : (value & 3) | 8).toString(16);
});

const lookupFailure = (error: unknown, resolving = false) => {
  if ((error as { response?: { status?: number } } | undefined)?.response?.status === 429) {
    return 'Place searches are busy. Please try again later.';
  }
  return resolving ? 'Unable to open this place. Edit your search to try again.' : 'Unable to look up places. Please try again.';
};

export function usePlaceSearch(provider: PlaceProvider, isConnected: boolean) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [lookup, setLookup] = useState<{ places?: PlaceMatch[]; notice?: string }>({});
  const queryRef = useRef('');
  const generation = useRef(0);
  const token = useRef<string | null>(null);
  const pendingGeoapify = useRef<string | null>(null);

  const reset = useCallback(() => {
    generation.current += 1;
    pendingGeoapify.current = null;
    setLookup({});
  }, []);

  const change = useCallback((next: string) => {
    if (queryRef.current !== next) {
      reset();
      queryRef.current = next;
      setQuery(next);
    }
    if (!next.trim()) token.current = null;
    setOpen(true);
  }, [reset]);

  const close = useCallback(() => {
    reset();
    token.current = null;
    setOpen(false);
  }, [reset]);

  useEffect(() => {
    if (!isConnected) {
      reset();
      token.current = null;
    }
  }, [isConnected, reset]);

  useEffect(() => {
    const q = query.trim();
    if (provider !== 'google' || !open || !isConnected || q.length < 3) return;
    const request = generation.current;
    setLookup({ notice: PLACE_LOADING_NOTICE });
    const timeout = setTimeout(async () => {
      if (request !== generation.current) return;
      try {
        token.current ??= createSessionToken();
        const { data: { data: { suggestions } } } = await marketplaceAPI.autocompletePlaces(q, token.current);
        if (request === generation.current) setLookup(suggestions.length ? { places: suggestions } : { notice: EMPTY_NOTICE });
      } catch (error) {
        if (request === generation.current) setLookup({ notice: lookupFailure(error) });
      }
    }, 400);
    return () => clearTimeout(timeout);
  }, [isConnected, open, provider, query]);

  useEffect(() => () => { generation.current += 1; }, []);

  const submit = async (text = queryRef.current) => {
    change(text);
    const q = text.trim();
    if (provider !== 'geoapify' || !q || !isConnected || pendingGeoapify.current === q) return;
    const request = ++generation.current;
    if (q.length < 2 || q.length > 120) {
      setLookup({ notice: 'Enter 2 to 120 characters to find a place.' });
      return;
    }
    pendingGeoapify.current = q;
    setLookup({ notice: PLACE_LOADING_NOTICE });
    try {
      const { data: { data: { places } } } = await marketplaceAPI.searchPlaces(q);
      if (request === generation.current) setLookup(places.length ? { places } : { notice: EMPTY_NOTICE });
    } catch (error) {
      if (request === generation.current) setLookup({ notice: lookupFailure(error) });
    } finally {
      if (request === generation.current) pendingGeoapify.current = null;
    }
  };

  const select = async (place: PlaceMatch, onSelect: (selected: PlaceSearchResult) => void) => {
    if (!isConnected) return;
    if ('latitude' in place) {
      onSelect(place);
      return;
    }
    const sessionToken = token.current;
    if (!sessionToken) return;
    token.current = null;
    const request = ++generation.current;
    setLookup({ notice: 'Opening place…' });
    try {
      const { data: { data: { place: resolved } } } = await marketplaceAPI.resolvePlace(place.id, sessionToken);
      if (request === generation.current) onSelect({ ...resolved, label: place.label });
    } catch (error) {
      if (request === generation.current) setLookup({ notice: lookupFailure(error, true) });
    }
  };

  const q = query.trim();
  const hint = provider === 'google'
    ? (q.length < 3 ? 'Enter at least 3 characters to find a place.' : undefined)
    : 'Submit your search to find places.';

  return {
    query, queryRef, open, openSearch: () => setOpen(true), close, change, submit, select,
    places: isConnected ? lookup.places : undefined,
    notice: !q ? undefined : !isConnected ? OFFLINE_NOTICE : lookup.notice ?? (lookup.places ? undefined : hint),
  };
}
