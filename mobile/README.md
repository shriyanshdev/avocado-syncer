# Avocado Mobile

The local-first Avocado phone app. It records a call (or imports audio, a recorder folder, WhatsApp, or a pasted conversation), transcribes it with your chosen speech provider, extracts commitments with your chosen LLM, and lets you approve them into tasks, meetings, reminders, and follow-ups. Data lives on the phone; audio goes only to your chosen speech provider, transcripts go only to your chosen LLM, and snapshots upload only on the explicit **Sync now** action.

Built with Expo SDK 58, React Native 0.88, React 19, TypeScript, Zustand + AsyncStorage, and Expo SecureStore.

## Run

```powershell
cd mobile
npm install
npx expo start --android
```

Expo Go works for most flows. Background recording and reliable notifications are best verified with a development build:

```powershell
npx eas-cli@latest build --platform android --profile preview
```

## First-run setup

Open **Settings** and:

1. Pick **ElevenLabs Scribe** or **Fish Audio** and store its API key.
2. Pick an LLM provider (OpenAI, Gemini, Anthropic, Groq, OpenRouter, DeepSeek, Mistral, xAI, or Ollama), store its key if required, and optionally set a model.
3. Enter your name and timezone.
4. Choose a caller filter mode: **No restrictions**, **Exclude numbers**, or **Include numbers**, then add names or phone numbers to the list when needed.
5. For automatic call-recording import, choose the folder where your phone's recorder saves calls. Granting the folder starts a scan; **Scan now** re-runs it on demand. Turn on **Scan subfolders** if the recorder uses one folder per contact.
6. Optionally set a backup password in **Your data** to create or restore an encrypted local backup.

API keys are kept in SecureStore and are never included in snapshots.

## What you can do

- **Record call**: live timer, consent gate, speakerphone guidance, caller-filter checks before and after recording. Audio is deleted after transcription.
- **Call recording folder**: choose the folder where the phone's recorder saves calls. Avocado scans it when chosen, on open, and on foreground, reads the caller name/number from filenames, transcribes with speaker diarization, masks the imported number to `00…xx` for the LLM, and includes earlier calls with that caller as context. Files are never deleted.
- **Audio upload**: pick an audio file and transcribe it.
- **WhatsApp import**: parse `.zip` or `.txt` exports on-device.
- **Email import**: parse saved `.eml` / plain-text messages, including encoded headers and multipart bodies, without connecting to a mailbox.
- **Paste conversation**: speaker-aware transcript parsing.
- **Review**: edit, approve, or reject each extracted promise. Missing required dates block approval.
- **Plan**: tasks, meetings, reminders, follow-ups; reminders schedule local notifications, and meetings can be handed to the device calendar as `.ics`.
- **People**: contacts enriched by approved promises.
- **Assistant**: chat over your local commitments.
- **Export**: JSON snapshot without credentials.
- **Backup**: AES-256-GCM encrypted local backup/restore with a user password. Keys, audio, and sync tokens are excluded.
- **Sync**: create or sign in to a local backend account and push an immutable snapshot. The desktop viewer reads it.

## Verification

```powershell
npx tsc --noEmit
npm run smoke
npx expo export --platform android
```

`npm run smoke` covers date parsing/resolution, caller-filter modes, call-recording filename parsing and prior-call context, WhatsApp parsing, email parsing, calendar `.ics` generation, extraction validation, and snapshot credential stripping.

## Recording limitation

Android does not allow an ordinary app to capture cellular call audio directly. Put the call on speakerphone and record with the microphone, with everyone's consent. Avocado applies your selected caller filter before and after a recording; blocked calls are deleted without transcription.

For calls your phone's own recorder already saved, choose the recorder folder in **Settings → Call recording folder**. Android's Storage Access Framework grants access to that folder, and Avocado imports new files on app open. It cannot silently capture call audio or read arbitrary folders.
