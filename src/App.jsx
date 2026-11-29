import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppWindow,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  CircleHelp,
  CirclePlay,
  FileClock,
  Layers3,
  LogOut,
  Menu,
  PanelLeft,
  Sun,
  Moon,
  Users,
  X,
} from 'lucide-react';
import ProfileLibrary from './ProfileLibrary.jsx';
import WorkspaceView from './WorkspaceViews.jsx';
import Dialogs from './Dialogs.jsx';
import RemoteBrowser from './RemoteBrowser.jsx';
const links = [
  ['profiles', 'Browser profiles', AppWindow],
  ['sessions', 'Sessions', CirclePlay],
  ['team', 'Team members', Users],
  ['audit', 'Audit log', FileClock],
  ['guide', 'Getting started', BookOpen],
];
const pageFromLocation = () =>
  links.find(([id]) => '#' + id === location.hash)?.[1] || 'Browser profiles';
const invite =
  new URLSearchParams(location.hash.slice(1)).get('invite') ||
  new URLSearchParams(location.search).get('invite');
async function request(path, method = 'GET', body) {
  const options = {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  };
  if (method !== 'GET') {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body || {});
  }
  const response = await fetch(path, options);
  const data = await response
    .json()
    .catch(() => ({ error: 'The workspace service could not be reached.' }));
  if (!response.ok)
    throw Object.assign(
      new Error(data.error || 'The request could not be completed.'),
      { status: response.status }
    );
  return data;
}

function ShellNavigation({ state, page, navigate, onLogout, open, close }) {
  const [workspaceMenu, setWorkspaceMenu] = useState(false);
  const [userMenu, setUserMenu] = useState(false);
  const rail = useRef(null);
  const trigger = useRef(null);
  useEffect(() => {
    function onDown(e) {
      if (!e.target.closest('.workspace-control')) setWorkspaceMenu(false);
      if (!e.target.closest('.account')) setUserMenu(false);
    }
    function onKey(e) {
      if (e.key === 'Escape') {
        setWorkspaceMenu(false);
        setUserMenu(false);
        if (open) close();
      }
    }
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);
  useEffect(() => {
    if (!open) return;
    trigger.current = document.activeElement;
    const current = rail.current;
    current.querySelector('.mobile-close')?.focus();
    function trap(e) {
      if (e.key !== 'Tab') return;
      const nodes = [...current.querySelectorAll('button')].filter(
        (n) => n.offsetParent
      );
      if (e.shiftKey && document.activeElement === nodes[0]) {
        e.preventDefault();
        nodes.at(-1).focus();
      } else if (!e.shiftKey && document.activeElement === nodes.at(-1)) {
        e.preventDefault();
        nodes[0].focus();
      }
    }
    current.addEventListener('keydown', trap);
    return () => {
      current.removeEventListener('keydown', trap);
      trigger.current?.focus();
    };
  }, [open]);
  const nav = (target) => {
    setWorkspaceMenu(false);
    setUserMenu(false);
    navigate(target);
  };
  return (
    <>
      {open && <div className="rail-shade" onClick={close} />}
      <aside
        ref={rail}
        className={'rail ' + (open ? 'shown' : '')}
        aria-label="Workspace navigation"
      >
        <div className="brand">
          <img src="/mark.svg" alt="" />
          <span>
            Multi8<span>Browser</span>
          </span>
          <button
            className="mobile-close"
            aria-label="Close navigation"
            onClick={close}
          >
            <X size={20} />
          </button>
        </div>
        <div className="workspace-control">
          <button
            className="workspace-select"
            aria-expanded={workspaceMenu}
            onClick={() => setWorkspaceMenu(!workspaceMenu)}
          >
            <span className="workspace-icon">
              <Layers3 size={18} />
            </span>
            <strong>{state.workspace.name}</strong>
            <ChevronsUpDown size={14} />
          </button>
          {workspaceMenu && (
            <div className="popover">
              <div className="workspace-info">
                <Check size={15} />
                {state.workspace.name}
              </div>
              <button onClick={() => nav('Team members')}>
                <Users size={15} />
                Manage team
              </button>
            </div>
          )}
        </div>
        <nav>
          {links.map(([key, label, Icon]) => (
            <button
              key={key}
              className={
                (page === label ? 'active ' : '') +
                (key === 'guide' ? 'guide-nav' : '')
              }
              aria-current={page === label ? 'page' : undefined}
              onClick={() => nav(label)}
            >
              <Icon size={19} />
              {label}
            </button>
          ))}
        </nav>
        <div className="account">
          <button
            className="account-btn"
            aria-expanded={userMenu}
            onClick={() => setUserMenu(!userMenu)}
          >
            <span className="avatar">
              {state.user.name
                .split(' ')
                .map((s) => s[0])
                .slice(0, 2)
                .join('')}
            </span>
            <span>
              <strong>{state.user.name}</strong>
              <small>
                {state.user.role === 'admin'
                  ? 'Workspace admin'
                  : 'Team member'}
              </small>
            </span>
            <ChevronsUpDown size={14} />
          </button>
          {userMenu && (
            <div className="popover">
              <small>{state.user.email}</small>
              <button
                onClick={() => {
                  setUserMenu(false);
                  onLogout();
                }}
              >
                <LogOut size={15} />
                Sign out
              </button>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
export default function App() {
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('multi8-theme') === 'light'
        ? 'light'
        : 'dark';
    } catch {
      return 'dark';
    }
  });
  React.useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]').content =
      theme === 'dark' ? '#0b1018' : '#f7f9fa';
    try {
      localStorage.setItem('multi8-theme', theme);
    } catch {
      /* Private browsing may disable storage. */
    }
  }, [theme]);
  const [page, setPage] = useState(pageFromLocation);
  const [state, setState] = useState(null),
    [auth, setAuth] = useState(false),
    [error, setError] = useState('');
  const [dialog, setDialog] = useState(() =>
    invite ? { type: 'accept', token: invite } : null
  );
  const [remote, setRemote] = useState(null),
    [busy, setBusy] = useState(null);
  const [mobile, setMobile] = useState(false),
    [toast, setToast] = useState('');
  const seq = useRef(0);
  const timer = useRef(null);
  const notify = useCallback((message) => {
    setToast(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(''), 5000);
  }, []);
  const refresh = useCallback(async () => {
    const tag = ++seq.current;
    try {
      const value = await request('/api/state');
      if (tag === seq.current) {
        setState(value);
        setError('');
        setAuth(false);
      }
      return value;
    } catch (e) {
      if (tag === seq.current) {
        if (e.status === 401) {
          setAuth(true);
          setState(null);
          setRemote(null);
          setDialog((d) => (d?.type === 'accept' ? d : { type: 'login' }));
        } else setError(e.message);
      }
      return null;
    }
  }, []);
  useEffect(() => {
    refresh();
    if (invite) history.replaceState(null, '', location.pathname);
  }, [refresh]);
  useEffect(() => {
    if (!state?.user) return;
    const id = setInterval(() => {
      if (!document.hidden) refresh();
    }, 12000);
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', onFocus);
    };
  }, [state?.user.id, refresh]);
  useEffect(() => {
    const change = () => {
      setPage(pageFromLocation());
      setMobile(false);
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  useEffect(() => {
    document.title = 'Multi8Browser · ' + page;
  }, [page]);
  async function mutate(path, method = 'POST', body) {
    const out = await request(path, method, body);
    await refresh();
    return out;
  }
  const navigate = (target) => {
    if (target === 'Team') target = 'Team members';
    const id = links.find(([, label]) => label === target)?.[0];
    if (id) {
      location.hash = id;
      setPage(target);
      setMobile(false);
      window.scrollTo(0, 0);
    }
  };
  const closeMobile = useCallback(() => setMobile(false), []);
  const launch = async (profile) => {
    if (busy) return;
    setBusy(profile.id);
    try {
      const existing = state.sessions.find(
        (s) => s.profileId === profile.id && s.canOpen
      );
      const session =
        existing ||
        (await mutate('/api/profiles/' + profile.id + '/sessions', 'POST'));
      setRemote({ ...session, profileId: profile.id });
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(null);
    }
  };
  const profile = state?.profiles.find((p) => p.id === remote?.profileId);
  const dismiss = (signedIn = false) =>
    setDialog(auth && signedIn !== true ? { type: 'login' } : null);
  return (
    <>
      {state ? (
        <div className="shell">
          <a
            href="#content"
            className="skip"
            onClick={(e) => {
              e.preventDefault();
              document.getElementById('content')?.focus();
            }}
          >
            Skip to content
          </a>
          <ShellNavigation
            {...{ state, page, navigate }}
            open={mobile}
            close={closeMobile}
            onLogout={async () => {
              try {
                await mutate('/api/logout', 'POST');
                setRemote(null);
                navigate('Browser profiles');
              } catch (e) {
                notify(e.message);
              }
            }}
          />
          <div className="main">
            <header className="topbar">
              <button
                aria-label="Open navigation"
                className="mobile-menu"
                onClick={() => setMobile(true)}
              >
                <Menu size={20} />
              </button>
              <div className="crumb">
                <PanelLeft size={16} />
                <span>Workspace</span>
                <ChevronRight size={13} />
                <strong>{page}</strong>
              </div>
              <div className="top-right">
                {state.demo && (
                  <span className="demo-label">
                    <i />
                    Demo workspace
                  </span>
                )}
                <button
                  aria-label={
                    'Switch to ' +
                    (theme === 'dark' ? 'light' : 'dark') +
                    ' mode'
                  }
                  title={
                    'Switch to ' +
                    (theme === 'dark' ? 'light' : 'dark') +
                    ' mode'
                  }
                  onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                >
                  {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
                </button>
                <button
                  onClick={() => navigate('Getting started')}
                  aria-label="Help and onboarding"
                >
                  <CircleHelp size={18} />
                </button>
              </div>
            </header>
            <main id="content" tabIndex={-1}>
              {error && (
                <div className="service-error" role="alert">
                  {error} <button onClick={refresh}>Reconnect</button>
                </div>
              )}
              {page === 'Browser profiles' ? (
                <ProfileLibrary
                  {...{ state, launch, busy }}
                  openDialog={setDialog}
                  onGuide={() => navigate('Getting started')}
                />
              ) : (
                <WorkspaceView
                  {...{ state, page, mutate }}
                  openDialog={setDialog}
                  onNavigate={navigate}
                  onSession={setRemote}
                />
              )}
            </main>
          </div>
        </div>
      ) : (
        <div className="loading">
          <img src="/mark.svg" alt="" />
          <h1>Multi8Browser</h1>
          {error ? (
            <>
              <p role="alert">{error}</p>
              <button className="primary" onClick={refresh}>
                Reconnect
              </button>
            </>
          ) : (
            !auth && <p role="status">Opening workspace…</p>
          )}
        </div>
      )}
      <Dialogs {...{ dialog, state, mutate, notify }} close={dismiss} />
      {remote && profile && (
        <RemoteBrowser
          demo={state.demo}
          session={remote}
          title={profile.name}
          canControl={profile.permission !== 'view'}
          onClose={async () => {
            try {
              await mutate('/api/sessions/' + remote.id, 'DELETE');
              setRemote(null);
            } catch (e) {
              if ([401, 403, 404, 410].includes(e.status)) {
                setRemote(null);
                refresh();
              } else notify(e.message);
            }
          }}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
          <button onClick={() => setToast('')} aria-label="Dismiss message">
            <X size={16} />
          </button>
        </div>
      )}
    </>
  );
}
