# Play Store readiness — Aasai Talk (Android)

Package: `com.aasaitalk.app` · Build profile: `production` (Android App Bundle, `.aab`)

This lists what must be decided or prepared before publishing on Google Play. Items marked **Blocker** will stop the review if not handled.

## 1. Blockers to decide first

### Coin payments (Blocker)
Coins are digital items used inside the app, so Google Play requires **Google Play Billing** for them. Cashfree alone is not allowed for the Play Store version. Options:

- **Add Google Play Billing** for coin packs in the Play version. The web app and the APK keep Cashfree.
- **User Choice Billing (India)**: offer Google Play Billing *and* Cashfree side by side. You must enrol in the programme in Play Console. Google's fee is lower when the member picks Cashfree.

Either way, the coin purchase screen needs a Play Billing path before submission.

### What the app is (Blocker risk)
Google Play does not allow apps that facilitate paid sexual or "companionship for money" services. The listing, screenshots and in-app text must make clear that Aasai Talk is for **friendly audio and video conversation**. Explain how moderation works: video safety checks, block and report, Host ID verification, ratings, and adults-only (18+). Expect questions from review. Keep the content policy and the in-app safety screens ready to show.

### Signing and existing users
The Play version will be signed by Play App Signing. Phones that installed the APK from the website have a different signature, so they **cannot update from the Play Store**. They must uninstall the APK and install from Play. Nothing is lost, because the account, coins and earnings are on the server. Tell users this when you switch, and keep the APK available during the move.

## 2. Play Console declarations

| Item | What to declare |
|---|---|
| Full-screen intent (`USE_FULL_SCREEN_INTENT`) | Calling app: shows incoming audio and video calls on the lock screen. |
| Foreground service: phone call (`FOREGROUND_SERVICE_PHONE_CALL`) | Keeps an ongoing call running when the app is in the background. A short screen recording is needed. |
| Foreground service: microphone (`FOREGROUND_SERVICE_MICROPHONE`) | Microphone stays on during a call in the background. A short screen recording is needed. |
| Pushy push service | Check which foreground service type Pushy's always-on connection uses, and declare it too. |
| Camera, microphone | Video and audio calls; Host profile photo. |
| Notifications | Incoming calls, messages, Host online alerts. |

## 3. Data safety form (draft answers)

| Data | Collected | Why | Shared |
|---|---|---|---|
| Phone number | Yes | Sign-in, account | No |
| Name, date of birth, gender, city, bio, photo | Yes | Profile, age check (18+) | Shown to other members (not phone number) |
| Host ID documents (Aadhaar, PAN images) | Yes, Hosts only | Identity verification | No. Stored privately, seen only by admins |
| Payout details (bank account / UPI) | Yes, Hosts only | Paying earnings | With the payout provider only |
| Purchase history | Yes | Coins, refunds | Payment provider (Cashfree / Google Play) |
| Audio and video | Live only during calls (not recorded) | Calls; video safety check | Call provider (ZEGOCLOUD) to carry the call |
| Messages | Yes | Chat | No |
| App activity (calls, ratings, feedback) | Yes | Service, safety, Host ratings | No |
| Crash logs, device push token | Yes | App stability, call alerts | Push provider (Pushy / Expo) |

Data is encrypted in transit. Users can delete their account from Settings and from the public account deletion page.

## 4. Store listing

- **App name:** Aasai Talk
- **Short description (80 chars):** Friendly audio and video calls with verified Hosts. Pay only for time you talk.
- **Category:** Social. Content rating questionnaire: user interaction, real-money purchases (digital), users can share photos.
- **Required URLs:** privacy policy, account deletion page (the app's public deletion route), support contact.
- **Screenshots:** at least 4 phone screenshots — Explore, Host profile, a call (without real people's faces unless they agree), wallet. Plus a 1024×500 feature graphic.

## 5. Technical checklist

- [ ] `production` EAS profile has the same `EXPO_PUBLIC_*` settings as `landing-preview` (Supabase URL and publishable key), or the EAS "production" environment has them.
- [ ] Build an `.aab` with `eas build --platform android --profile production`.
- [ ] Target API level meets Play's current minimum (Expo SDK 57 does by default).
- [ ] New personal developer accounts: run a **closed test with at least 12 testers for 14 days** before production access.
- [ ] After launch, set the admin portal's **App updates** download link to the Play Store page for Play users.
