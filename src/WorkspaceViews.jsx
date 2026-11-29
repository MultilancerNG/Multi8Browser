import React, { useState } from 'react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ClipboardList,
  Globe2,
  History,
  Monitor,
  MonitorPlay,
  Network,
  Search,
  ShieldCheck,
  Smartphone,
  Square,
  UserPlus,
  Users,
} from 'lucide-react';
import { readWorkspaceResources } from './mcp.js';
import './workflow.css';

function formatTime(value) {
  const time = new Date(value);
  return Number.isNaN(time.getTime())
    ? '—'
    : time.toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
}
function initials(name) {
  return (name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}
function Heading({ title, description, action }) {
  return (
    <header className="wf-page-head">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </header>
  );
}
function Empty({ icon: Icon, title, detail, action }) {
  return (
    <div className="wf-empty">
      <span className="wf-empty-symbol">
        <Icon size={24} />
      </span>
      <h3>{title}</h3>
      <p>{detail}</p>
      {action}
    </div>
  );
}
function Team({ state, openDialog }) {
  const [query, setQuery] = useState('');
  const members = state.members.filter((m) =>
    (m.name + ' ' + m.email).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <Heading
        title="Team members"
        description="Manage the people who can use your workspace."
        action={
          state.user.role === 'admin' && (
            <button
              className="wf-primary"
              onClick={() => openDialog({ type: 'invite' })}
            >
              <UserPlus size={17} />
              Invite member
            </button>
          )
        }
      />
      <div className="wf-panel">
        <header className="wf-panel-head">
          <h2>
            Members <span className="wf-count">{state.members.length}</span>
          </h2>
          <label className="wf-search">
            <Search size={16} />
            <input
              aria-label="Search members"
              type="search"
              placeholder="Search members"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </header>
        {members.length ? (
          <ul className="wf-list">
            {members.map((member, index) => (
              <li key={member.id} className="wf-member">
                <span className={'wf-avatar tint-' + (index % 4)}>
                  {initials(member.name)}
                </span>
                <div className="wf-list-main">
                  <strong>
                    {member.name}
                    {member.id === state.user.id && (
                      <small className="wf-you">You</small>
                    )}
                  </strong>
                  <small>{member.email}</small>
                </div>
                <span className="wf-role">
                  {member.role === 'admin' ? 'Administrator' : 'Member'}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty
            icon={Search}
            title="No matching members"
            detail="Try searching by another name or email address."
          />
        )}
      </div>
    </>
  );
}
function Sessions({ state, onSession, onNavigate, mutate }) {
  const [ending, setEnding] = useState(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(null);
  async function end(session) {
    setEnding(session.id);
    setError('');
    try {
      await mutate('/api/sessions/' + encodeURIComponent(session.id), 'DELETE');
      setConfirm(null);
    } catch (ex) {
      setError(ex.message);
    } finally {
      setEnding(null);
    }
  }
  return (
    <>
      <Heading
        title="Browser sessions"
        description="Return to an open browser or end a session."
      />
      {error && (
        <p role="alert" className="wf-error">
          {error}
        </p>
      )}
      <div className="wf-panel">
        <header className="wf-panel-head">
          <h2>
            Active sessions{' '}
            <span className="wf-count">{state.sessions.length}</span>
          </h2>
          <MonitorPlay size={19} />
        </header>
        {state.sessions.length ? (
          <ul className="wf-list">
            {state.sessions.map((session) => {
              const profile = state.profiles.find(
                (p) => p.id === session.profileId,
              );
              const owner = state.members.find((m) => m.id === session.userId);
              const canEnd = session.canEnd;
              return (
                <li className="wf-member wf-session" key={session.id}>
                  <span className="wf-avatar">
                    <Monitor size={20} />
                  </span>
                  <div className="wf-list-main">
                    <strong>{profile?.name || 'Browser profile'}</strong>
                    <small>
                      {owner?.name || 'Team member'} ·{' '}
                      {formatTime(session.startedAt)}
                    </small>
                  </div>
                  <div className="wf-session-actions">
                    {confirm === session.id ? (
                      <>
                        <span>End this session?</span>
                        <button
                          className="wf-secondary"
                          onClick={() => setConfirm(null)}
                          disabled={ending !== null}
                        >
                          Cancel
                        </button>
                        <button
                          className="wf-danger"
                          onClick={() => end(session)}
                          disabled={ending !== null}
                        >
                          End session
                        </button>
                      </>
                    ) : (
                      <>
                        {session.canOpen && (
                          <button
                            className="wf-secondary"
                            onClick={() => onSession(session)}
                          >
                            Open
                            <ArrowRight size={15} />
                          </button>
                        )}
                        {canEnd && (
                          <button
                            className="wf-icon-btn"
                            onClick={() => setConfirm(session.id)}
                            aria-label={
                              'End session for ' + (profile?.name || 'profile')
                            }
                          >
                            <Square size={16} />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty
            icon={Monitor}
            title="No active sessions"
            detail="Open a browser profile to start a session here."
            action={
              <button
                className="wf-secondary"
                onClick={() => onNavigate('Browser profiles')}
              >
                Browse profiles
                <ArrowRight size={15} />
              </button>
            }
          />
        )}
      </div>
    </>
  );
}
function Audit({ state }) {
  const [query, setQuery] = useState('');
  const entries = state.audit.filter((item) =>
    [item.action, item.actor, item.detail].some((v) =>
      String(v || '')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    ),
  );
  return (
    <>
      <Heading
        title="Audit log"
        description="Review profile access and workspace activity."
      />
      <div className="wf-panel">
        <header className="wf-panel-head">
          <h2>Recent activity</h2>
          <label className="wf-search">
            <Search size={16} />
            <input
              type="search"
              aria-label="Search activity"
              placeholder="Search activity"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </header>
        {entries.length ? (
          <ul className="wf-list">
            {entries.map((entry) => (
              <li className="wf-event" key={entry.id}>
                <span className="wf-event-icon">
                  <History size={17} />
                </span>
                <div className="wf-list-main">
                  <strong>{entry.action}</strong>
                  <small>
                    {entry.actor}
                    {entry.detail ? ' · ' + entry.detail : ''}
                  </small>
                </div>
                <time dateTime={entry.at}>{formatTime(entry.at)}</time>
              </li>
            ))}
          </ul>
        ) : (
          <Empty
            icon={ClipboardList}
            title={query ? 'No matching events' : 'No activity yet'}
            detail={
              query
                ? 'Try another person, action, or profile name.'
                : 'Profile and sharing activity will appear here.'
            }
          />
        )}
      </div>
    </>
  );
}
function ConnectionTest() {
  const [probe, setProbe] = useState({ status: 'idle' });
  async function test() {
    setProbe({ status: 'busy' });
    try {
      const { profiles, sessions } = await readWorkspaceResources();
      setProbe({
        status: 'success',
        message:
          'Connected. MCP returned ' +
          profiles.length +
          ' accessible profile' +
          (profiles.length === 1 ? '' : 's') +
          ' and ' +
          sessions.length +
          ' active session' +
          (sessions.length === 1 ? '' : 's') +
          '.',
      });
    } catch (e) {
      setProbe({
        status: 'error',
        message:
          e.message || 'Could not connect. Check your session and try again.',
      });
    }
  }
  return (
    <div className="wf-test">
      <button
        className="wf-secondary"
        onClick={test}
        disabled={probe.status === 'busy'}
      >
        <Network size={16} />
        {probe.status === 'busy' ? 'Testing connection…' : 'Test connection'}
      </button>
      {probe.message && (
        <p
          className={probe.status === 'error' ? 'wf-error' : 'wf-result'}
          role="status"
        >
          {probe.message}
        </p>
      )}
    </div>
  );
}
function Guide({ state, onNavigate, openDialog }) {
  const guides = [
    {
      icon: Globe2,
      title: 'Create your first profile',
      body: 'Give the profile a recognizable name, choose a group, and enter the HTTPS address for your site. For sites with a separate sign-in provider, add its HTTPS origin under Site permissions. Launch the profile, sign in to your site, and choose End session to release the browser for a teammate. The desktop host keeps the profile’s saved sign-in.',
      action: 'Create profile',
      run: () => openDialog({ type: 'create' }),
    },
    {
      icon: Users,
      title: 'Invite your team',
      body: 'A workspace admin opens Team members and chooses Invite member. Choose Member for someone who needs individual profile access. Copy the one-time invitation link and send it privately to your colleague. They will set their own workspace password.',
      action: 'Open team',
      run: () => onNavigate('Team'),
    },
    {
      icon: ShieldCheck,
      title: 'Share a signed-in profile',
      body: 'Open the profile menu and choose Share access. Select a team member and give them View only to see the browser, Use profile to interact, or Manage profile to also edit and share it. Review the grants in Profile access and choose Revoke whenever access should end.',
      action: 'Browse profiles',
      run: () => onNavigate('Browser profiles'),
    },
    {
      icon: Activity,
      title: 'Manage sessions and review activity',
      body: 'Each profile can host one session at a time. Open Sessions to return to your browser on this device, or end an active session to release the profile. The profile retains the site sign-in for its next authorized user. Open Audit log to review access grants, revocations, and session events.',
      action: 'Open sessions',
      run: () => onNavigate('Sessions'),
    },
    {
      icon: Smartphone,
      title: 'Connect from your phone',
      body: 'Open the same HTTPS workspace address on your phone, then sign in with your workspace account. Use the navigation menu to reach profiles, sharing, sessions, and the audit log. The API and MCP use your existing sign-in over the same TLS connection. Test the MCP connection below.',
      connection: true,
    },
  ];
  return (
    <>
      <Heading
        title="Getting started"
        description="Set up your workspace and share your first browser profile."
      />
      {state.demo && (
        <div className="wf-demo">
          <BookOpen size={20} />
          <div>
            <strong>Exploring the demo workspace</strong>
            <p>
              Use the sample profiles to try the controls. Use your team’s HTTPS
              workspace for real account sign-ins.
            </p>
          </div>
        </div>
      )}
      <div className="wf-panel wf-guides">
        {guides.map(({ icon: Icon, ...guide }, i) => (
          <details key={guide.title} open={i === 0 ? true : undefined}>
            <summary>
              <span className="wf-guide-icon">
                <Icon size={19} />
              </span>
              <strong>{guide.title}</strong>
              <ChevronDown size={18} className="wf-chevron" />
            </summary>
            <div className="wf-guide-body">
              <p>{guide.body}</p>
              {guide.connection ? (
                <ConnectionTest />
              ) : (
                <button className="wf-link" onClick={guide.run}>
                  {guide.action}
                  <ArrowRight size={15} />
                </button>
              )}
            </div>
          </details>
        ))}
      </div>
    </>
  );
}
export function WorkspaceView(props) {
  const name = String(props.page || '').toLowerCase();
  const View = name.includes('team')
    ? Team
    : name.includes('session')
      ? Sessions
      : name.includes('audit')
        ? Audit
        : Guide;
  return (
    <section className="wf-page">
      <View key={name} {...props} />
    </section>
  );
}
export default WorkspaceView;
