# Human–AI Interaction: demo guide

Avocado turns conversations into commitments people can inspect and approve. The interaction begins with speech or a conversation, then shows the human what the AI understood before anything is added to the plan.

## Before the demo

- Use an Android device with Avocado installed and the speech-to-text and AI providers configured. Check microphone permission, connectivity, and provider keys without displaying the keys.
- If showing sync, sign in on the phone and desktop to the same account and check the configured HTTPS connection.
- Use synthetic names and data. Ask everyone involved for consent before recording.
- If the live providers or phone are unavailable, use the dashboard's **Explore the demo** button. Its sample data is clearly marked; it does not demonstrate live transcription or extraction.

## Suggested two-minute walkthrough

1. **The problem:** “People make promises in conversation, then have to remember to enter them into another app.”
2. **Speak naturally:** On the Android Inbox, select **Record call**. Record a short, consented example such as: “I'll send the budget by Friday at 3 p.m., and let's meet Monday at 10 for half an hour.” Stop and transcribe it. The app sends the recording to the selected speech provider and uses the configured AI provider to suggest commitments.
3. **Keep the human in control:** Open the conversation and review the transcript and suggestions. Show the source, confidence and any ambiguity. Correct or reject anything inaccurate, then explicitly approve the item you want. If a required date is missing, provide it during review.
4. **Show the outcome:** Open the plan to show the approved task or meeting. If sync is configured, press **Sync now** and refresh the desktop or web viewer to show the snapshot and its source conversation.
5. **Optional phone interaction:** If the Twilio, Gemini and ElevenLabs configuration has been verified, call the configured number, ask a schedule question, and request an addition. The assistant is turn-based; press **1** to confirm or **2** to cancel. Explain that the call uses the configured providers and that the server and tunnel must be running.

## What to emphasize

- **Human–AI interaction:** speech and conversation are the input; review and confirmation keep the person in control.
- **Transparency:** transcript, source and uncertainty are available for review. Model output can be wrong.
- **Privacy:** plans are stored on the phone, while speech transcription and AI requests go to the selected providers. Sync is optional.
- **Accessibility:** users can also import or type conversations, and the web dashboard supports keyboard navigation. Android assistive technology still needs on-device verification.

Do not present the simulated phone smoke test or dashboard sample as a live provider call. See [TEST_RESULTS.md](TEST_RESULTS.md) for the checks actually performed.
