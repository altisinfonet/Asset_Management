# Notifications on your phone

The Axemtra phone app can show a notification on your phone when something needs you soon: an asset was checked
out to you, a loan is due or overdue, a file you uploaded was blocked. You choose whether this phone gets them, and
which kinds you want.

- Written for **version 0.8.5** (M6-MOBL-03, ED-95).
- **Cloud only.** On a server without phone notifications the setting is not shown.
- Everybody can turn it on for themselves; nobody can turn it on for somebody else.
- No screenshots yet.

## Before you start

- You need the Axemtra app from the App Store or Google Play, signed in. In **Expo Go** (the test app of guide
  [10](10-mobile-app-testing.md)) phone notifications do not work on Android, and on an iPhone they need a test build;
  the setting then says it is not available.
- The phone shows the notifications of the organisation you are signed in to on that phone.

## Turn notifications on

1. Open the **Me** tab.
2. Under your name and organisation, find **Notifications on this phone**. It is **off** until you turn it on; the text
   below it says what you get.
3. Turn the switch on. The phone now asks whether Axemtra may send notifications: choose **Allow**.
4. The switch stays on and the text says **On**. Nothing else to do: the app registers the phone with the server.

The phone asks for its permission only at step 3, never on its own.

If you choose **Don't allow**, the switch stays off and the app says that notifications are blocked in the phone's
settings. Tap **Open settings**, allow notifications for Axemtra there, come back and turn the switch on again.

## Choose which notifications reach the phone

On the web, open your name (top right), **Notification settings**. Each kind of notification has three columns:

| Column | What it does |
| --- | --- |
| **In the bell** | Shows it in the bell at the top of the web app |
| **By email** | Right away, in a daily summary or not at all |
| **On the phone** | Sends it to every phone where you turned **Notifications on this phone** on |

Tick or untick **On the phone**, then **Save changes**. The column is shown only when the server has phone
notifications.

Until you change it, **On the phone** is on for what needs attention soon and off for reports:

| On by default | Off by default |
| --- | --- |
| An asset checked out to you, a loan due soon or overdue, a file blocked by the virus scan, a paused webhook, plan and payment notices, an account deletion and its cancellation, a support session that started | Exports and full data exports, label sheets, imports, low stock, licences and warranties about to end |

## What a notification shows

A phone notification never shows the asset, the person or any other detail: anybody can read a locked phone's
screen. It says only what kind of thing happened, for example **An asset was checked out to you**, and **Open Asset
Tracker to see it.**, in your language. Tap it: the app opens the asset it is about, or Home. The details are behind
your sign-in, as always.

## Turn notifications off

- On the phone: **Me**, turn **Notifications on this phone** off. The phone gets nothing more at once.
- For one kind only: untick **On the phone** in **Notification settings** on the web.
- The phone also stops getting notifications when you **sign out** on it, when the sign-in is ended (from
  **Account > Security** on the web, by an Administrator, or because it ran out), when you sign in again on the same
  phone (turn it on again then), when the app is uninstalled, and when your account is deleted. After signing out the
  setting is off again, so the next person who signs in on that phone does not get your notifications.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| **Notifications on this phone** is not in Me | The server has no phone notifications (it is not the Cloud service, or they are switched off). Use email or the bell |
| "Not available in Expo Go on Android" | Use the app from the store |
| "Not available in this test build of the app" | A test build without notifications; use the app from the store |
| Notifications are blocked | Allow them for Axemtra in the phone's settings, then turn the switch on again |
| "We could not turn on notifications" | Check the connection and try again |
| Nothing arrives | Check that **On the phone** is ticked for that kind on the web, that the switch in Me is on, and that the phone's own Focus or Do Not Disturb mode lets Axemtra through |

## Related guides

- [30 Slack and Microsoft Teams alerts](30-slack-and-teams-alerts.md): post the team alerts to a channel.
- [23 Delete your account](23-delete-your-account.md): deleting the account also stops its notifications.
- [10 Try the mobile app on your phone (Expo Go)](10-mobile-app-testing.md).
- [26 Time zones](26-time-zones.md): when the reminder emails go out.
