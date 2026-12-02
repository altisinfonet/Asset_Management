# Mobile app: dark redesign

A visual refresh of the Expo technician app (`apps/mobile`).

- **Look:** dark navy surfaces, violet-to-pink gradient for primary actions, mint accent.
- **Screens:** the same screens, wording and status rules as the current code.
- **Status:** design only. No app code has changed yet.

Live canvas (open it to pan and zoom, or press Play to tap through the screens): https://claude.ai/artifact/JUofQT1RMnHc1frjArBqxQ

The `.dc.html` files here are the canvas's own source. They render on the canvas, which supplies `support.js`; opened straight in a browser they will not render properly. `canvas.json` gives where each screen sits on the canvas.

## Screens

| File | Screen | Based on |
|---|---|---|
| `Main.dc.html` | Connect | `src/screens/ConnectScreen.tsx` |
| `SignIn.dc.html` | Sign in + two-step code | `SignInScreen.tsx` |
| `Home.dc.html` | Home dashboard | `HomeScreen.tsx` |
| `Scan.dc.html` | Scan | `ScanScreen.tsx` |
| `AssetCard.dc.html` | Asset card | `AssetCardScreen.tsx` |
| `CheckOut.dc.html` | Check-out sheet | `CustodyScreen.tsx` (check out) |
| `Done.dc.html` | Checked out (done state) | `CustodyScreen.tsx` (done) |
| `CheckIn.dc.html` | Check in + log repair | `CustodyScreen.tsx` (check in), `RepairScreen.tsx` |
| `Loaners.dc.html` | Loaner pools | `LoanersScreen.tsx` |
| `LoanDesk.dc.html` | Loan desk | `LoanDeskScreen.tsx` |
| `Queue.dc.html` | Waiting to send | `QueueScreen.tsx`, `ui/OutboxBanner.tsx` |
| `Me.dc.html` | Me | `MeScreen.tsx` |
| `Components.dc.html` | Component sheet | `ui/kit.tsx`, `ui/controls.tsx` |

## Visual system

**Colour**

| Role | Value |
|---|---|
| Background | `#1F2440` |
| Surface | `#2A3052` |
| Raised | `#343B63` |
| Hairline | `#3E4670` |
| Text | `#F2F4FF` |
| Muted text | `#9AA3C7` |
| Brand gradient (primary buttons, highlight cards) | `#7C3AED → #C8237A` |
| Accent (success, active tab, progress; replaces the teal primary) | mint `#2DE1C2` |
| Decorative glow | `#EC4899` |

**Status colours.** The status-to-colour rule is unchanged from `AssetCardScreen.tsx`.

| Status | Colour |
|---|---|
| Ready (deployable) | mint |
| Checked out (deployed) | violet `#C4B5FD` |
| On loan | sky `#7DD3FC` |
| In repair | amber `#FCD34D` |
| Overdue / lost | rose `#FDA4AF` |

**Type and shape**
- **Type:** Inter (400–700), with JetBrains Mono for asset tags.
- **Corners:** cards 16 px, highlight cards 20 px, buttons 12 px.
- **Sizes:** primary buttons 52 px tall; all touch targets at least 44 px.

## Needs app or API work

These are design additions that the current app does not support yet:

1. **Home counts and trend line.** The total, the trend line and the four counts (Available / On loan / Overdue / In repair) need an API endpoint for counts within the user's scope.
2. **Five-tab bar.** The design has Home, Assets, a raised Scan button, Loaners and Me. Today the app has three text-only tabs (`app/(app)/(tabs)/_layout.tsx`).
3. **Icons.** The app has no icon library, so one is needed (e.g. `lucide-react-native`).
4. **Dark palette.** The new colours need adding to `docs/design/tokens.json` / `packages/ui-tokens`, then wiring through `src/ui/theme.ts`.
