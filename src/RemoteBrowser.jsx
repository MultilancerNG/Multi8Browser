import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CornerDownLeft,
  Delete,
  Keyboard,
  LockKeyhole,
  Maximize2,
  Minimize2,
  RotateCw,
  Square,
  X,
} from 'lucide-react';
import './remote.css';

const supportedKeys = new Set([
  'Backspace',
  'Delete',
  'Enter',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);
const denied = new Set([401, 403, 404, 410]);
async function failure(response) {
  const detail = await response.json().catch(() => ({}));
  return Object.assign(
    new Error(
      detail.error || 'The browser host could not complete this request.'
    ),
    { status: response.status }
  );
}

export default function RemoteBrowser({
  session,
  title,
  canControl = false,
  demo = false,
  onClose,
}) {
  const endpoint = '/api/sessions/' + encodeURIComponent(session.id);
  const [frame, setFrame] = useState('');
  const [issue, setIssue] = useState('');
  const [actionError, setActionError] = useState('');
  const [ended, setEnded] = useState(false);
  const [retry, setRetry] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [compose, setCompose] = useState(false);
  const dialog = useRef(null);
  const screen = useRef(null);
  const textField = useRef(null);
  const touch = useRef(null);
  const suppressClickUntil = useRef(0);
  const sequence = useRef(Promise.resolve());
  const alive = useRef(true);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    alive.current = true;
    return () => {
      alive.current = false;
      modal.close();
    };
  }, []);
  useEffect(() => {
    if (compose) textField.current?.focus();
  }, [compose]);

  const report = useCallback((e) => {
    if (!alive.current) return;
    setIssue(e.message);
    if (denied.has(e.status)) {
      setEnded(true);
      setFrame('');
    }
  }, []);

  useEffect(() => {
    if (ended) return;
    const controller = new AbortController();
    let url = '';
    let timer;
    let failures = 0;
    const render = async () => {
      try {
        if (!document.hidden) {
          const response = await fetch(endpoint + '/frame', {
            signal: controller.signal,
            cache: 'no-store',
          });
          if (!response.ok) throw await failure(response);
          const blob = await response.blob();
          if (controller.signal.aborted) return;
          const previous = url;
          url = URL.createObjectURL(blob);
          setFrame(url);
          setIssue('');
          failures = 0;
          if (previous) URL.revokeObjectURL(previous);
        }
        timer = setTimeout(render, 380);
      } catch (e) {
        if (controller.signal.aborted) return;
        setFrame('');
        report(e);
        if (!denied.has(e.status) && failures < 3) {
          failures++;
          timer = setTimeout(render, failures * 800);
        }
      }
    };
    render();
    return () => {
      controller.abort();
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [endpoint, ended, report, retry]);

  const send = useCallback(
    (input) => {
      if (!canControl || ended) return Promise.resolve(false);
      setActionError('');
      sequence.current = sequence.current
        .then(async () => {
          if (!alive.current) return false;
          const result = await fetch(endpoint + '/input', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
          });
          if (!result.ok) throw await failure(result);
          return true;
        })
        .catch((e) => {
          if (denied.has(e.status)) report(e);
          else if (alive.current) setActionError(e.message);
          return false;
        });
      return sequence.current;
    },
    [endpoint, canControl, ended, report]
  );

  function pointer(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  }
  function touchStart(event) {
    touch.current =
      canControl && !zoom && event.touches.length === 1
        ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
        : null;
  }
  function touchEnd(event) {
    const start = touch.current;
    touch.current = null;
    if (!start || event.touches.length || !event.changedTouches.length) return;
    const point = event.changedTouches[0];
    const dx = start.x - point.clientX,
      dy = start.y - point.clientY;
    if (Math.hypot(dx, dy) < 12) return;
    suppressClickUntil.current = performance.now() + 400;
    const rect = event.currentTarget.getBoundingClientRect();
    const scale = (delta) =>
      Math.max(-2000, Math.min(2000, (delta * 1280) / rect.width));
    send({
      type: 'scroll',
      ...pointer({
        currentTarget: event.currentTarget,
        clientX: start.x,
        clientY: start.y,
      }),
      dx: scale(dx),
      dy: scale(dy),
    });
  }
  function key(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing)
      return;
    if (supportedKeys.has(event.key)) {
      event.preventDefault();
      send({ type: 'key', key: event.key });
    } else if (event.key.length === 1) {
      event.preventDefault();
      send({ type: 'text', text: event.key });
    }
  }
  // A non-passive wheel listener keeps the host page still while scrolling the remote page.
  useEffect(() => {
    const image = screen.current;
    if (!image || !canControl) return;
    const wheel = (e) => {
      if (e.ctrlKey) return;
      e.preventDefault();
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 600 : 1;
      const limit = (v) => Math.max(-2000, Math.min(2000, v * scale));
      send({
        type: 'scroll',
        ...pointer(e),
        dx: limit(e.deltaX),
        dy: limit(e.deltaY),
      });
    };
    image.addEventListener('wheel', wheel, { passive: false });
    return () => image.removeEventListener('wheel', wheel);
  }, [send, canControl, Boolean(frame)]);
  const tool = (label, Icon, handler, disabled = false) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={handler}
    >
      <Icon size={18} />
    </button>
  );
  return (
    <dialog
      ref={dialog}
      className="m8-remote"
      aria-labelledby="m8-remote-title"
      onCancel={(e) => {
        e.preventDefault();
        onCloseRef.current();
      }}
    >
      <header className="m8-remote-head">
        <span className="m8-remote-lock">
          <LockKeyhole size={19} />
        </span>
        <div>
          <h2 id="m8-remote-title">{title || 'Browser session'}</h2>
          <small>
            {canControl ? 'Interactive browser' : 'View-only browser'}
          </small>
        </div>
        <button type="button" className="m8-end" onClick={onClose}>
          <Square size={14} /> {ended ? 'Close' : 'End session'}
        </button>
      </header>
      {canControl && !ended && (
        <form
          className="m8-address"
          onSubmit={async (e) => {
            e.preventDefault();
            const field = e.currentTarget.elements.address;
            const url = field.value.trim();
            if (url && (await send({ type: 'navigate', url }))) {
              field.value = '';
              screen.current?.focus();
            }
          }}
        >
          <label htmlFor="m8-address">
            {demo ? 'Offline sample' : 'Address'}
          </label>
          <input
            id="m8-address"
            name="address"
            aria-label="Approved site address or path"
            type="text"
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            spellCheck="false"
            maxLength={4096}
            required
            placeholder={
              demo
                ? 'Enter / to open the sample notebook'
                : 'Approved HTTPS address or /path'
            }
          />
          <button type="submit">Go</button>
        </form>
      )}
      <div className="m8-remote-controls" aria-label="Browser controls">
        <div>
          {tool(
            'Back',
            ArrowLeft,
            () => send({ type: 'goBack' }),
            !canControl || ended
          )}
          {tool(
            'Forward',
            ArrowRight,
            () => send({ type: 'goForward' }),
            !canControl || ended
          )}
          {tool(
            'Reload page',
            RotateCw,
            () => send({ type: 'reload' }),
            !canControl || ended
          )}
        </div>
        <div>
          {tool(
            'Scroll up',
            ArrowUp,
            () => send({ type: 'scroll', dx: 0, dy: -450 }),
            !canControl || ended
          )}
          {tool(
            'Scroll down',
            ArrowDown,
            () => send({ type: 'scroll', dx: 0, dy: 450 }),
            !canControl || ended
          )}
          {tool(
            'Text and keyboard controls',
            Keyboard,
            () => setCompose(!compose),
            !canControl || ended
          )}
          {tool(
            zoom ? 'Fit browser to screen' : 'Zoom to actual size',
            zoom ? Minimize2 : Maximize2,
            () => setZoom(!zoom),
            !frame
          )}
        </div>
      </div>
      {compose && !ended && (
        <form
          className="m8-remote-input"
          onSubmit={async (e) => {
            e.preventDefault();
            const el = textField.current;
            const value = el.value;
            el.value = '';
            if (value) await send({ type: 'text', text: value });
            el.focus();
          }}
        >
          <label htmlFor="m8-remote-type">Type in the selected field</label>
          <div>
            <input
              ref={textField}
              type="password"
              id="m8-remote-type"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck="false"
              maxLength={4096}
              placeholder="Enter text"
            />
            <button type="submit">Send</button>
          </div>
          <div className="m8-special-keys">
            <button
              type="button"
              onClick={() => send({ type: 'key', key: 'Tab' })}
            >
              Tab
            </button>
            {tool('Press Enter', CornerDownLeft, () =>
              send({ type: 'key', key: 'Enter' })
            )}
            {tool('Press Backspace', Delete, () =>
              send({ type: 'key', key: 'Backspace' })
            )}
            {tool('Close keyboard controls', X, () => setCompose(false))}
          </div>
        </form>
      )}
      <div className={'m8-remote-stage' + (zoom ? ' actual-size' : '')}>
        {frame && (
          <img
            draggable={false}
            ref={screen}
            src={frame}
            alt="Live remote browser page"
            tabIndex={canControl ? 0 : undefined}
            data-control={canControl}
            onTouchStart={touchStart}
            onTouchEnd={touchEnd}
            onTouchCancel={() => {
              touch.current = null;
            }}
            onKeyDown={canControl ? key : undefined}
            onClick={
              canControl
                ? (e) => {
                    if (performance.now() < suppressClickUntil.current) return;
                    e.currentTarget.focus();
                    send({ type: 'click', ...pointer(e) });
                  }
                : undefined
            }
          />
        )}
        {!frame && (
          <div className="m8-screen-state" role="status">
            {issue || 'Connecting to the browser…'}
            {issue && !ended && (
              <button type="button" onClick={() => setRetry((n) => n + 1)}>
                Reconnect
              </button>
            )}
          </div>
        )}
      </div>
      {actionError && (
        <p className="m8-action-error" role="alert">
          {actionError}
        </p>
      )}
      <footer className="m8-remote-foot">
        {issue && frame
          ? issue
          : canControl
            ? 'Select a field on the page to type. Keyboard controls are available in the toolbar.'
            : 'Your access allows you to view this page.'}
      </footer>
    </dialog>
  );
}
