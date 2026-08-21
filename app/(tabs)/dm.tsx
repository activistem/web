import {
  View,
  Text,
  FlatList,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  ScrollView,
  Modal,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AppHeader from '../../components/AppHeader';
import { useColors } from '../../lib/ThemeContext';
import { AppColors } from '../../constants/Colors';
import { supabase } from '../../lib/supabase';

type Profile = {
  id: string;
  full_name: string;
  username: string;
  avatar_color: string;
  avatar_url: string | null;
};

type Conversation = {
  id: string;
  participant_a: string;
  participant_b: string;
  last_message: string | null;
  last_message_at: string;
  other: Profile;
};

type DmMessage = {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string;
  created_at: string;
};

function timeLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'たった今';
  if (diffMin < 60) return `${diffMin}分前`;
  if (diffMin < 60 * 24) return `${Math.floor(diffMin / 60)}時間前`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function sortedPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

function Avatar({ profile, size = 40, colors }: { profile: Profile; size?: number; colors: AppColors }) {
  const styles = {
    ring: {
      width: size, height: size, borderRadius: size / 2,
      borderWidth: 2, borderColor: profile.avatar_color,
      overflow: 'hidden' as const, backgroundColor: profile.avatar_color,
      alignItems: 'center' as const, justifyContent: 'center' as const,
    },
    img: { width: size, height: size },
    initial: { color: '#fff', fontWeight: '800' as const, fontSize: size * 0.38 },
  };
  return (
    <View style={styles.ring}>
      {profile.avatar_url
        ? <Image source={{ uri: profile.avatar_url }} style={styles.img} />
        : <Text style={styles.initial}>{(profile.full_name || '?')[0].toUpperCase()}</Text>}
    </View>
  );
}

export default function DMScreen() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  const [myId, setMyId] = useState<string | null>(null);
  const [mode, setMode] = useState<'list' | 'chat'>('list');

  // conversation list
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  // active chat
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<DmMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  // new DM modal
  const [modalVisible, setModalVisible] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [searchResults, setSearchResults] = useState<Profile[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setMyId(data.user?.id ?? null));
  }, []);

  const fetchConversations = useCallback(async () => {
    if (!myId) return;
    setLoadingList(true);
    const { data, error } = await supabase
      .from('dm_conversations')
      .select(`
        id, participant_a, participant_b, last_message, last_message_at,
        profile_a:profiles!dm_conversations_participant_a_fkey(id, full_name, username, avatar_color, avatar_url),
        profile_b:profiles!dm_conversations_participant_b_fkey(id, full_name, username, avatar_color, avatar_url)
      `)
      .or(`participant_a.eq.${myId},participant_b.eq.${myId}`)
      .order('last_message_at', { ascending: false });

    if (!error && data) {
      setConversations(data.map((row: any) => ({
        ...row,
        other: row.participant_a === myId ? row.profile_b : row.profile_a,
      })));
    }
    setLoadingList(false);
  }, [myId]);

  useEffect(() => {
    if (myId) fetchConversations();
  }, [myId, fetchConversations]);

  const fetchMessages = useCallback(async (convId: string) => {
    setLoadingMsgs(true);
    const { data } = await supabase
      .from('dm_messages')
      .select('id, conversation_id, sender_id, content, created_at')
      .eq('conversation_id', convId)
      .order('created_at', { ascending: true });
    if (data) setMessages(data as DmMessage[]);
    setLoadingMsgs(false);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 100);
  }, []);

  // Realtime subscription for active conversation
  useEffect(() => {
    if (!activeConv) return;
    const channel = supabase
      .channel(`dm:${activeConv.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'dm_messages', filter: `conversation_id=eq.${activeConv.id}` },
        (payload) => {
          const msg = payload.new as DmMessage;
          setMessages(prev => {
            if (prev.find(m => m.id === msg.id)) return prev;
            return [...prev, msg];
          });
          setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
        }
      )
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [activeConv]);

  const openConversation = (conv: Conversation) => {
    setActiveConv(conv);
    setMessages([]);
    setMode('chat');
    fetchMessages(conv.id);
  };

  const sendMessage = async () => {
    const text = input.trim();
    if (!text || sending || !activeConv || !myId) return;
    setInput('');
    setSending(true);
    const { data, error } = await supabase
      .from('dm_messages')
      .insert({ conversation_id: activeConv.id, sender_id: myId, content: text })
      .select('id, conversation_id, sender_id, content, created_at')
      .single();
    if (!error && data) {
      setMessages(prev => prev.find(m => m.id === data.id) ? prev : [...prev, data as DmMessage]);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
      await supabase.from('dm_conversations').update({
        last_message: text,
        last_message_at: data.created_at,
      }).eq('id', activeConv.id);
    }
    setSending(false);
  };

  const searchUsers = useCallback(async (q: string) => {
    if (!q.trim()) { setSearchResults([]); return; }
    setSearching(true);
    const { data } = await supabase
      .from('profiles')
      .select('id, full_name, username, avatar_color, avatar_url')
      .neq('id', myId ?? '')
      .or(`full_name.ilike.%${q}%,username.ilike.%${q}%`)
      .limit(20);
    if (data) setSearchResults(data as Profile[]);
    setSearching(false);
  }, [myId]);

  useEffect(() => {
    const t = setTimeout(() => searchUsers(searchText), 300);
    return () => clearTimeout(t);
  }, [searchText, searchUsers]);

  const startConversation = async (other: Profile) => {
    if (!myId) return;
    setModalVisible(false);
    setSearchText('');
    setSearchResults([]);

    const [pa, pb] = sortedPair(myId, other.id);
    // upsert conversation
    const { data, error } = await supabase
      .from('dm_conversations')
      .upsert({ participant_a: pa, participant_b: pb }, { onConflict: 'participant_a,participant_b' })
      .select('id, participant_a, participant_b, last_message, last_message_at')
      .single();
    if (error || !data) return;

    const conv: Conversation = { ...data, other };
    setConversations(prev => {
      const exists = prev.find(c => c.id === conv.id);
      if (exists) return prev;
      return [conv, ...prev];
    });
    openConversation(conv);
  };

  // ── Render ───────────────────────────────────────────────

  if (mode === 'chat' && activeConv) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.chatHeader}>
          <TouchableOpacity onPress={() => { setMode('list'); fetchConversations(); }} style={styles.backBtn}>
            <Text style={styles.backArrow}>←</Text>
          </TouchableOpacity>
          <Avatar profile={activeConv.other} size={34} colors={colors} />
          <View style={{ marginLeft: 10 }}>
            <Text style={styles.chatHeaderName}>{activeConv.other.full_name}</Text>
            <Text style={styles.chatHeaderSub}>@{activeConv.other.username}</Text>
          </View>
        </View>

        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={0}
        >
          {loadingMsgs ? (
            <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>
          ) : (
            <ScrollView
              ref={scrollRef}
              style={{ flex: 1 }}
              contentContainerStyle={styles.msgList}
              onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
            >
              {messages.length === 0 && (
                <Text style={styles.emptyChat}>メッセージを送って会話を始めましょう</Text>
              )}
              {messages.map(msg => {
                const isMe = msg.sender_id === myId;
                return (
                  <View key={msg.id} style={[styles.bubbleRow, isMe ? styles.bubbleRowMe : styles.bubbleRowOther]}>
                    {!isMe && (
                      <Avatar profile={activeConv.other} size={28} colors={colors} />
                    )}
                    <View style={[styles.bubble, isMe ? styles.bubbleMe : styles.bubbleOther]}>
                      <Text style={[styles.bubbleText, isMe ? styles.bubbleTextMe : styles.bubbleTextOther]}>
                        {msg.content}
                      </Text>
                    </View>
                    <Text style={styles.msgTime}>{timeLabel(msg.created_at)}</Text>
                  </View>
                );
              })}
            </ScrollView>
          )}

          <View style={styles.inputBar}>
            <TextInput
              style={styles.textInput}
              value={input}
              onChangeText={setInput}
              placeholder="メッセージを入力..."
              placeholderTextColor={colors.muted}
              multiline
              maxLength={1000}
              onSubmitEditing={sendMessage}
            />
            <TouchableOpacity
              style={[styles.sendBtn, (!input.trim() || sending) && styles.sendBtnDisabled]}
              onPress={sendMessage}
              disabled={!input.trim() || sending}
            >
              {sending
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={styles.sendBtnText}>送信</Text>}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <AppHeader title="Activistem!" />

      <View style={styles.listHeader}>
        <Text style={styles.listTitle}>ダイレクトメッセージ</Text>
        <TouchableOpacity style={styles.newBtn} onPress={() => setModalVisible(true)}>
          <Text style={styles.newBtnText}>+ 新規</Text>
        </TouchableOpacity>
      </View>

      {loadingList ? (
        <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>
      ) : conversations.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.emptyEmoji}>💬</Text>
          <Text style={styles.emptyTitle}>DMはまだありません</Text>
          <Text style={styles.emptySub}>「＋新規」から仲間にメッセージを送りましょう</Text>
        </View>
      ) : (
        <FlatList
          data={conversations}
          keyExtractor={c => c.id}
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.convRow} onPress={() => openConversation(item)}>
              <Avatar profile={item.other} size={46} colors={colors} />
              <View style={styles.convInfo}>
                <View style={styles.convTop}>
                  <Text style={styles.convName} numberOfLines={1}>{item.other.full_name}</Text>
                  <Text style={styles.convTime}>{timeLabel(item.last_message_at)}</Text>
                </View>
                <Text style={styles.convLast} numberOfLines={1}>
                  {item.last_message ?? 'メッセージを送りましょう'}
                </Text>
              </View>
            </TouchableOpacity>
          )}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          refreshing={loadingList}
          onRefresh={fetchConversations}
        />
      )}

      {/* 新規DMモーダル */}
      <Modal visible={modalVisible} animationType="slide" transparent onRequestClose={() => setModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>新しいDM</Text>
              <TouchableOpacity onPress={() => { setModalVisible(false); setSearchText(''); setSearchResults([]); }}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.searchInput}
              value={searchText}
              onChangeText={setSearchText}
              placeholder="名前またはユーザー名で検索..."
              placeholderTextColor={colors.muted}
              autoFocus
            />

            {searching && <ActivityIndicator color={colors.primary} style={{ marginTop: 16 }} />}

            <FlatList
              data={searchResults}
              keyExtractor={p => p.id}
              renderItem={({ item }) => (
                <TouchableOpacity style={styles.userRow} onPress={() => startConversation(item)}>
                  <Avatar profile={item} size={40} colors={colors} />
                  <View style={{ marginLeft: 12 }}>
                    <Text style={styles.userName}>{item.full_name}</Text>
                    <Text style={styles.userSub}>@{item.username}</Text>
                  </View>
                </TouchableOpacity>
              )}
              ItemSeparatorComponent={() => <View style={styles.separator} />}
              ListEmptyComponent={
                searchText.trim() && !searching
                  ? <Text style={styles.noResults}>ユーザーが見つかりません</Text>
                  : null
              }
            />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function makeStyles(c: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },

    // list
    listHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
    listTitle: { fontSize: 17, fontWeight: '700', color: c.text },
    newBtn: { backgroundColor: c.primary, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 6 },
    newBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },

    convRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
    convInfo: { flex: 1 },
    convTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
    convName: { fontSize: 15, fontWeight: '700', color: c.text, flex: 1 },
    convTime: { fontSize: 11, color: c.muted, marginLeft: 8 },
    convLast: { fontSize: 13, color: c.muted },
    separator: { height: 1, backgroundColor: c.divider, marginLeft: 74 },

    // empty
    emptyEmoji: { fontSize: 48 },
    emptyTitle: { fontSize: 18, fontWeight: '800', color: c.text },
    emptySub: { fontSize: 13, color: c.muted, textAlign: 'center', lineHeight: 20 },

    // chat header
    chatHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: c.divider, backgroundColor: c.headerBg },
    backBtn: { paddingRight: 12, paddingVertical: 4 },
    backArrow: { fontSize: 22, color: c.primary2 },
    chatHeaderName: { fontSize: 15, fontWeight: '700', color: c.text },
    chatHeaderSub: { fontSize: 12, color: c.muted },

    // messages
    msgList: { padding: 12, gap: 10, paddingBottom: 8 },
    bubbleRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, maxWidth: '85%' },
    bubbleRowMe: { alignSelf: 'flex-end', flexDirection: 'row-reverse' },
    bubbleRowOther: { alignSelf: 'flex-start' },
    bubble: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9, maxWidth: 260 },
    bubbleMe: { backgroundColor: c.primary },
    bubbleOther: { backgroundColor: c.card, borderWidth: 1, borderColor: c.cardBorder },
    bubbleText: { fontSize: 14, lineHeight: 20 },
    bubbleTextMe: { color: '#fff' },
    bubbleTextOther: { color: c.textBody },
    msgTime: { fontSize: 10, color: c.mutedLight, marginBottom: 2 },
    emptyChat: { textAlign: 'center', color: c.muted, marginTop: 40, fontSize: 13 },

    // input
    inputBar: { flexDirection: 'row', alignItems: 'flex-end', padding: 10, gap: 8, borderTopWidth: 1, borderTopColor: c.divider, backgroundColor: c.bg },
    textInput: { flex: 1, backgroundColor: c.inputBg, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14, color: c.text, maxHeight: 120, borderWidth: 1, borderColor: c.glassBorder },
    sendBtn: { backgroundColor: c.primary, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, minWidth: 56, alignItems: 'center' },
    sendBtnDisabled: { opacity: 0.4 },
    sendBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },

    // modal
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
    modalSheet: { backgroundColor: c.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 8, paddingBottom: 40, maxHeight: '80%' },
    modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
    modalTitle: { fontSize: 17, fontWeight: '800', color: c.text },
    modalClose: { fontSize: 18, color: c.muted, paddingHorizontal: 4 },
    searchInput: { margin: 16, backgroundColor: c.inputBg, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14, color: c.text, borderWidth: 1, borderColor: c.glassBorder },
    userRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12 },
    userName: { fontSize: 15, fontWeight: '700', color: c.text },
    userSub: { fontSize: 12, color: c.muted },
    noResults: { textAlign: 'center', color: c.muted, padding: 20, fontSize: 13 },
  });
}
