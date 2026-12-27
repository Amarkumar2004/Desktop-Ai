'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { addMessage, createConversation, deleteConversation, getConversations, getMessages } from '@/backend/services/conversationService';
import type { Conversation, Message } from '@/backend/types/database';

export function useConversationSessions(userId?: string) {
  const [sessions, setSessions] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const owner = useRef(userId);
  owner.current = userId;
  const active = useRef<string | null>(null);
  const version = useRef(0);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const readVersion = useRef(0);

  const refresh = useCallback(async () => {
    const expected = userId;
    const request = ++readVersion.current;
    if (!expected) return;
    try {
      const rows = await getConversations(expected);
      if (owner.current === expected && request === readVersion.current) setSessions(rows);
    } catch (problem) {
      if (owner.current === expected) setError(problem instanceof Error ? problem.message : 'Sessions could not load.');
    }
  }, [userId]);

  useEffect(() => {
    version.current++;
    active.current = null;
    setActiveId(null);
    setMessages([]);
    setSessions([]);
    setError('');
    void refresh();
  }, [refresh]);

  const append = useCallback((role: 'user' | 'assistant', content: string, expectedVersion?: number) => {
    const expected = owner.current;
    const generation = expectedVersion ?? version.current;
    if (generation !== version.current) return;
    if (!expected || !content.trim()) return;
    writes.current = writes.current.then(async () => {
      if (owner.current !== expected || version.current !== generation) return;
      if (!active.current) {
        const session = await createConversation({ userId: expected, title: content.trim().slice(0, 80) });
        if (owner.current !== expected || version.current !== generation) return;
        active.current = session.id;
        setActiveId(session.id);
      }
      const message = await addMessage({ conversationId: active.current, userId: expected, role, content });
      if (owner.current === expected && version.current === generation) {
        setMessages((rows) => [...rows, message]);
        await refresh();
      }
    }).catch((problem) => {
      if (owner.current === expected) setError(problem instanceof Error ? problem.message : 'Session could not be saved.');
    });
  }, [refresh]);

  const newSession = useCallback(async () => {
    version.current++;
    await writes.current;
    active.current = null;
    setActiveId(null);
    setMessages([]);
    setError('');
    window.dispatchEvent(new CustomEvent('susi-conversation-changed', { detail: { history: [] } }));
  }, []);

  const open = useCallback(async (id: string) => {
    const expected = owner.current;
    const generation = ++version.current;
    setBusy(true);
    try {
      await writes.current;
      const rows = await getMessages(id);
      if (owner.current !== expected || version.current !== generation) return;
      active.current = id;
      setActiveId(id);
      setMessages(rows);
      window.dispatchEvent(new CustomEvent('susi-conversation-changed', { detail: { history: rows } }));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Session could not open.');
    } finally { setBusy(false); }
  }, []);

  const remove = useCallback(async (id: string) => {
    const expected = owner.current;
    const removingActive = active.current === id;
    if (removingActive) version.current++;
    setBusy(true);
    setError('');
    try {
      await writes.current;
      await deleteConversation(id);
      if (owner.current !== expected) return;
      if (active.current === id) {
        active.current = null;
        setActiveId(null);
        setMessages([]);
        window.dispatchEvent(new CustomEvent('susi-conversation-changed', { detail: { history: [] } }));
      }
      setSessions((rows) => rows.filter((row) => row.id !== id));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Session deletion failed.');
    } finally { setBusy(false); }
  }, []);

  const captureVersion = () => version.current;
  return { captureVersion, sessions, messages, activeId, error, busy, append, refresh, newSession, open, remove };
}
