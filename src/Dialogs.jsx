import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  Globe2,
  KeyRound,
  Link2,
  Plus,
  Share2,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import './workflow.css';

const config = {
  create: ['Create profile', Globe2],
  edit: ['Edit profile', Globe2],
  share: ['Share profile', Share2],
  invite: ['Invite member', UserPlus],
  delete: ['Delete profile', Trash2],
  login: ['Sign in', KeyRound],
  accept: ['Join workspace', Users],
};
const permissionLabels = {
  view: ['View only', 'See the remote browser.'],
  use: ['Use profile', 'View and interact with the remote browser.'],
  manage: [
    'Manage profile',
    'Use the browser, edit settings, and manage access.',
  ],
};

function ProfileForm({ profile, groupOptions, submit, busy, edit }) {
  const groups = React.useId();
  const colors = ['violet', 'blue', 'green', 'amber', 'pink', 'teal'];
  const [color, setColor] = useState(profile?.color || 'violet');
  const platform = profile?.platform || 'Chromium';
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(event.currentTarget));
        submit({
          ...values,
          name: values.name.trim(),
          group: values.group.trim() || 'General',
          allowedOrigins: values.allowedOrigins
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean),
          startUrl: values.startUrl.trim() || 'https://example.com',
          color,
          platform,
          icon: profile?.icon || 'globe',
        });
      }}
    >
      <p className="wf-intro">
        {edit
          ? 'Update the details your team sees for this browser profile.'
          : 'Give this browser its own workspace and starting page.'}
      </p>
      <label className="wf-field">
        Profile name
        <input
          required
          autoFocus
          name="name"
          placeholder="e.g. Design studio"
          defaultValue={profile?.name}
          maxLength={80}
        />
      </label>
      <div className="wf-cols">
        <label className="wf-field">
          Group
          <input
            name="group"
            placeholder="General"
            list={groups}
            defaultValue={profile?.group}
            maxLength={64}
          />
          <datalist id={groups}>
            {groupOptions.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </datalist>
        </label>
        <label className="wf-field">
          Platform
          <input value={platform} readOnly />
        </label>
      </div>
      <label className="wf-field">
        Start URL
        <input
          aria-label="Start URL"
          type="url"
          name="startUrl"
          placeholder="https://example.com"
          pattern="https://.+"
          defaultValue={profile?.startUrl}
          maxLength={2048}
        />
        <span className="wf-hint">
          Use an HTTPS address for the site you want to share.
        </span>
      </label>
      <details className="wf-origins">
        <summary>Site permissions</summary>
        <label className="wf-field">
          Additional HTTPS origins
          <textarea
            aria-label="Additional HTTPS origins"
            name="allowedOrigins"
            rows={3}
            placeholder="https://accounts.example.com"
            defaultValue={(profile?.allowedOrigins || []).join('\n')}
            maxLength={8192}
          />
          <span className="wf-hint">
            Add up to 16 exact origins, one per line, for sign-in providers and
            site assets. End active sessions before changing this list. You may
            need to sign in to the site again.
          </span>
        </label>
      </details>
      <fieldset className="wf-swatches">
        <legend>Profile color</legend>
        {colors.map((tone) => (
          <label key={tone} title={tone}>
            <input
              type="radio"
              checked={color === tone}
              onChange={() => setColor(tone)}
              name="color"
              aria-label={tone}
            />
            <span className={'wf-swatch wf-tone-' + tone}>
              {color === tone && <Check size={15} />}
            </span>
          </label>
        ))}
      </fieldset>
      <footer className="wf-actions">
        <button type="submit" className="wf-primary" disabled={busy}>
          {edit ? <Check size={16} /> : <Plus size={16} />}{' '}
          {edit ? 'Save changes' : 'Create profile'}
        </button>
      </footer>
    </form>
  );
}

function ShareForm({ profile, state, submit, busy }) {
  const [userId, setUserId] = useState('');
  const [permission, setPermission] = useState('view');
  if (!profile) return <p>This profile is no longer available.</p>;
  const grants = state.grants.filter((grant) => grant.profileId === profile.id);
  const eligible = state.members.filter(
    (member) =>
      member.id !== profile.ownerId &&
      member.id !== state.user.id &&
      member.role !== 'admin',
  );
  return (
    <>
      <p className="wf-intro">
        Choose who can open <strong>{profile.name}</strong> using its existing
        sign-in.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await submit(userId, permission);
          if (ok) {
            setUserId('');
            setPermission('view');
          }
        }}
      >
        <label className="wf-field">
          Team member
          <select
            value={userId}
            required
            onChange={(e) => {
              setUserId(e.target.value);
              setPermission(
                grants.find((g) => g.userId === e.target.value)?.permission ||
                  'view',
              );
            }}
          >
            <option value="">Select a member</option>
            {eligible.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name} · {member.email}
              </option>
            ))}
          </select>
        </label>
        <label className="wf-field">
          Permission
          <select
            aria-label="Permission"
            value={permission}
            onChange={(e) => setPermission(e.target.value)}
          >
            {Object.entries(permissionLabels).map(([v, [label]]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
          <span className="wf-hint">{permissionLabels[permission][1]}</span>
        </label>
        <button className="wf-primary" disabled={!userId || busy}>
          Grant access
        </button>
        {!eligible.length && (
          <p className="wf-hint">
            Invite a team member to make them available here. Workspace admins
            already have access.
          </p>
        )}
      </form>
      <h3 className="wf-subheading">Profile access</h3>
      <div className="wf-access">
        <ShieldCheck size={18} />
        <div>
          <strong>Owner and workspace admins</strong>
          <small>Manage profile</small>
        </div>
      </div>
      {grants.map((grant) => {
        const member = state.members.find((m) => m.id === grant.userId);
        if (!member) return null;
        return (
          <div className="wf-access" key={grant.userId}>
            <span className="wf-initials">{member.name.slice(0, 1)}</span>
            <div>
              <strong>{member.name}</strong>
              <small>{permissionLabels[grant.permission]?.[0]}</small>
            </div>
            <button
              className="wf-link danger"
              disabled={busy}
              onClick={() => submit(member.id, null)}
              aria-label={'Revoke access for ' + member.name}
            >
              Revoke
            </button>
          </div>
        );
      })}
    </>
  );
}

function InviteForm({ submit, busy, invitation }) {
  const [copied, setCopied] = useState(false);
  const input = useRef(null);
  if (invitation) {
    const link = new URL(window.location.pathname, window.location.origin);
    link.hash = 'invite=' + encodeURIComponent(invitation.token);
    return (
      <>
        <p className="wf-intro">
          Send this one-time invitation privately to{' '}
          <strong>{invitation.email}</strong> so they can create their workspace
          sign-in.
        </p>
        <div className="wf-field">
          <label htmlFor="wf-invite-link">Invitation link</label>
          <div className="wf-copy">
            <input
              id="wf-invite-link"
              ref={input}
              readOnly
              value={link.href}
              onFocus={(e) => e.target.select()}
            />
            <button
              className="wf-secondary"
              aria-label="Copy link"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link.href);
                  setCopied(true);
                } catch {
                  input.current?.focus();
                  input.current?.select();
                }
              }}
            >
              {copied ? <Check size={17} /> : <Copy size={17} />}
            </button>
          </div>
        </div>
        <p role="status" className="wf-hint">
          {copied
            ? 'Link copied.'
            : invitation.expiresAt
              ? 'Expires ' +
                new Date(invitation.expiresAt).toLocaleString() +
                '.'
              : 'Anyone with this link can accept the invitation.'}
        </p>
      </>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(Object.fromEntries(new FormData(e.currentTarget)));
      }}
    >
      <p className="wf-intro">
        Create a private invitation link for a teammate.
      </p>
      <label className="wf-field">
        Email address
        <input
          autoFocus
          name="email"
          type="email"
          autoComplete="email"
          placeholder="teammate@company.com"
          maxLength={254}
          required
        />
      </label>
      <label className="wf-field">
        Workspace role
        <select aria-label="Workspace role" name="role" defaultValue="member">
          <option value="member">Member</option>
          <option value="admin">Administrator</option>
        </select>
        <span className="wf-hint">
          Admins can manage all workspace profiles, sharing, and invitations.
        </span>
      </label>
      <footer className="wf-actions">
        <button className="wf-primary" disabled={busy}>
          <Link2 size={16} />
          Create invitation
        </button>
      </footer>
    </form>
  );
}

function AuthForm({ join, submit, busy }) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(Object.fromEntries(new FormData(e.currentTarget)));
      }}
    >
      <p className="wf-intro">
        {join
          ? 'Choose a name and password for your Multi8Browser membership.'
          : 'Enter your Multi8Browser workspace credentials.'}
      </p>
      {join ? (
        <label className="wf-field">
          Your name
          <input
            name="name"
            autoComplete="name"
            required
            maxLength={80}
            autoFocus
          />
        </label>
      ) : (
        <label className="wf-field">
          Email address
          <input
            type="email"
            autoComplete="username"
            name="email"
            required
            autoFocus
          />
        </label>
      )}
      <label className="wf-field">
        Password
        <input
          autoComplete={join ? 'new-password' : 'current-password'}
          type="password"
          aria-label="Password"
          name="password"
          minLength={join ? 12 : 1}
          maxLength={256}
          required
        />
        {join && (
          <span className="wf-hint">
            Use at least 12 characters for your workspace password.
          </span>
        )}
      </label>
      <footer className="wf-actions">
        <button className="wf-primary" disabled={busy}>
          {join ? 'Join workspace' : 'Sign in'}
          <ChevronRight size={16} />
        </button>
      </footer>
    </form>
  );
}

function ActiveDialog({ dialog, state, close, mutate, notify }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [invitation, setInvitation] = useState(null);
  const el = useRef(null);
  const { type } = dialog;
  const profile = state?.profiles.find(
    (item) => item.id === dialog.profile?.id,
  );
  const [title, Icon] = config[type];
  const dismissible = Boolean(state?.user || type === 'accept');
  useEffect(() => {
    const modal = el.current;
    modal.showModal();
    return () => modal.close();
  }, []);
  const perform = async (fn, { message, finish = false } = {}) => {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
      if (message) notify?.(message);
      if (finish) close(type === 'accept' || type === 'login');
      return true;
    } catch (ex) {
      setError(ex.message || 'The request failed. Please try again.');
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const base = profile ? '/api/profiles/' + encodeURIComponent(profile.id) : '';
  return (
    <dialog
      className="wf-dialog"
      aria-labelledby="wf-dialog-title"
      ref={el}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending.current && dismissible) close();
      }}
      onClick={(e) => {
        if (e.target === el.current && dismissible && !pending.current) {
          const r = el.current.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            close();
        }
      }}
    >
      <header className="wf-dialog-head">
        <span className="wf-dialog-icon">
          <Icon size={22} />
        </span>
        {dismissible && (
          <button
            onClick={() => close()}
            disabled={busy}
            className="wf-icon-btn"
            aria-label="Close dialog"
          >
            <X size={19} />
          </button>
        )}
      </header>
      <h2 id="wf-dialog-title">{title}</h2>
      {error && (
        <p className="wf-error" role="alert">
          {error}
        </p>
      )}
      {(type === 'create' || (type === 'edit' && profile)) && (
        <ProfileForm
          groupOptions={[
            ...new Set(['General', ...state.profiles.map((p) => p.group)]),
          ]}
          profile={profile}
          edit={type === 'edit'}
          busy={busy}
          submit={(data) =>
            perform(
              () =>
                mutate(
                  type === 'create' ? '/api/profiles' : base,
                  type === 'create' ? 'POST' : 'PATCH',
                  data,
                ),
              {
                message:
                  type === 'create' ? 'Profile created.' : 'Profile updated.',
                finish: true,
              },
            )
          }
        />
      )}
      {type === 'share' && (
        <ShareForm
          state={state}
          profile={profile}
          submit={(user, level) =>
            perform(
              () =>
                mutate(
                  base + '/grants/' + encodeURIComponent(user),
                  level ? 'PUT' : 'DELETE',
                  level ? { permission: level } : undefined,
                ),
              { message: level ? 'Access updated.' : 'Access revoked.' },
            )
          }
          busy={busy}
        />
      )}
      {type === 'invite' && (
        <InviteForm
          busy={busy}
          invitation={invitation}
          submit={(data) =>
            perform(async () => {
              const result = await mutate('/api/invites', 'POST', data);
              setInvitation({ ...data, ...result });
            })
          }
        />
      )}
      {type === 'delete' && profile && (
        <>
          <p className="wf-intro">
            Permanently delete <strong>{profile.name}</strong> and its saved
            browser data? Team members will lose access.
          </p>
          <footer className="wf-actions">
            <button
              className="wf-secondary"
              disabled={busy}
              onClick={() => close()}
            >
              Cancel
            </button>
            <button
              className="wf-danger"
              disabled={busy}
              onClick={() =>
                perform(() => mutate(base, 'DELETE'), {
                  message: 'Profile deleted.',
                  finish: true,
                })
              }
            >
              Delete profile
            </button>
          </footer>
        </>
      )}
      {(type === 'login' || type === 'accept') && (
        <AuthForm
          join={type === 'accept'}
          busy={busy}
          submit={(data) =>
            perform(
              () =>
                mutate(
                  type === 'accept' ? '/api/accept' : '/api/login',
                  'POST',
                  type === 'accept' ? { ...data, token: dialog.token } : data,
                ),
              {
                message: type === 'accept' ? 'Workspace joined.' : 'Signed in.',
                finish: true,
              },
            )
          }
        />
      )}
    </dialog>
  );
}

export function Dialogs(props) {
  return config[props.dialog?.type] ? (
    <ActiveDialog
      key={props.dialog.type + (props.dialog.profile?.id || '')}
      {...props}
    />
  ) : null;
}
export default Dialogs;
