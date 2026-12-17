import { escapeHtml, safeInteger } from './rendering.js';
import { crmAuthHeaders, T } from './ui-primitives.js';
import { refreshMessageBadge } from './message-badge.js';

let messageRows = [];
let activeThreadKey = null;
let pendingConversation = null;
let messageSocket = null;
let messageLoadSequence = 0;

function messageThreadKey(listingId, contactId, providerId = null, requestId = null) {
  return 'l' + (listingId || 0) + '-p' + (providerId || 0) + '-r' + (requestId || 0) + '-u' + contactId;
}

function getThreads() {
  const myId = window.currentUser?.id;
  const threadsByKey = new Map();
  for (const message of messageRows) {
    const contactId = Number(message.sender_id) === myId ? Number(message.recipient_id) : Number(message.sender_id);
    const listingId = message.listing_id == null ? null : Number(message.listing_id);
    const providerId = message.provider_id == null ? null : Number(message.provider_id);
    const requestId = message.request_id == null ? null : Number(message.request_id);
    const key = messageThreadKey(listingId, contactId, providerId, requestId);
    let thread = threadsByKey.get(key);
    if (!thread) {
      thread = {
        key,
        contactId,
        listingId,
        providerId,
        requestId,
        contactName: Number(message.sender_id) === contactId ? message.sender_name : message.recipient_name,
        listingTitle: message.listing_title || '',
        listingType: message.listing_type || '',
        providerName: message.provider_name || '',
        messages: [],
      };
      threadsByKey.set(key, thread);
    }
    thread.messages.push(message);
  }

  if (pendingConversation) {
    const key = messageThreadKey(
      pendingConversation.listingId,
      pendingConversation.contactId,
      pendingConversation.providerId,
      pendingConversation.requestId,
    );
    if (!threadsByKey.has(key)) {
      threadsByKey.set(key, {
        key,
        contactId: pendingConversation.contactId,
        listingId: pendingConversation.listingId,
        providerId: pendingConversation.providerId,
        requestId: pendingConversation.requestId,
        contactName: pendingConversation.contactName,
        listingTitle: pendingConversation.listingTitle,
        listingType: pendingConversation.listingType,
        providerName: pendingConversation.providerName,
        messages: [],
      });
    } else {
      pendingConversation = null;
    }
  }

  return [...threadsByKey.values()].map(thread => ({
    ...thread,
    lastMessage: thread.messages[thread.messages.length - 1] || null,
    unread: thread.messages.filter(message =>
      !message.read && Number(message.recipient_id) === myId,
    ).length,
  })).sort((a, b) => {
    const aTime = a.lastMessage ? new Date(a.lastMessage.created_at).getTime() : 0;
    const bTime = b.lastMessage ? new Date(b.lastMessage.created_at).getTime() : 0;
    return bTime - aTime;
  });
}

function renderThreadList(threads) {
  const el = document.getElementById('msg-threads');
  if (!el) return;
  if (!threads.length) {
    el.innerHTML = '<div style="padding:24px;text-align:center;color:var(--stone);font-size:13px;">No conversations yet. Message a property contact, stay host, or service provider to start one.</div>';
    return;
  }
  el.innerHTML = threads.map(thread => {
    const lastText = thread.lastMessage?.body || 'Start the conversation';
    const active = thread.key === activeThreadKey;
    return '<div onclick="openThread(\'' + thread.key + '\')" style="padding:13px 16px;border-bottom:1px solid var(--bdr);cursor:pointer;display:flex;gap:10px;align-items:center;background:' + (active ? 'var(--sur2)' : 'var(--sur)') + ';">'
      + '<div class="av a1" style="width:38px;height:38px;font-size:13px;flex-shrink:0;">' + escapeHtml((thread.contactName || 'U').slice(0, 1).toUpperCase()) + '</div>'
      + '<div style="flex:1;min-width:0;">'
        + '<div style="display:flex;justify-content:space-between;margin-bottom:2px;">'
          + '<span style="font-weight:' + (thread.unread ? '700' : '600') + ';font-size:13px;color:var(--dark);">' + escapeHtml(thread.contactName || 'OMARI member') + '</span>'
          + (thread.unread ? '<span style="background:var(--dark);color:var(--cream);font-size:10px;font-weight:700;padding:1px 7px;border-radius:20px;">' + thread.unread + '</span>' : '')
        + '</div>'
        + (thread.providerId ? '<div style="font-size:10.5px;color:var(--stone);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Service provider · ' + escapeHtml(thread.providerName || thread.contactName) + '</div>' : (thread.listingTitle ? '<div style="font-size:10.5px;color:var(--stone);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escapeHtml(thread.listingTitle) + '</div>' : ''))
        + '<div style="font-size:11.5px;color:var(--stone);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escapeHtml(lastText) + '</div>'
      + '</div>'
    + '</div>';
  }).join('');
}

function renderActiveThread(thread, userInitiated = true) {
  const body = document.getElementById('msg-chat');
  const header = document.getElementById('msg-header');
  const page = document.getElementById('msg-body');
  if (!body || !header) return;
  if (!thread) {
    header.innerHTML = '<div><div style="font-weight:600;font-size:13.5px;color:var(--dark);">Your OMARI inbox</div><div style="font-size:11.5px;color:var(--stone);">Choose a conversation or message from a property, stay, or service provider profile.</div></div>';
    body.innerHTML = '<div style="padding:30px;text-align:center;color:var(--stone);">Your messages will appear here.</div>';
    if (page) page.classList.remove('conversation-active');
    return;
  }
  if (userInitiated && page) page.classList.add('conversation-active');
  const listingContext = thread.listingType === 'stay' ? 'Stay: ' : 'Property: ';
  const subheading = thread.providerId
    ? 'Service provider: ' + (thread.providerName || thread.contactName)
    : (thread.requestId ? 'Property request'
      : (thread.listingTitle ? listingContext + thread.listingTitle : 'OMARI message'));
  header.innerHTML = '<button class="btn bg msg-back-btn" style="display:none;font-size:12px;padding:6px 10px;flex-shrink:0;" onclick="closeMobileThread()">← Back</button>'
    + '<div style="width:38px;height:38px;border-radius:50%;background:var(--dark);display:flex;align-items:center;justify-content:center;color:var(--gold);font-size:14px;font-weight:700;">'
    + escapeHtml((thread.contactName || 'U').slice(0, 1).toUpperCase()) + '</div>'
    + '<div style="min-width:0;"><div style="font-weight:600;font-size:13.5px;color:var(--dark);">' + escapeHtml(thread.contactName || 'OMARI member') + '</div>'
    + '<div style="font-size:11.5px;color:var(--stone);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escapeHtml(subheading) + '</div></div>';
  body.innerHTML = thread.messages.map(message => {
    const isMe = Number(message.sender_id) === window.currentUser?.id;
    const time = message.created_at
      ? new Date(message.created_at).toLocaleString('en-KE', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      : 'Just now';
    return '<div style="display:flex;' + (isMe ? 'justify-content:flex-end' : 'justify-content:flex-start') + ';margin-bottom:10px;">'
      + '<div style="max-width:72%;background:' + (isMe ? 'var(--dark)' : 'var(--sur2)') + ';color:' + (isMe ? 'var(--cream)' : 'var(--dark)') + ';border-radius:12px;padding:10px 14px;font-size:13px;line-height:1.5;">'
        + '<div>' + escapeHtml(message.body) + '</div>'
        + '<div style="font-size:10px;color:' + (isMe ? 'rgba(255,255,255,.5)' : 'var(--stone)') + ';margin-top:4px;text-align:' + (isMe ? 'right' : 'left') + ';">' + escapeHtml(time) + '</div>'
      + '</div></div>';
  }).join('') || '<div style="padding:24px;text-align:center;color:var(--stone);">Send a message to start this conversation.</div>';
  body.scrollTop = body.scrollHeight;
}

// The inbox (#msg-body) lives on the public Messages page, and dashboards
// that have their own Messages section borrow that same element by moving it
// into their view (mountInbox below) instead of copying the markup, so there
// is only ever one inbox in the page. It counts as open whenever it's
// actually on screen, wherever it's mounted: a hidden inbox must never mark a
// conversation read.
let inboxHome = null;

function inboxVisible() {
  const el = document.getElementById('msg-body');
  return !!el && el.getClientRects().length > 0;
}

function activeMessagesPage() {
  return inboxVisible();
}

// Moves the one inbox into a dashboard's Messages view and loads it. The
// view must already be showing.
export async function mountInbox(containerId) {
  const container = document.getElementById(containerId);
  const inbox = document.getElementById('msg-body');
  if (!container || !inbox) return;
  if (!inboxHome) inboxHome = { parent: inbox.parentElement, next: inbox.nextSibling };
  if (inbox.parentElement !== container) container.appendChild(inbox);
  await renderMsgThreads();
}

// Puts the inbox back on the public Messages page.
function restoreInboxHome() {
  const inbox = document.getElementById('msg-body');
  if (!inbox || !inboxHome || inbox.parentElement === inboxHome.parent) return;
  inboxHome.parent.insertBefore(inbox, inboxHome.next);
}

async function loadMessages() {
  const sequence = ++messageLoadSequence;
  const list = document.getElementById('msg-threads');
  try {
    const response = await fetch('/api/messages', { headers: crmAuthHeaders() });
    if (!response.ok) throw new Error('Inbox request failed (' + response.status + ')');
    const rows = await response.json();
    if (sequence !== messageLoadSequence || !activeMessagesPage()) return;
    messageRows = rows;
    const threads = getThreads();
    renderThreadList(threads);
    const thread = threads.find(item => item.key === activeThreadKey) || threads[0];
    activeThreadKey = thread?.key || null;
    renderActiveThread(thread, false);
    if (thread) {
      const unread = thread.messages.filter(message =>
        !message.read && Number(message.recipient_id) === window.currentUser?.id,
      );
      await Promise.all(unread.map(async message => {
        const readResponse = await fetch('/api/messages/' + safeInteger(message.id) + '/read', {
          method: 'PATCH',
          headers: crmAuthHeaders(),
        });
        if (!readResponse.ok) throw new Error('Could not mark message as read (' + readResponse.status + ')');
        message.read = true;
      }));
      if (unread.length) { renderThreadList(getThreads()); refreshMessageBadge(); }
    }
  } catch (error) {
    console.error('Failed to load OMARI messages:', error);
    if (list && activeMessagesPage()) {
      list.innerHTML = '<div role="alert" style="padding:24px;text-align:center;color:var(--stone);">Couldn\u2019t load your messages. <button type="button" class="btn bg" style="font-size:12px;padding:5px 10px;margin-top:8px;" onclick="renderMsgThreads()">Try again</button></div>';
    }
  }
}

function onMessageReceived() {
  if (activeMessagesPage()) loadMessages();
}

function onMessageSocketConnect() {
  if (activeMessagesPage()) loadMessages();
}

function listenForMessages() {
  const socket = typeof window.getLiveSocket === 'function' ? window.getLiveSocket() : null;
  if (socket === messageSocket) return;
  if (messageSocket) {
    messageSocket.off('message:new', onMessageReceived);
    messageSocket.off('connect', onMessageSocketConnect);
  }
  messageSocket = socket;
  if (messageSocket) {
    messageSocket.on('message:new', onMessageReceived);
    messageSocket.on('connect', onMessageSocketConnect);
  }
}

export async function renderMsgThreads() {
  if (!window.currentUser) {
    T('Sign in to view your messages');
    window.SP('signin');
    return;
  }
  if (document.getElementById('messages')?.classList.contains('act')) restoreInboxHome();
  listenForMessages();
  const list = document.getElementById('msg-threads');
  if (list) list.innerHTML = '<div style="padding:24px;text-align:center;color:var(--stone);">Loading messages…</div>';
  await loadMessages();
}

export async function openThread(key, userInitiated = true) {
  activeThreadKey = key;
  const thread = getThreads().find(item => item.key === key);
  renderThreadList(getThreads());
  renderActiveThread(thread, userInitiated);
  if (!thread) return;
  const unread = thread.messages.filter(message =>
    !message.read && Number(message.recipient_id) === window.currentUser?.id,
  );
  try {
    await Promise.all(unread.map(async message => {
      const response = await fetch('/api/messages/' + safeInteger(message.id) + '/read', {
        method: 'PATCH',
        headers: crmAuthHeaders(),
      });
      if (!response.ok) throw new Error('Could not mark message as read (' + response.status + ')');
      message.read = true;
    }));
    renderThreadList(getThreads());
    if (unread.length) refreshMessageBadge();
  } catch (error) {
    console.error('Failed to mark OMARI message as read:', error);
  }
}

export function closeMobileThread() {
  const body = document.getElementById('msg-body');
  if (body) body.classList.remove('conversation-active');
}

export async function sendMsg() {
  const input = document.getElementById('msg-input');
  const text = input?.value.trim();
  if (!text || !activeThreadKey) return;
  const thread = getThreads().find(item => item.key === activeThreadKey);
  if (!thread) return;
  const sendButton = document.getElementById('msg-send-btn');
  if (sendButton) sendButton.disabled = true;
  try {
    const response = await fetch('/api/messages', {
      method: 'POST',
      headers: crmAuthHeaders(),
      body: JSON.stringify({
        recipient_id: thread.contactId,
        listing_id: thread.listingId,
        provider_id: thread.providerId,
        request_id: thread.requestId,
        body: text,
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Message could not be sent');
    input.value = '';
    await loadMessages();
  } catch (error) {
    console.error('Failed to send OMARI message:', error);
    T(error.message || 'Message could not be sent');
  } finally {
    if (sendButton) sendButton.disabled = false;
  }
}

export function startListingConversation(listingId) {
  const id = safeInteger(listingId);
  const listing = id !== null ? window.REAL_PROPERTIES_CACHE?.[id] : null;
  const contactId = safeInteger(listing?.agent_id);
  if (!window.currentUser) {
    T('Sign in to message the listing contact');
    window.SP('signin');
    return;
  }
  if (!listing || contactId === null) {
    T('The listing contact is unavailable');
    return;
  }
  if (contactId === window.currentUser.id) {
    T('This is your own listing');
    return;
  }
  pendingConversation = {
    contactId,
    contactName: listing.agent_name || 'Listing contact',
    listingId: id,
    requestId: null,
    listingTitle: listing.title || 'Property listing',
    listingType: listing.type || '',
  };
  activeThreadKey = messageThreadKey(id, contactId);
  window.SP('messages');
  window.setTimeout(() => document.getElementById('msg-input')?.focus(), 0);
}

export function openListingConversation(listingId, otherUserId, otherName, listingTitle, listingType) {
  const id = safeInteger(listingId);
  const contactId = safeInteger(otherUserId);
  if (!window.currentUser) {
    T('Sign in to view this conversation');
    window.SP('signin');
    return;
  }
  if (id === null || contactId === null || contactId === window.currentUser.id) {
    T('This conversation is unavailable');
    return;
  }
  pendingConversation = {
    contactId,
    contactName: otherName || 'Listing contact',
    listingId: id,
    listingTitle: listingTitle || 'Property listing',
    listingType: listingType || '',
  };
  activeThreadKey = messageThreadKey(id, contactId);
  window.SP('messages');
}

export function startProviderConversation(providerId, recipientId, encodedProviderName) {
  const provider = safeInteger(providerId);
  const contactId = safeInteger(recipientId);
  const providerName = decodeURIComponent(encodedProviderName || '') || 'Service provider';
  if (!window.currentUser) {
    T('Sign in to message this service provider');
    window.SP('signin');
    return;
  }
  if (provider === null || contactId === null) {
    T('The service provider is unavailable');
    return;
  }
  if (contactId === window.currentUser.id) {
    T('This is your own provider profile');
    return;
  }
  pendingConversation = {
    contactId,
    contactName: providerName,
    listingId: null,
    providerId: provider,
    requestId: null,
    listingTitle: '',
    listingType: '',
    providerName,
  };
  activeThreadKey = messageThreadKey(null, contactId, provider);
  window.SP('messages');
  window.setTimeout(() => document.getElementById('msg-input')?.focus(), 0);
}

export function startRequestConversation(requestId, requesterId, requesterName) {
  const request = safeInteger(requestId);
  const contactId = safeInteger(requesterId);
  if (!window.currentUser) {
    T('Sign in to message the requester');
    window.SP('signin');
    return;
  }
  if (request === null || contactId === null || contactId === window.currentUser.id) {
    T('The requester is unavailable');
    return;
  }
  pendingConversation = {
    contactId,
    contactName: requesterName || 'Requester',
    listingId: null,
    providerId: null,
    requestId: request,
    listingTitle: '',
    listingType: '',
    providerName: '',
  };
  activeThreadKey = messageThreadKey(null, contactId, null, request);
  window.SP('messages');
  window.setTimeout(() => document.getElementById('msg-input')?.focus(), 0);
}

// Messaging a verified agent directly, with no listing/provider/request
// anchor -- the home dashboard's agent card and an agent's public profile
// are the two places this applies. Backend's own legitimacy check (POST
// /api/messages) requires the recipient to actually be a verified agent.

// A standalone unread count for the home dashboard's Messages card. Doesn't
// reuse loadMessages()/getThreads() -- those are coupled to messageRows and
// bail out entirely unless the Messages page itself is the active page
// (activeMessagesPage()), so they can't answer "how many unread" from
// anywhere else. This does its own lightweight fetch instead.
export async function getUnreadMessageCount() {
  if (!window.currentUser) return 0;
  try {
    const response = await fetch('/api/messages', { headers: crmAuthHeaders() });
    if (!response.ok) return 0;
    const rows = await response.json();
    const myId = window.currentUser.id;
    return rows.filter(message => !message.read && Number(message.recipient_id) === myId).length;
  } catch {
    return 0;
  }
}

// `draft` optionally pre-fills the message box (the agent card's Tour button
// uses it to ask for a viewing tour); it's never sent until the user sends it.
export function startAgentConversation(agentUserId, agentName, draft = '') {
  const contactId = safeInteger(agentUserId);
  if (!window.currentUser) {
    T('Sign in to message this agent');
    window.SP('signin');
    return;
  }
  if (contactId === null || contactId === window.currentUser.id) {
    T('This agent is unavailable');
    return;
  }
  pendingConversation = {
    contactId,
    contactName: agentName || 'Agent',
    listingId: null,
    providerId: null,
    requestId: null,
    listingTitle: '',
    listingType: '',
    providerName: '',
  };
  activeThreadKey = messageThreadKey(null, contactId);
  window.SP('messages');
  window.setTimeout(() => {
    const input = document.getElementById('msg-input');
    if (!input) return;
    if (typeof draft === 'string' && draft && !input.value) input.value = draft;
    input.focus();
  }, 0);
}

export function resetMessagesSession() {
  messageLoadSequence++;
  if (messageSocket) {
    messageSocket.off('message:new', onMessageReceived);
    messageSocket.off('connect', onMessageSocketConnect);
  }
  messageSocket = null;
  messageRows = [];
  activeThreadKey = null;
  pendingConversation = null;
}
