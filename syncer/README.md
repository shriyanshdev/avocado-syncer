# Avocado phone assistant

The Calling panel runs in Avocado Desktop. Twilio transcribes each spoken turn, Gemini answers against your schedule, and ElevenLabs generates the reply audio. Ask about existing entries or add a task, meeting, reminder, or follow-up. Press **1** after Avocado reads back an addition to save it, or **2** to cancel.

## Set it up

1. In Avocado Desktop, select **Use local sync**. Forward an HTTPS tunnel or reverse proxy with a trusted certificate to `http://127.0.0.1:8791`, enter its HTTPS address in Android's **Sync** screen, and use the same Avocado account on both devices.
2. Install Python 3 on the PC. The desktop app launches the Python syncer and uses only its standard library. Set `AVOCADO_PYTHON` if the `python` command is unavailable.
3. Set the environment variables below in the PowerShell session where you launch Avocado Desktop. Use the Twilio account Auth Token for webhook verification. Keep the PIN and provider keys private.

   | Variable | Value |
   | --- | --- |
   | `AVOCADO_VOICE_URL` | The public HTTPS origin of a tunnel or reverse proxy that forwards to `http://127.0.0.1:8790` on the PC |
   | `TWILIO_AUTH_TOKEN` | Auth Token for the Twilio account that owns the number |
   | `AVOCADO_CALL_PIN` | Optional private 6–10 digit PIN. Leave it unset to use the allowed caller list without a PIN |
   | `GEMINI_API_KEY` | Your Gemini API key |
   | `ELEVENLABS_API_KEY` | Your ElevenLabs API key |
   | `ELEVENLABS_VOICE_ID` | The voice ID from ElevenLabs |
   | `AVOCADO_VOICE_PORT` | Optional local listener port. Defaults to `8790` |
   | `AVOCADO_GEMINI_MODEL` | Optional model. Defaults to `gemini-3.5-flash-lite` |
   | `AVOCADO_CALL_TIMEZONE` | Optional IANA timezone, such as `Asia/Kolkata`. The synced phone timezone takes precedence |

   In PowerShell, use the form `$env:AVOCADO_VOICE_URL = 'https://your-tunnel-host'` for each variable. From `desktop/`, launch the app with `npm run start`. The source app also reads the ignored `desktop/.env` file. If an instance is already open, close it first so the new process picks up the variables.

4. Sign in on the desktop and open **Calling → Phone numbers**. Enter your Twilio number and one allowed caller per line, each with a `+` and country code. Select **Save numbers** and then **Start listening**. Changes to the list apply immediately. Copy the displayed HTTPS webhook and set **A call comes in** on the Twilio number to that URL as a **Webhook**, using **HTTP POST**. Keep the PC awake, the tunnel connected, and Avocado Desktop signed in while accepting calls. [Twilio inbound voice guide](https://www.twilio.com/docs/voice/twiml) · [Twilio webhook signatures](https://www.twilio.com/docs/usage/security#validating-requests)
5. In the updated Android app, sign in to the same Avocado backend account, then enable **Automatic schedule sync** in **Sync**. Use **Open schedule website** in the desktop panel to visit `/schedule` on that backend and sign in there too.

In the desktop panel, **Test a reply** lets you check Gemini and ElevenLabs without making a phone call. It requires the three model and voice settings and uses the saved schedule. [Gemini model docs](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite) · [ElevenLabs text-to-speech API](https://elevenlabs.io/docs/api-reference/text-to-speech/convert)

## How data moves

- One Android planner per sync account publishes the current plan while the app is open. It syncs on launch and foregrounding, shortly after a plan edit, and about every 30 seconds while active. Turning it off stops automatic transfers. Previously synced entries remain on the server.
- Confirmed additions are committed to `schedule.db` in the desktop app's user-data folder. The syncer queues them while the backend is unreachable and retries automatically during a signed-in desktop session after the Calling feature is activated. The panel shows the last sync, pending uploads, and the local schedule. The local SQLite file is readable by the Windows user who owns it.
- The authenticated website refreshes about every 30 seconds. Call entries also appear under **Plan → Added by phone calls** on Android. The phone keeps a local copy for offline viewing and edits phone-created entries through its existing planner.
- Twilio processes caller speech. Gemini receives the scheduling question, schedule entries, and recent dialogue. ElevenLabs receives reply text. Desktop keeps dialogue and generated audio temporarily in memory and persists confirmed scheduling details. Calls are turn-based. Twilio speech is the fallback when ElevenLabs is unavailable.

Run the simulated call and retry check from `desktop/` with `npm run smoke:calling`.
