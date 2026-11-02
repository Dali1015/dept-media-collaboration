// 只复用当前进程中服务端已确认的身份，不读取持久化缓存或任意 globalData.session。
const FRESH_MS = 30000;

function state() {
  const app = getApp();
  if (!app._sessionState)
    app._sessionState = {
      profile: null,
      checkedAt: 0,
      revision: 0,
      pending: null,
      listeners: new Set(),
      redirected: false
    };
  return app._sessionState;
}

function identityKey(profile) {
  return profile
    ? JSON.stringify([
        profile.memberId,
        (profile.roles || []).slice().sort(),
        Object.keys(profile.capabilities)
          .sort()
          .map((key) => [key, profile.capabilities[key]])
      ])
    : '';
}

function remember(profile) {
  const current = state();
  current.profile = profile || null;
  current.checkedAt = profile ? Date.now() : 0;
  current.revision += 1;
  if (profile) current.redirected = false;
  const app = getApp();
  app.globalData = app.globalData || {};
  app.globalData.session = current.profile;
  current.listeners.forEach((listener) => listener('profile', current.profile));
}

function invalidate() {
  const first = !state().redirected;
  remember(null);
  state().redirected = true;
  return first;
}

function markStale() {
  const current = state();
  current.checkedAt = 0;
  current.listeners.forEach((listener) => listener('stale', current.profile));
}

function isFresh() {
  const current = state();
  return !!current.profile && current.checkedAt > 0 && Date.now() - current.checkedAt < FRESH_MS;
}

function subscribe(listener) {
  const current = state();
  current.listeners.add(listener);
  return () => current.listeners.delete(listener);
}

module.exports = { state, remember, invalidate, markStale, identityKey, isFresh, subscribe };
