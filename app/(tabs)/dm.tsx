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

type GroupChat = {
  id: string;
  name: string;
  description: string | null;
  created_by: string;
  last_message: string | null;
  last_message_at: string;
};

type GroupMessage = {
  id: string;
  group_id: string;
  sender_id: string;
  content: string;
  created_at: string;
  sender?: Profile;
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
  const s = {
    ring: { width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: profile.avatar_color, overflow: 'hidden' as const, backgroundColor: profile.avatar_color, alignItems: 'center' as const, justifyContent: 'center' as const },
    img: { width: size, height: size },
    initial: { color: '#fff', fontWeight: '800' as const, fontSize: size * 0.38 },
  };
  return (
    <View style={s.ring}>
      {profile.avatar_url
        ? <Image source={{ uri: profile.avatar_url }} style={s.img} />
        : <Text style={s.initial}>{(profile.full_name || '?')[0].toUpperCase()}</Text>}
    </View>
  );
}

function GroupIcon({ name, size = 46, color }: { name: string; size?: number; color: string }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontSize: size * 0.4, color: '#fff', fontWeight: '800' }}>{name[0]?.toUpperCase() ?? 'G'}</Text>
    </View>
  );
}

export default function DMScreen() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  const [myId, setMyId] = useState<string | null>(null);
  const [mode, setMode] = useState<'list' | 'dm_chat' | 'group_chat'>('list');
  const [dmTab, setDmTab] = useState<'direct' | 'group'>('direct');

  // DM
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<DmMessage[]>([]);

  // Group
  const [groups, setGroups] = useState<GroupChat[]>([]);
  const [activeGroup, setActiveGroup] = useState<GroupChat | null>(null);
  const [groupMessages, setGroupMessages] = useState<GroupMessage[]>([]);

  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  // 新規DMモーダル
  const [dmModalVisible, setDmModalVisible] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [searchResults, setSearchResults] = useState<Profile[]>([]);
  const [searching, setSearching] = useState(false);

  // 新規グループモーダル
  const [groupModalVisible, setGroupModalVisible] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [creatingGroup, setCreatingGroup] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setMyId(data.user?.id ?? null));
  }, []);

  // ── DM ──────────────────────────────────────────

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

  const fetchGroups = useCallback(async () => {
    if (!myId) return;
    const { data } = await supabase
      .from('group_members')
      .select('group_chats(id, name, description, created_by, last_message, last_message_at)')
      .eq('user_id', myId);
    if (data) {
      setGroups(
        data.map((m: any) => m.group_chats).filter(Boolean)
          .sort((a: GroupChat, b: GroupChat) =>
            new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime()
          )
      );
    }
  }, [myId]);

  useEffect(() => {
    if (myId) { fetchConversations(); fetchGroups(); }
  }, [myId, fetchConversations, fetchGroups]);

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

  const fetchGroupMessages = useCallback(async (groupId: string) => {
    setLoadingMsgs(true);
    const { data } = await supabase
      .from('group_messages')
      .select('id, group_id, sender_id, content, created_at, sender:profiles!group_messages_sender_id_fkey(id, full_name, username, avatar_color, avatar_url)')
      .eq('group_id', groupId)
      .order('created_at', { ascending: true });
    if (data) setGroupMessages(data as GroupMessage[]);
    setLoadingMsgs(false);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 100);
  }, []);

  // Realtime: DM
  useEffect(() => {
    if (!activeConv) return;
    const ch = supabase.channel(`dm:${activeConv.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'dm_messages', filter: `conversation_id=eq.${activeConv.id}` }, (payload) => {
        const msg = payload.new as DmMessage;
        setMessages(prev => prev.find(m => m.id === msg.id) ? prev : [...prev, msg]);
        setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [activeConv]);

  // Realtime: Group
  useEffect(() => {
    if (!activeGroup) return;
    const ch = supabase.channel(`group:${activeGroup.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'group_messages', filter: `group_id=eq.${activeGroup.id}` }, async (payload) => {
        const msg = payload.new as GroupMessage;
        const { data } = await supabase.from('profiles').select('id, full_name, username, avatar_color, avatar_url').eq('id', msg.sender_id).single();
        setGroupMessages(prev => prev.find(m => m.id === msg.id) ? prev : [...prev, { ...msg, sender: data as Profile }]);
        setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [activeGroup]);

  const openConversation = (conv: Conversation) => {
    setActiveConv(conv); setMessages([]); setMode('dm_chat'); fetchMessages(conv.id);
  };

  const openGroup = (group: GroupChat) => {
    setActiveGroup(group); setGroupMessages([]); setMode('group_chat'); fetchGroupMessages(group.id);
  };

  const sendDmMessage = async () => {
    const text = input.trim();
    if (!text || sending || !activeConv || !myId) return;
    setInput(''); setSending(true);
    const { data, error } = await supabase
      .from('dm_messages')
      .insert({ conversation_id: activeConv.id, sender_id: myId, content: text })
      .select('id, conversation_id, sender_id, content, created_at').single();
    if (!error && data) {
      setMessages(prev => prev.find(m => m.id === data.id) ? prev : [...prev, data as DmMessage]);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
      await supabase.from('dm_conversations').update({ last_message: text, last_message_at: data.created_at }).eq('id', activeConv.id);
    }
    setSending(false);
  };

  const sendGroupMessage = async () => {
    const text = input.trim();
    if (!text || sending || !activeGroup || !myId) return;
    setInput(''); setSending(true);
    const { data, error } = await supabase
      .from('group_messages')
      .insert({ group_id: activeGroup.id, sender_id: myId, content: text })
      .select('id, group_id, sender_id, content, created_at').single();
    if (!error && data) {
      const { data: senderData } = await supabase.from('profiles').select('id, full_name, username, avatar_color, avatar_url').eq('id', myId).single();
      setGroupMessages(prev => prev.find(m => m.id === data.id) ? prev : [...prev, { ...data, sender: senderData as Profile }]);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
      await supabase.from('group_chats').update({ last_message: text, last_message_at: data.created_at }).eq('id', activeGroup.id);
    }
    setSending(false);
  };

  const searchUsers = useCallback(async (q: string) => {
    if (!q.trim()) { setSearchResults([]); return; }
    setSearching(true);
    const { data } = await supabase.from('profiles').select('id, full_name, username, avatar_color, avatar_url').neq('id', myId ?? '').or(`full_name.ilike.%${q}%,username.ilike.%${q}%`).limit(20);
    if (data) setSearchResults(data as Profile[]);
    setSearching(false);
  }, [myId]);

  useEffect(() => {
    const t = setTimeout(() => searchUsers(searchText), 300);
    return () => clearTimeout(t);
  }, [searchText, searchUsers]);

  const startConversation = async (other: Profile) => {
    if (!myId) return;
    setDmModalVisible(false); setSearchText(''); setSearchResults([]);
    const [pa, pb] = sortedPair(myId, other.id);
    const { data, error } = await supabase
      .from('dm_conversations')
      .upsert({ participant_a: pa, participant_b: pb }, { onConflict: 'participant_a,participant_b' })
      .select('id, participant_a, participant_b, last_message, last_message_at').single();
    if (error || !data) return;
    const conv: Conversation = { ...data, other };
    setConversations(prev => prev.find(c => c.id === conv.id) ? prev : [conv, ...prev]);
    openConversation(conv);
  };

  const createGroup = async () => {
    if (!groupName.trim() || !myId) return;
    setCreatingGroup(true);
    const { data, error } = await supabase
      .from('group_chats')
      .insert({ name: groupName.trim(), description: groupDesc.trim() || null, created_by: myId })
      .select('id, name, description, created_by, last_message, last_message_at').single();
    if (!error && data) {
      await supabase.from('group_members').insert({ group_id: data.id, user_id: myId });
      setGroups(prev => [data as GroupChat, ...prev]);
      setGroupModalVisible(false); setGroupName(''); setGroupDesc('');
      openGroup(data as GroupChat);
    }
    setCreatingGroup(false);
  };

  // ── Render ───────────────────────────────────────────────

  // DM チャット画面
  if (mode === 'dm_chat' && activeConv) {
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
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          {loadingMsgs ? <View style={styles.center}><ActivityIndicator color={colors.primary} /></View> : (
            <ScrollView ref={scrollRef} style={{ flex: 1 }} contentContainerStyle={styles.msgList} onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}>
              {messages.length === 0 && <Text style={styles.emptyChat}>メッセージを送って会話を始めましょう</Text>}
              {messages.map(msg => {
                const isMe = msg.sender_id === myId;
                return (
                  <View key={msg.id} style={[styles.bubbleRow, isMe ? styles.bubbleRowMe : styles.bubbleRowOther]}>
                    {!isMe && <Avatar profile={activeConv.other} size={28} colors={colors} />}
                    <View style={[styles.bubble, isMe ? styles.bubbleMe : styles.bubbleOther]}>
                      <Text style={[styles.bubbleText, isMe ? styles.bubbleTextMe : styles.bubbleTextOther]}>{msg.content}</Text>
                    </View>
                    <Text style={styles.msgTime}>{timeLabel(msg.created_at)}</Text>
                  </View>
                );
              })}
            </ScrollView>
          )}
          <View style={styles.inputBar}>
            <TextInput style={styles.textInput} value={input} onChangeText={setInput} placeholder="メッセージを入力..." placeholderTextColor={colors.muted} multiline maxLength={1000} />
            <TouchableOpacity style={[styles.sendBtn, (!input.trim() || sending) && styles.sendBtnDisabled]} onPress={sendDmMessage} disabled={!input.trim() || sending}>
              {sending ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.sendBtnText}>送信</Text>}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // グループ チャット画面
  if (mode === 'group_chat' && activeGroup) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.chatHeader}>
          <TouchableOpacity onPress={() => { setMode('list'); fetchGroups(); }} style={styles.backBtn}>
            <Text style={styles.backArrow}>←</Text>
          </TouchableOpacity>
          <GroupIcon name={activeGroup.name} size={34} color={colors.primary} />
          <View style={{ marginLeft: 10 }}>
            <Text style={styles.chatHeaderName}>{activeGroup.name}</Text>
            {activeGroup.description && <Text style={styles.chatHeaderSub} numberOfLines={1}>{activeGroup.description}</Text>}
          </View>
        </View>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          {loadingMsgs ? <View style={styles.center}><ActivityIndicator color={colors.primary} /></View> : (
            <ScrollView ref={scrollRef} style={{ flex: 1 }} contentContainerStyle={styles.msgList} onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}>
              {groupMessages.length === 0 && <Text style={styles.emptyChat}>最初のメッセージを送りましょう</Text>}
              {groupMessages.map(msg => {
                const isMe = msg.sender_id === myId;
                return (
                  <View key={msg.id} style={[styles.bubbleRow, isMe ? styles.bubbleRowMe : styles.bubbleRowOther]}>
                    {!isMe && msg.sender && <Avatar profile={msg.sender} size={28} colors={colors} />}
                    <View style={{ maxWidth: 260 }}>
                      {!isMe && msg.sender && <Text style={styles.senderName}>{msg.sender.full_name}</Text>}
                      <View style={[styles.bubble, isMe ? styles.bubbleMe : styles.bubbleOther]}>
                        <Text style={[styles.bubbleText, isMe ? styles.bubbleTextMe : styles.bubbleTextOther]}>{msg.content}</Text>
                      </View>
                    </View>
                    <Text style={styles.msgTime}>{timeLabel(msg.created_at)}</Text>
                  </View>
                );
              })}
            </ScrollView>
          )}
          <View style={styles.inputBar}>
            <TextInput style={styles.textInput} value={input} onChangeText={setInput} placeholder="メッセージを入力..." placeholderTextColor={colors.muted} multiline maxLength={1000} />
            <TouchableOpacity style={[styles.sendBtn, (!input.trim() || sending) && styles.sendBtnDisabled]} onPress={sendGroupMessage} disabled={!input.trim() || sending}>
              {sending ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.sendBtnText}>送信</Text>}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // 一覧画面
  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <AppHeader title="Activistem!" />

      {/* タブ切り替え */}
      <View style={styles.tabBar}>
        <TouchableOpacity style={[styles.tabBtn, dmTab === 'direct' && styles.tabBtnActive]} onPress={() => setDmTab('direct')}>
          <Text style={[styles.tabBtnText, dmTab === 'direct' && styles.tabBtnTextActive]}>ダイレクト</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.tabBtn, dmTab === 'group' && styles.tabBtnActive]} onPress={() => setDmTab('group')}>
          <Text style={[styles.tabBtnText, dmTab === 'group' && styles.tabBtnTextActive]}>チーム</Text>
        </TouchableOpacity>
      </View>

      {/* ダイレクトDM */}
      {dmTab === 'direct' && (
        <>
          <View style={styles.listHeader}>
            <Text style={styles.listTitle}>ダイレクトメッセージ</Text>
            <TouchableOpacity style={styles.newBtn} onPress={() => setDmModalVisible(true)}>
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
                    <Text style={styles.convLast} numberOfLines={1}>{item.last_message ?? 'メッセージを送りましょう'}</Text>
                  </View>
                </TouchableOpacity>
              )}
              ItemSeparatorComponent={() => <View style={styles.separator} />}
              refreshing={loadingList}
              onRefresh={fetchConversations}
            />
          )}
        </>
      )}

      {/* チーム（グループ） */}
      {dmTab === 'group' && (
        <>
          <View style={styles.listHeader}>
            <Text style={styles.listTitle}>チーム</Text>
            <TouchableOpacity style={styles.newBtn} onPress={() => setGroupModalVisible(true)}>
              <Text style={styles.newBtnText}>+ 作成</Text>
            </TouchableOpacity>
          </View>
          {groups.length === 0 ? (
            <View style={styles.center}>
              <Text style={styles.emptyEmoji}>👥</Text>
              <Text style={styles.emptyTitle}>チームはまだありません</Text>
              <Text style={styles.emptySub}>「＋作成」からチームを作りましょう</Text>
            </View>
          ) : (
            <FlatList
              data={groups}
              keyExtractor={g => g.id}
              renderItem={({ item }) => (
                <TouchableOpacity style={styles.convRow} onPress={() => openGroup(item)}>
                  <GroupIcon name={item.name} size={46} color={colors.primary} />
                  <View style={styles.convInfo}>
                    <View style={styles.convTop}>
                      <Text style={styles.convName} numberOfLines={1}>{item.name}</Text>
                      <Text style={styles.convTime}>{timeLabel(item.last_message_at)}</Text>
                    </View>
                    <Text style={styles.convLast} numberOfLines={1}>{item.last_message ?? item.description ?? 'メッセージを送りましょう'}</Text>
                  </View>
                </TouchableOpacity>
              )}
              ItemSeparatorComponent={() => <View style={styles.separator} />}
              refreshing={false}
              onRefresh={fetchGroups}
            />
          )}
        </>
      )}

      {/* 新規DM モーダル */}
      <Modal visible={dmModalVisible} animationType="slide" transparent onRequestClose={() => setDmModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>新しいDM</Text>
              <TouchableOpacity onPress={() => { setDmModalVisible(false); setSearchText(''); setSearchResults([]); }}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>
            <TextInput style={styles.searchInput} value={searchText} onChangeText={setSearchText} placeholder="名前またはユーザー名で検索..." placeholderTextColor={colors.muted} autoFocus />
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
              ListEmptyComponent={searchText.trim() && !searching ? <Text style={styles.noResults}>ユーザーが見つかりません</Text> : null}
            />
          </View>
        </View>
      </Modal>

      {/* 新規グループ モーダル */}
      <Modal visible={groupModalVisible} animationType="slide" transparent onRequestClose={() => setGroupModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>チームを作成</Text>
              <TouchableOpacity onPress={() => { setGroupModalVisible(false); setGroupName(''); setGroupDesc(''); }}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>
            <TextInput style={styles.searchInput} value={groupName} onChangeText={setGroupName} placeholder="チーム名 *" placeholderTextColor={colors.muted} autoFocus />
            <TextInput style={[styles.searchInput, { marginTop: 0 }]} value={groupDesc} onChangeText={setGroupDesc} placeholder="説明（任意）" placeholderTextColor={colors.muted} />
            <TouchableOpacity
              style={[styles.createBtn, (!groupName.trim() || creatingGroup) && styles.sendBtnDisabled]}
              onPress={createGroup}
              disabled={!groupName.trim() || creatingGroup}
            >
              {creatingGroup ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.createBtnText}>作成する</Text>}
            </TouchableOpacity>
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

    tabBar: { flexDirection: 'row', margin: 12, borderRadius: 12, backgroundColor: c.card, borderWidth: 1, borderColor: c.cardBorder, padding: 4 },
    tabBtn: { flex: 1, paddingVertical: 8, borderRadius: 9, alignItems: 'center' },
    tabBtnActive: { backgroundColor: c.primary },
    tabBtnText: { fontSize: 13, fontWeight: '600', color: c.muted },
    tabBtnTextActive: { color: '#fff' },

    listHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 8 },
    listTitle: { fontSize: 15, fontWeight: '700', color: c.text },
    newBtn: { backgroundColor: c.primary, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 6 },
    newBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },

    convRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
    convInfo: { flex: 1 },
    convTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
    convName: { fontSize: 15, fontWeight: '700', color: c.text, flex: 1 },
    convTime: { fontSize: 11, color: c.muted, marginLeft: 8 },
    convLast: { fontSize: 13, color: c.muted },
    separator: { height: 1, backgroundColor: c.divider, marginLeft: 74 },

    emptyEmoji: { fontSize: 48 },
    emptyTitle: { fontSize: 18, fontWeight: '800', color: c.text },
    emptySub: { fontSize: 13, color: c.muted, textAlign: 'center', lineHeight: 20 },

    chatHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: c.divider, backgroundColor: c.headerBg },
    backBtn: { paddingRight: 12, paddingVertical: 4 },
    backArrow: { fontSize: 22, color: c.primary2 },
    chatHeaderName: { fontSize: 15, fontWeight: '700', color: c.text },
    chatHeaderSub: { fontSize: 12, color: c.muted },

    msgList: { padding: 12, gap: 10, paddingBottom: 8 },
    bubbleRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, maxWidth: '85%' },
    bubbleRowMe: { alignSelf: 'flex-end', flexDirection: 'row-reverse' },
    bubbleRowOther: { alignSelf: 'flex-start' },
    bubble: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9 },
    bubbleMe: { backgroundColor: c.primary },
    bubbleOther: { backgroundColor: c.card, borderWidth: 1, borderColor: c.cardBorder },
    bubbleText: { fontSize: 14, lineHeight: 20 },
    bubbleTextMe: { color: '#fff' },
    bubbleTextOther: { color: c.textBody },
    msgTime: { fontSize: 10, color: c.mutedLight, marginBottom: 2 },
    emptyChat: { textAlign: 'center', color: c.muted, marginTop: 40, fontSize: 13 },
    senderName: { fontSize: 11, color: c.muted, marginBottom: 3, marginLeft: 4 },

    inputBar: { flexDirection: 'row', alignItems: 'flex-end', padding: 10, gap: 8, borderTopWidth: 1, borderTopColor: c.divider, backgroundColor: c.bg },
    textInput: { flex: 1, backgroundColor: c.inputBg, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14, color: c.text, maxHeight: 120, borderWidth: 1, borderColor: c.glassBorder },
    sendBtn: { backgroundColor: c.primary, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, minWidth: 56, alignItems: 'center' },
    sendBtnDisabled: { opacity: 0.4 },
    sendBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },

    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
    modalSheet: { backgroundColor: c.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 8, paddingBottom: 40, maxHeight: '80%' },
    modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
    modalTitle: { fontSize: 17, fontWeight: '800', color: c.text },
    modalClose: { fontSize: 18, color: c.muted, paddingHorizontal: 4 },
    searchInput: { margin: 16, marginBottom: 8, backgroundColor: c.inputBg, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14, color: c.text, borderWidth: 1, borderColor: c.glassBorder },
    userRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12 },
    userName: { fontSize: 15, fontWeight: '700', color: c.text },
    userSub: { fontSize: 12, color: c.muted },
    noResults: { textAlign: 'center', color: c.muted, padding: 20, fontSize: 13 },
    createBtn: { marginHorizontal: 16, marginTop: 8, backgroundColor: c.primary, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
    createBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  });
}
