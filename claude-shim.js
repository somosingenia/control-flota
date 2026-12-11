/* Conecta la app con la hoja de Google (Apps Script). Expone la misma interfaz que usa la app: claude.use('db') y claude.use('user'). */
(function () {
  'use strict';
  var API = window.FLOTA_API || '';
  var S = { rol: null, clave: null, usuario: null, nombre: null, nombres: {}, cambiar: false, ver: null, vehiculos: [], historial: [], reglas: null, cargado: false, subs: { vehiculos: [], historial: [], config: [] }, timer: null, sesion: null };

  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} return null; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  async function llamar(accion, datos, clave, usuario) {
    if (!API || API.indexOf('PEGAR') === 0) { var e0 = new Error('Falta configurar la dirección de la hoja.'); e0.code = 'config'; throw e0; }
    var body = {}; body.accion = accion; body.clave = clave || S.clave; body.usuario = usuario || S.usuario;
    for (var k in datos) body[k] = datos[k];
    var r;
    try { r = await fetch(API, { method: 'POST', body: JSON.stringify(body) }); } catch (x) { var e1 = new Error('Sin conexión'); e1.code = 'red'; throw e1; }
    var j; try { j = await r.json(); } catch (x) { var e2 = new Error('Respuesta inválida'); e2.code = 'red'; throw e2; }
    if (!j.ok) { var e = new Error(j.error || 'Error'); e.code = j.code || 'error'; throw e; }
    return j;
  }

  /* ───── suscripciones tipo base de datos ───── */
  function snapVeh() { var d = S.vehiculos.map(function (v) { return { id: v.movil, exists: true, data: function () { return v; } }; }); return { docs: d, size: d.length, empty: !d.length, metadata: { fromCache: false } }; }
  function snapHis() { var d = S.historial.map(function (h, i) { return { id: 'h' + i, exists: true, data: function () { return h; } }; }); return { docs: d, size: d.length, empty: !d.length, metadata: { fromCache: false } }; }
  function snapCfg() { var d = S.reglas ? [{ id: 'reglas', exists: true, data: function () { return S.reglas; } }] : []; return { docs: d, size: d.length, empty: !d.length, metadata: { fromCache: false } }; }
  var SNAP = { vehiculos: snapVeh, historial: snapHis, config: snapCfg };
  function emit(col) { (col ? [col] : ['vehiculos', 'historial', 'config']).forEach(function (c) { S.subs[c].forEach(function (s) { try { s.next(SNAP[c]()); } catch (e) {} }); }); }

  async function poll(forzar) {
    try {
      var j = await llamar('leer', { ver: forzar ? null : S.ver });
      aplicarPerfil(j);
      if (!j.sinCambios || !S.cargado) {
        S.ver = j.ver; S.vehiculos = j.vehiculos || S.vehiculos; S.historial = j.historial || S.historial; S.reglas = j.reglas || null; S.cargado = true; emit();
      }
    } catch (e) {
      if (e.code === 'clave') { cerrarSesion(); S.sesion = null; mostrarLogin('Tu usuario o tu clave cambiaron. Entrá de nuevo.', function () { poll(true); }); }
      else if (!S.cargado) Object.keys(S.subs).forEach(function (c) { S.subs[c].forEach(function (s) { if (s.err) s.err({ code: e.code || 'red' }); }); });
    }
  }
  function aplicarPerfil(j) {
    S.rol = j.rol; S.nombre = j.nombre || S.nombre; S.cambiar = !!j.cambiar;
    if (j.nombres) S.nombres = j.nombres;
  }
  function arrancarPoll() {
    if (S.timer) return;
    S.timer = setInterval(function () { if (!document.hidden) poll(false); }, 20000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) poll(false); });
    window.addEventListener('online', function () { poll(false); });
  }

  async function escribir(accion, datos) { await llamar(accion, datos); setTimeout(function () { poll(false); }, 1200); }

  var db = {
    collection: function (nombre) {
      var q = {
        orderBy: function () { return q; }, limit: function () { return q; },
        onSnapshot: function (next, err) {
          var s = { next: next, err: err }; S.subs[nombre].push(s);
          if (S.cargado) setTimeout(function () { next(SNAP[nombre]()); }, 0);
          return function () { S.subs[nombre] = S.subs[nombre].filter(function (x) { return x !== s; }); };
        },
        add: async function (o) { await escribir('hist', { data: o }); S.historial.unshift(o); emit('historial'); return {}; },
        doc: function (id) { return db.doc(nombre + '/' + id); }
      };
      return q;
    },
    doc: function (path) {
      var p = path.split('/');
      return {
        set: async function (d) {
          if (p[0] === 'vehiculos') {
            await escribir('set', { movil: p[1], data: d });
            var i = -1; S.vehiculos.forEach(function (v, k) { if (v.movil === p[1]) i = k; });
            var c = JSON.parse(JSON.stringify(d)); c.movil = p[1];
            if (i >= 0) S.vehiculos[i] = c; else S.vehiculos.push(c);
            emit('vehiculos');
          } else if (p[0] === 'config' && p[1] === 'reglas') {
            await escribir('reglas', { data: d }); S.reglas = JSON.parse(JSON.stringify(d)); emit('config');
          } else throw new Error('Ruta no permitida');
        },
        delete: async function () {
          if (p[0] !== 'vehiculos') throw new Error('Ruta no permitida');
          await escribir('del', { movil: p[1] });
          S.vehiculos = S.vehiculos.filter(function (v) { return v.movil !== p[1]; }); emit('vehiculos');
        },
        get: async function () { var x = null; if (p[0] === 'vehiculos') S.vehiculos.forEach(function (v) { if (v.movil === p[1]) x = v; }); return { exists: !!x, data: function () { return x; } }; }
      };
    }
  };
  var user = {
    id: async function () { return S.usuario; },
    me: async function () { return { name: S.nombre }; },
    can: async function (p) { if (p === 'users.admin') return S.rol === 'admin'; return S.rol === 'editor' || S.rol === 'admin'; },
    profiles: async function (ids) { var o = {}; ids.forEach(function (i) { o[i] = { name: S.nombres[i] || i }; }); return o; }
  };
  /* Cuenta: cambiar la propia clave, salir y (solo administradores) manejar usuarios */
  var cuenta = {
    get usuario() { return S.usuario; }, get nombre() { return S.nombre; }, get rol() { return S.rol; },
    cambiarClave: async function (actual, nueva) {
      await llamar('miClave', { nueva: nueva }, actual);
      S.clave = nueva; ls('flota-clave', nueva);
    },
    salir: function () { ls('flota-clave', null); try { sessionStorage.clear(); } catch (e) {} location.reload(); },
    usuarios: {
      listar: async function () { return (await llamar('usuarios', {})).usuarios; },
      nuevo: async function (o) { return await llamar('usuarioNuevo', { objetivo: o.usuario, nombre: o.nombre, rol: o.rol, claveTemp: o.clave || undefined }); },
      editar: async function (o) { var d = { objetivo: o.usuario }; if (o.nombre != null) d.nombre = o.nombre; if (o.rol != null) d.rol = o.rol; if (o.activo != null) d.activo = o.activo; await llamar('usuarioEditar', d); if (o.usuario === S.usuario && o.nombre != null) S.nombre = o.nombre; },
      resetClave: async function (id) { return await llamar('usuarioClave', { objetivo: id }); }
    }
  };

  /* ───── sesión (nombre + clave) ───── */
  function cerrarSesion() { S.clave = null; S.rol = null; S.cargado = false; S.ver = null; ls('flota-clave', null); }
  function fallaTxt(x) { return x.code === 'clave' ? 'Usuario o clave incorrectos.' : x.code === 'bloqueo' ? x.message : x.code === 'config' ? x.message : 'No se pudo conectar. Revisá la conexión y probá de nuevo.'; }
  function mostrarLogin(msg, resolver) {
    var viejo = document.getElementById('flota-login'); if (viejo) viejo.remove();
    if (!document.getElementById('flota-login-css')) {
      var st = document.createElement('style'); st.id = 'flota-login-css';
      st.textContent =
        '#flota-login{position:fixed;inset:0;z-index:200;display:grid;place-items:center;padding:20px;overflow:auto;font-family:Sora,Montserrat,system-ui,sans-serif;color:#fff;background:radial-gradient(900px 600px at 15% 0%,#1560b8 0%,rgba(21,96,184,0) 60%),radial-gradient(700px 500px at 100% 100%,rgba(230,57,70,.28),rgba(230,57,70,0) 60%),#04152b}' +
        '#flota-login form{width:100%;max-width:400px;box-sizing:border-box;padding:30px 26px 26px;border-radius:30px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.16);-webkit-backdrop-filter:blur(22px) saturate(140%);backdrop-filter:blur(22px) saturate(140%);box-shadow:0 40px 80px -30px rgba(0,0,0,.7)}' +
        '#flota-login .fl-t{font-weight:300;font-size:clamp(28px,8vw,36px);letter-spacing:-.04em;line-height:1.05;margin-bottom:6px}#flota-login .fl-t b{font-weight:700}' +
        '#flota-login .fl-by{font-size:12px;font-weight:600;letter-spacing:.04em;color:rgba(255,255,255,.6);margin:0 0 18px}#flota-login .fl-by i{font-style:normal;color:#fff;letter-spacing:0}#flota-login .fl-by i s{text-decoration:none;font-weight:300}#flota-login .fl-by i u{text-decoration:none;font-weight:700}' +
        '#flota-login p{margin:0 0 20px;color:rgba(255,255,255,.72);font-size:14px;line-height:1.45}' +
        '#flota-login label{display:block;font:600 11px/1 Sora,Montserrat,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:rgba(255,255,255,.6);margin:0 0 8px 6px}' +
        '#flota-login .fl-h{margin:-2px 0 8px 6px;font-size:12px;line-height:1.4;color:rgba(255,255,255,.55)}#flota-login input{width:100%;height:54px;padding:0 20px;border-radius:999px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:#fff;font:400 16px Sora,Montserrat,sans-serif;margin-bottom:16px;box-sizing:border-box;outline:0;transition:border-color .2s,background .2s,box-shadow .2s}' +
        '#flota-login select{width:100%;height:54px;padding:0 44px 0 20px;border-radius:999px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08) url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'14\' height=\'9\' viewBox=\'0 0 14 9\'%3E%3Cpath d=\'M1 1l6 6 6-6\' fill=\'none\' stroke=\'%23fff\' stroke-width=\'2\' stroke-linecap=\'round\'/%3E%3C/svg%3E") no-repeat right 20px center;color:#fff;font:400 16px Sora,Montserrat,sans-serif;margin-bottom:16px;box-sizing:border-box;outline:0;-webkit-appearance:none;appearance:none}#flota-login select option{color:#04152b;background:#fff}#flota-login select:focus{border-color:rgba(255,255,255,.7);box-shadow:0 0 0 4px rgba(120,170,255,.22)}' +
        '#flota-login .fl-box{width:100%;max-width:420px;box-sizing:border-box;padding:30px 26px 26px;border-radius:30px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.16);-webkit-backdrop-filter:blur(22px) saturate(140%);backdrop-filter:blur(22px) saturate(140%);box-shadow:0 40px 80px -30px rgba(0,0,0,.7);animation:flIn .8s cubic-bezier(.2,.8,.2,1) .25s both}html.sp-on #flota-login .fl-box{animation-play-state:paused}' +
        '#flota-login .fl-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:12px;margin:0 0 6px}' +
        '#flota-login .fl-c{display:flex;flex-direction:column;align-items:center;gap:12px;min-height:128px;justify-content:center;padding:18px 12px;border-radius:24px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.08);color:#fff;font:600 15px/1.25 Sora,Montserrat,sans-serif;cursor:pointer;box-shadow:none;width:auto;min-width:0;transition:transform .15s,background .2s,border-color .2s}' +
        '#flota-login .fl-c:hover{background:rgba(255,255,255,.14);border-color:rgba(255,255,255,.4)}#flota-login .fl-c:active{transform:scale(.97)}' +
        '#flota-login .fl-c.sk{pointer-events:none;opacity:.5;animation:flPulso 1.2s ease-in-out infinite}@keyframes flPulso{50%{opacity:.25}}' +
        '#flota-login .fl-av{flex:none;width:56px;height:56px;border-radius:50%;display:grid;place-items:center;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.28);font:700 19px Sora,Montserrat,sans-serif;color:#fff}' +
        '#flota-login .fl-nm{min-width:0;max-width:100%;overflow-wrap:anywhere;text-align:center}' +
        '#flota-login .fl-yo{display:flex;align-items:center;gap:14px;margin:0 0 20px;padding:12px 14px;border-radius:24px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);min-width:0}#flota-login .fl-yo .fl-av{width:48px;height:48px;font-size:16px}#flota-login .fl-yo .fl-nm{text-align:left;font:600 17px/1.2 Sora,Montserrat,sans-serif}' +
        '#flota-login .fl-atras{margin-top:12px;min-height:44px;background:transparent;color:rgba(255,255,255,.75);box-shadow:none;border:1px solid rgba(255,255,255,.22);font-weight:500}' +
        '#flota-login input:focus{border-color:rgba(255,255,255,.7);background:rgba(255,255,255,.12);box-shadow:0 0 0 4px rgba(120,170,255,.22)}' +
        '#flota-login #fl-e{min-height:20px;margin:-2px 0 10px 6px;color:#ff8a92;font-size:13px;font-weight:600}' +
        '#flota-login button{width:100%;min-height:54px;border:0;border-radius:999px;background:#fff;color:#04152b;font:600 15px Sora,Montserrat,sans-serif;cursor:pointer;box-shadow:0 14px 34px -12px rgba(255,255,255,.5);transition:transform .15s,opacity .2s}#flota-login button:active{transform:scale(.98)}#flota-login button:disabled{opacity:.6}' +
        '@keyframes flIn{from{opacity:0;transform:translateY(26px) scale(.97);filter:blur(6px)}to{opacity:1;transform:none;filter:none}}' +
        '#flota-login form{animation:flIn .8s cubic-bezier(.2,.8,.2,1) .25s both}html.sp-on #flota-login form{animation-play-state:paused}' +
        '@media (prefers-reduced-motion:reduce){#flota-login form,#flota-login .fl-box{animation:none}}';
      document.head.appendChild(st);
    }
    var el = document.createElement('div'); el.id = 'flota-login';
    var cab = '<div class="fl-t"><b>Control</b> de flota</div><div class="fl-by">by <i><s>iNGEN</s><u>IA</u></i></div>';
    function ini(n) { var p = String(n || '').trim().split(/\s+/); return ((p[0] || '?')[0] + (p[1] ? p[1][0] : '')).toUpperCase(); }
    function paso1() {
      el.innerHTML = '<div class="fl-box">' + cab + '<p>¿Quién entra?</p><div id="fl-cards" class="fl-cards"><div class="fl-c sk"></div><div class="fl-c sk"></div></div><div id="fl-e">' + esc(msg || '') + '</div></div>';
      var ultimo = ls('flota-usuario') || '';
      llamar('quienes', {}, 'x', 'x').then(function (j) {
        var l = (j.usuarios || []).slice(); if (!l.length) { msg = 'La lista de usuarios llegó vacía.'; textoManual(); return; }
        l.sort(function (x, y) { return (y.usuario === ultimo) - (x.usuario === ultimo) || (x.nombre < y.nombre ? -1 : 1); });
        el.querySelector('#fl-cards').innerHTML = l.map(function (x) {
          return '<button type="button" class="fl-c" data-u="' + esc(x.usuario) + '" data-n="' + esc(x.nombre) + '"><span class="fl-av">' + esc(ini(x.nombre)) + '</span><span class="fl-nm">' + esc(x.nombre) + '</span></button>';
        }).join('');
        Array.prototype.forEach.call(el.querySelectorAll('.fl-c[data-u]'), function (c) { c.onclick = function () { claveDe(c.getAttribute('data-u'), c.getAttribute('data-n')); }; });
      }).catch(function (e) { msg = 'No pude traer la lista de usuarios: ' + ((e && e.message) || 'error') + (e && e.code ? ' [' + e.code + ']' : ''); textoManual(); });
    }
    function claveDe(u, nombre) {
      el.innerHTML = '<form class="fl-box" autocomplete="on">' + cab + '<div class="fl-yo"><span class="fl-av">' + esc(ini(nombre)) + '</span><span class="fl-nm">' + esc(nombre) + '</span></div>' +
        '<input type="text" name="username" autocomplete="username" value="' + esc(u) + '" hidden>' +
        '<label for="fl-c">Clave</label><input id="fl-c" type="password" name="password" autocomplete="current-password">' +
        '<div id="fl-e"></div><button id="fl-b" type="submit">Entrar</button>' +
        '<button type="button" class="fl-atras" id="fl-at">No soy ' + esc(String(nombre).split(/\s+/)[0]) + '</button>' +
        '<div class="fl-h" style="margin:14px 6px 0">¿Te olvidaste la clave? Pedile a un administrador que te genere una nueva.</div></form>';
      enviar(u); el.querySelector('#fl-at').onclick = function () { msg = ''; paso1(); };
      el.querySelector('#fl-c').focus();
    }
    function textoManual() {
      el.innerHTML = '<form class="fl-box" autocomplete="on">' + cab + '<p>Entrá con tu usuario y tu clave.</p>' +
        '<label for="fl-n">Usuario</label><input id="fl-n" type="text" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" value="' + esc(ls('flota-usuario') || '') + '">' +
        '<label for="fl-c">Clave</label><input id="fl-c" type="password" name="password" autocomplete="current-password">' +
        '<div id="fl-e">' + esc(msg || '') + '</div><button id="fl-b" type="submit">Entrar</button></form>';
      enviar(null);
    }
    function enviar(fijo) {
      var f = el.querySelector('form'), e = el.querySelector('#fl-e'), b = el.querySelector('#fl-b');
      f.onsubmit = async function (ev) {
        ev.preventDefault();
        var u = fijo || el.querySelector('#fl-n').value.trim().toLowerCase(), c = el.querySelector('#fl-c').value.trim();
        if (!u || !c) { e.textContent = 'Completá tu usuario y tu clave.'; return; }
        b.disabled = true; b.textContent = 'Verificando…'; e.textContent = '';
        try {
          S.usuario = u; S.clave = c;
          var j = await llamar('leer', { ver: null }, c, u);
          S.usuario = j.usuario || u; ls('flota-usuario', S.usuario);
          aplicarPerfil(j);
          if (j.cambiar) paso2(); else terminar(j);
        } catch (x) {
          S.clave = null; b.disabled = false; b.textContent = 'Entrar'; e.textContent = fallaTxt(x);
        }
      };
    }
    function paso2() {
      el.innerHTML = '<form autocomplete="off">' + cab + '<p>Hola, ' + esc(S.nombre || '') + '. Esta clave es temporal: elegí la tuya para seguir. Mínimo 6 caracteres.</p>' +
        '<label for="fl-n1">Clave nueva</label><input id="fl-n1" type="password" autocomplete="new-password">' +
        '<label for="fl-n2">Repetí la clave nueva</label><input id="fl-n2" type="password" autocomplete="new-password">' +
        '<div id="fl-e"></div><button id="fl-b" type="submit">Guardar y entrar</button></form>';
      var f = el.querySelector('form'), e = el.querySelector('#fl-e'), b = el.querySelector('#fl-b');
      el.querySelector('#fl-n1').focus();
      f.onsubmit = async function (ev) {
        ev.preventDefault();
        var n1 = el.querySelector('#fl-n1').value.trim(), n2 = el.querySelector('#fl-n2').value.trim();
        if (n1.length < 6) { e.textContent = 'Tiene que tener al menos 6 caracteres.'; return; }
        if (n1 !== n2) { e.textContent = 'Las dos claves no coinciden.'; return; }
        if (n1 === S.clave) { e.textContent = 'Tiene que ser distinta de la temporal.'; return; }
        b.disabled = true; b.textContent = 'Guardando…'; e.textContent = '';
        try {
          await llamar('miClave', { nueva: n1 }, S.clave, S.usuario);
          S.clave = n1;
          var j = await llamar('leer', { ver: null }, n1, S.usuario);
          aplicarPerfil(j); terminar(j);
        } catch (x) { b.disabled = false; b.textContent = 'Guardar y entrar'; e.textContent = x.code === 'dato' ? x.message : fallaTxt(x); }
      };
    }
    function terminar(j) {
      ls('flota-usuario', S.usuario); ls('flota-clave', S.clave);
      S.ver = j.ver; S.vehiculos = j.vehiculos || []; S.historial = j.historial || []; S.reglas = j.reglas || null; S.cargado = true;
      el.remove(); if (resolver) resolver(); arrancarPoll();
    }
    document.body.appendChild(el);
    paso1();
  }
  function sesion() {
    if (S.sesion) return S.sesion;
    S.sesion = new Promise(function (ok) {
      var c = ls('flota-clave'), u = ls('flota-usuario');
      function listo(m) { document.body ? mostrarLogin(m || '', ok) : document.addEventListener('DOMContentLoaded', function () { mostrarLogin(m || '', ok); }); }
      if (c && u) {
        S.clave = c; S.usuario = u;
        llamar('leer', { ver: null }).then(function (j) {
          aplicarPerfil(j);
          if (j.cambiar) { cerrarSesion(); listo(); return; }
          S.ver = j.ver; S.vehiculos = j.vehiculos || []; S.historial = j.historial || []; S.reglas = j.reglas || null; S.cargado = true; arrancarPoll(); ok();
        }).catch(function (e) { if (e.code === 'clave' || e.code === 'bloqueo') { cerrarSesion(); listo(e.code === 'bloqueo' ? e.message : ''); } else { arrancarPoll(); ok(); } });
      } else listo();
    });
    return S.sesion;
  }

  window.claude = { cuenta: cuenta, use: async function (n) { if (n !== 'db' && n !== 'user') return null; await sesion(); return n === 'db' ? db : user; } };

  /* ───── Vigía de versión: si publicamos algo nuevo, la app se actualiza sola (sin reinstalar) ───── */
  (function () {
    var m = document.querySelector('meta[name="flota-build"]'), mia = m && m.getAttribute('content'); if (!mia) return;
    var ocupado = false;
    function libre() { var r = document.getElementById('modalRoot'); return !(r && r.children.length) && !document.querySelector('.tour') && !(document.querySelector('#flota-login input[type=password]') && document.querySelector('#flota-login input[type=password]').value); }
    async function revisar() {
      if (ocupado || document.hidden) return; ocupado = true;
      try {
        var r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' }); var j = await r.json();
        if (j && j.v && j.v !== mia && libre()) { location.replace(location.pathname + '?b=' + j.v + (location.hash || '')); }
      } catch (e) {}
      ocupado = false;
    }
    setTimeout(revisar, 2500);
    setInterval(revisar, 180000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) revisar(); });
    window.addEventListener('pageshow', function (e) { if (e.persisted) revisar(); });
    window.addEventListener('online', revisar);
  })();
})();
