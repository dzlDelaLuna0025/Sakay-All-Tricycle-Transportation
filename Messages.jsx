import React, { useCallback, useEffect, useRef, useState } from 'react';
import Vehicles, { DriverStatus } from './Vehicles';

const LIST_REFRESH_MS = 10000;
const THREAD_REFRESH_MS = 5000;
const MAX_LENGTH = 1000;

function mergeMessages(current, incoming) {
  const known = new Set(current.map((m) => m.messageId));
  return [...current, ...incoming.filter((m) => !known.has(m.messageId))];
}

function Avatar({ contact }) {
  if (contact.picture) return <img className="message-avatar" src={contact.picture} alt="" />;
  return <span className="message-avatar">{contact.name?.charAt(0).toUpperCase() || '?'}</span>;
}

function preview(lastMessage) {
  if (!lastMessage) return 'No messages yet';
  const who = lastMessage.mine ? 'You: ' : '';
  if (lastMessage.body) return `${who}${lastMessage.body}`;
  return `${who}Sent a picture`;
}

function ContactLine({ contact }) {
  if (contact.role === 'driver') {
    return (
      <>
        {contact.serviceName && <Vehicles name={contact.serviceName} color={contact.serviceColor} small />}
        {contact.plateNumber && <small>Plate {contact.plateNumber}</small>}
      </>
    );
  }
  return <small>Passenger</small>;
}

function Messages({ apiRequest, user, contactId, onUnreadChange }) {
  const [conversations, setConversations] = useState(null);
  const [activeId, setActiveId] = useState(contactId || null);
  const [thread, setThread] = useState(null);
  const [draft, setDraft] = useState('');
  const [image, setImage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState('');
  const fileRef = useRef(null);
  const endRef = useRef(null);
  const lastIdRef = useRef(0);

  useEffect(() => {
    if (contactId) setActiveId(contactId);
  }, [contactId]);

  const loadConversations = useCallback(async () => {
    try {
      const list = await apiRequest('/conversations');
      setConversations(list);
      if (onUnreadChange) onUnreadChange(list.reduce((sum, c) => sum + c.unread, 0));
    } catch (requestError) {
      setError(requestError.message);
      setConversations((current) => current || []);
    }
  }, [apiRequest, onUnreadChange]);

  useEffect(() => {
    loadConversations();
    const timer = setInterval(loadConversations, LIST_REFRESH_MS);
    return () => clearInterval(timer);
  }, [loadConversations]);

  useEffect(() => {
    setThread(null);
    setDraft('');
    setImage('');
    lastIdRef.current = 0;
    if (!activeId) return undefined;
    let ignore = false;

    const load = async () => {
      try {
        const data = await apiRequest(`/conversations/${activeId}/messages?after=${lastIdRef.current}`);
        if (ignore) return;
        const newest = data.messages[data.messages.length - 1];
        if (newest) lastIdRef.current = Math.max(lastIdRef.current, newest.messageId);
        setThread((current) => ({
          contact: data.contact,
          messages: current ? mergeMessages(current.messages, data.messages) : data.messages,
        }));
        if (data.messages.some((m) => !m.mine)) loadConversations();
      } catch (requestError) {
        if (!ignore) {
          setError(requestError.message);
          if (requestError.status === 404) setActiveId(null);
        }
      }
    };

    load();
    const timer = setInterval(load, THREAD_REFRESH_MS);
    return () => {
      ignore = true;
      clearInterval(timer);
    };
  }, [activeId, apiRequest, loadConversations]);

  const messageCount = thread?.messages.length || 0;
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messageCount, activeId]);

  const chooseImage = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    try {
      const { image: picture } = await apiRequest('/images/message', { method: 'POST', body: file });
      setImage(picture);
    } catch (imageError) {
      setImage('');
      setError(imageError.message);
    }
  };

  const send = async (event) => {
    event.preventDefault();
    const body = draft.trim();
    if ((!body && !image) || sending) return;
    setSending(true);
    setError('');
    try {
      const saved = await apiRequest(`/conversations/${activeId}/messages`, { method: 'POST', body: { body, image } });
      setThread((current) => ({ ...current, messages: mergeMessages(current.messages, [saved]) }));
      setDraft('');
      setImage('');
      loadConversations();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) send(event);
  };

  if (!conversations) {
    return (
      <div className="loading-state" role="status">
        <span className="spinner-border" aria-hidden="true" />
        <span>Loading your messages…</span>
      </div>
    );
  }

  const contact = thread?.contact || conversations.find((c) => c.userId === activeId);

  return (
    <section className={`content-card messages-card ${activeId ? 'has-active' : ''}`}>
      <div className="messages-layout">
        <aside className="conversation-list" aria-label="Conversations">
          <div className="conversation-list-head">
            <span className="eyebrow">CONVERSATIONS</span>
            <span className="record-count">{conversations.length}</span>
          </div>
          {conversations.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon">
                <i className="bi bi-chat-dots" />
              </span>
              <h3>No conversations yet</h3>
              <p>
                {user.role === 'driver'
                  ? 'You can message a passenger once you are their driver.'
                  : 'You can message a driver once they are assigned to your ride.'}
              </p>
            </div>
          ) : (
            conversations.map((c) => (
              <button
                key={c.userId}
                type="button"
                className={`conversation-item ${c.userId === activeId ? 'active' : ''}`}
                onClick={() => {
                  setError('');
                  setActiveId(c.userId);
                }}
              >
                <Avatar contact={c} />
                <span className="conversation-copy">
                  <strong>{c.name}</strong>
                  <span className="conversation-meta">
                    <ContactLine contact={c} />
                  </span>
                  <small className="conversation-preview">{preview(c.lastMessage)}</small>
                </span>
                <span className="conversation-side">
                  {c.lastMessage && <small>{c.lastMessage.createdAtText}</small>}
                  {c.unread > 0 && <span className="nav-count">{c.unread}</span>}
                </span>
              </button>
            ))
          )}
        </aside>

        <div className="message-thread">
          {!activeId || !contact ? (
            <div className="empty-state">
              <span className="empty-icon">
                <i className="bi bi-chat-square-text" />
              </span>
              <h3>Choose a conversation</h3>
              <p>Messages and pictures you send are saved, so they are still here after you refresh.</p>
            </div>
          ) : (
            <>
              <header className="thread-head">
                <button className="thread-back" type="button" onClick={() => setActiveId(null)} aria-label="Back to conversations">
                  <i className="bi bi-arrow-left" />
                </button>
                <Avatar contact={contact} />
                <div>
                  <strong>{contact.name}</strong>
                  <span className="conversation-meta">
                    <ContactLine contact={contact} />
                    {contact.role === 'driver' && <DriverStatus status={contact.driverStatus} />}
                  </span>
                  {contact.ride && (
                    <small>
                      Ride #{contact.ride.rideIdText} · {contact.ride.pickup} → {contact.ride.destination} ·{' '}
                      {contact.ride.statusLabel}
                    </small>
                  )}
                </div>
              </header>

              <div className="thread-messages" aria-live="polite">
                {!thread ? (
                  <div className="loading-state" role="status">
                    <span className="spinner-border" aria-hidden="true" />
                    <span>Loading conversation…</span>
                  </div>
                ) : thread.messages.length === 0 ? (
                  <p className="thread-empty">No messages yet. Say hello to {contact.name}.</p>
                ) : (
                  thread.messages.map((m) => (
                    <div key={m.messageId} className={`message-row ${m.mine ? 'mine' : 'theirs'}`}>
                      <div className="message-bubble">
                        <span className="message-sender">{m.mine ? 'You' : contact.name}</span>
                        {m.image && (
                          <button type="button" className="message-image" onClick={() => setViewing(m.image)}>
                            <img src={m.image} alt={`Sent by ${m.mine ? 'you' : contact.name}`} />
                          </button>
                        )}
                        {m.body && <p>{m.body}</p>}
                        <small>{m.createdAtText}</small>
                      </div>
                    </div>
                  ))
                )}
                <div ref={endRef} />
              </div>

              {error && (
                <div className="alert alert-danger alert-dismissible mb-0" role="alert">
                  <i className="bi bi-exclamation-circle" /> {error}
                  <button type="button" className="btn-close" onClick={() => setError('')} aria-label="Close" />
                </div>
              )}

              {contact.canSend ? (
                <form className="message-composer" onSubmit={send}>
                  {image && (
                    <div className="attachment-preview">
                      <img src={image} alt="Attachment preview" />
                      <button type="button" className="btn-close" onClick={() => setImage('')} aria-label="Remove picture" />
                    </div>
                  )}
                  <div className="composer-row">
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="d-none"
                      onChange={chooseImage}
                    />
                    <button
                      type="button"
                      className="btn btn-outline-navy"
                      onClick={() => fileRef.current?.click()}
                      aria-label="Attach a picture"
                      disabled={sending}
                    >
                      <i className="bi bi-image" />
                    </button>
                    <textarea
                      className="form-control"
                      rows={1}
                      maxLength={MAX_LENGTH}
                      placeholder="Write a message"
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={onKeyDown}
                    />
                    <button
                      className="btn btn-navy"
                      type="submit"
                      disabled={sending || (!draft.trim() && !image)}
                      aria-label="Send message"
                    >
                      <i className="bi bi-send" /> <span className="send-label">{sending ? 'Sending…' : 'Send'}</span>
                    </button>
                  </div>
                  <small className="composer-hint">JPG, PNG or WEBP pictures. Large pictures are resized before sending.</small>
                </form>
              ) : (
                <p className="composer-closed">
                  <i className="bi bi-lock" /> You can read this conversation, but you can only send messages to people you
                  share a ride with.
                </p>
              )}
            </>
          )}
          {!activeId && error && (
            <div className="alert alert-danger mt-2" role="alert">
              {error}
            </div>
          )}
        </div>
      </div>

      {viewing && (
        <button type="button" className="image-viewer" onClick={() => setViewing('')} aria-label="Close picture">
          <img src={viewing} alt="Full size" />
        </button>
      )}
    </section>
  );
}

export default Messages;
