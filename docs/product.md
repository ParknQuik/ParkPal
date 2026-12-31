# Product

## Parking product distinctions

ParkPal presents four kinds of parking evidence. Host listings support reservations. External commercial facility previews support wayfinding and are non-bookable. Crowdsourced circling guidance estimates parking-search time. Verified partner feeds report occupancy independently. Never infer current vacancy, prices, or an open-space count from a preview, OSM capacity tag, or circling time.

## Host bookings and payments

Owner-listed spaces can be reserved subject to the requested time and booking state. Fixed rentals require an end time; open rentals use actual checkout and the applicable payment authorization flow. Vehicle and time conflicts, check-in windows, extensions, expiry, and checkout are enforced by the marketplace. A slot's `commercial_manual` type does not make an external preview bookable: product identity and booking APIs determine the action.

Cash bookings still follow payment intent creation and confirmation. Confirmation does not mean the cash has been collected; checkout reports cash due. Payment failures should route to the recoverable failure screen. Walk-in QR checkout has its own cash handling. Read the relevant controller and client flow before changing either path.

Evidence: [marketplace](../backend/controllers/marketplaceController.js), [payment controller](../backend/controllers/paymentsController.js), [booking validation](../backend/validators/marketplace.js), and [mobile payment](../frontend/mobile/src/screens/PaymentScreen.tsx).

## Commercial previews and circling guidance

External facility candidates are non-bookable, carry no guaranteed availability or price, and must remain visually distinct from host spaces. Google candidate scans support discovery and review; they do not establish live availability. Verified candidates linked to a zone can receive circling-time guidance only when the latest completed hourly window contains at least three completed sessions. Show time, sample count, and window freshness; otherwise show no current estimate. Do not collect crowd guidance for unverified previews.

Foreground crowd collection requires consent. Aggregation removes user-linked session and activity rows after processing, including windows below the publication threshold. Revoking consent deletes outstanding user-linked external parking signals. See [aggregation](../backend/services/crowdParkingAggregation.js) and [discovery](../backend/controllers/marketplaceController.js).

## Verified partner occupancy

An authenticated, verified, active operator may report available and occupied counts for its facilities. Display those counts only within the region's freshness window, with partner identity and source update time. Expired feeds return no partner counts. Verification, external discovery, crowd guidance, and occupancy are separate signals. See [regional parking service](../backend/services/regionalParkingService.js).

## Mobile Explore and shared UI

Explore keeps bookable host spaces and commercial guidance separate. Route coordinates focus the map once. Returning to Explore recenters to GPS unless a selected place or new route focus takes precedence. The location button recenters to GPS. Preserve gesture handling and tab/location initialization while changing viewport discovery. Facility requests follow settled viewport changes; stale responses must not replace a newer area's results. Host filters and manual host-area search retain their own behavior. Do not invent one universal best parking ranking: driver needs and available evidence differ.

Use shared theme/header tokens and `ListState` for loading, empty, and retryable failures. Preserve visible content during refresh. Call hooks such as `useStatusBarStyle` before conditional early returns. Payment icons use `MaterialCommunityIcons`. Listing creation sends URL photos only; upload local picker files after creating the listing, then update its URLs and surface validation details.

Evidence: [Explore](../frontend/mobile/src/screens/ExploreMap.tsx), [Explore tests](../frontend/mobile/src/__tests__/screens/ExploreMap.test.tsx), [ListState](../frontend/mobile/src/components/ListState.tsx), and [listing form](../frontend/mobile/src/utils/listingForm.ts).

## Static knowledge and live data

Static knowledge explains product rules and API usage. Questions about a signed-in member's booking, payment, account, or current listing availability require live application data. The curated backend sources are this product guide and the [application overview](../README.md#applications); agent manuals, operational status, and archives are excluded.
