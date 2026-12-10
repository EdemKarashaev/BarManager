import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WriteoffButton, WriteoffDialog, WriteoffText } from '@/components/writeoffs/controls';
import { DailyWriteoffForm, DailyWriteoffReview } from '@/components/writeoffs/daily';
import { MonthlyWriteoffs } from '@/components/writeoffs/monthly';
import { WriteoffSettingsTable } from '@/components/writeoffs/settings';
import { usePermissions } from '@/lib/permissions';
import {
  changeWriteoffDate, changeWriteoffMonth, fetchPendingWriteoffs, fetchWriteoffCatalog, fetchWriteoffDays, fetchWriteoffExtraDrafts, fetchWriteoffLocations,
  fetchWriteoffRules, returnWriteoff, type WriteoffCatalogItem, type WriteoffDay, type WriteoffExtraDraft, type WriteoffLocation, type WriteoffRule, writeoffDateLabel, writeoffError, writeoffMonthDays, writeoffToday,
} from '@/lib/writeoffs';
import { useAuth } from '@/providers/auth';
import { useAppTheme } from '@/providers/theme';

export default function WriteoffsScreen() {
  const { colors } = useAppTheme();
  const { session, staff } = useAuth();
  const { ready, canManage } = usePermissions();
  const { location: requestedLocation, date: requestedDate } = useLocalSearchParams<{ location?: string; date?: string }>();
  const [locations, setLocations] = useState<WriteoffLocation[] | null>(null);
  const [locationId, setLocationId] = useState('');
  const [showSettings, setShowSettings] = useState(true);
  const admin = !!staff?.isAdmin;
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const allowed = ready && canManage('writeoffs') && !!session;

  useEffect(() => {
    if (!allowed) return;
    let active = true;
    void fetchWriteoffLocations().then(data => {
      if (!active) return;
      setLocations(data);
      setLocationId(data.find(item => item.id === requestedLocation)?.id ?? data[0]?.id ?? '');
      setError('');
    }, reason => {
      if (active) setError(writeoffError(reason));
    });
    return () => { active = false; };
  }, [allowed, reload, requestedLocation]);

  const location = locations?.find(item => item.id === locationId);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{
        padding: 14, maxWidth: 1400, width: '100%', alignSelf: 'center', gap: 14,
      }}>
        <View style={{ alignSelf: 'flex-start' }}>
          <WriteoffButton title="‹ Главная" onPress={() => router.replace('/home')} />
        </View>
        <Text accessibilityRole="header" style={{ color: colors.text, fontSize: 28, fontWeight: '700' }}>
          Списания бара
        </Text>
        {!ready ? <ActivityIndicator color={colors.accent} /> : !allowed ? (
          <WriteoffText alert>Нет доступа к списаниям.</WriteoffText>
        ) : error ? (
          <View style={{ gap: 8, alignItems: 'flex-start' }}>
            <WriteoffText alert>{error}</WriteoffText>
            <WriteoffButton title="Повторить" onPress={() => { setError(''); setReload(value => value + 1); }} />
          </View>
        ) : locations === null ? <ActivityIndicator color={colors.accent} /> : <>
          {admin && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <WriteoffButton title="Общие настройки" selected={showSettings} onPress={() => setShowSettings(true)} />
              <WriteoffButton title="По ресторанам" selected={!showSettings} onPress={() => setShowSettings(false)} />
            </View>
          )}
          {admin && showSettings ? <WriteoffSettingsTable /> : !location ? (
            <WriteoffText muted>За вашей учётной записью ещё не закреплён ресторан.</WriteoffText>
          ) : <>
            {locations.length > 1 ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {locations.map(item => (
                  <WriteoffButton key={item.id} title={item.name} selected={location.id === item.id} onPress={() => setLocationId(item.id)} />
                ))}
              </View>
            ) : <WriteoffText>{location.name}</WriteoffText>}
            <WriteoffWorkspace key={location.id + ':' + (requestedDate ?? '')} location={location} locations={locations}
              admin={admin} senior={staff?.roleId === 1} userId={session.user.id}
              initialDate={location.id === requestedLocation ? requestedDate : undefined} />
          </>}
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}

function WriteoffWorkspace({ location, locations, initialDate, admin, senior, userId }: {
  location: WriteoffLocation; locations: WriteoffLocation[]; initialDate?: string; admin: boolean; senior: boolean; userId: string;
}) {
  const { colors } = useAppTheme();
  const today = writeoffToday();
  const yesterday = changeWriteoffDate(today, -1);
  const twoDaysAgo = changeWriteoffDate(today, -2);
  const [date, setDate] = useState(initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) && initialDate <= today ? initialDate : today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [datePicker, setDatePicker] = useState(false);
  const [editing, setEditing] = useState(false);
  const [returning, setReturning] = useState(false);

  function chooseDate(value: string) {
    setDate(value);
    setEditing(false);
    setReturning(false);
    setDatePicker(false);
  }
  const [records, setRecords] = useState<{ rules: WriteoffRule[]; days: WriteoffDay[]; pending: WriteoffDay[]; products: WriteoffCatalogItem[]; extraDrafts: WriteoffExtraDraft[]; version: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const reload = () => {
    setLoading(true);
    setError('');
    setVersion(value => value + 1);
  };
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused) return;
    let active = true;
    const recent = changeWriteoffDate(today, -2);
    const monthStart = today.slice(0, 7) + '-01';
    const first = admin ? month + '-01' : monthStart < recent ? monthStart : recent;
    const end = admin ? changeWriteoffMonth(month, 1) + '-01' : changeWriteoffDate(today, 1);
    void Promise.all([
      fetchWriteoffRules(location.id), fetchWriteoffDays(location.id, first, end),
      senior && !admin ? fetchPendingWriteoffs(location.id) : Promise.resolve([]),
      admin || senior ? fetchWriteoffCatalog(location.id) : Promise.resolve([]),
      admin ? Promise.resolve([]) : fetchWriteoffExtraDrafts(location.id, userId, first, end),
    ]).then(([rules, days, pending, products, extraDrafts]) => {
      if (active) {
        setError('');
        setRecords({ rules, days, pending, products, extraDrafts, version });
      }
    }, reason => {
      if (active) setError(writeoffError(reason));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [admin, focused, month, today, location.id, senior, userId, version]);

  const day = records?.days.find(item => item.work_date === date) ?? records?.pending.find(item => item.work_date === date);
  const canEdit = senior && !!day && day.status !== 'draft' && date.startsWith(today.slice(0, 7)) && date <= today;
  const canSubmit = date <= today && (date >= twoDaysAgo || (senior && date.startsWith(today.slice(0, 7))));
  const canShowForm = (!day && canSubmit) || (editing && (canEdit || day?.can_continue));

  async function reopen(report: WriteoffDay) {
    setLoading(true);
    setError('');
    try {
      await returnWriteoff(location.id, report);
      setEditing(true);
      setReturning(false);
      reload();
    } catch (reason) {
      setError(writeoffError(reason));
      setLoading(false);
    }
  }
  return (
    <View style={{ gap: 12 }}>
      {!admin && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <WriteoffButton title={`Сегодня · ${writeoffDateLabel(today)}`} selected={date === today} onPress={() => chooseDate(today)} />
          <WriteoffButton title={`Вчера · ${writeoffDateLabel(yesterday)}`} selected={date === yesterday} onPress={() => chooseDate(yesterday)} />
          <WriteoffButton title={`Позавчера · ${writeoffDateLabel(twoDaysAgo)}`} selected={date === twoDaysAgo} onPress={() => chooseDate(twoDaysAgo)} />
          <WriteoffButton title="Выбрать дату" onPress={() => setDatePicker(true)} disabled={loading} />
        </View>
      )}
      <View style={{ alignSelf: 'flex-start' }}>
        <WriteoffButton title="Обновить" disabled={loading} onPress={reload} />
      </View>
      {error ? <WriteoffText alert>{error}</WriteoffText> : null}
      {loading || !records ? (
        loading ? <ActivityIndicator color={colors.accent} /> : null
      ) : admin ? (
        <MonthlyWriteoffs key={month} location={location} locations={locations} month={month} days={records.days} rules={records.rules} products={records.products}
          onMonth={value => { setLoading(true); setMonth(value); }} onSaved={reload} />
      ) : <>
        {records.pending.length > 0 && (
          <View style={{ gap: 6 }}>
            <WriteoffText muted>На подтверждение</WriteoffText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {records.pending.map(item => (
                <WriteoffButton key={item.work_date} title={writeoffDateLabel(item.work_date)}
                  selected={date === item.work_date} onPress={() => chooseDate(item.work_date)} />
              ))}
            </View>
          </View>
        )}
        {canShowForm ? <>
          {(senior || editing) && <WriteoffText>{editing ? 'Правка списания' : 'Списание'} · {writeoffDateLabel(date)}</WriteoffText>}
          <DailyWriteoffForm key={date + ':' + records.version + ':' + (day?.revision ?? 'new')}
            date={date} rules={records.rules} products={records.products} existing={editing ? day : undefined}
            extraDrafts={records.extraDrafts.filter(item => item.work_date === date)}
            locationId={location.id} userId={userId} senior={senior}
            onCancel={editing ? () => setEditing(false) : undefined}
            onSaved={() => { setEditing(false); reload(); }} />
        </> : day ? <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {day.can_return && (
              <WriteoffButton title="Вернуть на доработку" onPress={() => { setError(''); setReturning(true); }} />
            )}
            {(canEdit || day.can_continue) && (
              <WriteoffButton title={day.status === 'draft' ? 'Дозаполнить списание' : 'Редактировать списание'}
                onPress={() => setEditing(true)} />
            )}
          </View>
          <DailyWriteoffReview key={day.work_date + ':' + day.revision} day={day} rules={records.rules} locationId={location.id}
            canApprove={senior} onSaved={() => {
              if (date < twoDaysAgo && !canSubmit) chooseDate(today);
              reload();
            }} />
        </> : <WriteoffText muted>За этот день нет отправленного списания.</WriteoffText>}
      </>}
      {returning && day && (
        <WriteoffDialog title="Вернуть списание?" onClose={() => { if (!loading) { setReturning(false); setError(''); } }}>
          <WriteoffText muted>Количество, комментарии и фото сохранятся. После доработки отправьте списание повторно.</WriteoffText>
          {!!error && <WriteoffText alert>{error}</WriteoffText>}
          <WriteoffButton title={loading ? 'Возврат…' : 'Вернуть'} primary disabled={loading} onPress={() => void reopen(day)} />
        </WriteoffDialog>
      )}
      {datePicker && (
        <WriteoffDialog title={new Intl.DateTimeFormat('ru', {
          month: 'long', year: 'numeric', timeZone: 'UTC',
        }).format(new Date(today.slice(0, 7) + '-01T00:00:00Z'))} onClose={() => setDatePicker(false)}>
          <ScrollView contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {writeoffMonthDays(today.slice(0, 7)).filter(value => value <= today &&
              (senior || value >= twoDaysAgo || records?.days.some(report => report.work_date === value && (report.can_return || report.can_continue)))).reverse().map(value => (
              <WriteoffButton key={value} title={writeoffDateLabel(value)}
                selected={value === date} onPress={() => chooseDate(value)} />
            ))}
          </ScrollView>
        </WriteoffDialog>
      )}
    </View>
  );
}
