'use client';

import { ChatAvatar, ChatMessage, ChatSendButton, chatAvatarUrl, useChatAvatarRevision } from '@/components/jaad-chat-presentation';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createClient } from '@/lib/supabase/client';

type Member = { user_id: string; display_name: string };
type Thread = { id: string; conversation_type: 'general' | 'group' | 'direct'; name: string; peer_id: string | null };
type Message = { id: string; sender_id: string | null; sender_name: string; body: string; created_at: string };
type Opened = { general_id: string; user_id: string; is_admin: boolean };
type Db = ReturnType<typeof createClient>;
const button = 'rounded-md border border-neutral-200 px-3 py-2 text-xs font-medium hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900';
const field = 'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm outline-none focus:border-red-400 dark:border-neutral-700 dark:bg-neutral-900';
const time = (s: string) => new Date(s).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
const unique = <T extends { id: string }>(list: T[]) => [...new Map(list.map(x => [x.id, x])).values()];
const memberLabel = (m: Member) => m.display_name + ' · ' + m.user_id.slice(0, 8);
const failure = 'The request could not be completed. Refresh Teams Chat or sign in again if your access has changed.';

export default function JaadTeamsChat({ companyId, portal = 'internal' }: { companyId: string; portal?: 'customer' | 'internal' }) {
  const avatarRevision = useChatAvatarRevision();
  const memberAvatar = (id?: string | null) => id ? chatAvatarUrl(portal, { kind: 'team', company: companyId, member: id }, avatarRevision) : null;
  // The parent keys this component to the selected company. All RPCs recheck
  // the signed-in user, company and conversation independently.
  const supabase = useMemo(() => createClient(), []);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [active, setActive] = useState<Thread | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [search, setSearch] = useState('');
  const [moreMembers, setMoreMembers] = useState(false);
  const [moreThreads, setMoreThreads] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [floating, setFloating] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [groupMode, setGroupMode] = useState<'create' | 'manage' | null>(null);
  const [groupName, setGroupName] = useState('');
  const [selected, setSelected] = useState<Member[]>([]);
  const [groupMembers, setGroupMembers] = useState<Member[]>([]);
  const actionLock = useRef(false);
  useEffect(() => { setMounted(true); }, []);

  const loadThreads = useCallback(async (offset = 0) => {
    const { data, error: err } = await supabase.rpc('jaad_team_chat_threads', { p_company_id: companyId, p_offset: offset });
    if (err) throw err;
    const rows = (data ?? []) as Thread[];
    setThreads(old => offset ? unique([...old, ...rows]) : rows);
    setMoreThreads(rows.length === 100);
    return rows;
  }, [supabase, companyId]);

  useEffect(() => {
    let alive = true;
    setReady(false);
    async function init() {
      try {
        const { data, error: err } = await supabase.rpc('jaad_team_chat_open', { p_company_id: companyId });
        if (err || !data?.general_id || !data?.user_id) throw err ?? new Error('access');
        if (!alive) return;
        const ctx = data as Opened;
        setOpened(ctx);
        setActive({ id: ctx.general_id, conversation_type: 'general', name: 'General', peer_id: null });
        await loadThreads();
        if (alive) setReady(true);
      } catch {
        if (alive) { setOpened(null); setActive(null); setThreads([]); setError('Teams Chat is unavailable for this account or subscription.'); setReady(true); }
      }
    }
    void init();
    return () => { alive = false; };
  }, [supabase, companyId, loadThreads]);

  const directory = useCallback(async (query: string, offset = 0) => {
    const { data, error: err } = await supabase.rpc('jaad_team_chat_directory', { p_company_id: companyId, p_search: query, p_offset: offset });
    if (err) throw err;
    return (data ?? []) as Member[];
  }, [supabase, companyId]);
  useEffect(() => {
    if (!opened) return;
    let alive = true;
    setMembers([]);
    setMoreMembers(false);
    const timer = window.setTimeout(() => {
      void directory(search).then(rows => {
        if (!alive) return;
        setMembers(rows); setMoreMembers(rows.length === 100);
      }).catch(() => { if (alive) setError(failure); });
    }, 250);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [directory, search, opened]);

  // Refresh the thread list on demand and periodically only in a visible chat.
  // A removed user cannot read any new content: RPC authorization is fresh.
  useEffect(() => {
    if (!opened) return;
    let stopped = false;
    let running = false;
    const refresh = async () => {
      if (stopped || running || document.hidden) return;
      running = true;
      try {
        await loadThreads();
        if (portal==='internal' && members.length<=100) {
          const rows=await directory(search);
          if (!stopped) { setMembers(rows);setMoreMembers(rows.length===100); }
        }
      }
      catch { if (!stopped) { setThreads([]); setActive(null); setError(failure); } }
      finally { running = false; }
    };
    const timer = window.setInterval(() => void refresh(), 45000);
    document.addEventListener('visibilitychange', refresh);
    return () => { stopped = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [opened, loadThreads, portal, directory, search, members.length]);

  async function perform(work: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true; setBusy(true); setError('');
    try { await work(); } catch { setError(failure); }
    finally { actionLock.current = false; setBusy(false); }
  }
  function selectThread(thread: Thread) { setActive(thread); setGroupMode(null); setError(''); }
  function startDirect(person: Member) {
    void perform(async () => {
      const { data, error: err } = await supabase.rpc('jaad_team_chat_get_or_create_direct', {
        p_company_id: companyId, p_other_user_id: person.user_id,
      });
      if (err || typeof data !== 'string') throw err ?? new Error('direct');
      selectThread({ id: data, conversation_type: 'direct', name: person.display_name, peer_id: person.user_id });
      await loadThreads();
    });
  }
  function createGroup() {
    void perform(async () => {
      const name = groupName.trim();
      if (!name || name.length > 80) { setError('Enter a group name between 1 and 80 characters.'); return; }
      const { data, error: err } = await supabase.rpc('jaad_team_chat_create_group', {
        p_company_id: companyId, p_name: name, p_member_ids: selected.map(m => m.user_id),
      });
      if (err || typeof data !== 'string') throw err ?? new Error('group');
      selectThread({ id: data, conversation_type: 'group', name, peer_id: null });
      setGroupName(''); setSelected([]);
      await loadThreads();
    });
  }
  const readGroup = async (id: string) => {
    const { data, error: err } = await supabase.rpc('jaad_team_chat_group_members', { p_company_id: companyId, p_conversation_id: id });
    if (err) throw err;
    setGroupMembers((data ?? []) as Member[]);
  };
  function changeGroup(person: Member, add: boolean) {
    const id = active?.id;
    if (!id) return;
    void perform(async () => {
      const { error: err } = await supabase.rpc('jaad_team_chat_change_group_member', {
        p_company_id: companyId, p_conversation_id: id, p_user_id: person.user_id, p_add: add,
      });
      if (err) throw err;
      await readGroup(id);
    });
  }

  if (!ready) return <div className="rounded-xl border p-5 text-sm text-neutral-500">Opening Teams Chat…</div>;
  if (!opened) return <div className="rounded-xl border p-5 text-sm"><p role="alert">{error}</p><button className={button + ' mt-3'} onClick={() => window.location.reload()}>Retry</button></div>;

  const general: Thread = { id: opened.general_id, conversation_type: 'general', name: 'General', peer_id: null };
  const visibleThreads = threads.filter(t => t.conversation_type !== 'general' && t.name.toLowerCase().includes(search.toLowerCase()));
  const threadButton = (thread: Thread) => (
    <button type="button" key={thread.id} disabled={busy} onClick={() => selectThread(thread)}
      className={`mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left ${active?.id === thread.id ? 'bg-red-50 ring-1 ring-red-100 dark:bg-red-950/30 dark:ring-red-900' : 'hover:bg-neutral-50 dark:hover:bg-neutral-900'}`}>
      {thread.conversation_type === 'direct' ? <ChatAvatar name={thread.name} avatarUrl={memberAvatar(thread.peer_id)}/> : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-red-100 text-xs font-semibold text-red-600">#</span>}
      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{thread.name}</span><span className="block truncate text-xs text-neutral-500">{thread.conversation_type === 'general' ? 'Message the whole team' : thread.conversation_type === 'group' ? 'Group conversation' : 'Direct message'}</span></span>
    </button>
  );
  const panel = (
    <section className={`flex min-h-[440px] min-w-0 overflow-hidden rounded-xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950 ${floating ? 'fixed left-1/2 top-1/2 z-[100] h-[min(760px,calc(100dvh-32px))] w-[min(1400px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 shadow-2xl' : 'h-full w-full flex-1'}`}>
      <aside className="flex w-[280px] max-w-[42%] shrink-0 flex-col border-r border-neutral-200 dark:border-neutral-800">
        <div className="border-b border-neutral-200 p-3 dark:border-neutral-800">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wide text-neutral-500">Channels</span>
            {opened.is_admin && <button disabled={busy} className={button} onClick={() => {setGroupMode('create'); setGroupName(''); setSelected([]);}}>+ Group</button>}
          </div>{threadButton(general)}
        </div>
        <div className="border-b border-neutral-200 p-3 dark:border-neutral-800">
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search team or groups…" aria-label="Search team or groups" className={field} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <p className="px-3 py-2 text-[11px] font-bold uppercase text-neutral-500">Conversations</p>
          {visibleThreads.map(threadButton)}
          {moreThreads && <button disabled={busy} className={button} onClick={() => void perform(async () => {await loadThreads(threads.length);})}>More conversations</button>}
          <p className="px-3 py-2 text-[11px] font-bold uppercase text-neutral-500">Direct messages</p>
          {members.map(m => <button type="button" disabled={busy} key={m.user_id} onClick={() => startDirect(m)} className="mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-neutral-50 disabled:opacity-50 dark:hover:bg-neutral-900"><ChatAvatar name={m.display_name} avatarUrl={memberAvatar(m.user_id)}/><span className="min-w-0"><span className="block truncate text-sm font-semibold">{m.display_name}</span><span className="block truncate text-xs text-neutral-500">{m.user_id.slice(0, 8)}</span></span></button>)}
          {!members.length && <p className="px-3 py-4 text-xs text-neutral-500">No active teammates match. Invited staff appear after accepting their account.</p>}
          {moreMembers && <button disabled={busy} className={button} onClick={() => void perform(async () => {
            const q = search; const rows = await directory(q, members.length);
            // A subsequent search owns the directory effect; do not merge if changed.
            if ((document.querySelector('input[aria-label="Search team or groups"]') as HTMLInputElement | null)?.value !== q) return;
            setMembers(old => [...new Map([...old, ...rows].map(m => [m.user_id, m])).values()]);
            setMoreMembers(rows.length === 100);
          })}>More staff</button>}
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
          <div className="flex min-w-0 items-center gap-2">{active?.conversation_type === 'direct' && <ChatAvatar name={active.name} size="header" avatarUrl={memberAvatar(active.peer_id)}/>}<div className="min-w-0"><h2 className="truncate text-sm font-bold">{active?.name ?? 'Teams Chat'}</h2><p className="text-xs text-neutral-500">{active?.conversation_type === 'general' ? 'Message the whole team' : active?.conversation_type === 'group' ? 'Group conversation' : 'Direct message'}</p></div></div>
          <div className="flex flex-wrap gap-2">
            {opened.is_admin && active?.conversation_type === 'group' && <button disabled={busy} className={button} onClick={() => void perform(async () => {await readGroup(active.id); setGroupMode('manage');})}>Manage members</button>}
            <button className={button} disabled={busy} onClick={() => void perform(async () => {await loadThreads(); const rows = await directory(search); setMembers(rows); setMoreMembers(rows.length === 100);})}>Refresh list</button>
            <button className={button} onClick={() => setFloating(v => !v)}>{floating ? 'Restore' : 'Minimize'}</button>
          </div>
        </header>
        {error && <p role="alert" className="px-4 py-2 text-sm text-red-600">{error}</p>}
        {groupMode && opened.is_admin ? <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">{groupMode === 'create' ? 'Create group' : 'Manage group members'}</h3><button className={button} disabled={busy} onClick={() => setGroupMode(null)}>Cancel</button></div>
          {groupMode === 'create' && <><label className="mt-4 block text-xs font-medium">Group name<input maxLength={80} className={field + ' mt-1'} value={groupName} onChange={e => setGroupName(e.target.value)} /></label><p className="my-3 text-xs text-neutral-500">Select members from your company. Use the staff search on the left to find more.</p>
            <div className="mb-2 flex flex-wrap gap-1">{selected.map(m => <button disabled={busy} key={m.user_id} className={button} onClick={() => setSelected(old => old.filter(x => x.user_id !== m.user_id))}>{m.display_name} ×</button>)}</div>
            {members.map(m => <label key={m.user_id} className="flex items-center gap-2 border-b border-neutral-100 py-2 text-sm dark:border-neutral-800"><input type="checkbox" checked={selected.some(x => x.user_id === m.user_id)} disabled={busy} onChange={e => setSelected(old => e.target.checked ? [...old, m] : old.filter(x => x.user_id !== m.user_id))}/>{memberLabel(m)}</label>)}
            <button className="mt-4 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy || !groupName.trim()} onClick={createGroup}>Create group</button></>}
          {groupMode === 'manage' && <><p className="my-3 text-xs text-neutral-500">Current members</p>{groupMembers.map(m => <div key={m.user_id} className="flex items-center justify-between gap-2 border-b py-2 text-sm dark:border-neutral-800"><span>{memberLabel(m)}</span>{m.user_id !== opened.user_id && <button className={button} disabled={busy} onClick={() => changeGroup(m, false)}>Remove</button>}</div>)}<p className="my-3 text-xs text-neutral-500">Add from the staff list</p>{members.filter(m => !groupMembers.some(x => x.user_id===m.user_id)).map(m => <div key={m.user_id} className="flex items-center justify-between gap-2 border-b py-2 text-sm dark:border-neutral-800"><span>{memberLabel(m)}</span><button className={button} disabled={busy} onClick={() => changeGroup(m, true)}>Add</button></div>)}</>}
        </div> : active ? <ChatHistory key={active.id} db={supabase} companyId={companyId} thread={active} userId={opened.user_id} members={members} portal={portal} avatarRevision={avatarRevision} /> : <p className="p-4 text-sm text-neutral-500">Choose a conversation.</p>}
      </div>
    </section>
  );
  return floating && mounted ? createPortal(panel, document.body) : panel;
}

function ChatHistory({ db, companyId, thread, userId, members, portal, avatarRevision }: { db: Db; companyId: string; thread: Thread; userId: string; members: Member[]; portal: 'customer' | 'internal'; avatarRevision: string }) {
  const [latest, setLatest] = useState<Message[]>([]);
  const [older, setOlder] = useState<Message[]>([]);
  const [legacy, setLegacy] = useState<Message[]>([]);
  const [legacyOffset, setLegacyOffset] = useState(0);
  const [legacyMore, setLegacyMore] = useState(true);
  const [showLegacy, setShowLegacy] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [denied, setDenied] = useState(false);
  const [mention, setMention] = useState<string | null>(null);
  const [peerRead, setPeerRead] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const busy = useRef(false);
  const alive = useRef(true);
  const pending = useRef<{ id: string; body: string } | null>(null);
  const refreshLock = useRef(false);
  const messages = useMemo(() => unique([...older, ...latest]).sort((a,b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)), [older, latest]);
  const args = useMemo(() => ({ p_company_id: companyId, p_conversation_id: thread.id }), [companyId, thread.id]);

  const refresh = useCallback(async () => {
    if (!alive.current || refreshLock.current || document.hidden) return;
    refreshLock.current = true;
    try {
      const { data, error: err } = await db.rpc('jaad_team_chat_history', args);
      if (err) throw err;
      if (!alive.current) return;
      const rows = ((data ?? []) as Message[]).reverse();
      // Preserve previously fetched pages and messages as the latest window advances.
      setLatest(rows);
      setOlder(old => old.filter(m => !rows.some(n => n.id===m.id)));
      setHasOlder(rows.length===50);
      setDenied(false); setLoading(false);
      if (document.hasFocus()) {
        await db.rpc('jaad_team_chat_mark_read', args);
      }
      if (thread.peer_id) {
        const { data: peer } = await db.from('team_conversation_members').select('last_read_at').eq('company_id',companyId).eq('conversation_id',thread.id).eq('user_id',thread.peer_id).maybeSingle();
        if (alive.current) setPeerRead(peer?.last_read_at ?? null);
      }
    } catch {
      if (alive.current) { setLatest([]); setOlder([]); setLegacy([]); setDenied(true); setLoading(false); setError('Unable to read this conversation. Refresh or sign in again.'); }
    } finally { refreshLock.current=false; }
  }, [db, args, companyId, thread.id, thread.peer_id]);

  useEffect(() => {
    alive.current = true;
    void refresh();
    let debounce: number | undefined;
    const channel = db.channel('jaad-teams-'+companyId+'-'+thread.id)
      .on('postgres_changes', { event: 'INSERT', schema:'public', table:'team_chat_messages_v2', filter:'conversation_id=eq.'+thread.id }, () => {
        window.clearTimeout(debounce); debounce=window.setTimeout(() => void refresh(),350);
      }).subscribe();
    const timer = window.setInterval(() => void refresh(), 20000);
    const focus = () => { if (!document.hidden) void refresh(); };
    window.addEventListener('focus',focus); document.addEventListener('visibilitychange',focus);
    return () => { alive.current=false; window.clearInterval(timer); window.clearTimeout(debounce); window.removeEventListener('focus',focus); document.removeEventListener('visibilitychange',focus); void db.removeChannel(channel); };
  }, [db, companyId, thread.id, refresh]);
  useEffect(() => { const el=scroll.current; if (el && el.scrollHeight-el.scrollTop-el.clientHeight<220) bottom.current?.scrollIntoView({block:'end'}); }, [latest.length]);
  useEffect(() => { if(!loading) bottom.current?.scrollIntoView({block:'end'}); },[loading]);

  async function loadOlder() {
    const first = messages[0];
    if (!first || busy.current || denied) return;
    busy.current=true; setSending(true);
    try {
      const { data,error:err }=await db.rpc('jaad_team_chat_history',{...args,p_before_time:first.created_at,p_before_id:first.id});
      if(err) throw err;
      if(!alive.current) return;
      const rows=(data??[]) as Message[];
      setOlder(old=>unique([...old,...rows])); setHasOlder(rows.length===50);
    } catch { if(alive.current) setError(failure); }
    finally { busy.current=false; if(alive.current) setSending(false); }
  }
  async function readLegacy() {
    if (busy.current || denied) return;
    busy.current=true; setSending(true);
    try {
      const {data,error:err}=await db.rpc('jaad_team_chat_legacy_general',{p_company_id:companyId,p_offset:legacyOffset});
      if(err) throw err;
      if(!alive.current) return;
      const rows=(data??[]) as Omit<Message,'sender_id'>[];
      setLegacy(old=>unique([...old,...rows.map(m=>({...m,sender_id:null}))]));
      setLegacyOffset(n=>n+rows.length); setLegacyMore(rows.length===50); setShowLegacy(true);
    } catch { if(alive.current) setError(failure); }
    finally { busy.current=false; if(alive.current) setSending(false); }
  }
  async function send() {
    const body=draft.trim();
    if(!body || body.length>10000 || busy.current || denied) return;
    busy.current=true; setSending(true); setError('');
    if(pending.current?.body!==body) pending.current={id:crypto.randomUUID(),body};
    try {
      const {error:err}=await db.rpc('jaad_team_chat_send',{...args,p_message_id:pending.current.id,p_body:body});
      if(err) throw err;
      if(!alive.current) return;
      pending.current=null; setDraft(''); setMention(null);
      await refresh();
      bottom.current?.scrollIntoView({block:'end'});
    } catch { if(alive.current) setError('Message was not confirmed. Retry to send without creating a duplicate.'); }
    finally { busy.current=false; if(alive.current) setSending(false); }
  }
  function exportChat() {
    const contents=[`JAAD CRM — ${thread.name}`, 'Loaded messages only', ...messages.map(m=>`[${time(m.created_at)}] ${m.sender_name}: ${m.body}`)].join('\r\n');
    const url=URL.createObjectURL(new Blob([contents],{type:'text/plain;charset=utf-8'}));
    const a=document.createElement('a'); a.href=url; a.download='jaad-team-chat.txt'; a.click(); URL.revokeObjectURL(url);
  }

  return <>
    <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-neutral-100 dark:border-neutral-800">
      <button className={button} disabled={sending} onClick={() => void refresh()}>Refresh</button>
      <button className={button} disabled={denied || !messages.length} onClick={exportChat}>Download chat</button>
      {thread.conversation_type === 'general' && <button className={button} disabled={sending || denied} onClick={() => showLegacy ? setShowLegacy(false) : legacyOffset || !legacyMore ? setShowLegacy(true) : void readLegacy()}>{showLegacy?'Hide older archive':'Legacy archive'}</button>}
    </div>
    {error && <p role="alert" className="px-4 py-2 text-sm text-red-600">{error}</p>}
    <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto bg-neutral-50/70 p-4 dark:bg-neutral-950">
      {!denied && showLegacy && <div className="mb-4 rounded-lg border p-3 dark:border-neutral-800"><p className="mb-2 text-xs font-semibold">Read-only legacy General messages</p>{legacy.length===0 && <p className="text-xs text-neutral-500">No confirmed company archive messages.</p>}{[...legacy].reverse().map(m=><div key={m.id} className="mb-2 text-xs"><strong>{m.sender_name}</strong> <span className="text-neutral-500">{time(m.created_at)}</span><p className="whitespace-pre-wrap break-words">{m.body}</p></div>)}{legacyMore&&<button className={button} onClick={()=>void readLegacy()} disabled={sending}>More archive</button>}</div>}
      {!denied && hasOlder && <button className={button+' mx-auto mb-4 block'} disabled={sending} onClick={()=>void loadOlder()}>Load older messages</button>}
      {loading && <p className="text-center text-sm text-neutral-500">Loading messages…</p>}
      {!loading&&!denied&&messages.length===0&&<p className="mt-8 text-center text-sm text-neutral-500">No messages yet. Start the conversation.</p>}
      {!denied && <div className="space-y-4">{messages.map(m=>{
        const mine=m.sender_id===userId;
        return <ChatMessage key={m.id} mine={mine} name={m.sender_name || 'Company member'} avatarUrl={m.sender_id ? chatAvatarUrl(portal, { kind: 'team', company: companyId, member: m.sender_id }, avatarRevision) : null}>
          <div className="whitespace-pre-wrap break-words">{m.body}</div>
          {portal === 'internal' && /^You have been assigned ticket TCK-[A-F0-9]{16}\.\nhttps:\/\/www\.jaadlogistics\.com\/support\?view=tickets&ticket=[a-f0-9-]{36}$/i.test(m.body) && <a className="underline" href={m.body.split('\n')[1]}>Open ticket</a>}
          <div className="mt-1 text-[10px] opacity-70">{time(m.created_at)} {mine&&(peerRead&&Date.parse(peerRead)>=Date.parse(m.created_at)?'✓✓':'✓')}</div>
        </ChatMessage>;
      })}</div>}
      <div ref={bottom}/>
    </div>
    <div className="relative shrink-0 border-t border-neutral-200 p-3 dark:border-neutral-800">
      {mention!==null && <div className="absolute bottom-full left-3 z-10 max-h-40 w-60 overflow-auto rounded-lg border bg-white p-2 shadow dark:border-neutral-700 dark:bg-neutral-900">{members.filter(m=>m.display_name.toLowerCase().includes(mention.toLowerCase())).slice(0,6).map(m=><button key={m.user_id} className="block w-full rounded px-2 py-1 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={()=>{setDraft(d=>d.slice(0,d.lastIndexOf('@'))+'@'+m.display_name+' ');setMention(null);input.current?.focus();}}>{m.display_name}</button>)}</div>}
      <form className="flex items-end gap-2" onSubmit={e=>{e.preventDefault();void send();}}>
        <textarea ref={input} value={draft} disabled={sending||denied||loading} maxLength={10000} rows={2} className={field+' resize-none'} placeholder="Type a message…" aria-label="Message" onChange={e=>{const value=e.target.value;setDraft(value);const match=value.match(/(?:^|\s)@([^\s]*)$/);setMention(match?match[1]:null);}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send();}}}/>
        <ChatSendButton disabled={sending||denied||loading||!draft.trim()} pending={sending}/>
      </form>
      <p className="mt-1 text-[10px] text-neutral-500">Text chat · private file attachments remain disabled.</p>
    </div>
  </>;
}
