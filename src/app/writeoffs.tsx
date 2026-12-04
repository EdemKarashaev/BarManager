import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WriteoffButton, WriteoffText } from '@/components/writeoffs/controls';
import { DailyWriteoffForm, DailyWriteoffReview } from '@/components/writeoffs/daily';
import { MonthlyWriteoffs } from '@/components/writeoffs/monthly';
import { SharedWriteoffThresholds } from '@/components/writeoffs/thresholds';
import { usePermissions } from '@/lib/permissions';
import {
  changeWriteoffDate, changeWriteoffMonth, fetchPendingWriteoffs, fetchWriteoffCatalog, fetchWriteoffDays, fetchWriteoffLocations,
  fetchWriteoffRules, type WriteoffCatalogItem, type WriteoffDay, type WriteoffLocation, type WriteoffRule, writeoffDateLabel, writeoffError, writeoffToday,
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
  const [showThresholds, setShowThresholds] = useState(true);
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
              <WriteoffButton title="Общие пороги" selected={showThresholds} onPress={() => setShowThresholds(true)} />
              <WriteoffButton title="По ресторанам" selected={!showThresholds} onPress={() => setShowThresholds(false)} />
            </View>
          )}
          {admin && showThresholds ? <SharedWriteoffThresholds /> : !location ? (
            <WriteoffText muted>За вашей учётной записью ещё не закреплён ресторан.</WriteoffText>
          ) : <>
            {locations.length > 1 ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {locations.map(item => (
                  <WriteoffButton key={item.id} title={item.name} selected={location.id === item.id} onPress={() => setLocationId(item.id)} />
                ))}
              </View>
            ) : <WriteoffText>{location.name}</WriteoffText>}
            <WriteoffWorkspace key={location.id + ':' + (requestedDate ?? '')} location={location}
              admin={admin} senior={staff?.roleId === 1} userId={session.user.id}
              initialDate={location.id === requestedLocation ? requestedDate : undefined} />
          </>}
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}

function WriteoffWorkspace({ location, initialDate, admin, senior, userId }: {
  location: WriteoffLocation; initialDate?: string; admin: boolean; senior: boolean; userId: string;
}) {
  const { colors } = useAppTheme();
  const today = writeoffToday();
  const yesterday = changeWriteoffDate(today, -1);
  const twoDaysAgo = changeWriteoffDate(today, -2);
  const [date, setDate] = useState(initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) && initialDate <= today ? initialDate : today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [records, setRecords] = useState<{ rules: WriteoffRule[]; days: WriteoffDay[]; pending: WriteoffDay[]; products: WriteoffCatalogItem[]; version: number } | null>(null);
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
    const first = admin ? month + '-01' : changeWriteoffDate(today, -2);
    const end = admin ? changeWriteoffMonth(month, 1) + '-01' : changeWriteoffDate(today, 1);
    void Promise.all([
      fetchWriteoffRules(location.id), fetchWriteoffDays(location.id, first, end),
      senior && !admin ? fetchPendingWriteoffs(location.id) : Promise.resolve([]),
      admin ? fetchWriteoffCatalog() : Promise.resolve([]),
    ]).then(([rules, days, pending, products]) => {
      if (active) {
        setError('');
        setRecords({ rules, days, pending, products, version });
      }
    }, reason => {
      if (active) setError(writeoffError(reason));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [admin, focused, month, today, location.id, senior, version]);

  const day = records?.days.find(item => item.work_date === date) ?? records?.pending.find(item => item.work_date === date);
  return (
    <View style={{ gap: 12 }}>
      {!admin && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <WriteoffButton title={`Сегодня · ${writeoffDateLabel(today)}`} selected={date === today} onPress={() => setDate(today)} />
          <WriteoffButton title={`Вчера · ${writeoffDateLabel(yesterday)}`} selected={date === yesterday} onPress={() => setDate(yesterday)} />
          <WriteoffButton title={`Позавчера · ${writeoffDateLabel(twoDaysAgo)}`} selected={date === twoDaysAgo} onPress={() => setDate(twoDaysAgo)} />
        </View>
      )}
      <View style={{ alignSelf: 'flex-start' }}>
        <WriteoffButton title="Обновить" disabled={loading} onPress={reload} />
      </View>
      {error ? <WriteoffText alert>{error}</WriteoffText> : null}
      {loading || !records ? (
        loading ? <ActivityIndicator color={colors.accent} /> : null
      ) : admin ? (
        <MonthlyWriteoffs key={month} location={location} month={month} days={records.days} rules={records.rules} products={records.products}
          onMonth={value => { setLoading(true); setMonth(value); }} onSaved={reload} />
      ) : <>
        {records.pending.length > 0 && (
          <View style={{ gap: 6 }}>
            <WriteoffText muted>На подтверждение</WriteoffText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {records.pending.map(item => (
                <WriteoffButton key={item.work_date} title={writeoffDateLabel(item.work_date)}
                  selected={date === item.work_date} onPress={() => setDate(item.work_date)} />
              ))}
            </View>
          </View>
        )}
        {day ? <DailyWriteoffReview key={day.work_date + ':' + day.revision} day={day} locationId={location.id}
          canApprove={senior} onSaved={() => {
            if (date < twoDaysAgo) setDate(today);
            reload();
          }} />
          : date >= twoDaysAgo && date <= today ? (
            <DailyWriteoffForm key={date + ':' + records.version} date={date} rules={records.rules} locationId={location.id}
              userId={userId} senior={senior} onSaved={reload} />
          ) : <WriteoffText muted>За этот день нет заявки на подтверждение.</WriteoffText>}
      </>}
    </View>
  );
}
