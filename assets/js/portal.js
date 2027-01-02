/* File: assets/js/portal.js */
/* Client portal sign-in: email links and passkeys. Talks only to /api/portal/ on this same site. */
(function () {
  'use strict';

  var API = '/api/portal/';
  var consoleEl = document.getElementById('portal-console');
  if (!consoleEl) return;

  var $ = function (id) { return document.getElementById(id); };
  var states = ['loading', 'signin', 'sent', 'confirm', 'enroll', 'home'];
  var linkToken = '';
  var turnstileToken = '';
  var turnstileWidget = null;
  var passkeysSupported = !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.create);

  // ---------- helpers ----------

  function show(name) {
    states.forEach(function (s) { $('portal-' + s).classList.toggle('is-hidden', s !== name); });
    clearError();
  }
  function showError(msg) {
    var el = $('portal-error');
    el.textContent = msg || 'Something went wrong. Please try again.';
    el.classList.remove('is-hidden');
  }
  function clearError() { $('portal-error').classList.add('is-hidden'); }
  function busy(btn, on, label) {
    if (!btn) return;
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = label || 'Working...'; }
    else if (btn.dataset.label) { btn.textContent = btn.dataset.label; }
    btn.disabled = !!on;
  }

  function b64uToBuf(s) {
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  function bufToB64u(buf) {
    var bytes = new Uint8Array(buf), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function api(path, body) {
    var opts = { credentials: 'same-origin', headers: { 'X-Portal-Request': '1' } };
    if (body !== undefined) {
      opts.method = 'POST';
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(API + path, opts).then(function (res) {
      return res.json().catch(function () { return { ok: false, message: 'Unexpected response.' }; })
        .then(function (data) { data._status = res.status; return data; });
    }).catch(function () {
      return { ok: false, message: 'Could not reach the server. Check your connection and try again.', _status: 0 };
    });
  }

  // ---------- passkey conversions ----------

  function creationOptions(o) {
    o.challenge = b64uToBuf(o.challenge);
    o.user.id = b64uToBuf(o.user.id);
    (o.excludeCredentials || []).forEach(function (c) { c.id = b64uToBuf(c.id); });
    return o;
  }
  function requestOptions(o) {
    o.challenge = b64uToBuf(o.challenge);
    (o.allowCredentials || []).forEach(function (c) { c.id = b64uToBuf(c.id); });
    return o;
  }
  function credToJson(cred) {
    var r = cred.response, out = {
      id: cred.id,
      rawId: bufToB64u(cred.rawId),
      type: cred.type,
      clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
      authenticatorAttachment: cred.authenticatorAttachment || undefined
    };
    if (r.attestationObject) {
      out.response = {
        clientDataJSON: bufToB64u(r.clientDataJSON),
        attestationObject: bufToB64u(r.attestationObject),
        transports: r.getTransports ? r.getTransports() : []
      };
    } else {
      out.response = {
        clientDataJSON: bufToB64u(r.clientDataJSON),
        authenticatorData: bufToB64u(r.authenticatorData),
        signature: bufToB64u(r.signature),
        userHandle: r.userHandle ? bufToB64u(r.userHandle) : undefined
      };
    }
    return out;
  }
  function passkeyErrorText(err) {
    if (err && (err.name === 'NotAllowedError' || err.name === 'AbortError')) return 'The passkey request was cancelled or timed out.';
    if (err && err.name === 'InvalidStateError') return 'This device already has a passkey for your account.';
    return 'That did not work. You can try again or use an email link.';
  }

  // ---------- Turnstile (only if a site key is set) ----------

  function loadTurnstile() {
    var key = consoleEl.getAttribute('data-turnstile-sitekey');
    if (!key) return;
    window.__portalTurnstileReady = function () {
      turnstileWidget = window.turnstile.render('#portal-turnstile', {
        sitekey: key,
        callback: function (t) { turnstileToken = t; },
        'expired-callback': function () { turnstileToken = ''; },
        'error-callback': function () { turnstileToken = ''; }
      });
    };
    var s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__portalTurnstileReady';
    s.async = true; s.defer = true;
    document.head.appendChild(s);
  }
  function resetTurnstile() {
    turnstileToken = '';
    if (turnstileWidget !== null && window.turnstile) window.turnstile.reset(turnstileWidget);
  }

  // ---------- signed-in home ----------

  var me = null;

  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(typeof iso === 'number' ? iso * 1000 : iso);
    return isNaN(d) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function renderDevices(list) {
    var ul = $('portal-devices');
    ul.textContent = '';
    (list || []).forEach(function (d) {
      var li = document.createElement('li');
      li.className = 'portal-device';
      var info = document.createElement('span');
      info.textContent = d.label || 'Passkey';
      var small = document.createElement('small');
      small.textContent = 'Added ' + fmtDate(d.created_at) + (d.last_used_at ? ' · Last used ' + fmtDate(d.last_used_at) : '');
      info.appendChild(small);
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-signout-btn';
      btn.textContent = 'Remove';
      btn.addEventListener('click', function () {
        if (!window.confirm('Remove this passkey?')) return;
        api('auth/devices/remove', { credential_id: d.credential_id }).then(function (r) {
          if (!r.ok) return showError(r.message);
          loadDevices();
        });
      });
      li.appendChild(info);
      li.appendChild(btn);
      ul.appendChild(li);
    });
    $('portal-devices-empty').classList.toggle('is-hidden', !!(list && list.length));
  }

  var disposeBoard;
  function removeBoard() {
    if (disposeBoard) disposeBoard();
    disposeBoard = null;
    consoleEl.parentElement.classList.remove('has-board');
  }

  function clearAccount() {
    removeBoard();
    me = null;
    ['name', 'email-line', 'devices', 'groups', 'group-status', 'confirm-email'].forEach(function (id) {
      $('portal-' + id).textContent = '';
    });
    $('portal-confirm-form').reset();
    $('portal-start-form').reset();
    $('portal-dashboard').classList.add('is-hidden');
    $('portal-devices-empty').classList.add('is-hidden');
    $('portal-preview').classList.remove('is-hidden');
  }

  function current(account, response) {
    if (!account || account !== me) return false;
    if (response._status !== 401) return true;
    clearAccount();
    show('signin');
    return false;
  }

  function loadDevices() {
    var account = me;
    return api('auth/devices').then(function (r) {
      if (current(account, r) && r.ok) renderDevices(r.devices);
    });
  }

  function loadGroups() {
    var account = me;
    var retry = $('portal-retry');
    retry.classList.add('is-hidden');
    $('portal-group-status').textContent = 'Checking groups…';
    api('home').then(async function (r) {
      if (!current(account, r)) return;
      var enabled = r._status !== 404;
      $('portal-dashboard').classList.toggle('is-hidden', !enabled);
      $('portal-preview').classList.toggle('is-hidden', enabled);
      var list = $('portal-groups');
      removeBoard();
      list.replaceChildren();
      if (!enabled) return;
      if (!r.ok || !r.data || !Array.isArray(r.data.groups)) {
        $('portal-group-status').textContent = 'We couldn’t load your groups.';
        retry.classList.remove('is-hidden');
        return;
      }
      const cards = r.data.groups.map(group => ({
        type: 'chat', groupId: group.id, name: group.label,
        who: group.type === 'individual' ? 'You and Joe' : 'Shared group with Joe'
      }));
      for (const h of r.data.homes || []) {
        const group = r.data.groups.find(g => g.id === h.groupId);
        if (!group) continue;
        const photoUrl = '/api/portal/photo?' + new URLSearchParams({group:h.groupId,parcel:h.parcel});
        const status = h.status === 'unverified' ? 'Pending verification' : h.status.replaceAll('_',' ');
        const plan=h.plan;
        const tasks=plan?.tasks||[], milestones=plan?.milestones||[];
        const due=tasks.filter(t=>t.due);
        const late=due.filter(t=>t.due<plan.today).length;
        const finished=milestones.filter(m=>m.done).length;
        const next=[...due.map(t=>({...t,section:'Maintenance'})),
          ...milestones.filter(m=>m.due&&!m.done).map(m=>({...m,section:'Listing prep'}))]
          .sort((a,b)=>a.due.localeCompare(b.due))[0];
        const note=!plan ? (h.status==='verified'?'Plans unavailable. Refresh to try again.':'Home verification is pending. Ask Joe about this home in chat.') : '';
        const maintenance=note||(!plan.active?'Maintenance is paused.':!tasks.length?'No maintenance tasks scheduled.':
          [tasks.length+' scheduled',late?late+' overdue':''].filter(Boolean).join(' · '));
        const listing=note||(milestones.length?finished+' of '+milestones.length+' shared milestones complete':'No listing milestones shared yet.');
        cards.push({type:'home',plan,task:next?.section,detail:next && (next.due<plan.today?'Overdue':next.due===plan.today?'Today':'Up next')+' · '+next.label, groupId:h.groupId, parcel:h.parcel, name:h.address,
          city:[h.city,group.label,status].filter(Boolean).join(' · '),
          photoUrl,photo:h.hasPhoto ? photoUrl : null,canUpload:h.canUpload,
          files:h.files,sections:{Overview:group.label+' · '+status,
            Maintenance:maintenance,'Listing prep':listing,
            ...(h.files?.length ? {Documents:h.files.length+' shared'} : {})}});
      }
      const shared=cards.filter(c=>c.files?.length);
      if (shared.length) {
        cards.push({type:'files',name:'Shared files',city:shared.reduce((n,c)=>n+c.files.length,0)+' shared documents'});
      }
      let layout, saveLayout, catalog;
      if (r.data.layouts) {
        const saved = await api('layout');
        if (!current(account,saved)) return;
        if (saved.ok) {
          layout = saved.layout;
          catalog = saved.catalog;
          let revision = saved.revision;
          saveLayout = async state => {
            if (me !== account) return;
            const response = await fetch('/api/portal/layout',{
              method:'PUT',headers:{'Content-Type':'application/json','X-Portal-Request':'1'},
              body:JSON.stringify({...state,revision})
            });
            if (response.status===409) throw Error('Layout changed on another device. Reload before saving.');
            if (!response.ok) throw Error('Layout not saved. Please reload.');
            revision = (await response.json()).revision;
          };
        }
      }
      $('portal-group-status').textContent = cards.length ? '' : 'No groups are linked to your account yet.';
      if (cards.length) {
        consoleEl.parentElement.classList.add('has-board');
        const loadMetric = catalog && (async ({name,city,hub})=>{
          const response=await api('metric?'+new URLSearchParams({name,city,hub:hub||''}));
          if(!current(account,response)||!response.ok) throw Error('Metric unavailable');
          return response.data;
        });
        disposeBoard = window.mountPortalBoard(list, {cards,catalog,loadMetric,layout,saveLayout,liveChat:r.data.chat === true});
      }
    });
  }

  function showHome() {
    if (!me) return show('signin');
    loadGroups();
    $('portal-name').textContent = (me.user.first_name || 'there');
    $('portal-email-line').textContent = 'Signed in as ' + me.user.email + '.';
    $('portal-add-passkey').classList.toggle('is-hidden', !passkeysSupported);
    show('home');
    loadDevices();
  }

  function refreshMe() {
    return api('auth/me').then(function (r) {
      if (r.ok && r.authenticated) { me = r; return true; }
      me = null; return false;
    });
  }

  // ---------- flows ----------

  function startFlow(e) {
    e.preventDefault();
    clearError();
    var email = $('portal-email').value.trim();
    if (!email) return;
    var btn = $('portal-start-btn');
    busy(btn, true, 'Sending...');
    api('auth/start', {
      email: email,
      first_name: $('portal-first').value.trim(),
      last_name: $('portal-last').value.trim(),
      turnstile_token: turnstileToken
    }).then(function (r) {
      busy(btn, false);
      resetTurnstile();
      if (r.ok) return show('sent');
      showError(r.message);
    });
  }

  function peekLink(token) {
    api('auth/peek', { token: token }).then(function (r) {
      if (!r.ok) { show('signin'); return showError(r.message); }
      linkToken = token;
      $('portal-confirm-email').textContent = r.email;
      $('portal-confirm-first').value = r.first_name || '';
      $('portal-confirm-last').value = r.last_name || '';
      $('portal-confirm-names').classList.toggle('is-hidden', !r.needs_name);
      var old = $('portal-marketing');
      if (old) old.remove();
      if (!r.existing && r.marketing && r.marketing.text) {
        var label = document.createElement('label');
        label.id = 'portal-marketing';
        var check = document.createElement('input');
        check.type = 'checkbox';
        check.id = 'portal-opt-in';
        check.value = r.marketing.version;
        label.append(check, document.createTextNode(' ' + r.marketing.text + ' (Optional)'));
        $('portal-confirm-btn').before(label);
      }
      show('confirm');
    });
  }

  function confirmFlow(e) {
    e.preventDefault();
    clearError();
    var btn = $('portal-confirm-btn');
    busy(btn, true, 'Signing in...');
    api('auth/redeem', {
      token: linkToken,
      marketing_opt_in: !!$('portal-opt-in') && $('portal-opt-in').checked,
      marketing_version: $('portal-opt-in') ? $('portal-opt-in').value : null,
      first_name: $('portal-confirm-first').value.trim(),
      last_name: $('portal-confirm-last').value.trim()
    }).then(function (r) {
      busy(btn, false);
      if (r.needs_name) {
        $('portal-confirm-names').classList.remove('is-hidden');
        return showError(r.message);
      }
      if (!r.ok) { show('signin'); return showError(r.message); }
      linkToken = '';
      refreshMe().then(function (ok) {
        if (!ok) { show('signin'); return showError('Sign-in did not stick. Please try again.'); }
        if (passkeysSupported && !r.passkey_count) show('enroll');
        else showHome();
      });
    });
  }

  function enrollPasskey(btn, done) {
    clearError();
    busy(btn, true, 'Waiting for your device...');
    api('auth/passkey/register/options', {}).then(function (r) {
      if (!r.ok) { busy(btn, false); return showError(r.message); }
      return navigator.credentials.create({ publicKey: creationOptions(r.options) }).then(function (cred) {
        return api('auth/passkey/register/verify', { response: credToJson(cred), label: guessLabel() });
      }).then(function (v) {
        busy(btn, false);
        if (!v.ok) return showError(v.message);
        return refreshMe().then(function () { done(); });
      });
    }).catch(function (err) {
      busy(btn, false);
      showError(passkeyErrorText(err));
    });
  }

  function guessLabel() {
    var ua = navigator.userAgent || '';
    var os = /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'This device';
    var br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : '';
    return (os + (br ? ' · ' + br : '')).slice(0, 40);
  }

  function passkeyLogin() {
    clearError();
    var btn = $('portal-passkey-login-btn');
    busy(btn, true, 'Waiting for your device...');
    api('auth/passkey/login/options', {}).then(function (r) {
      if (!r.ok) { busy(btn, false); return showError(r.message); }
      return navigator.credentials.get({ publicKey: requestOptions(r.options) }).then(function (cred) {
        return api('auth/passkey/login/verify', { response: credToJson(cred) });
      }).then(function (v) {
        busy(btn, false);
        if (!v.ok) return showError(v.message);
        return refreshMe().then(function (ok) { if (ok) showHome(); else showError('Sign-in did not stick. Please try again.'); });
      });
    }).catch(function (err) {
      busy(btn, false);
      showError(passkeyErrorText(err));
    });
  }

  function signOut(everywhere) {
    clearAccount();
    show('loading');
    api(everywhere ? 'auth/logout-all' : 'auth/logout', {}).then(function (r) {
      if (!r.ok && r._status !== 401) {
        return refreshMe().then(function (ok) {
          if (ok) showHome();
          else show('signin');
          showError('We couldn’t confirm sign-out. Check your connection and try again.');
        });
      }
      show('signin');
    });
  }

  // Hide private content before caching or switching tabs. Recheck the cookie
  // when returning because another tab may have signed in as someone else.
  var suspended = false;
  function suspendHome() {
    if ($('portal-home').classList.contains('is-hidden')) return;
    suspended = true;
    clearAccount();
    show('loading');
  }
  function resumeHome() {
    if (!suspended || document.hidden) return;
    suspended = false;
    refreshMe().then(function (ok) {
      if (ok) showHome();
      else show('signin');
    });
  }
  window.addEventListener('pagehide', suspendHome);
  window.addEventListener('pageshow', resumeHome);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) suspendHome();
    else resumeHome();
  });

  // ---------- wire up ----------
  $('portal-retry').addEventListener('click', loadGroups);

  $('portal-start-form').addEventListener('submit', startFlow);
  $('portal-confirm-form').addEventListener('submit', confirmFlow);
  $('portal-sent-back').addEventListener('click', function () { show('signin'); });
  $('portal-passkey-login-btn').addEventListener('click', passkeyLogin);
  $('portal-enroll-btn').addEventListener('click', function () { enrollPasskey($('portal-enroll-btn'), showHome); });
  $('portal-enroll-skip').addEventListener('click', showHome);
  $('portal-add-passkey').addEventListener('click', function () {
    enrollPasskey($('portal-add-passkey'), function () { loadDevices(); });
  });
  $('portal-signout').addEventListener('click', function () { signOut(false); });
  $('portal-signout-all').addEventListener('click', function () {
    if (window.confirm('Sign out on every device?')) signOut(true);
  });

  if (!passkeysSupported) {
    $('portal-enroll-unsupported').classList.remove('is-hidden');
    $('portal-enroll-btn').classList.add('is-hidden');
  } else {
    $('portal-passkey-login-wrap').classList.remove('is-hidden');
  }

  loadTurnstile();

  // The sign-in token rides in the URL fragment so it never reaches a server log.
  var hash = window.location.hash || '';
  var m = /^#t=([A-Za-z0-9_-]{16,200})$/.exec(hash);
  if (m) {
    history.replaceState(null, '', window.location.pathname);
    peekLink(m[1]);
    return;
  }

  refreshMe().then(function (ok) {
    if (ok) showHome();
    else show('signin');
  });
})();
