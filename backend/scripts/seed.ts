/**
 * Seed a demo account + two snapshots so the desktop viewer and Changes view
 * can be exercised without a phone. Safe to run repeatedly against a dev server.
 *
 *   npm run seed
 *   $env:AVOCADO_SERVER_URL="http://127.0.0.1:8000"
 */
const base = (process.env.AVOCADO_SERVER_URL ?? 'http://127.0.0.1:8000').replace(/\/+$/, '');
const email = process.env.SEED_EMAIL ?? 'demo@avocado.local';
const password = process.env.SEED_PASSWORD ?? 'avocado-demo-123';

interface Session {
  access_token: string;
  refresh_token: string;
}

const iso = (offsetDays: number, hour = 10) => {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
};

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(`${base}/api/v1${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) }
  });
  return response;
}

async function session(): Promise<Session> {
  const registered = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password, display_name: 'Demo Avocado' })
  });
  if (registered.status === 201) return (await registered.json()) as Session;
  const loggedIn = await api('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password })
  });
  if (!loggedIn.ok) throw new Error(`Could not authenticate demo account: ${loggedIn.status} ${await loggedIn.text()}`);
  return (await loggedIn.json()) as Session;
}

const contacts = [
  {
    id: 'contact-maya',
    name: 'Maya Chen',
    phone: '+44 7700 900123',
    email: 'maya@northstar.example',
    company: 'Northstar Studio',
    notes: 'Design lead. Prefers Tuesday afternoons.',
    last_contact_at: iso(-1, 15)
  },
  {
    id: 'contact-sam',
    name: 'Sam Okafor',
    phone: '+44 7700 900456',
    email: 'sam@fieldworks.example',
    company: 'Fieldworks',
    notes: 'Accountable for the launch checklist.',
    last_contact_at: iso(-3, 11)
  }
];

const conversations = [
  {
    id: 'conv-maya',
    title: 'Launch deck with Maya',
    source: 'call',
    started_at: iso(-1, 15),
    duration_sec: 742,
    participants: ['You', 'Maya Chen'],
    summary:
      'Maya walked through the launch deck. She will send the revised slides by Friday and wants the pricing page reviewed before the partner call. Both agreed to keep the hero section unchanged.',
    transcript: [
      { id: 'm1', speaker: 'Maya', text: 'I will send the revised deck by Friday afternoon.', at: iso(-1, 15) },
      { id: 'm2', speaker: 'You', text: 'Great. I can review the pricing page on Thursday.', at: iso(-1, 15) },
      { id: 'm3', speaker: 'Maya', text: 'Let us keep the hero section as it is.', at: iso(-1, 15) }
    ]
  },
  {
    id: 'conv-sam',
    title: 'Weekly catch-up with Sam',
    source: 'call',
    started_at: iso(-3, 11),
    duration_sec: 480,
    participants: ['You', 'Sam Okafor'],
    summary: 'Sam is blocking the launch checklist on the final legal review. He will chase legal on Monday.',
    transcript: [
      { id: 's1', speaker: 'Sam', text: 'Legal still has the checklist. I will chase them Monday.', at: iso(-3, 11) }
    ]
  }
];

function payload(version: 1 | 2) {
  return {
    schema_version: 1,
    exported_at: new Date().toISOString(),
    user: { name: 'Demo Avocado', timezone: 'Europe/London' },
    settings: {
      stt_provider: 'elevenlabs',
      llm_provider: 'openai',
      llm_model: 'gpt-4.1-mini',
      recording_enabled: true,
      excluded_callers: [],
      notifications_enabled: true
    },
    conversations,
    suggestions: [
      {
        id: 'sug-deck',
        conversation_id: 'conv-maya',
        kind: 'task',
        title: 'Review pricing page',
        detail: 'Review the pricing page in the launch deck before Thursday.',
        confidence: 0.94,
        due_at: iso(2, 17),
        participants: ['Maya Chen'],
        source_message_ids: ['m2'],
        ambiguities: [],
        status: 'approved'
      }
    ],
    tasks: [
      {
        id: 'task-deck',
        title: 'Review pricing page',
        detail: 'Review the pricing page in the launch deck before Thursday.',
        due_at: iso(2, 17),
        priority: 'high',
        status: 'open',
        conversation_id: 'conv-maya',
        contact_id: 'contact-maya'
      },
      {
        id: 'task-legal',
        title: 'Check legal review status',
        detail: 'Sam is chasing legal on Monday.',
        due_at: iso(4, 12),
        priority: 'medium',
        status: 'open',
        conversation_id: 'conv-sam',
        contact_id: 'contact-sam'
      }
    ],
    meetings: [
      {
        id: 'meeting-partner',
        title: 'Partner launch call',
        detail: 'Final walkthrough of the launch deck.',
        starts_at: iso(3, 14),
        ends_at: iso(3, 15),
        participants: ['Maya Chen', 'Sam Okafor'],
        location: 'Google Meet',
        conversation_id: 'conv-maya',
        status: 'scheduled'
      }
    ],
    reminders: [
      {
        id: 'reminder-deck',
        title: 'Ping Maya about the deck',
        detail: 'If the revised slides have not arrived.',
        due_at: iso(5, 9),
        done: false,
        conversation_id: 'conv-maya'
      }
    ],
    followups: [
      {
        id: 'followup-sam',
        title: 'Follow up with Sam on legal',
        detail: 'Ask for the legal review outcome.',
        due_at: iso(4, 10),
        done: false,
        contact_id: 'contact-sam',
        conversation_id: 'conv-sam'
      }
    ],
    contacts,
    assistant_messages: [
      { id: 'a1', role: 'assistant', text: 'You have 2 open tasks and one partner call this week.', at: iso(-1, 16) }
    ],
    counts: {
      conversations: conversations.length,
      tasks: version === 2 ? 3 : 2,
      meetings: 1,
      reminders: version === 2 ? 2 : 1,
      followups: 1,
      contacts: contacts.length
    },
    ...(version === 2
      ? {
          tasks: [
            ...payloadTasks,
            {
              id: 'task-hero',
              title: 'Confirm hero section unchanged',
              detail: 'Maya asked to keep the hero section as it is.',
              due_at: iso(1, 12),
              priority: 'low',
              status: 'open',
              conversation_id: 'conv-maya',
              contact_id: 'contact-maya'
            }
          ],
          reminders: [
            {
              id: 'reminder-deck',
              title: 'Ping Maya about the deck',
              detail: 'If the revised slides have not arrived.',
              due_at: iso(5, 9),
              done: false,
              conversation_id: 'conv-maya'
            },
            {
              id: 'reminder-call',
              title: 'Prep for partner call',
              detail: 'Re-read the deck and pricing notes.',
              due_at: iso(3, 9),
              done: false,
              conversation_id: 'conv-maya'
            }
          ]
        }
      : {})
  };
}

const payloadTasks = [
  {
    id: 'task-deck',
    title: 'Review pricing page',
    detail: 'Review the pricing page in the launch deck before Thursday.',
    due_at: iso(2, 17),
    priority: 'high',
    status: 'open',
    conversation_id: 'conv-maya',
    contact_id: 'contact-maya'
  },
  {
    id: 'task-legal',
    title: 'Check legal review status',
    detail: 'Sam is chasing legal on Monday.',
    due_at: iso(4, 12),
    priority: 'medium',
    status: 'open',
    conversation_id: 'conv-sam',
    contact_id: 'contact-sam'
  }
];

const auth = await session();
const headers = { authorization: `Bearer ${auth.access_token}` };

for (const version of [1, 2] as const) {
  const response = await api('/sync/push', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      payload: payload(version),
      device: { platform: 'seed', app_version: '1.0.0', name: 'Demo seed' },
      client_version: '1.0.0'
    })
  });
  if (!response.ok) throw new Error(`Seed push failed: ${response.status} ${await response.text()}`);
  await new Promise((resolve) => setTimeout(resolve, 15));
}

console.log('Demo account ready.');
console.log(`  Server:   ${base}`);
console.log(`  Email:    ${email}`);
console.log(`  Password: ${password}`);
console.log('  Two snapshots uploaded (Changes view has data).');
