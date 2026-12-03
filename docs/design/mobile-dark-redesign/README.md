# Mobile app: dark redesign

A visual refresh of the Expo technician app (`apps/mobile`).

- **Look:** dark navy surfaces, violet-to-pink gradient for primary actions, mint accent.
- **Screens:** the same screens, wording and status rules as the current code.
- **Status:** built in 0.3.6 on branch `mobile-redesign` (ED-55, AUDIT B.49), with a matching light scheme and accent
  colour presets; see **Built in 0.3.6** below for what differs from these drawings.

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

## Needs app or API work (all built in 0.3.6)

These were design additions that the app did not support before 0.3.6:

1. **Home counts and trend line.** Built: `GET /v1/assets/summary` (ED-55). Each count is the total of an asset-list
   filter inside the user's scope (Available = `state_type=deployable`, On loan = `assigned=true`, Overdue =
   `overdue=true`, In repair = `state_type=undeployable`); the line is the total at the end of each of the last 12 weeks.
2. **Five-tab bar.** Built: Home, Assets (a new list with search and status chips), the raised Scan button, Loaners,
   Me. Assets needs `asset:read`, Loaners `loaner:checkout`.
3. **Icons.** Built with Feather from `@expo/vector-icons` (in Expo Go; lucide would need a native SVG icon package
   outside Expo Go's set), the same line style as the drawings.
4. **Dark palette.** Built: `docs/design/tokens.json` namespace `mobile`, read through `src/ui/theme.ts`; the web's
   tokens are unchanged.

## Built in 0.3.6: differences from the drawings

- **Light scheme and accent colours** (not drawn): Me has **Appearance** with Theme System / Light / Dark and an Accent
  colour (Violet-pink as drawn, Teal, Blue, Orange, Green). The light scheme keeps the layout and the gradient on light
  surfaces, with darker status and accent shades so they pass WCAG AA on white.
- **Contrast fixes in dark**: muted text `#A1AACD` (drawn `#9AA3C7`, 4.32:1 on the raised fill), input and
  outline-button borders `#737EAE` (drawn `#4C5585`, under 3:1), secondary text on the gradient `#FAF0FF` (drawn
  `#F5E8FF`, 4.49:1 on its pink end). KPI numbers use the status text colours (drawn `#38BDF8` / `#FB7185` /
  `#FBBF24`) so they read at AA on the tiles.
- **The app's real behaviour and words win** where a drawing differs: Home's Stocktake is a working action for roles
  that may count (never a Viewer), not "soon"; there is no "Outbox" tile (the queue is the button at Home's top right
  and its banner); no Remember-this-phone switch and a single 6-digit code field at sign-in; no scan-mode chips; no
  "More" button on the asset card and no "14 days late" text; condition has five choices (with Not recorded); the
  repair is logged from the done screen after a check-in, not inline; Status after check-in and Location now stay a
  segmented control and a search; the expected-return date keeps its typed field with the chips; back links say
  "Back" where the app did; the queue page shows its cards and Retry now (the offline / sending / all-sent banners are
  the queue banner on other screens); the Me two-step row is a status (turned on in the web), not a switch.
- **Small things**: the scan line does not move; the grab handle on sheets shows on iOS only; the loaner gauges keep
  the number in the label ("Available 9"); the Home action tiles show the title and read the description to the
  screen reader.
