# HowLow
## Telegram Mini App

The same site runs inside Telegram as a Mini App. On the normal website nothing changes: Telegram's script is only loaded when the page is opened from Telegram.

**What happens inside Telegram**
- The app opens full height, follows Telegram's light/dark mode and matches Telegram's header colour.
- Telegram's back button works on every page except the catalog.
- Sign-in: the first time, the user signs in or signs up with their normal account inside Telegram. That links the account to their Telegram account (`POST /api/auth/telegram/link`, which checks the password and Telegram's signed launch data). After that, opening the app signs them in automatically (`POST /api/auth/telegram`). Demo quick-login accounts are never linked. Accounts are not created from Telegram alone, because Chapa payments need a real email and phone number.
- Chapa top-ups open in the phone's browser, and the wallet screen keeps checking the payment as before.
- A link like `https://t.me/<your_bot>/<app_name>?startapp=auction_12` opens auction 12 directly.

The API checks Telegram's launch data (`initData`) with the bot token as Telegram documents (HMAC-SHA256), and refuses data older than 24 hours.

**Setup**
1. In Telegram, open **@BotFather**, send `/newbot` and follow the steps. Keep the bot token private.
2. On the API host (Render → your service → Environment), add `Telegram__BotToken` with that token and redeploy. Without it, Telegram sign-in stays off and people sign in normally.
3. In @BotFather, send `/mybots` → your bot → **Bot Settings → Menu Button**, and set the URL to the deployed frontend (it must be `https://`).
4. Optional: send `/newapp` in @BotFather to get a direct link like `https://t.me/<your_bot>/<app_name>` that you can share or post in a channel.

Optional: `Telegram__MaxAuthAgeHours` (default `24`) sets how long Telegram's launch data is accepted.
