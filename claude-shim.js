/* Conecta la app con la hoja de Google (Apps Script). Expone la misma interfaz que usa la app: claude.use('db') y claude.use('user'). */
(function () {
  'use strict';
  var API = window.FLOTA_API || '';
  var S = { rol: null, clave: null, nombre: null, ver: null, vehiculos: [], historial: [], reglas: null, cargado: false, subs: { vehiculos: [], historial: [], config: [] }, timer: null, sesion: null };

  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} return null; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  async function llamar(accion, datos, clave) {
    if (!API || API.indexOf('PEGAR') === 0) { var e0 = new Error('Falta configurar la dirección de la hoja.'); e0.code = 'config'; throw e0; }
    var body = {}; body.accion = accion; body.clave = clave || S.clave;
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
      S.rol = j.rol;
      if (!j.sinCambios || !S.cargado) {
        S.ver = j.ver; S.vehiculos = j.vehiculos || S.vehiculos; S.historial = j.historial || S.historial; S.reglas = j.reglas || null; S.cargado = true; emit();
      }
    } catch (e) {
      if (e.code === 'clave') { cerrarSesion(); mostrarLogin('La clave ya no es válida. Pedísela de nuevo a quien administra la hoja.'); }
      else if (!S.cargado) Object.keys(S.subs).forEach(function (c) { S.subs[c].forEach(function (s) { if (s.err) s.err({ code: e.code || 'red' }); }); });
    }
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
    id: async function () { return S.nombre; },
    me: async function () { return { name: S.nombre }; },
    can: async function () { return S.rol === 'editor'; },
    profiles: async function (ids) { var o = {}; ids.forEach(function (i) { o[i] = { name: i }; }); return o; }
  };

  /* ───── sesión (nombre + clave) ───── */
  function cerrarSesion() { S.clave = null; S.rol = null; S.cargado = false; S.ver = null; ls('flota-clave', null); }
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
        '#flota-login input:focus{border-color:rgba(255,255,255,.7);background:rgba(255,255,255,.12);box-shadow:0 0 0 4px rgba(120,170,255,.22)}' +
        '#flota-login #fl-e{min-height:20px;margin:-2px 0 10px 6px;color:#ff8a92;font-size:13px;font-weight:600}' +
        '#flota-login button{width:100%;min-height:54px;border:0;border-radius:999px;background:#fff;color:#04152b;font:600 15px Sora,Montserrat,sans-serif;cursor:pointer;box-shadow:0 14px 34px -12px rgba(255,255,255,.5);transition:transform .15s,opacity .2s}#flota-login button:active{transform:scale(.98)}#flota-login button:disabled{opacity:.6}' +
        '@keyframes flIn{from{opacity:0;transform:translateY(26px) scale(.97);filter:blur(6px)}to{opacity:1;transform:none;filter:none}}' +
        '#flota-login form{animation:flIn .8s cubic-bezier(.2,.8,.2,1) .25s both}html.sp-on #flota-login form{animation-play-state:paused}' +
        '@media (prefers-reduced-motion:reduce){#flota-login form{animation:none}}';
      document.head.appendChild(st);
    }
    var el = document.createElement('div'); el.id = 'flota-login';
    el.innerHTML = '<form autocomplete="off">' +
      '<div class="fl-t"><b>Control</b> de flota</div>' +
      '<div class="fl-by">by <i><s>iNGEN</s><u>IA</u></i></div><p>Entrá con tu nombre y la clave que te dieron.</p>' +
      '<label for="fl-n">Tu nombre</label>' +
      '<div class="fl-h">Escribí el tuyo (por ejemplo, Gonza). Queda registrado en el historial para saber quién hizo cada cambio.</div>' +
      '<input id="fl-n" type="text" autocomplete="name" value="' + esc(ls('flota-nombre') || '') + '">' +
      '<label for="fl-c">Clave</label>' +
      '<input id="fl-c" type="password" autocomplete="current-password">' +
      '<div id="fl-e">' + esc(msg || '') + '</div>' +
      '<button id="fl-b" type="submit">Entrar</button></form>';
    document.body.appendChild(el);
    var f = el.querySelector('form'), e = el.querySelector('#fl-e'), b = el.querySelector('#fl-b');
    (el.querySelector('#fl-n').value ? el.querySelector('#fl-c') : el.querySelector('#fl-n')).focus();
    f.onsubmit = async function (ev) {
      ev.preventDefault();
      var n = el.querySelector('#fl-n').value.trim(), c = el.querySelector('#fl-c').value.trim();
      if (!n || !c) { e.textContent = 'Completá tu nombre y la clave.'; return; }
      b.disabled = true; b.textContent = 'Verificando…'; e.textContent = '';
      try {
        S.clave = c; var j = await llamar('leer', { ver: null }, c);
        S.nombre = n; S.rol = j.rol; ls('flota-nombre', n); ls('flota-clave', c);
        S.ver = j.ver; S.vehiculos = j.vehiculos || []; S.historial = j.historial || []; S.reglas = j.reglas || null; S.cargado = true;
        el.remove(); if (resolver) resolver(); arrancarPoll();
      } catch (x) {
        S.clave = null; b.disabled = false; b.textContent = 'Entrar';
        e.textContent = x.code === 'clave' ? 'Esa clave no es correcta.' : x.code === 'config' ? x.message : 'No se pudo conectar. Revisá la conexión y probá de nuevo.';
      }
    };
  }
  function sesion() {
    if (S.sesion) return S.sesion;
    S.sesion = new Promise(function (ok) {
      var c = ls('flota-clave'), n = ls('flota-nombre');
      function listo() { document.body ? mostrarLogin('', ok) : document.addEventListener('DOMContentLoaded', function () { mostrarLogin('', ok); }); }
      if (c && n) {
        S.clave = c; S.nombre = n;
        llamar('leer', { ver: null }).then(function (j) { S.rol = j.rol; S.ver = j.ver; S.vehiculos = j.vehiculos || []; S.historial = j.historial || []; S.reglas = j.reglas || null; S.cargado = true; arrancarPoll(); ok(); })
          .catch(function (e) { if (e.code === 'clave') { cerrarSesion(); listo(); } else { arrancarPoll(); ok(); } });
      } else listo();
    });
    return S.sesion;
  }

  window.claude = { use: async function (n) { if (n !== 'db' && n !== 'user') return null; await sesion(); return n === 'db' ? db : user; } };
})();
