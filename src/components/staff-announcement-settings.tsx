import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { supabase } from '@/lib/supabase';
import { useAppTheme } from '@/providers/theme';

type Recipient = {
  id: string;
  name: string | null;
  email: string | null;
  location_name: string | null;
  role_id: number | null;
  is_blocked: boolean;
};

function recipientLabel(person: Recipient) {
  const name = person.name || person.email || 'Сотрудник';
  return [name, person.location_name, person.email !== name ? person.email : null]
    .filter(Boolean).join(' · ');
}

export function StaffAnnouncementSettings() {
  const { colors } = useAppTheme();
  const [open, setOpen] = useState(false);
  const [audience, setAudience] = useState<'all' | 'person' | null>(null);
  const [people, setPeople] = useState<Recipient[] | null>(null);
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [search, setSearch] = useState('');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [forceSound, setForceSound] = useState(false);
  const [loading, setLoading] = useState(false);
  const [directoryError, setDirectoryError] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sentCount, setSentCount] = useState<number | null>(null);
  const pendingRequest = useRef<{ id: string; key: string } | null>(null);
  const sending = useRef(false);

  const recipientId = audience === 'person' ? recipient?.id : null;
  const destination = audience === 'all'
    ? 'всем активным сотрудникам'
    : recipient ? recipientLabel(recipient) : null;
  const valid = !!destination && !!title.trim() && !!message.trim();

  const inputStyle = {
    color: colors.text,
    backgroundColor: colors.input,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  };

  function resetFeedback() {
    setError('');
    setSentCount(null);
    setConfirming(false);
  }

  async function loadPeople() {
    setLoading(true);
    setDirectoryError(false);
    try {
      const { data, error } = await supabase.rpc('bm_staff_list');
      if (error) throw error;
      setPeople((data as Recipient[]).filter(person => person.role_id != null && !person.is_blocked));
    } catch {
      setDirectoryError(true);
    } finally {
      setLoading(false);
    }
  }

  async function send() {
    if (!valid || !confirming || sending.current) return;
    if (recipientId === undefined) return;

    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const subject = title.trim();
      const content = message.trim();
      const key = JSON.stringify([recipientId, subject, content, forceSound]);

      if (pendingRequest.current?.key !== key) {
        pendingRequest.current = { id: randomUUID(), key };
      }

      const { data, error } = await supabase.rpc('bm_send_staff_announcement', {
        p_request_id: pendingRequest.current.id,
        p_recipient_id: recipientId,
        p_title: subject,
        p_message: content,
        p_force_sound: forceSound,
      });
      if (error) throw error;

      pendingRequest.current = null;
      setSentCount(data as number);
      setTitle('');
      setMessage('');
      setForceSound(false);
      setRecipient(null);
      setAudience(null);
      setSearch('');
      setConfirming(false);
    } catch (error) {
      const failure = error as { code?: string; message?: string };
      setError(failure.code === '22023' || failure.code === '42501'
        ? failure.message || 'Не удалось отправить оповещение'
        : 'Не удалось подтвердить отправку. Попробуйте ещё раз.');
    } finally {
      setBusy(false);
      sending.current = false;
    }
  }

  const matching = people?.filter(person =>
    recipientLabel(person).toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <View style={{
      marginTop: 16,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 16,
      padding: 14,
      gap: 12,
    }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        disabled={busy}
        onPress={() => setOpen(value => !value)}
      >
        <Text style={{ color: colors.text, fontSize: 17, fontWeight: '700' }}>
          Оповещения сотрудникам {open ? '▴' : '▾'}
        </Text>
      </Pressable>

      {open && (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {([
              ['all', 'Всем сотрудникам'],
              ['person', 'Одному сотруднику'],
            ] as const).map(([value, label]) => (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityState={{ selected: audience === value }}
                disabled={busy}
                onPress={() => {
                  setAudience(value);
                  resetFeedback();
                  if (value === 'person' && !people && !loading) void loadPeople();
                }}
                style={{
                  borderRadius: 8,
                  padding: 9,
                  backgroundColor: audience === value ? colors.primary : colors.input,
                }}
              >
                <Text style={{ color: audience === value ? colors.onPrimary : colors.text }}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>

          {audience === 'person' && (
            <>
              {loading && <ActivityIndicator color={colors.accent} />}
              {directoryError && (
                <Pressable accessibilityRole="button" onPress={() => void loadPeople()}>
                  <Text style={{ color: colors.error }}>Не удалось загрузить сотрудников. Повторить</Text>
                </Pressable>
              )}
              {recipient ? (
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => {
                  setRecipient(null);
                  setSearch('');
                  resetFeedback();
                }}>
                  <Text style={{ color: colors.accent }}>
                    {recipientLabel(recipient)} · Изменить
                  </Text>
                </Pressable>
              ) : matching && (
                <>
                  <TextInput
                    accessibilityLabel="Поиск сотрудника"
                    placeholder="Имя, ресторан или почта"
                    placeholderTextColor={colors.muted}
                    value={search}
                    onChangeText={setSearch}
                    style={inputStyle}
                  />
                  {matching.slice(0, 6).map(person => (
                    <Pressable
                      key={person.id}
                      accessibilityRole="button"
                      onPress={() => {
                        setRecipient(person);
                        resetFeedback();
                      }}
                      style={{ padding: 9, backgroundColor: colors.input, borderRadius: 8 }}
                    >
                      <Text style={{ color: colors.text }}>{recipientLabel(person)}</Text>
                    </Pressable>
                  ))}
                  {matching.length === 0 && (
                    <Text style={{ color: colors.muted }}>Сотрудники не найдены</Text>
                  )}
                  {matching.length > 6 && (
                    <Text style={{ color: colors.muted }}>Уточните поиск, чтобы увидеть больше совпадений</Text>
                  )}
                </>
              )}
            </>
          )}

          <TextInput
            accessibilityLabel="Заголовок оповещения"
            placeholder="Заголовок"
            placeholderTextColor={colors.muted}
            editable={!busy}
            maxLength={100}
            value={title}
            onChangeText={value => {
              setTitle(value);
              resetFeedback();
            }}
            style={inputStyle}
          />
          <TextInput
            accessibilityLabel="Текст оповещения"
            placeholder="Текст оповещения"
            placeholderTextColor={colors.muted}
            editable={!busy}
            multiline
            maxLength={1000}
            value={message}
            onChangeText={value => {
              setMessage(value);
              resetFeedback();
            }}
            style={[inputStyle, { minHeight: 88, textAlignVertical: 'top' }]}
          />

          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: forceSound, disabled: busy }}
            disabled={busy}
            onPress={() => {
              setForceSound(value => !value);
              resetFeedback();
            }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}
          >
            <View style={{
              width: 20,
              height: 20,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: forceSound ? colors.primary : colors.muted,
              borderRadius: 4,
              backgroundColor: forceSound ? colors.primary : colors.input,
            }}>
              {forceSound && <Text style={{ color: colors.onPrimary, fontWeight: '700' }}>✓</Text>}
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>
                Отправить со звуком даже в тихие часы
              </Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>
                С 22:00 до 09:00 по Москве оповещения приходят без звука. Включите для важного сообщения.
              </Text>
            </View>
          </Pressable>

          {confirming && (
            <Text style={{ color: colors.text }}>
              Получатель · {destination}{forceSound ? ' · Со звуком' : ''}
            </Text>
          )}
          {!!error && <Text accessibilityLiveRegion="polite" style={{ color: colors.error }}>{error}</Text>}
          {sentCount !== null && (
            <Text accessibilityLiveRegion="polite" style={{ color: colors.success }}>
              Оповещение отправлено. Получателей: {sentCount}
            </Text>
          )}
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <Pressable
              accessibilityRole="button"
              disabled={!valid || busy}
              onPress={() => confirming ? void send() : setConfirming(true)}
              style={{
                backgroundColor: colors.primary,
                opacity: !valid || busy ? 0.5 : 1,
                padding: 11,
                borderRadius: 8,
              }}
            >
              <Text style={{ color: colors.onPrimary, fontWeight: '700' }}>
                {busy ? 'Отправляем…' : confirming ? 'Подтвердить отправку' : 'Отправить'}
              </Text>
            </Pressable>
            {confirming && !busy && (
              <Pressable accessibilityRole="button" onPress={() => setConfirming(false)}>
                <Text style={{ color: colors.accent }}>Отмена</Text>
              </Pressable>
            )}
          </View>
        </>
      )}
    </View>
  );
}
