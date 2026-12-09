import { useMemo, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Screen } from '../components/Screen';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { EmptyState } from '../components/EmptyState';
import { Field } from '../components/Field';
import { ModalSheet } from '../components/ModalSheet';
import { useToast } from '../components/Toast';
import { useNavigation } from '../nav-context';
import { useStore } from '../store/useStore';
import { Contact } from '../types';
import { formatDate, relativeDayLabel } from '../lib/dates';
import { colors, radii, spacing, fonts, text } from '../theme';

interface Draft {
  name: string;
  phone: string;
  email: string;
  company: string;
  notes: string;
}

const emptyDraft: Draft = { name: '', phone: '', email: '', company: '', notes: '' };

export function PeopleScreen() {
  const navigation = useNavigation();
  const toast = useToast();
  const contacts = useStore((state) => state.contacts);
  const tasks = useStore((state) => state.tasks);
  const followUps = useStore((state) => state.followUps);
  const conversations = useStore((state) => state.conversations);
  const addContact = useStore((state) => state.addContact);
  const updateContact = useStore((state) => state.updateContact);
  const deleteContact = useStore((state) => state.deleteContact);

  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Contact | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const sorted = contacts.slice().sort((a, b) => {
      const aTime = a.last_contact_at ? new Date(a.last_contact_at).getTime() : 0;
      const bTime = b.last_contact_at ? new Date(b.last_contact_at).getTime() : 0;
      return bTime - aTime || a.name.localeCompare(b.name);
    });
    if (!needle) return sorted;
    return sorted.filter((contact) =>
      [contact.name, contact.company, contact.phone, contact.email, contact.notes]
        .join(' ')
        .toLowerCase()
        .includes(needle),
    );
  }, [contacts, query]);

  function openAdd() {
    setEditing(null);
    setDraft(emptyDraft);
    setOpen(true);
  }

  function openEdit(contact: Contact) {
    setEditing(contact);
    setDraft({
      name: contact.name,
      phone: contact.phone,
      email: contact.email,
      company: contact.company,
      notes: contact.notes,
    });
    setOpen(true);
  }

  async function callContact(contact: Contact) {
    const phone = contact.phone.trim();
    if (!/^\+?[\d\s().-]+$/.test(phone) || !/\d/.test(phone)) {
      toast.show('This contact needs a valid phone number.', 'warning');
      return;
    }
    try {
      await Linking.openURL(`tel:${phone.replace(/[\s().-]/g, '')}`);
    } catch {
      toast.show('Could not open the phone app.', 'warning');
    }
  }

  function save() {
    if (!draft.name.trim()) {
      toast.show('A name is required.', 'warning');
      return;
    }
    if (editing) {
      updateContact(editing.id, {
        name: draft.name.trim(),
        phone: draft.phone.trim(),
        email: draft.email.trim(),
        company: draft.company.trim(),
        notes: draft.notes.trim(),
      });
      toast.show('Contact updated.', 'success');
    } else {
      addContact({
        name: draft.name.trim(),
        phone: draft.phone.trim(),
        email: draft.email.trim(),
        company: draft.company.trim(),
        notes: draft.notes.trim(),
        last_contact_at: null,
      });
      toast.show('Contact added.', 'success');
    }
    setOpen(false);
  }

  function linked(contactId: string) {
    const openTasks = tasks.filter((task) => task.contact_id === contactId && !task.done).length;
    const openFollowUps = followUps.filter((followUp) => followUp.contact_id === contactId && !followUp.done).length;
    const relatedConversations = conversations.filter((conversation) =>
      conversation.participants.some((participant) => participant.toLowerCase() === contacts.find((c) => c.id === contactId)?.name.toLowerCase()),
    ).length;
    return { openTasks, openFollowUps, relatedConversations };
  }

  return (
    <Screen
      title="People"
      subtitle="The memory behind the promises. Contact details are only here and in your snapshots."
      right={<Button iconOnly icon="add" size="sm" onPress={openAdd} accessibilityLabel="Add contact" />}
    >
      <Field
        value={query}
        onChangeText={setQuery}
        placeholder="Search name, company, number…"
        autoCapitalize="none"
        autoCorrect={false}
      >
        <Ionicons name="search" size={17} color={colors.faint} style={styles.searchIcon} />
      </Field>

      {filtered.length === 0 ? (
        <View style={styles.emptyWrap}>
          <EmptyState
            icon="people-outline"
            title={contacts.length === 0 ? 'No one here yet' : 'No matches'}
            body={
              contacts.length === 0
                ? 'Contacts appear automatically when you approve a commitment involving someone, or you can add one now.'
                : 'Try a different name, company or number.'
            }
            action={
              contacts.length === 0 ? (
                <Button label="Add a contact" icon="person-add-outline" onPress={openAdd} />
              ) : (
                <Button label="Clear search" variant="secondary" onPress={() => setQuery('')} />
              )
            }
          />
        </View>
      ) : (
        <View style={styles.list}>
          {filtered.map((contact) => {
            const counts = linked(contact.id);
            return (
              <Card key={contact.id} style={styles.contactCard}>
                <View style={styles.contactTop}>
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>{contact.name.trim()[0]?.toUpperCase() ?? '?'}</Text>
                  </View>
                  <View style={styles.contactBody}>
                    <Text style={styles.name}>{contact.name}</Text>
                    <Text style={styles.subLine} numberOfLines={1}>
                      {[contact.company, contact.phone].filter(Boolean).join(' · ') || 'No company or phone yet'}
                    </Text>
                  </View>
                  <View style={styles.actions}>
                    {contact.phone.trim() ? (
                      <Pressable onPress={() => void callContact(contact)} hitSlop={6} style={styles.actionButton} accessibilityRole="button" accessibilityLabel={`Call ${contact.name}`}>
                        <Ionicons name="call-outline" size={15} color={colors.deep} />
                      </Pressable>
                    ) : null}
                    <Pressable onPress={() => openEdit(contact)} style={styles.actionButton} accessibilityRole="button" accessibilityLabel={`Edit ${contact.name}`}>
                      <Ionicons name="pencil-outline" size={15} color={colors.deep} />
                    </Pressable>
                    <Pressable
                      onPress={() =>
                        Alert.alert('Delete contact?', 'Their details leave this phone. Linked follow-ups stay, without a contact.', [
                          { text: 'Keep', style: 'cancel' },
                          { text: 'Delete', style: 'destructive', onPress: () => deleteContact(contact.id) },
                        ])
                      }
                      style={styles.actionButton}
                      accessibilityRole="button"
                      accessibilityLabel={`Delete ${contact.name}`}
                    >
                      <Ionicons name="trash-outline" size={15} color={colors.clay} />
                    </Pressable>
                  </View>
                </View>

                {contact.email ? (
                  <View style={styles.detailLine}>
                    <Ionicons name="mail-outline" size={13} color={colors.muted} />
                    <Text style={styles.detailText} numberOfLines={1}>{contact.email}</Text>
                  </View>
                ) : null}
                {contact.notes ? (
                  <Text style={styles.notes} numberOfLines={3}>{contact.notes}</Text>
                ) : null}

                <View style={styles.chips}>
                  <Chip
                    label={
                      contact.last_contact_at
                        ? `Last talked ${relativeDayLabel(contact.last_contact_at)}`
                        : 'No contact logged'
                    }
                    icon="time-outline"
                  />
                  {counts.openTasks > 0 ? <Chip label={`${counts.openTasks} open task${counts.openTasks === 1 ? '' : 's'}`} tone="sage" /> : null}
                  {counts.openFollowUps > 0 ? <Chip label={`${counts.openFollowUps} follow-up${counts.openFollowUps === 1 ? '' : 's'}`} tone="gold" /> : null}
                  {counts.relatedConversations > 0 ? <Chip label={`${counts.relatedConversations} conversation${counts.relatedConversations === 1 ? '' : 's'}`} /> : null}
                </View>
              </Card>
            );
          })}
        </View>
      )}

      <Text style={styles.footerNote}>
        Contacts fill in from approved suggestions. You can correct or extend anything here.
      </Text>

      <ModalSheet
        visible={open}
        onClose={() => setOpen(false)}
        title={editing ? 'Edit contact' : 'Add a contact'}
        subtitle={editing ? `Created ${formatDate(editing.created_at)}` : 'A small memory for the people behind your promises.'}
        footer={
          <>
            <Button label={editing ? 'Save changes' : 'Add contact'} icon="checkmark" fullWidth onPress={save} />
            <Button label="Cancel" variant="ghost" fullWidth onPress={() => setOpen(false)} />
          </>
        }
      >
        <Field label="Name" value={draft.name} onChangeText={(name) => setDraft({ ...draft, name })} placeholder="Ana Ruiz" autoFocus />
        <Field label="Company" value={draft.company} onChangeText={(company) => setDraft({ ...draft, company })} placeholder="Northwind Studio" />
        <Field
          label="Phone"
          value={draft.phone}
          onChangeText={(phone) => setDraft({ ...draft, phone })}
          placeholder="+1 555 010 2222"
          keyboardType="phone-pad"
          autoCapitalize="none"
        />
        <Field
          label="Email"
          value={draft.email}
          onChangeText={(email) => setDraft({ ...draft, email })}
          placeholder="ana@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
        />
        <Field
          label="Notes"
          value={draft.notes}
          onChangeText={(notes) => setDraft({ ...draft, notes })}
          placeholder="Prefers Tuesday calls. Met at the design summit."
          multiline
          numberOfLines={4}
        />
      </ModalSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  searchIcon: { marginRight: spacing.sm },
  emptyWrap: { paddingTop: spacing.lg },
  list: { gap: spacing.md },
  contactCard: { gap: spacing.sm },
  contactTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.sageSoft,
    borderWidth: 1,
    borderColor: colors.sageLine,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { ...text.heading, color: colors.deep, fontSize: 18 },
  contactBody: { flex: 1, gap: 2 },
  name: { ...text.small, fontFamily: fonts.sansBold, fontSize: 15.5, color: colors.ink },
  subLine: { ...text.tiny, color: colors.muted },
  actions: { flexDirection: 'row', gap: 8 },
  actionButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailLine: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 56 },
  detailText: { ...text.tiny, color: colors.muted, flex: 1 },
  notes: { ...text.tiny, color: colors.muted, lineHeight: 17, marginLeft: 56, fontStyle: 'italic' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  footerNote: { ...text.micro, fontSize: 11, color: colors.faint, textAlign: 'center', marginTop: spacing.xl, lineHeight: 15 },
});
