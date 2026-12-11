/* Conecta la app con la hoja de Google (Apps Script). Expone la misma interfaz que usa la app: claude.use('db') y claude.use('user'). */
(function () {
  'use strict';
  var API = window.FLOTA_API || '';
  var S = { foto: '', rol: null, clave: null, usuario: null, nombre: null, nombres: {}, cambiar: false, ver: null, vehiculos: [], historial: [], reglas: null, cargado: false, subs: { vehiculos: [], historial: [], config: [] }, timer: null, sesion: null };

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
  function listo() { if (window.__FLOTA_LISTO__) return; window.__FLOTA_LISTO__ = true; try { window.dispatchEvent(new Event('flota-listo')); } catch (e) {} }
  function emit(col) { (col ? [col] : ['vehiculos', 'historial', 'config']).forEach(function (c) { S.subs[c].forEach(function (s) { try { s.next(SNAP[c]()); } catch (e) {} }); }); if (S.cargado) listo(); }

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
    if (j.foto !== undefined) S.foto = j.foto || ''; S.rol = j.rol; S.nombre = j.nombre || S.nombre; S.cambiar = !!j.cambiar;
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
    get usuario() { return S.usuario; }, get nombre() { return S.nombre; }, get rol() { return S.rol; }, get foto() { return S.foto; },
    cambiarFoto: async function (dataUrl) { await llamar('foto', { foto: dataUrl || '' }); S.foto = dataUrl || ''; },
    cambiarClave: async function (actual, nueva) {
      await llamar('miClave', { nueva: nueva }, actual);
      S.clave = nueva; ls('flota-clave', nueva);
    },
    salir: function () { ls('flota-clave', null); try { sessionStorage.clear(); } catch (e) {} location.reload(); },
    usuarios: {
      listar: async function () { return (await llamar('usuarios', {})).usuarios; },
      nuevo: async function (o) { return await llamar('usuarioNuevo', { objetivo: o.usuario, nombre: o.nombre, rol: o.rol, claveTemp: o.clave || undefined }); },
      editar: async function (o) { var d = { objetivo: o.usuario }; if (o.nombre != null) d.nombre = o.nombre; if (o.rol != null) d.rol = o.rol; if (o.activo != null) d.activo = o.activo; await llamar('usuarioEditar', d); if (o.usuario === S.usuario && o.nombre != null) S.nombre = o.nombre; },
      foto: async function (id, dataUrl) { await llamar('foto', { objetivo: id, foto: dataUrl || '' }); },
      resetClave: async function (id) { return await llamar('usuarioClave', { objetivo: id }); }
    }
  };

  /* ───── sesión (nombre + clave) ───── */
  function cerrarSesion() { S.clave = null; S.rol = null; S.cargado = false; S.ver = null; ls('flota-clave', null); }
  function fallaTxt(x) { return x.code === 'clave' ? 'Usuario o clave incorrectos.' : x.code === 'bloqueo' ? x.message : x.code === 'config' ? x.message : 'No se pudo conectar. Revisá la conexión y probá de nuevo.'; }
  function mostrarLogin(msg, resolver) {
    setTimeout(listo, 250);
    var viejo = document.getElementById('flota-login'); if (viejo) viejo.remove();
    var UI = window.FLOTA_LOGIN; if (!UI) { if (resolver) resolver(); return; }
    if (!document.getElementById('flota-login-css')) {
      var st = document.createElement('style'); st.id = 'flota-login-css';
      st.textContent = '#flota-login{position:fixed;inset:0;z-index:200;overflow-x:hidden;overflow-y:auto;-webkit-overflow-scrolling:touch;background:#EDEBE5}#flota-login.fl-out{pointer-events:none;animation:flOut .55s cubic-bezier(.55,0,.2,1) forwards}@keyframes flOut{to{opacity:0;transform:scale(1.03);filter:blur(6px)}}';
      document.head.appendChild(st);
    }
    if (!document.getElementById('flota-login-fonts')) {
      var fl = document.createElement('link'); fl.id = 'flota-login-fonts'; fl.rel = 'stylesheet';
      fl.href = 'https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,300;9..40,400;9..40,500;9..40,600;9..40,700&family=Montserrat:wght@300;700&display=swap';
      document.head.appendChild(fl);
    }
    var host = document.createElement('div'); host.id = 'flota-login';
    var root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<style>' + UI.css + '</style>' + UI.html;
    function $(s) { return root.querySelector(s); }
    $('#login').style.setProperty('--lg-marca', UI.marca || '#20407F');
    host.__escribiendo = function () { var i = root.querySelector('input[type=password]'); return !!(i && i.value); };

    var PER = [], DLG = null, ENVIANDO = false;
    var TONOS = ['#3E5C76', '#7A4E6D', '#4F7A5A', '#8A5A3C', '#5B5F97', '#2F6F73', '#8B3A4A', '#6B6B2F'];
    var ROLES = { admin: 'Administrador/a', editor: 'Carga de datos', lector: 'Solo consulta' };
    function ini(n) { return String(n || '').split(/\s+/).slice(0, 2).map(function (x) { return x.charAt(0); }).join('').toUpperCase(); }
    function tono(n) { var h = 0, t = String(n || ''), i; for (i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0; return TONOS[h % TONOS.length]; }
    function reduce() { return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }
    function avatar(e, nombre, foto) {
      e.textContent = ini(nombre); e.style.setProperty('--tono', tono(nombre));
      var u = /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(foto || '') || /^fotos\/[\w.-]+$/.test(foto || '') ? foto : '';
      if (u) { var im = document.createElement('img'); im.alt = ''; im.src = u; im.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:50%'; im.onerror = function () { im.remove(); e.classList.remove('con-foto'); }; e.style.position = 'relative'; e.appendChild(im); e.classList.add('con-foto'); }
    }
    function msg0(t, reintentar) {
      var m = $('#lgMsg'); m.textContent = t || ''; m.hidden = !t;
      if (t && reintentar) { var b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-quiet'; b.textContent = 'Reintentar'; b.style.marginLeft = '6px'; b.onclick = function () { cargar(); }; m.appendChild(b); }
    }
    function lgListo() { $('#login').classList.add('lg-listo'); }
    function pintarTarjetas() {
      var box = $('#lgCards'); box.innerHTML = '';
      PER.forEach(function (p, i) {
        var b = document.createElement('button'), a = document.createElement('span'), n = document.createElement('b'), r = document.createElement('span');
        b.type = 'button'; b.className = 'lg-card'; b.setAttribute('role', 'listitem'); b.style.setProperty('--i', i);
        a.className = 'lg-av'; a.setAttribute('aria-hidden', 'true'); avatar(a, p.nombre, p.foto);
        n.className = 'lg-nom'; n.textContent = p.nombre; r.className = 'lg-rol'; r.textContent = ROLES[p.rol] || '';
        b.appendChild(a); b.appendChild(n); b.appendChild(r);
        b.setAttribute('aria-label', p.nombre + (r.textContent ? ', ' + r.textContent : ''));
        b.onclick = function () { abrirDlg(p, b); };
        box.appendChild(b);
      });
    }
    function cargar() {
      msg0(''); $('#lgBoot').hidden = false; $('#lgCards').hidden = true;
      return llamar('quienes', {}, 'x', 'x').then(function (j) {
        PER = (j.usuarios || []).slice().sort(function (x, y) { return x.nombre < y.nombre ? -1 : x.nombre > y.nombre ? 1 : 0; });
        $('#lgBoot').hidden = true; lgListo();
        if (!PER.length) { msg0('Todavía no hay usuarios cargados.'); return; }
        pintarTarjetas(); $('#lgCards').hidden = false;
        if (msg) msg0(msg);
      }, function (e) { $('#lgBoot').hidden = true; lgListo(); msg0('No pudimos traer la lista de usuarios (' + ((e && e.message) || 'error') + ').', true); });
    }
    function abrirDlg(p, card) {
      cerrarDlg(true);
      var w = document.createElement('div'), nom = String(p.nombre || '').split(/\s+/)[0];
      w.className = 'lg-wrap';
      w.innerHTML = '<div class="lg-scrim"></div><section class="lg-dlg" role="dialog" aria-modal="true" aria-labelledby="lgdT" tabindex="-1"><button type="button" class="lg-x" aria-label="Volver a las tarjetas">&times;</button><span class="lg-av" aria-hidden="true"></span><h2 id="lgdT" class="lg-k" style="--k:0"></h2><span class="lg-rol lg-k" style="--k:1"></span><div class="lg-err" role="alert" hidden></div><form novalidate class="lg-k" style="--k:2"></form></section>';
      var d = w.querySelector('.lg-dlg'), f = d.querySelector('form'), er = d.querySelector('.lg-err');
      avatar(d.querySelector('.lg-av'), p.nombre, p.foto);
      d.querySelector('h2').textContent = p.soporte ? 'Acceso de soporte' : 'Hola, ' + nom;
      d.querySelector('.lg-rol').textContent = p.soporte ? 'iNGENIA' : (ROLES[p.rol] || '');
      f.innerHTML = '<div class="field"><label for="dgP">' + (p.soporte ? 'Clave de acceso' : 'Contraseña') + '</label><div class="lg-pw"><input class="input" id="dgP" type="password" autocomplete="' + (p.soporte ? 'off' : 'current-password') + '" required><button type="button" class="lg-ver" aria-pressed="false">Mostrar</button></div></div><button class="btn btn-ink btn-lg" type="submit">Ingresar</button>';
      if (!p.soporte) { var hu = document.createElement('input'); hu.type = 'text'; hu.name = 'username'; hu.autocomplete = 'username'; hu.value = p.usuario; hu.hidden = true; f.insertBefore(hu, f.firstChild); }
      function sacudir() { d.classList.remove('sacude'); void d.offsetWidth; if (!reduce()) d.classList.add('sacude'); }
      function aviso(t) { er.hidden = !t; er.textContent = t || ''; }
      function ponerVer(inP, ver) { ver.onclick = function () { var on = inP.type === 'password'; inP.type = on ? 'text' : 'password'; ver.textContent = on ? 'Ocultar' : 'Mostrar'; ver.setAttribute('aria-pressed', on ? 'true' : 'false'); }; }
      ponerVer(f.querySelector('#dgP'), f.querySelector('.lg-ver'));
      function bloquear(b, txt) { ENVIANDO = true; d.classList.add('cargando'); b.disabled = true; aviso(''); b.classList.add('carga'); b.textContent = txt; f.setAttribute('aria-busy', 'true'); }
      function liberar(b, txt) { ENVIANDO = false; d.classList.remove('cargando'); b.disabled = false; b.classList.remove('carga'); b.textContent = txt; f.removeAttribute('aria-busy'); }
      function claveNueva() {
        d.querySelector('h2').textContent = 'Elegí tu clave';
        d.querySelector('.lg-rol').textContent = 'La que te dieron es temporal. Mínimo 6 caracteres.';
        f.innerHTML = '<div class="field"><label for="dgN1">Clave nueva</label><div class="lg-pw"><input class="input" id="dgN1" type="password" autocomplete="new-password" required><button type="button" class="lg-ver" aria-pressed="false">Mostrar</button></div></div><div class="field"><label for="dgN2">Repetí la clave nueva</label><input class="input" id="dgN2" type="password" autocomplete="new-password" required></div><button class="btn btn-ink btn-lg" type="submit">Guardar y entrar</button>';
        ponerVer(f.querySelector('#dgN1'), f.querySelector('.lg-ver'));
        var n1 = f.querySelector('#dgN1'), n2 = f.querySelector('#dgN2'); n1.focus({ preventScroll: true });
        f.onsubmit = async function (e) {
          e.preventDefault(); var a = n1.value.trim(), c = n2.value.trim(), b = f.querySelector('button[type=submit]');
          if (a.length < 6) { aviso('Tiene que tener al menos 6 caracteres.'); return sacudir(); }
          if (a !== c) { aviso('Las dos claves no coinciden.'); return sacudir(); }
          if (a === S.clave) { aviso('Tiene que ser distinta de la temporal.'); return sacudir(); }
          bloquear(b, 'Guardando…');
          try {
            await llamar('miClave', { nueva: a }, S.clave, S.usuario); S.clave = a;
            var j = await llamar('leer', { ver: null }, a, S.usuario); aplicarPerfil(j); terminar(j);
          } catch (x) { liberar(b, 'Guardar y entrar'); aviso(x.code === 'dato' ? x.message : fallaTxt(x)); sacudir(); }
        };
      }
      f.onsubmit = async function (e) {
        e.preventDefault();
        var inP = f.querySelector('#dgP'), k = inP.value.trim(), b = f.querySelector('button[type=submit]'), u = p.soporte ? 'ingenia' : p.usuario;
        if (!k) { aviso('Escribí tu contraseña.'); return sacudir(); }
        bloquear(b, 'Ingresando…');
        try {
          S.usuario = u; S.clave = k;
          var j = await llamar('leer', { ver: null }, k, u);
          S.usuario = j.usuario || u; ls('flota-usuario', S.usuario);
          aplicarPerfil(j);
          if (j.cambiar) { liberar(b, 'Ingresar'); claveNueva(); } else terminar(j);
        } catch (x) {
          S.clave = null; liberar(b, 'Ingresar'); aviso(fallaTxt(x)); sacudir(); inP.value = ''; inP.focus();
        }
      };
      d.querySelector('.lg-x').onclick = function () { cerrarDlg(); }; w.querySelector('.lg-scrim').onclick = function () { cerrarDlg(); };
      d.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); cerrarDlg(); }
        else if (e.key === 'Tab') {
          var q = [].filter.call(d.querySelectorAll('button,input'), function (x) { return x.getClientRects().length; }), a = q[0], z = q[q.length - 1], ac = root.activeElement;
          if (e.shiftKey && (ac === a || ac === d)) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && ac === z) { e.preventDefault(); a.focus(); }
        }
      });
      root.appendChild(w); DLG = { w: w, d: d, card: card };
      if (!reduce() && d.animate && card && card.getBoundingClientRect) {
        var r = card.getBoundingClientRect(), q = d.getBoundingClientRect(),
          dx = r.left + r.width / 2 - (q.left + q.width / 2), dy = r.top + r.height / 2 - (q.top + q.height / 2), sc = Math.max(.3, Math.min(1, r.width / q.width));
        d.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + sc + ')', opacity: .2, borderRadius: '30px' }, { transform: 'none', opacity: 1, borderRadius: '38px' }], { duration: 520, easing: 'cubic-bezier(.2,.9,.25,1.05)' });
      }
      setTimeout(function () { d.focus({ preventScroll: true }); }, 60);
    }
    function cerrarDlg(ya) {
      var D = DLG; if (!D) return; if (!ya && ENVIANDO) return; DLG = null;
      var fin = function () { D.w.remove(); if (!ya && D.card && D.card.isConnected) D.card.focus(); };
      if (ya || reduce()) return fin();
      D.w.classList.add('cierra'); setTimeout(fin, 210);
    }
    function salida() { host.classList.add('fl-out'); setTimeout(function () { host.remove(); }, 600); }
    function terminar(j) {
      ls('flota-usuario', S.usuario); ls('flota-clave', S.clave);
      S.ver = j.ver; S.vehiculos = j.vehiculos || []; S.historial = j.historial || []; S.reglas = j.reglas || null; S.cargado = true;
      salida(); if (resolver) resolver(); arrancarPoll();
    }
    $('#lgIng').onclick = function () { abrirDlg({ soporte: true, nombre: 'iNGENIA', usuario: 'ingenia' }, this); };
    /* movimiento con el puntero (solo computadoras), igual que el panel */
    (function () {
      var bg = $('.lg-marco'); if (!bg || !window.matchMedia || !matchMedia('(pointer:fine) and (min-width:900px)').matches || reduce()) return;
      var raf = 0, x = 0, y = 0;
      window.addEventListener('pointermove', function (e) { if (!host.isConnected) return; x = e.clientX / innerWidth * 2 - 1; y = e.clientY / innerHeight * 2 - 1; if (!raf) raf = requestAnimationFrame(function () { raf = 0; bg.style.setProperty('--px', x.toFixed(3)); bg.style.setProperty('--py', y.toFixed(3)); }); }, { passive: true });
    })();
    setTimeout(lgListo, 2500);
    document.body.appendChild(host);
    cargar();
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
    function libre() { var r = document.getElementById('modalRoot'); return !(r && r.children.length) && !document.querySelector('.tour') && !(document.getElementById('flota-login') && document.getElementById('flota-login').__escribiendo && document.getElementById('flota-login').__escribiendo()); }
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
