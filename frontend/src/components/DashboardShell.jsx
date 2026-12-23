import React, { useEffect, useRef, useState } from 'react';
import { BrandLogo } from './BrandLogo.jsx';
import { Icon } from './Icons.jsx';
import { RoleBadge, ROLE_META } from './DashboardShared.jsx';
import { Avatar } from './Avatar.jsx';
import { timeAgo } from '../ui.jsx';

const SIDEBAR_STORAGE_KEY = 'sec_sidebar_collapsed';

export function DashboardShell({
  user,
  route,
  go,
  navGroups,
  mobileTabs,
  notifications = [],
  unreadCount = 0,
  onMarkAllRead,
  onLogout,
  pageTitle,
  canOpenProfile = false,
  children,
}) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const notifRef = useRef(null);
  const profileRef = useRef(null);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      } catch {}
      return next;
    });
  };

  useEffect(() => {
    const onDocClick = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target)) setProfileOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setProfileOpen(false);
        setMobileOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    setMobileOpen(false);
    setNotifOpen(false);
    setProfileOpen(false);
  }, [route]);

  const navigate = (r) => {
    go(r);
    setMobileOpen(false);
  };

  const recentNotifs = [...notifications]
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .slice(0, 5);

  const isElderly = user.role === 'elderly';

  const renderNavContent = (isCompact = false) => (
    <div className="flex flex-col h-full">
      {/* Brand header */}
      <div className={`flex items-center ${isCompact ? 'justify-center px-2' : 'justify-between px-4'} h-16 border-b border-white/10 shrink-0`}>
        <button
          type="button"
          onClick={() => navigate('dashboard')}
          className="flex items-center gap-2.5 min-w-0 rounded-xl focus-visible:outline-brand-mint"
          aria-label="Go to dashboard"
        >
          {isCompact ? (
            <BrandLogo variant="mark" size={34} decorative />
          ) : (
            <BrandLogo variant="full" theme="dark" size="sm" decorative />
          )}
        </button>
        {!isCompact && mobileOpen && (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-xl text-brand-mint hover:bg-white/10"
          >
            <Icon name="close" className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Grouped navigation */}
      <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-5" aria-label="Main navigation">
        {navGroups.map((group) => (
          <div key={group.label}>
            {!isCompact && (
              <p className="px-3 mb-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-brand-mint/60">
                {group.label}
              </p>
            )}
            <ul className="space-y-1">
              {group.items.map((item) => {
                const active = route === item.id;
                const badgeVal = item.id === 'notifications' && unreadCount > 0 ? unreadCount : null;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => navigate(item.id)}
                      title={isCompact ? item.label : undefined}
                      aria-current={active ? 'page' : undefined}
                      className={`group relative w-full flex items-center ${
                        isCompact ? 'justify-center px-2' : 'gap-3 px-3'
                      } rounded-xl font-semibold transition-colors duration-150 ${
                        isElderly ? 'min-h-[48px] text-[15px]' : 'min-h-[44px] text-[14px]'
                      } ${
                        active
                          ? 'bg-white text-brand-forest shadow-sm'
                          : 'text-emerald-50/90 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <Icon
                        name={item.icon}
                        className={`w-[19px] h-[19px] ${active ? 'text-primary' : 'text-brand-mint/85 group-hover:text-white'}`}
                      />
                      {!isCompact && <span className="truncate flex-1 text-left">{item.label}</span>}
                      {!isCompact && badgeVal !== null && (
                        <span
                          className={`inline-flex min-w-[22px] h-[22px] items-center justify-center rounded-full px-1.5 text-xs font-extrabold tabular-nums ${
                            active ? 'bg-danger text-white' : 'bg-accent text-brand-forest'
                          }`}
                        >
                          {badgeVal > 99 ? '99+' : badgeVal}
                        </span>
                      )}
                      {isCompact && badgeVal !== null && (
                        <span className="absolute top-1.5 right-1.5 h-2.5 w-2.5 rounded-full bg-accent ring-2 ring-brand-forest" aria-label={`${badgeVal} unread`} />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Bottom user summary + logout */}
      <div className={`border-t border-white/10 p-3 shrink-0 ${isCompact ? 'flex flex-col items-center gap-2' : 'space-y-2.5'}`}>
        {!isCompact && (
          <div className="flex items-center gap-3 rounded-xl bg-white/8 px-3 py-2.5">
            <Avatar name={user.name} src={user.avatar_url} alt="" className="h-9 w-9 rounded-full bg-brand-mint text-brand-forest text-sm" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-white truncate">{user.name}</p>
              <p className="text-xs text-brand-mint/80 truncate">{ROLE_META[user.role]?.label || user.role}</p>
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={onLogout}
          title={isCompact ? 'Log out' : undefined}
          className={`w-full flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 text-white font-semibold transition-colors ${
            isCompact ? 'h-11 w-11' : 'min-h-[44px] px-3 text-sm'
          }`}
          aria-label="Log out"
        >
          <Icon name="logout" className="w-4 h-4 text-brand-mint" />
          {!isCompact && <span>Log out</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen overflow-x-clip bg-brand-canvas lg:flex">
      {/* Desktop collapsible sidebar */}
      <aside
        className={`hidden lg:flex lg:flex-col shrink-0 bg-brand-forest text-white sticky top-0 h-screen transition-[width] duration-200 border-r border-brand-forest ${
          collapsed ? 'w-[76px]' : 'w-[264px]'
        }`}
      >
        {renderNavContent(collapsed)}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div
            className="fixed inset-0 bg-brand-forest/55 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-[280px] max-w-[85vw] bg-brand-forest text-white h-full shadow-elevated">
            {renderNavContent(false)}
          </aside>
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 min-h-[4rem] py-2 bg-white/95 backdrop-blur border-b border-brand-border px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {/* Mobile menu button */}
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-xl border border-brand-border bg-white text-brand-forest hover:bg-brand-canvas"
            >
              <Icon name="menu" className="w-5 h-5" />
            </button>

            {/* Desktop collapse button */}
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden lg:inline-flex h-9 w-9 items-center justify-center rounded-lg border border-brand-border bg-white text-brand-muted hover:text-brand-forest hover:bg-brand-canvas transition-colors"
            >
              <Icon name="panelLeft" className="w-[18px] h-[18px]" />
            </button>

            {/* Breadcrumb / page title */}
            <div className="min-w-0">
              <div className="hidden sm:flex items-center gap-1.5 text-xs font-medium text-brand-muted">
                <span>Smart Elderly Care</span>
                <Icon name="chevronRight" className="w-3.5 h-3.5" />
                <span className="truncate">{ROLE_META[user.role]?.short || user.role}</span>
              </div>
              <h1 className="text-base sm:text-lg font-extrabold text-brand-forest truncate leading-tight">
                {pageTitle}
              </h1>
            </div>
          </div>

          {/* Right actions: notifications + user menu */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="hidden md:block">
              <RoleBadge role={user.role} />
            </div>

            {/* Notifications popover */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                }}
                aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
                aria-expanded={notifOpen}
                className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl border border-brand-border bg-white text-brand-forest hover:bg-brand-canvas transition-colors"
              >
                <Icon name="bell" className="w-[19px] h-[19px]" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 inline-flex min-w-[20px] h-[20px] items-center justify-center rounded-full bg-danger px-1 text-[11px] font-extrabold text-white tabular-nums ring-2 ring-white">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-2rem)] rounded-2xl border border-brand-border bg-white shadow-elevated overflow-hidden z-40">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-brand-border bg-brand-canvas/50">
                    <span className="font-bold text-sm text-brand-forest">
                      Notifications {unreadCount > 0 && <span className="text-brand-muted font-medium">({unreadCount} unread)</span>}
                    </span>
                    {unreadCount > 0 && onMarkAllRead && (
                      <button
                        type="button"
                        onClick={onMarkAllRead}
                        className="text-xs font-bold text-primary hover:text-brand-teal-dark"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-brand-border/60">
                    {recentNotifs.length ? (
                      recentNotifs.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => navigate('notifications')}
                          className={`w-full text-left px-4 py-3 hover:bg-brand-canvas/60 transition-colors ${
                            n.status === 'unread' ? 'bg-brand-mint/20' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-bold text-brand-forest leading-snug">{n.title}</p>
                            {n.status === 'unread' && (
                              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />
                            )}
                          </div>
                          <p className="text-xs text-brand-muted mt-0.5 line-clamp-2">{n.message}</p>
                          <p className="text-[11px] text-brand-muted/80 mt-1">{timeAgo(n.created_at)}</p>
                        </button>
                      ))
                    ) : (
                      <p className="px-4 py-8 text-center text-sm text-brand-muted">No notifications yet.</p>
                    )}
                  </div>
                  <div className="border-t border-brand-border px-4 py-2.5 bg-brand-canvas/40">
                    <button
                      type="button"
                      onClick={() => navigate('notifications')}
                      className="w-full text-center text-sm font-bold text-primary hover:text-brand-teal-dark py-1"
                    >
                      View all notifications
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* User profile dropdown */}
            <div className="relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
                }}
                aria-expanded={profileOpen}
                aria-label="Open profile menu"
                className="inline-flex items-center gap-2 rounded-xl border border-brand-border bg-white pl-1.5 pr-2.5 py-1 hover:bg-brand-canvas transition-colors"
              >
                <Avatar name={user.name} src={user.avatar_url} alt="" className="h-8 w-8 rounded-lg bg-brand-forest text-white text-xs" />
                <span className="hidden sm:block text-left min-w-0 max-w-[130px]">
                  <span className="block text-sm font-bold text-brand-forest truncate leading-tight">
                    {user.name}
                  </span>
                  <span className="block text-[11px] text-brand-muted truncate leading-tight">
                    {user.email}
                  </span>
                </span>
                <Icon name="chevronDown" className="w-4 h-4 text-brand-muted hidden sm:block" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-60 rounded-2xl border border-brand-border bg-white shadow-elevated overflow-hidden z-40">
                  <div className="px-4 py-3 border-b border-brand-border bg-brand-canvas/50">
                    <div className="flex items-center gap-3">
                      <Avatar name={user.name} src={user.avatar_url} alt="" className="h-11 w-11 rounded-full bg-brand-forest text-white text-sm" />
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-brand-forest truncate">{user.name}</p>
                        <p className="text-xs text-brand-muted truncate">{user.email}</p>
                      </div>
                    </div>
                    <div className="mt-2">
                      <RoleBadge role={user.role} />
                    </div>
                  </div>
                  <div className="p-1.5 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => navigate('dashboard')}
                      className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-brand-forest hover:bg-brand-canvas"
                    >
                      <Icon name="home" className="w-4 h-4 text-brand-muted" /> Dashboard
                    </button>
                    {canOpenProfile && (
                      <button
                        type="button"
                        onClick={() => navigate('profile')}
                        className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-brand-forest hover:bg-brand-canvas"
                      >
                        <Icon name="user" className="w-4 h-4 text-brand-muted" /> {user.role === 'caregiver' ? 'My Profile' : 'Profile & Contacts'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => navigate('notifications')}
                      className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-brand-forest hover:bg-brand-canvas"
                    >
                      <Icon name="bell" className="w-4 h-4 text-brand-muted" /> Notification Preferences
                    </button>
                  </div>
                  <div className="border-t border-brand-border p-1.5">
                    <button
                      type="button"
                      onClick={onLogout}
                      className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-bold text-danger hover:bg-red-50"
                    >
                      <Icon name="logout" className="w-4 h-4" /> Log out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page content */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-5 sm:py-6 pb-24 lg:pb-8 w-full max-w-[1440px] mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile bottom tab bar */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 bg-white/95 backdrop-blur border-t border-brand-border shadow-elevated z-30 grid"
        style={{ gridTemplateColumns: `repeat(${mobileTabs.length}, 1fr)` }}
        aria-label="Mobile quick navigation"
      >
        {mobileTabs.map((tab) => {
          const active = tab.id === 'more' ? mobileOpen : route === tab.id;
          const badgeVal = tab.id === 'notifications' && unreadCount > 0 ? unreadCount : null;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => (tab.id === 'more' ? setMobileOpen(true) : navigate(tab.id))}
              aria-current={active && tab.id !== 'more' ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-1 py-2 min-h-[62px] text-[11px] font-bold transition-colors ${
                active ? 'text-primary' : 'text-brand-muted hover:text-brand-forest'
              }`}
            >
              {active && <span className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-primary" aria-hidden="true" />}
              <span className="relative">
                <Icon name={tab.icon} className="w-5 h-5" />
                {badgeVal !== null && (
                  <span className="absolute -top-1.5 -right-2.5 inline-flex min-w-[17px] h-[17px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-extrabold text-white tabular-nums">
                    {badgeVal > 9 ? '9+' : badgeVal}
                  </span>
                )}
              </span>
              <span className="truncate max-w-full px-1">{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export default DashboardShell;
