import React, { useEffect, useRef, useState } from 'react';
import {
  AppWindow,
  ArrowDownAZ,
  ArrowRight,
  ArrowUpAZ,
  BookOpen,
  BriefcaseBusiness,
  ChartNoAxesColumnIncreasing,
  ChevronDown,
  Code2,
  Ellipsis,
  PenTool,
  Globe2,
  LayoutGrid,
  List,
  Megaphone,
  NotebookText,
  Package,
  Pencil,
  Play,
  Plus,
  Search,
  Share2,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';

const profileIcons = {
  'shopping-bag': ShoppingBag,
  megaphone: Megaphone,
  chart: ChartNoAxesColumnIncreasing,
  figma: PenTool,
  package: Package,
  briefcase: BriefcaseBusiness,
  notebook: NotebookText,
  code: Code2,
};
const groupColors = {
  Commerce: 'green',
  Marketing: 'violet',
  Design: 'pink',
  Analytics: 'blue',
  Operations: 'amber',
  Engineering: 'indigo',
};
function ProfileIcon({ profile }) {
  const Icon = Object.hasOwn(profileIcons, profile.icon)
    ? profileIcons[profile.icon]
    : Globe2;
  return (
    <span className={'profile-icon tone-' + profile.color}>
      <Icon size={20} />
    </span>
  );
}

function Stats({ state }) {
  const items = [
    [AppWindow, 'Total profiles', state.profiles.length, 'teal'],
    [Play, 'Running sessions', state.sessions.length, 'violet'],
    [
      Share2,
      'Shared profiles',
      state.profiles.filter((p) => p.sharedCount > 0).length,
      'blue',
    ],
    [Users, 'Team members', state.members.length, 'amber'],
  ];
  return (
    <div className="stats">
      {items.map(([Icon, label, value, tone]) => (
        <div className="stat" key={label}>
          <span className={'stat-icon tone-' + tone}>
            <Icon size={20} />
          </span>
          <div>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        </div>
      ))}
    </div>
  );
}
function Actions({
  profile,
  openDialog,
  launch,
  busy,
  running,
  menu,
  setMenu,
}) {
  return (
    <div className="actions">
      <button
        className="launch"
        disabled={
          busy === profile.id ||
          (profile.status === 'Running' && !running?.canOpen)
        }
        onClick={() => launch(profile)}
      >
        <Play size={13} />
        {busy === profile.id
          ? 'Opening…'
          : running?.canOpen
            ? 'Resume'
            : profile.status === 'Running'
              ? 'In use'
              : 'Launch'}
      </button>
      {profile.permission === 'manage' && (
        <div className="menu-parent">
          <button
            className="more"
            aria-label={'Actions for ' + profile.name}
            aria-expanded={menu === profile.id}
            onClick={() => setMenu(menu === profile.id ? null : profile.id)}
          >
            <Ellipsis size={18} />
          </button>
          {menu === profile.id && (
            <div className="popover action-menu">
              {[
                [Share2, 'Share access', 'share'],
                [Pencil, 'Edit profile', 'edit'],
                [Trash2, 'Delete profile', 'delete'],
              ].map(([Icon, label, type]) => (
                <button
                  key={type}
                  className={type === 'delete' ? 'danger' : ''}
                  onClick={() => {
                    setMenu(null);
                    openDialog({ type, profile });
                  }}
                >
                  <Icon size={16} />
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function ProfileLibrary({
  state,
  openDialog,
  onGuide,
  launch,
  busy,
}) {
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('All groups');
  const [status, setStatus] = useState('Any status');
  const [display, setDisplay] = useState('list');
  const [sort, setSort] = useState('');
  const [menu, setMenu] = useState(null);
  const searchRef = useRef(null);
  useEffect(() => {
    const dismiss = (e) => {
      if (!e.target.closest('.menu-parent')) setMenu(null);
    };
    const keyboard = (e) => {
      if (e.key === 'Escape') setMenu(null);
    };
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('keydown', keyboard);
    return () => {
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('keydown', keyboard);
    };
  }, []);
  const shown = state.profiles.filter(
    (p) =>
      (group === 'All groups' || p.group === group) &&
      (status === 'Any status' || p.status === status) &&
      [p.name, p.id, p.group].some((value) =>
        value.toLowerCase().includes(search.toLowerCase().trim())
      )
  );
  if (sort)
    shown.sort(
      (a, b) => a.name.localeCompare(b.name) * (sort === 'asc' ? 1 : -1)
    );
  const groups = [...new Set(state.profiles.map((p) => p.group))].sort();
  const activeFilters =
    (group !== 'All groups' ? 1 : 0) + (status !== 'Any status' ? 1 : 0);
  return (
    <>
      <div className="page-heading">
        <h1>Browser profiles</h1>
        <button
          className="primary"
          onClick={() => openDialog({ type: 'create' })}
        >
          <Plus size={18} />
          New profile
        </button>
      </div>
      <section className="welcome">
        <div className="welcome-text">
          <h2>Your workspace, in sync.</h2>
          <p>Create, run, and share browser profiles with your team.</p>
          <button onClick={onGuide}>
            <BookOpen size={15} />
            Quick start guide
            <ArrowRight size={14} />
          </button>
        </div>
        <img className="welcome-art art-light" src="/workspace.webp" alt="" />
        <img
          className="welcome-art art-dark"
          src="/cyber-workspace.webp"
          alt=""
        />
      </section>
      <Stats state={state} />
      <section className="library" aria-label="Profile library">
        <div className="library-toolbar">
          <h2>Profile library</h2>
          <div className="tools">
            <label className="search">
              <Search size={16} />
              <input
                ref={searchRef}
                aria-label="Search profiles"
                placeholder="Search profiles…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button
                  aria-label="Clear search"
                  onClick={() => {
                    setSearch('');
                    searchRef.current?.focus();
                  }}
                >
                  <X size={14} />
                </button>
              )}
            </label>
            <div className="menu-parent">
              <button
                aria-expanded={menu === 'filters'}
                className={'filter-btn ' + (activeFilters ? 'selected' : '')}
                onClick={() => setMenu(menu === 'filters' ? null : 'filters')}
              >
                <SlidersHorizontal size={15} />
                Filters{activeFilters > 0 && <span>{activeFilters}</span>}
              </button>
              {menu === 'filters' && (
                <div className="popover filters">
                  <label>
                    Group
                    <select
                      value={group}
                      onChange={(e) => setGroup(e.target.value)}
                    >
                      {['All groups', ...groups].map((g) => (
                        <option key={g}>{g}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Status
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value)}
                    >
                      {['Any status', 'Ready', 'Running'].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    onClick={() => {
                      setGroup('All groups');
                      setStatus('Any status');
                      setMenu(null);
                    }}
                  >
                    Clear filters
                  </button>
                </div>
              )}
            </div>
            <div className="view-toggle">
              {[
                [List, 'list'],
                [LayoutGrid, 'grid'],
              ].map(([Icon, value]) => (
                <button
                  key={value}
                  aria-label={value + ' view'}
                  aria-pressed={display === value}
                  onClick={() => setDisplay(value)}
                >
                  <Icon size={16} />
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className={'profiles ' + display}>
          {display === 'list' && (
            <div className="table-head profile-layout">
              <button onClick={() => setSort(sort === 'asc' ? 'desc' : 'asc')}>
                Profile name
                {sort === 'asc' ? (
                  <ArrowDownAZ size={13} />
                ) : sort === 'desc' ? (
                  <ArrowUpAZ size={13} />
                ) : (
                  <ChevronDown size={13} />
                )}
              </button>
              <span className="id-heading">Profile ID</span>
              <span>Group</span>
              <span>Status</span>
              <span>Actions</span>
            </div>
          )}
          {shown.map((profile) => (
            <article className="profile-row profile-layout" key={profile.id}>
              <div className="identity">
                <ProfileIcon profile={profile} />
                <div>
                  <strong>{profile.name}</strong>
                  <small>MB-{profile.id.slice(0, 6).toUpperCase()}</small>
                </div>
              </div>
              <span className="profile-id">
                MB-{profile.id.slice(0, 6).toUpperCase()}
              </span>
              <div className="group-wrap">
                <span
                  className={
                    'group tone-' +
                    (Object.hasOwn(groupColors, profile.group)
                      ? groupColors[profile.group]
                      : 'slate')
                  }
                >
                  {profile.group}
                </span>
              </div>
              <span
                className={
                  'profile-status ' +
                  (profile.status === 'Running' ? 'running' : '')
                }
              >
                <i />
                {profile.status}
              </span>
              <Actions
                {...{ profile, openDialog, launch, busy, menu, setMenu }}
                running={state.sessions.find((s) => s.profileId === profile.id)}
              />
            </article>
          ))}
        </div>
        {!shown.length && (
          <div className="empty">
            <AppWindow size={29} />
            <h3>
              {state.profiles.length
                ? 'No matching profiles'
                : 'Your profile library is empty'}
            </h3>
            <p>
              {state.profiles.length
                ? 'Try another search or clear your filters.'
                : 'Create a profile or ask a teammate to share one with you.'}
            </p>
            <button
              className="filter-btn"
              onClick={() => {
                if (!state.profiles.length) openDialog({ type: 'create' });
                else {
                  setSearch('');
                  setGroup('All groups');
                  setStatus('Any status');
                }
              }}
            >
              {state.profiles.length
                ? 'Clear search and filters'
                : 'Create profile'}
            </button>
          </div>
        )}
        <div className="library-foot">
          {shown.length} of {state.profiles.length} profile
          {state.profiles.length === 1 ? '' : 's'}
        </div>
      </section>
    </>
  );
}
