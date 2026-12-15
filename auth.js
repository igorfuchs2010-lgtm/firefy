/* ============================================================
   FIREFY — Google login (OAuth 2.0) + account UI
   - Um clique em "Continuar com Google" abre o seletor de contas
     do Google no navegador do sistema e volta para o app.
   - Autorização oficial (Authorization Code + PKCE). O Firefy
     nunca vê a senha; recebe só nome, e-mail e foto.
   - O servidor local do Firefy.exe faz a troca do código pelo
     token (sem CORS), e abre o navegador do sistema.
   ============================================================ */
(function () {
  'use strict';

  var CFG_KEY = 'firefy_google_config';
  var SESSION_KEY = 'firefy_google_session';
  var PENDING_KEY = 'firefy_google_pending';
  var WELCOME_KEY = 'firefy_welcome_done';
  var SCOPES = 'openid email profile https://www.googleapis.com/auth/youtube.readonly';
  var HOSTED_CFG = 'google-client.json';

  var $ = function (id) { return document.getElementById(id); };

  function readJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var val = JSON.parse(raw);
      return val == null ? fallback : val;
    } catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
  }
  function removeKey(key) {
    try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  // -------------------- FIRST-RUN GATE --------------------
  var gateFocusTimer = null;
  function welcomeDone() {
    try { return localStorage.getItem(WELCOME_KEY) === '1'; } catch (e) { return false; }
  }
  function markWelcomeDone() {
    try { localStorage.setItem(WELCOME_KEY, '1'); } catch (e) { /* ignore */ }
  }
  function updateGate() {
    var gate = $('welcomeGate');
    if (!gate) return;
    var show = !getSession() && !welcomeDone();
    gate.hidden = !show;
    document.body.classList.toggle('welcome-open', show);
    clearTimeout(gateFocusTimer);
    if (show && !signingIn) {
      gateFocusTimer = setTimeout(function () {
        var btn = $(HOSTED ? 'btnGuest' : 'btnGateGoogle');
        var modal = $('profileModal');
        var modalOpen = modal && !modal.hidden;
        if (btn && !gate.hidden && !modalOpen) {
          try { btn.focus({ preventScroll: true }); } catch (e) { try { btn.focus(); } catch (e2) { } }
        }
      }, 90);
    }
  }
  function applyHostedMode() {
    if (!HOSTED) return;
    document.body.classList.add('firefy-hosted');
    var gateBtn = $('btnGateGoogle');
    if (gateBtn) gateBtn.hidden = true;
    var modalBtn = $('btnGoogleSignIn');
    if (modalBtn) modalBtn.hidden = true;
    var setup = $('btnShowSetup');
    if (setup) setup.hidden = true;
    var gateSub = document.querySelector('.welcome-subtitle');
    if (gateSub) {
      gateSub.textContent = 'Você está na versão web do Firefy. Entre como visitante para ouvir agora — o login Google fica no app para desktop.';
    }
    var welcomeText = document.querySelector('#accountSignedOut .account-welcome-text');
    if (welcomeText) {
      welcomeText.textContent = 'Na versão web o Firefy funciona no modo visitante. O login Google está disponível apenas no app para desktop (Firefy.exe).';
    }
    var privacy = document.querySelector('#accountSignedOut .account-privacy');
    if (privacy) {
      privacy.textContent = 'Sua biblioteca, curtidas e downloads ficam salvos só neste navegador.';
    }
    var guest = $('btnGuest');
    if (guest) guest.textContent = 'Continuar como visitante';
  }
  function continueAsGuest() {
    markWelcomeDone();
    applyProfileUI(getSession());
    setStatus('');
    toast('Modo visitante. Entre quando quiser em Sua conta.');
    var search = $('searchInput');
    if (search && search.focus) {
      try { search.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
  }

  function toast(msg) {
    var el = document.querySelector('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      document.body.appendChild(el);
      el.style.cssText = 'position:fixed;left:50%;bottom:110px;transform:translateX(-50%) translateY(10px);' +
        'background:rgba(40,28,28,.96);color:#f6f1ec;padding:12px 18px;border-radius:10px;' +
        'border:1px solid rgba(255,120,60,.25);box-shadow:0 10px 30px rgba(0,0,0,.4);font-size:13px;' +
        'font-weight:600;z-index:200;opacity:0;transition:all .2s ease;pointer-events:none;' +
        'max-width:80vw;text-align:center';
    }
    el.textContent = msg;
    requestAnimationFrame(function () {
      el.style.opacity = '1';
      el.style.transform = 'translateX(-50%) translateY(0)';
    });
    clearTimeout(el._t);
    el._t = setTimeout(function () {
      el.style.opacity = '0';
      el.style.transform = 'translateX(-50%) translateY(10px)';
    }, 3000);
  }

  // -------------------- CREDENTIALS --------------------
  // Accepts the JSON file downloaded from Google Cloud Console, either
  // {"web":{...}}, {"installed":{...}}, {"clientId":...} or google-client.json.
  function normalizeCredentials(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var src = raw.web || raw.installed || raw.google || raw;
    if (!src || typeof src !== 'object') return null;
    var type = raw.web ? 'web' : (raw.installed ? 'installed' : String(src.type || src.client_type || src.clientType || 'web'));
    var clientId = String(src.client_id || src.clientId || '').trim();
    var clientSecret = String(src.client_secret || src.clientSecret || '').trim();
    var redirects = src.redirect_uris || src.redirectUris || [];
    if (!Array.isArray(redirects)) redirects = [];
    redirects = redirects.map(function (r) { return String(r || '').trim(); }).filter(Boolean);
    if (!clientId) return null;
    return { clientId: clientId, clientSecret: clientSecret, redirectUris: redirects, type: type };
  }

  function getConfig() {
    var cfg = normalizeCredentials(readJSON(CFG_KEY, null));
    return cfg || { clientId: '', clientSecret: '', redirectUris: [], type: 'web' };
  }
  function saveConfig(cfg) {
    writeJSON(CFG_KEY, {
      clientId: cfg.clientId || '',
      clientSecret: cfg.clientSecret || '',
      redirectUris: cfg.redirectUris || [],
      type: cfg.type || 'web'
    });
  }
  function isValidClientId(id) {
    return /\.apps\.googleusercontent\.com$/i.test(String(id || '').trim());
  }

  var hostedPromise = null;

  function loadHostedConfig() {
    if (hostedPromise) return hostedPromise;
    hostedPromise = Promise.resolve(null);
    if (HOSTED) return hostedPromise;
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return hostedPromise;
    hostedPromise = fetch(HOSTED_CFG, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) return null;
        return res.json();
      })
      .then(function (json) { return normalizeCredentials(json); })
      .catch(function () { return null; });
    return hostedPromise;
  }

  // The host app (Firefy.exe) serves the page over http://localhost:<port>.
  var origin = (location.protocol === 'http:' || location.protocol === 'https:')
    ? location.origin
    : 'http://localhost:47821';

  // Versão publicada na web (GitHub Pages e afins): sem o servidor local do
  // Firefy.exe o login Google não funciona, então o app abre em modo visitante.
  var HOSTED = (location.protocol === 'http:' || location.protocol === 'https:') &&
    !/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname);

  // Desktop/installed clients use Google's loopback redirect (http://localhost:<port>).
  // Web clients use the exact redirect URI registered in Google Cloud.
  function redirectUriFor(cfg) {
    cfg = cfg || getConfig();
    if (cfg.type === 'installed') return origin;
    var known = cfg.redirectUris || [];
    for (var i = 0; i < known.length; i++) {
      if (known[i].indexOf(origin) === 0) return known[i];
    }
    return origin + '/oauth2callback';
  }

  var runningInApp = false;

  // -------------------- SESSION --------------------
  function getSession() {
    var s = readJSON(SESSION_KEY, null);
    if (!s || !s.email) return null;
    return s;
  }
  function saveSession(session) { writeJSON(SESSION_KEY, session); }
  function clearSession() { removeKey(SESSION_KEY); }

  // Avisa o app (app.js) quando a conta entra/sai, para atualizar a aba YouTube.
  function emitAuth(session) {
    try {
      document.dispatchEvent(new CustomEvent('firefy-auth', { detail: { session: session || null } }));
    } catch (e) { /* ignore */ }
  }

  // Token para a YouTube Data API (sem chave de API). Retorna { token } ou { error }.
  // O token do Google dura ~1h; quando vence, é preciso entrar de novo.
  function youtubeToken() {
    var s = getSession();
    if (!s) return { error: 'NO_SESSION' };
    var hasYt = s.hasYt || String(s.scope || '').indexOf('youtube.readonly') >= 0;
    if (!hasYt) return { error: 'NEED_SCOPE' };
    if (!s.accessToken) return { error: 'NO_TOKEN' };
    if (s.expiresAt && Date.now() > (Number(s.expiresAt) - 60000)) return { error: 'EXPIRED' };
    return { token: s.accessToken, email: s.email || '' };
  }

  function initialsFor(name, email) {
    var base = (name || email || 'F').trim();
    var parts = base.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return base.slice(0, 1).toUpperCase();
  }
  function firstName(name, email) {
    var n = (name || '').trim();
    if (n) return n.split(/\s+/)[0];
    if (email) return email.split('@')[0];
    return 'Firefy';
  }

  function applyProfileUI(session) {
    var avatar = $('profileAvatar');
    var nameEl = $('profileName');
    var statusEl = $('profileStatus');
    var bigAvatar = $('profileBigAvatar');
    var bigName = $('profileBigName');
    var bigEmail = $('profileBigEmail');
    var signedOut = $('accountSignedOut');
    var signedIn = $('accountSignedIn');
    var configBox = $('googleConfig');

    if (session) {
      var ini = initialsFor(session.name, session.email);
      if (avatar) {
        avatar.textContent = ini;
        avatar.classList.add('signed-in');
        if (session.picture) {
          avatar.style.backgroundImage = 'url(' + JSON.stringify(session.picture) + ')';
          avatar.classList.add('has-photo');
        } else {
          avatar.style.backgroundImage = '';
          avatar.classList.remove('has-photo');
        }
      }
      if (nameEl) nameEl.textContent = firstName(session.name, session.email);
      if (statusEl) statusEl.classList.add('online');

      if (bigAvatar) {
        bigAvatar.innerHTML = '';
        if (session.picture) {
          var img = document.createElement('img');
          img.src = session.picture;
          img.alt = '';
          img.referrerPolicy = 'no-referrer';
          bigAvatar.appendChild(img);
        } else {
          bigAvatar.textContent = ini;
        }
        bigAvatar.classList.add('signed-in');
      }
      if (bigName) bigName.textContent = session.name || firstName(session.name, session.email);
      if (bigEmail) bigEmail.textContent = session.email;
      if (signedOut) signedOut.hidden = true;
      if (signedIn) signedIn.hidden = false;
      if (configBox) configBox.hidden = true;
    } else {
      if (avatar) {
        avatar.textContent = 'F';
        avatar.classList.remove('signed-in', 'has-photo');
        avatar.style.backgroundImage = '';
      }
      if (nameEl) nameEl.textContent = 'Firefy';
      if (statusEl) statusEl.classList.remove('online');

      if (bigAvatar) {
        bigAvatar.innerHTML = '';
        bigAvatar.textContent = 'F';
        bigAvatar.classList.remove('signed-in');
      }
      if (bigName) bigName.textContent = 'Visitante';
      if (bigEmail) bigEmail.textContent = 'Entre com sua conta Google para personalizar o Firefy.';
      if (signedOut) signedOut.hidden = false;
      if (signedIn) signedIn.hidden = true;
      if (configBox) configBox.hidden = true;
    }
    updateSetupLink();
    renderConfigInputs();
    updateGate();
  }

  function updateSetupLink() {
    var link = $('btnShowSetup');
    if (!link) return;
    link.textContent = getConfig().clientId
      ? 'Reconfigurar login Google'
      : 'Ativar login Google neste dispositivo';
  }

  function renderConfigInputs() {
    var cfg = getConfig();
    var idInput = $('googleClientIdInput');
    var secretInput = $('googleClientSecretInput');
    if (idInput && !idInput.value) idInput.value = cfg.clientId;
    if (secretInput && !secretInput.value) secretInput.value = cfg.clientSecret;

    var originEl = $('googleOrigin');
    var redirectEl = $('googleRedirect');
    if (originEl) originEl.textContent = origin;
    if (redirectEl) redirectEl.textContent = redirectUriFor(cfg);
  }

  var statusTimer = null;
  function statusBase(el) {
    return el && el.id === 'gateStatus' ? 'account-status welcome-status' : 'account-status';
  }
  function setStatus(msg, kind) {
    var els = [$('accountStatus'), $('gateStatus')];
    clearTimeout(statusTimer);
    els.forEach(function (el) {
      if (!el) return;
      var base = statusBase(el);
      if (!msg) {
        el.textContent = '';
        el.className = base;
        return;
      }
      el.textContent = msg;
      el.className = base + ' show' + (kind ? ' ' + kind : '');
    });
    if (msg && kind === 'ok') {
      statusTimer = setTimeout(function () {
        els.forEach(function (el) {
          if (!el) return;
          el.textContent = '';
          el.className = statusBase(el);
        });
      }, 6000);
    }
  }

  function setBusy(busy, label) {
    var btn = $('btnGoogleSignIn');
    if (btn) {
      btn.disabled = !!busy;
      btn.classList.toggle('is-busy', !!busy);
    }
    var lbl = $('googleBtnLabel');
    if (lbl) lbl.textContent = label || (busy ? 'Abrindo o Google…' : 'Continuar com Google');
    var gateBtn = $('btnGateGoogle');
    if (gateBtn) {
      gateBtn.disabled = !!busy;
      gateBtn.classList.toggle('is-busy', !!busy);
    }
    var gateLbl = $('gateGoogleLabel');
    if (gateLbl) gateLbl.textContent = label || (busy ? 'Abrindo o Google…' : 'Continuar com Google');
    var cancel = $('btnCancelAuth');
    if (cancel) cancel.hidden = !busy;
    var gateCancel = $('btnGateCancel');
    if (gateCancel) gateCancel.hidden = !busy;
    var guestBtn = $('btnGuest');
    if (guestBtn) guestBtn.hidden = !!busy;
    var link = $('btnShowSetup');
    if (link) link.disabled = !!busy;
    var switchBtn = $('btnSwitchAccount');
    if (switchBtn) {
      switchBtn.disabled = !!busy;
      switchBtn.textContent = busy ? 'Abrindo o Google…' : 'Trocar de conta';
    }
  }

  // -------------------- MODAL --------------------
  function openModal() {
    var modal = $('profileModal');
    if (!modal) return;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    var modalBox = modal.querySelector('.modal');
    if (modalBox) modalBox.classList.remove('setup-mode');
    var setupBox = $('googleConfig');
    if (setupBox) setupBox.hidden = true;
    if (!signingIn) setStatus('');
    applyProfileUI(getSession());
    var close = $('btnProfileClose');
    if (close) close.focus();
  }
  function closeModal() {
    var modal = $('profileModal');
    if (!modal) return;
    if (signingIn) cancelSignIn(true);
    modal.hidden = true;
    document.body.classList.remove('modal-open');
    updateGate();
  }

  function showSetup(show) {
    var box = $('googleConfig');
    if (!box) return;
    var modal = $('profileModal');
    var modalBox = modal ? modal.querySelector('.modal') : null;
    box.hidden = !show;
    if (modalBox) modalBox.classList.toggle('setup-mode', !!show);
    if (show) {
      renderConfigInputs();
      if (modal) modal.scrollTop = 0;
      if (modalBox) modalBox.scrollTop = 0;
      var idInput = $('googleClientIdInput');
      if (idInput && !idInput.value) idInput.focus();
    }
  }

  // -------------------- PKCE HELPERS --------------------
  function randomString(bytes) {
    var arr = new Uint8Array(bytes);
    var c = window.crypto || window.msCrypto;
    if (c && c.getRandomValues) c.getRandomValues(arr);
    else for (var j = 0; j < arr.length; j++) arr[j] = Math.floor(Math.random() * 256);
    var out = '';
    for (var i = 0; i < arr.length; i++) out += ('0' + arr[i].toString(16)).slice(-2);
    return out;
  }
  function base64UrlFromBytes(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function sha256Challenge(verifier) {
    if (!(window.crypto && window.crypto.subtle && window.crypto.subtle.digest)) {
      return Promise.resolve(null);
    }
    var data = new TextEncoder().encode(verifier);
    return window.crypto.subtle.digest('SHA-256', data).then(function (buf) {
      return base64UrlFromBytes(new Uint8Array(buf));
    }).catch(function () { return null; });
  }

  // -------------------- TOKEN EXCHANGE --------------------
  function exchangeViaHost(cfg, code, verifier) {
    var url = origin + '/oauth/exchange?' + [
      'code=' + encodeURIComponent(code),
      'client_id=' + encodeURIComponent(cfg.clientId),
      'client_secret=' + encodeURIComponent(cfg.clientSecret || ''),
      'redirect_uri=' + encodeURIComponent(redirectUriFor(cfg)),
      'code_verifier=' + encodeURIComponent(verifier)
    ].join('&');
    return fetch(url, { headers: { 'Accept': 'application/json' }, cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('host ' + res.status);
      return res.json();
    });
  }

  function exchangeViaGoogle(cfg, code, verifier) {
    var body = new URLSearchParams();
    body.set('client_id', cfg.clientId);
    if (cfg.clientSecret) body.set('client_secret', cfg.clientSecret);
    body.set('code', code);
    body.set('code_verifier', verifier);
    body.set('grant_type', 'authorization_code');
    body.set('redirect_uri', redirectUriFor(cfg));
    return fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    }).then(function (res) { return res.json(); });
  }

  function exchangeToken(cfg, code, verifier) {
    // Prefer the local host (works around Google's token endpoint CORS rules).
    return fetch(origin + '/oauth/result?state=__probe__', { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('host ' + res.status);
        return exchangeViaHost(cfg, code, verifier);
      })
      .catch(function (hostErr) {
        console.warn('Troca pelo servidor local indisponível, tentando direto:', hostErr);
        return exchangeViaGoogle(cfg, code, verifier);
      })
      .then(function (json) {
        if (!json || json.error) {
          throw new Error((json && (json.error_description || json.error)) || 'Falha na troca do token');
        }
        if (!json.access_token) throw new Error('Resposta sem access_token');
        return json;
      });
  }

  function fetchProfile(token) {
    return fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: 'Bearer ' + token.access_token }
    }).then(function (res) {
      if (!res.ok) throw new Error('userinfo ' + res.status);
      return res.json();
    }).then(function (info) {
      var session = {
        sub: info.sub || '',
        name: info.name || '',
        email: info.email || '',
        picture: info.picture || '',
        accessToken: token.access_token || '',
        scope: token.scope || '',
        hasYt: String(token.scope || '').indexOf('youtube.readonly') >= 0,
        expiresAt: Date.now() + (Number(token.expires_in || 3600) * 1000),
        signedAt: Date.now()
      };
      saveSession(session);
      emitAuth(session);
      return session;
    });
  }

  // -------------------- OPENING & POLLING --------------------
  function openInSystemBrowser(authUrl) {
    if (runningInApp) {
      return fetch(origin + '/oauth/open?url=' + encodeURIComponent(authUrl), { cache: 'no-store' })
        .then(function (res) {
          if (!res.ok) throw new Error('host ' + res.status);
          return res.json();
        })
        .then(function (json) {
          if (!json || json.status !== 'opened') throw new Error((json && json.error) || 'não abriu');
          return 'host';
        });
    }
    var w = window.open(authUrl, 'firefy_google_oauth', 'width=520,height=720');
    if (!w) return Promise.reject(new Error('popup bloqueado'));
    return Promise.resolve('popup');
  }

  function pollForCode(state, token) {
    return new Promise(function (resolve, reject) {
      var stopped = false;
      function stop() { stopped = true; }
      function finish(fn, arg) { stop(); clearTimeout(timeout); fn(arg); }
      var timeout = setTimeout(function () {
        finish(reject, new Error('Tempo esgotado aguardando o login no navegador.'));
      }, 5 * 60 * 1000);

      function tick() {
        if (stopped || token !== authToken) return;
        fetch(origin + '/oauth/result?state=' + encodeURIComponent(state), { cache: 'no-store' })
          .then(function (res) {
            if (!res.ok) throw new Error('host ' + res.status);
            return res.json();
          })
          .then(function (json) {
            if (stopped || token !== authToken) return;
            if (json.status === 'ok' && json.code) {
              finish(resolve, json.code);
            } else if (json.status === 'error') {
              finish(reject, new Error(json.error || 'Login cancelado.'));
            } else {
              setTimeout(tick, 1200);
            }
          })
          .catch(function () {
            if (stopped || token !== authToken) return;
            finish(reject, new Error('O servidor local do Firefy não respondeu. Abra o Firefy.exe para fazer login.'));
          });
      }
      tick();
    });
  }

  // -------------------- SIGN IN / OUT --------------------
  var signingIn = false;
  var authToken = 0;

  function signInWithGoogle() {
    if (signingIn) return;
    if (HOSTED) {
      toast('O login Google está disponível apenas no app para desktop. Continue como visitante.');
      return;
    }
    var cfg = getConfig();
    if (!cfg.clientId) {
      openModal();
      showSetup(true);
      setStatus('Ative o login Google uma única vez: importe o arquivo JSON do Google Cloud (ou cole o Client ID).', 'error');
      return;
    }
    if (!isValidClientId(cfg.clientId)) {
      openModal();
      showSetup(true);
      setStatus('Esse Client ID não parece válido (deve terminar em .apps.googleusercontent.com).', 'error');
      return;
    }

    signingIn = true;
    authToken++;
    var token = authToken;

    setBusy(true);
    setStatus('Abrindo o seletor de contas do Google no navegador…');

    var codeVerifier = randomString(32);
    var state = randomString(16);

    sha256Challenge(codeVerifier).then(function (challenge) {
      var ru = redirectUriFor(cfg);
      var params = [
        'client_id=' + encodeURIComponent(cfg.clientId),
        'redirect_uri=' + encodeURIComponent(ru),
        'response_type=code',
        'scope=' + encodeURIComponent(SCOPES),
        'state=' + encodeURIComponent(state),
        'prompt=select_account',
        'include_granted_scopes=true'
      ];
      if (challenge) {
        params.push('code_challenge=' + challenge);
        params.push('code_challenge_method=S256');
      }
      var authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' + params.join('&');

      writeJSON(PENDING_KEY, {
        state: state,
        verifier: codeVerifier,
        startedAt: Date.now(),
        redirectUri: ru
      });

      openInSystemBrowser(authUrl)
        .then(function () {
          setStatus('Escolha sua conta Google na janela que abriu. Estou aguardando…');
          return pollForCode(state, token);
        })
        .then(function (code) {
          if (token !== authToken) return null;
          setStatus('Conta escolhida. Entrando…');
          return exchangeToken(cfg, code, codeVerifier);
        })
        .then(function (tok) {
          if (!tok || token !== authToken) return null;
          return fetchProfile(tok);
        })
        .then(function (session) {
          if (!session || token !== authToken) return null;
          removeKey(PENDING_KEY);
          markWelcomeDone();
          applyProfileUI(session);
          setStatus('Conectado como ' + (session.email || session.name) + '.', 'ok');
          toast('Bem-vindo(a), ' + firstName(session.name, session.email) + '!');
          setTimeout(function () { if (!signingIn) closeModal(); }, 1400);
        })
        .catch(function (err) {
          if (token !== authToken) return;
          console.warn('Google login falhou:', err);
          var msg = err && err.message ? err.message : 'Falha no login.';
          if (/popup bloqueado/i.test(msg)) {
            msg = 'O navegador bloqueou a janela de login. Permita pop-ups e tente novamente.';
          }
          if (/não respondeu/i.test(msg)) {
            msg = 'Abra o Firefy.exe para entrar com o Google (o login precisa do servidor local).';
          }
          setStatus('Não foi possível entrar: ' + msg, 'error');
        })
        .then(function () {
          if (token !== authToken) return;
          signingIn = false;
          setBusy(false);
          var pending = readJSON(PENDING_KEY, null);
          if (pending) removeKey(PENDING_KEY);
        });
    });
  }

  function cancelSignIn(silent) {
    if (!signingIn) return;
    authToken++;
    signingIn = false;
    removeKey(PENDING_KEY);
    setBusy(false);
    if (!silent) setStatus('Login cancelado. Você pode tentar de novo quando quiser.');
  }

  function signOut() {
    var session = getSession();
    if (session && session.accessToken) {
      try {
        fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(session.accessToken), {
          method: 'POST'
        }).catch(function () {});
      } catch (e) { /* ignore */ }
    }
    clearSession();
    removeKey(PENDING_KEY);
    applyProfileUI(null);
    emitAuth(null);
    setStatus('Você saiu da conta Google. Músicas e downloads continuam neste dispositivo.', 'ok');
    toast('Sessão encerrada.');
  }

  function switchAccount() {
    setStatus('');
    signInWithGoogle();
  }

  // -------------------- HOST DETECTION --------------------
  function detectHost() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') {
      return;
    }
    if (!/^(localhost|127\.0\.0\.1)$/i.test(location.hostname)) {
      return;
    }
    fetch(origin + '/oauth/result?state=firefy-detect', { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('no host');
        return res.json();
      })
      .then(function (json) {
        if (!json || typeof json.status !== 'string') return;
        runningInApp = true;
        var note = document.querySelector('.google-help-note');
        if (note) {
          note.textContent = 'Servidor local do Firefy ativo — o login abre no navegador e volta sozinho.';
          note.style.color = '#9fe0b4';
        }
      })
      .catch(function () { /* site aberto sem o host */ });
  }

  // -------------------- SETUP WIRING --------------------
  function saveFromInputs() {
    var idInput = $('googleClientIdInput');
    var secretInput = $('googleClientSecretInput');
    var cfg = {
      clientId: (idInput && idInput.value || '').trim(),
      clientSecret: (secretInput && secretInput.value || '').trim(),
      redirectUris: [],
      type: 'web'
    };
    if (!cfg.clientId) {
      setStatus('Importe o arquivo JSON do Google ou cole o Client ID.', 'error');
      return false;
    }
    if (!isValidClientId(cfg.clientId)) {
      setStatus('Esse Client ID não parece válido (deve terminar em .apps.googleusercontent.com).', 'error');
      return false;
    }
    saveConfig(cfg);
    applyProfileUI(getSession());
    return true;
  }

  function importConfigFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var json = JSON.parse(String(reader.result || ''));
        var cfg = normalizeCredentials(json);
        if (!cfg || !isValidClientId(cfg.clientId)) {
          setStatus('Arquivo inválido. Use o JSON baixado em Google Cloud → Credenciais.', 'error');
          return;
        }
        saveConfig(cfg);
        var idInput = $('googleClientIdInput');
        var secretInput = $('googleClientSecretInput');
        if (idInput) idInput.value = cfg.clientId;
        if (secretInput) secretInput.value = cfg.clientSecret;
        applyProfileUI(getSession());
        setStatus('Login Google ativado. Abrindo o seletor de contas…', 'ok');
        showSetup(false);
        signInWithGoogle();
      } catch (e) {
        setStatus('Não consegui ler esse JSON. Verifique se é o arquivo de credenciais do Google.', 'error');
      }
    };
    reader.onerror = function () {
      setStatus('Falha ao ler o arquivo.', 'error');
    };
    reader.readAsText(file);
  }

  function copyText(text) {
    var done = function () { toast('Copiado!'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () {});
      return;
    }
    var area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try { document.execCommand('copy'); done(); } catch (e) { /* ignore */ }
    document.body.removeChild(area);
  }

  // -------------------- WIRING --------------------
  function bind() {
    var pill = $('btnProfile');
    if (pill) pill.addEventListener('click', openModal);

    var close = $('btnProfileClose');
    if (close) close.addEventListener('click', closeModal);

    var modal = $('profileModal');
    if (modal) {
      modal.addEventListener('click', function (e) {
        if (e.target === modal) closeModal();
      });
    }

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modal && !modal.hidden) closeModal();
    });

    var saveBtn = $('btnSaveGoogleConfig');
    if (saveBtn) {
      saveBtn.addEventListener('click', function () {
        if (!saveFromInputs()) return;
        setStatus('Login Google ativado. Abrindo o seletor de contas…', 'ok');
        showSetup(false);
        signInWithGoogle();
      });
    }

    var showBtn = $('btnShowSetup');
    if (showBtn) {
      showBtn.addEventListener('click', function () {
        var box = $('googleConfig');
        showSetup(box && box.hidden);
        setStatus('');
      });
    }

    var hideBtn = $('btnHideSetup');
    if (hideBtn) hideBtn.addEventListener('click', function () {
      showSetup(false);
      setStatus('');
    });

    var importBtn = $('btnImportGoogleConfig');
    var fileInput = $('googleConfigFile');
    if (importBtn && fileInput) {
      importBtn.addEventListener('click', function () { fileInput.click(); });
      fileInput.addEventListener('change', function () {
        importConfigFile(fileInput.files && fileInput.files[0]);
        fileInput.value = '';
      });
    }

    var inBtn = $('btnGoogleSignIn');
    if (inBtn) inBtn.addEventListener('click', function () { setStatus(''); signInWithGoogle(); });

    var gateBtn = $('btnGateGoogle');
    if (gateBtn) gateBtn.addEventListener('click', function () { setStatus(''); signInWithGoogle(); });

    var gateCancelBtn = $('btnGateCancel');
    if (gateCancelBtn) gateCancelBtn.addEventListener('click', function () { cancelSignIn(false); });

    var guestBtn = $('btnGuest');
    if (guestBtn) guestBtn.addEventListener('click', continueAsGuest);

    var outBtn = $('btnLogout');
    if (outBtn) outBtn.addEventListener('click', signOut);

    var switchBtn = $('btnSwitchAccount');
    if (switchBtn) switchBtn.addEventListener('click', switchAccount);

    var cancelBtn = $('btnCancelAuth');
    if (cancelBtn) cancelBtn.addEventListener('click', function () { cancelSignIn(false); });

    document.querySelectorAll('[data-copy]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var target = $(btn.getAttribute('data-copy'));
        if (target) copyText(target.textContent.trim());
      });
    });

    window.addEventListener('online', function () {
      var s = $('profileStatus');
      if (s && getSession()) s.classList.add('online');
    });
    window.addEventListener('offline', function () {
      var s = $('profileStatus');
      if (s) s.classList.remove('online');
    });

    // Resume an interrupted sign-in (e.g. the window was reloaded).
    var pending = readJSON(PENDING_KEY, null);
    if (pending && pending.state) {
      var age = Date.now() - (pending.startedAt || 0);
      if (age < 5 * 60 * 1000) {
        signingIn = true;
        authToken++;
        var token = authToken;
        setBusy(true);
        setStatus('Concluindo o login que já estava em andamento…');
        pollForCode(pending.state, token)
          .then(function (code) {
            if (token !== authToken) return null;
            return exchangeToken(getConfig(), code, pending.verifier);
          })
          .then(function (tok) {
            if (!tok || token !== authToken) return null;
            return fetchProfile(tok);
          })
          .then(function (session) {
            if (!session || token !== authToken) return null;
            removeKey(PENDING_KEY);
            markWelcomeDone();
            applyProfileUI(session);
            setStatus('Conectado como ' + (session.email || session.name) + '.', 'ok');
            toast('Bem-vindo(a), ' + firstName(session.name, session.email) + '!');
          })
          .catch(function () { removeKey(PENDING_KEY); })
          .then(function () {
            if (token !== authToken) return;
            signingIn = false;
            setBusy(false);
          });
      } else {
        removeKey(PENDING_KEY);
      }
    }
  }

  function init() {
    bind();
    applyHostedMode();
    applyProfileUI(getSession());
    detectHost();
    loadHostedConfig().then(function (cfg) {
      if (!cfg) return;
      if (!getConfig().clientId) {
        saveConfig(cfg);
        applyProfileUI(getSession());
      }
    });
  }

  // API pública mínima para o app.js (busca do YouTube com a conta Google).
  window.FirefyAuth = {
    getSession: getSession,
    youtubeToken: youtubeToken,
    signIn: signInWithGoogle,
    signOut: signOut,
    openAccountModal: openModal,
    hasConfig: function () { return !!getConfig().clientId; },
    hosted: HOSTED
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
