import { useCallback, useSyncExternalStore } from "react";
import { layoutStorage } from "../../../utils/layoutStorage";

export type ChatDetailsMode = "docked" | "popover";

export const CHAT_DETAILS_STORAGE_KEY = "inertia:layout:chat-details-closed:v1";
const MAX_REMEMBERED_CHATS = 500;

const listeners = new Set<() => void>();
const popoverOpen = new Map<string, true>();
let dockedClosed: string[] | null = null;
let version = 0;

function readDockedClosed(): string[] {
  if (dockedClosed) return dockedClosed;
  try {
    const parsed: unknown = JSON.parse(layoutStorage.getItem(CHAT_DETAILS_STORAGE_KEY) ?? "[]");
    dockedClosed = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string").slice(-MAX_REMEMBERED_CHATS) : [];
  } catch {
    dockedClosed = [];
  }
  return dockedClosed;
}

function notify(): void {
  version += 1;
  for (const listener of listeners) listener();
}

export function chatDetailsOpen(conversationId: string, mode: ChatDetailsMode): boolean {
  return mode === "popover" ? popoverOpen.has(conversationId) : !readDockedClosed().includes(conversationId);
}

export function setChatDetailsOpen(conversationId: string, mode: ChatDetailsMode, open: boolean): void {
  if (chatDetailsOpen(conversationId, mode) === open) return;
  if (mode === "popover") {
    popoverOpen.delete(conversationId);
    if (open) popoverOpen.set(conversationId, true);
    if (popoverOpen.size > MAX_REMEMBERED_CHATS) popoverOpen.delete(popoverOpen.keys().next().value!);
  } else {
    const closed = readDockedClosed().filter((id) => id !== conversationId);
    if (!open) closed.push(conversationId);
    dockedClosed = closed.slice(-MAX_REMEMBERED_CHATS);
    if (dockedClosed.length === 0) layoutStorage.removeItem(CHAT_DETAILS_STORAGE_KEY);
    else layoutStorage.setItem(CHAT_DETAILS_STORAGE_KEY, JSON.stringify(dockedClosed));
  }
  notify();
}

export function resetChatDetailsStateForTests(): void {
  popoverOpen.clear();
  dockedClosed = null;
  notify();
}

function onStorage(event: StorageEvent): void {
  if (event.key !== null && event.key !== CHAT_DETAILS_STORAGE_KEY) return;
  dockedClosed = null;
  notify();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

export function useChatDetailsOpen(conversationId: string, mode: ChatDetailsMode): [boolean, (open: boolean) => void] {
  useSyncExternalStore(subscribe, () => version);
  const setOpen = useCallback((open: boolean) => setChatDetailsOpen(conversationId, mode, open), [conversationId, mode]);
  return [chatDetailsOpen(conversationId, mode), setOpen];
}
