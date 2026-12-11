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
        '#flota-login{position:fixed;inset:0;z-index:200;overflow-x:hidden;overflow-y:auto;-webkit-overflow-scrolling:touch;font-family:Sora,Montserrat,system-ui,sans-serif;color:#fff;background:#040f23;--px:0;--py:0}' +
        '#flota-login *{box-sizing:border-box}' +
        '#flota-login .fl-bg{position:fixed;inset:0;overflow:hidden;pointer-events:none;background:linear-gradient(180deg,#071c40 0%,#051530 45%,#030c1c 100%)}' +
        '#flota-login .px{position:absolute;inset:0;will-change:transform}' +
        '#flota-login .p0{transform:translate3d(calc(var(--px)*8px),calc(var(--py)*6px),0)}#flota-login .p1{transform:translate3d(calc(var(--px)*-14px),calc(var(--py)*-10px),0)}#flota-login .p2{transform:translate3d(calc(var(--px)*-26px),calc(var(--py)*-16px),0)}' +
        '#flota-login .fl-aur{position:absolute;border-radius:50%;will-change:transform}' +
        '#flota-login .a1{left:-35%;top:-22%;width:115vmax;height:85vmax;background:radial-gradient(closest-side,rgba(28,104,196,.62),rgba(28,104,196,0));animation:flA1 18s ease-in-out infinite alternate}' +
        '#flota-login .a2{right:-45%;bottom:-14%;width:95vmax;height:72vmax;background:radial-gradient(closest-side,rgba(92,70,170,.30),rgba(92,70,170,0));animation:flA2 22s ease-in-out infinite alternate}' +
        '@keyframes flA1{to{transform:translate3d(14vmax,9vmax,0) scale(1.12)}}@keyframes flA2{to{transform:translate3d(-12vmax,-8vmax,0) scale(1.16)}}' +
        '#flota-login .fl-gridw{position:absolute;inset:0;-webkit-mask:radial-gradient(ellipse 80% 60% at 50% 38%,#000 0%,transparent 78%);mask:radial-gradient(ellipse 80% 60% at 50% 38%,#000 0%,transparent 78%)}' +
        '#flota-login .fl-grid{position:absolute;inset:-48px;background-image:linear-gradient(rgba(150,195,255,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(150,195,255,.07) 1px,transparent 1px);background-size:48px 48px;animation:flGrid 14s linear infinite;will-change:transform}@keyframes flGrid{to{transform:translate3d(48px,48px,0)}}' +
        '#flota-login .fl-route{position:absolute;inset:0;width:100%;height:100%}#flota-login .fl-route .rl{fill:none;stroke:rgba(160,200,255,.20);stroke-width:1.4;stroke-dasharray:3 8}#flota-login .fl-route .rg{fill:none;stroke:rgba(190,220,255,.55);stroke-width:1.6;stroke-linecap:round;stroke-dasharray:90 910;animation:flRg 9s cubic-bezier(.45,.1,.35,1) infinite}@keyframes flRg{from{stroke-dashoffset:90}to{stroke-dashoffset:-1000}}' +
        '#flota-login .fl-vig{position:absolute;inset:0;background:radial-gradient(ellipse 120% 90% at 50% 40%,rgba(3,10,24,0) 55%,rgba(3,10,24,.55) 100%)}' +
        '#flota-login .fl-stage{position:relative;min-height:100%;transition:opacity .55s cubic-bezier(.2,.8,.2,1),filter .55s cubic-bezier(.2,.8,.2,1),transform .55s cubic-bezier(.2,.8,.2,1)}' +
        '#flota-login.fl-mo .fl-stage{opacity:.16;filter:blur(6px);transform:scale(.975);pointer-events:none}' +
        '#flota-login .fl-wrap{min-height:100%;display:flex;flex-direction:column;align-items:center;padding:calc(env(safe-area-inset-top,0px) + 56px) 20px 60px}' +
        '#flota-login .fl-top{display:flex;flex-direction:column;align-items:center;text-align:center;width:100%;max-width:440px;margin-bottom:34px}' +
        '#flota-login .fl-icow{position:relative;width:84px;height:84px;animation:flIco 1s cubic-bezier(.2,.9,.25,1.1) .05s both}' +
        '@keyframes flIco{from{opacity:0;transform:translateY(-22px) scale(.6)}to{opacity:1;transform:none}}' +
        '#flota-login .fl-ico{position:relative;width:84px;height:84px;border-radius:25px;display:block;box-shadow:0 18px 40px -14px rgba(0,0,0,.75),0 0 0 1px rgba(255,255,255,.15),0 0 56px -10px rgba(28,104,196,.9)}' +
        '#flota-login .fl-t{display:flex;flex-wrap:wrap;justify-content:center;margin-top:22px;font-weight:300;font-size:clamp(32px,10vw,44px);letter-spacing:-.04em;line-height:1.05}#flota-login .fl-t b{font-weight:700;display:inline-flex}#flota-login .fl-t .lt{display:inline-flex}' +
        '#flota-login .ch{display:inline-block;animation:flCh .8s cubic-bezier(.2,.85,.25,1) both;animation-delay:calc(.25s + var(--i)*.04s)}@keyframes flCh{from{opacity:0;transform:translateY(55%);filter:blur(7px)}to{opacity:1;transform:none;filter:none}}#flota-login .sp{display:inline-block;width:.26em}' +
        '#flota-login .fl-by{margin-top:8px;font-size:12px;font-weight:600;letter-spacing:.04em;color:rgba(255,255,255,.6);animation:flUp .7s cubic-bezier(.2,.8,.2,1) .95s both}#flota-login .fl-by i{font-style:normal;color:#fff;letter-spacing:0}#flota-login .fl-by i s{text-decoration:none;font-weight:300}#flota-login .fl-by i u{text-decoration:none;font-weight:700}' +
        '@keyframes flUp{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:none}}' +
        '#flota-login .fl-main{width:100%;max-width:440px}' +
        '#flota-login .fl-main>h2,#flota-login .fl-main>.fl-lead{animation:flUp .7s cubic-bezier(.2,.8,.2,1) 1.05s both}#flota-login .fl-main>.fl-lead{animation-delay:1.15s}' +
        '#flota-login h2{margin:0 0 4px;font-weight:600;font-size:20px;letter-spacing:-.01em}' +
        '#flota-login .fl-lead{margin:0 0 16px;color:rgba(255,255,255,.62);font-size:14px;line-height:1.45}' +
        '#flota-login .fl-cards{display:flex;flex-direction:column;gap:12px;perspective:800px}' +
        '#flota-login .fl-c{position:relative;overflow:hidden;width:100%;display:flex;align-items:center;gap:16px;min-height:78px;padding:12px 18px 12px 12px;border-radius:26px;border:1px solid rgba(255,255,255,.18);background:rgba(12,32,68,.55);-webkit-backdrop-filter:blur(18px) saturate(140%);backdrop-filter:blur(18px) saturate(140%);color:#fff;font:600 18px/1.2 Sora,Montserrat,sans-serif;text-align:left;cursor:pointer;box-shadow:0 18px 40px -22px rgba(0,0,0,.85);transition:transform .25s cubic-bezier(.2,.8,.2,1),border-color .25s,box-shadow .35s;animation:flCard .8s cubic-bezier(.2,.85,.25,1) both;animation-delay:calc(1.25s + var(--k,0)*.1s)}' +
        '@keyframes flCard{from{opacity:0;transform:translateY(40px) rotateX(-16deg) scale(.95)}to{opacity:1;transform:none}}' +
        '#flota-login .fl-c:before{content:"";position:absolute;inset:0;background:radial-gradient(220px circle at var(--mx,50%) var(--my,50%),rgba(120,175,255,.28),rgba(120,175,255,0) 65%);opacity:0;transition:opacity .3s;pointer-events:none}' +
        '#flota-login .fl-c:hover:before,#flota-login .fl-c:active:before{opacity:1}#flota-login .fl-c:hover{border-color:rgba(160,200,255,.55)}#flota-login .fl-c:active{transform:scale(.97)}' +
        '#flota-login .fl-c.sk{height:78px;pointer-events:none;animation:flSk 1.2s ease-in-out infinite;opacity:.5}@keyframes flSk{50%{opacity:.22}}' +
        '#flota-login .fl-av{position:relative;flex:none;width:54px;height:54px;border-radius:19px;display:grid;place-items:center;background:linear-gradient(145deg,#1d74dc,#0b3a7a);color:#fff;font:700 21px Sora,Montserrat,sans-serif;box-shadow:inset 0 0 0 1px rgba(255,255,255,.25),0 8px 20px -8px rgba(28,104,196,.9)}' +
        '#flota-login .fl-nm{position:relative;flex:1;min-width:0;overflow-wrap:break-word}' +
        '#flota-login .fl-go{position:relative;flex:none;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;background:rgba(255,255,255,.14);color:#fff;transition:transform .3s cubic-bezier(.2,.8,.2,1),background .3s}#flota-login .fl-go svg{width:16px;height:16px}#flota-login .fl-c:hover .fl-go{transform:translateX(4px);background:rgba(255,255,255,.26)}' +
        '#flota-login .fl-link{display:block;width:100%;margin:12px 0 0;padding:12px;background:none;border:0;color:rgba(255,255,255,.7);font:500 14px Sora,Montserrat,sans-serif;text-decoration:underline;text-underline-offset:4px;cursor:pointer;text-align:center}' +
        '#flota-login .fl-main>.fl-link{animation:flUp .7s cubic-bezier(.2,.8,.2,1) 1.7s both}' +
        '#flota-login .re .ch,#flota-login .re .fl-icow,#flota-login .re .fl-by,#flota-login .re .fl-main>h2,#flota-login .re .fl-main>.fl-lead,#flota-login .re .fl-main>.fl-link{animation:none}#flota-login .re .fl-c{animation-delay:calc(.1s + var(--k,0)*.06s)}' +
        '#flota-login .fl-modal{position:fixed;inset:0;z-index:5;display:flex;align-items:flex-start;justify-content:center;padding:clamp(24px,13vh,150px) 18px 24px;overflow-y:auto}' +
        '#flota-login .fl-scrim{position:fixed;inset:0;background:radial-gradient(ellipse 90% 70% at 50% 35%,rgba(10,30,66,.45),rgba(2,8,20,.78));animation:flSc .5s ease both}@keyframes flSc{from{opacity:0}}' +
        '#flota-login .fl-sheet{position:relative;overflow:hidden;width:min(100%,420px);padding:22px 22px 18px;border-radius:30px;background:rgba(14,36,76,.78);border:1px solid rgba(255,255,255,.2);-webkit-backdrop-filter:blur(26px) saturate(150%);backdrop-filter:blur(26px) saturate(150%);box-shadow:0 50px 90px -30px rgba(0,0,0,.85),inset 0 1px 0 rgba(255,255,255,.12)}' +
        '#flota-login .fl-sheet.suave{animation:flPaso .6s cubic-bezier(.2,.85,.25,1) both}@keyframes flPaso{from{opacity:0;transform:translateY(34px) scale(.95)}to{opacity:1;transform:none}}' +
        '#flota-login .fl-sheet>*:not(.fl-yo){animation:flUp .5s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(var(--d,.28s) + var(--q,0)*.06s)}#flota-login .fl-sheet>*:nth-child(2){--q:0}#flota-login .fl-sheet>*:nth-child(3){--q:1}#flota-login .fl-sheet>*:nth-child(4){--q:2}#flota-login .fl-sheet>*:nth-child(5){--q:3}' +
        '#flota-login .fl-yo{position:relative;display:flex;align-items:center;gap:16px;margin:0 0 20px;min-width:0}#flota-login .fl-yo .fl-nm{font:600 18px/1.2 Sora,Montserrat,sans-serif;transform-origin:left center}' +
        '#flota-login .fl-x{flex:none;width:36px;height:36px;margin-left:auto;border:0;border-radius:50%;background:rgba(255,255,255,.1);color:#fff;font:400 20px/1 Sora,sans-serif;cursor:pointer;display:grid;place-items:center;transition:background .2s}#flota-login .fl-x:hover{background:rgba(255,255,255,.2)}' +
        '#flota-login .fl-sheet p{margin:0 0 18px;color:rgba(255,255,255,.74);font-size:14px;line-height:1.45}' +
        '#flota-login label{display:block;font:600 11px/1 Sora,Montserrat,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:rgba(255,255,255,.62);margin:0 0 8px 6px}' +
        '#flota-login input{width:100%;height:54px;padding:0 20px;border-radius:999px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.08);color:#fff;font:400 16px Sora,Montserrat,sans-serif;margin-bottom:16px;outline:0;transition:border-color .25s,background .25s,box-shadow .25s}' +
        '#flota-login input:focus{border-color:rgba(255,255,255,.75);background:rgba(255,255,255,.13);box-shadow:0 0 0 4px rgba(120,170,255,.24)}' +
        '#flota-login #fl-e{min-height:20px;margin:-2px 0 10px 6px;color:#ff8a92;font-size:13px;font-weight:600;line-height:1.35}#flota-login #fl-e:not(:empty){animation:flShake .45s cubic-bezier(.3,.6,.3,1)}@keyframes flShake{20%{transform:translateX(-6px)}40%{transform:translateX(6px)}60%{transform:translateX(-4px)}80%{transform:translateX(3px)}}' +
        '#flota-login #fl-b{position:relative;overflow:hidden;width:100%;min-height:54px;border:0;border-radius:999px;background:#fff;color:#04152b;font:700 15px Sora,Montserrat,sans-serif;cursor:pointer;box-shadow:0 14px 34px -12px rgba(255,255,255,.55);transition:transform .16s,opacity .2s}#flota-login #fl-b:active{transform:scale(.97)}#flota-login #fl-b:disabled{opacity:.65}' +
        '#flota-login #fl-b:before{content:"";position:absolute;top:0;bottom:0;width:60%;left:-70%;background:linear-gradient(100deg,transparent,rgba(28,104,196,.26),transparent);animation:flBrillo 3.4s ease-in-out 1.2s infinite}@keyframes flBrillo{0%{left:-70%}45%,100%{left:130%}}' +
        '#flota-login .fl-h{margin:14px 6px 0;font-size:12px;line-height:1.4;color:rgba(255,255,255,.5);text-align:center}' +
        '#flota-login.fl-out{pointer-events:none;animation:flOut .6s cubic-bezier(.55,0,.2,1) forwards}@keyframes flOut{to{opacity:0;transform:scale(1.08);filter:blur(8px)}}' +
        '@media (prefers-reduced-motion:reduce){#flota-login *,#flota-login *:before,#flota-login *:after{animation:none!important;transition-duration:.01s!important}}';
      document.head.appendChild(st);
    }
    var host = document.createElement('div'); host.id = 'flota-login'; host.innerHTML = ''; var el = document.createElement('div'); el.className = 'fl-stage'; host.appendChild(el);
    function chars(t, n) { var o = ''; for (var k = 0; k < t.length; k++) { var c = t.charAt(k); o += c === ' ' ? '<span class="sp"></span>' : '<span class="ch" style="--i:' + (n + k) + '">' + esc(c) + '</span>'; } return o; }
    function hero() { return '<div class="fl-top"><div class="fl-icow"><img class="fl-ico" src="assets/icon-192.png" alt=""></div><div class="fl-t"><b>' + chars('Control', 0) + '</b><span class="sp"></span><span class="lt">' + chars('de flota', 8) + '</span></div><div class="fl-by">by <i><s>iNGEN</s><u>IA</u></i></div></div>'; }
    var FOOT = '';
    var RUTA = 'M-30 690C80 610 120 740 230 650S390 470 440 520';
    var BG = '<div class="fl-bg"><div class="px p0"><div class="fl-aur a1"></div><div class="fl-aur a2"></div></div><div class="px p1"><div class="fl-gridw"><div class="fl-grid"></div></div></div><div class="px p2"><svg class="fl-route" viewBox="0 0 400 800" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><path class="rl" d="' + RUTA + '"/><path class="rg" pathLength="1000" d="' + RUTA + '"/></svg></div><div class="fl-vig"></div></div>';
    var IR = '<span class="fl-go"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3l5 5-5 5"/></svg></span>';
    var COLS = [];
    function col() { return ''; }
    function ini(n) { var p = String(n || '').trim().split(/\s+/); return ((p[0] || '?')[0] + (p[1] ? p[1][0] : '')).toUpperCase(); }
    function parallax(h) {
      if (window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches) return;
      var tx = 0, ty = 0, cx = 0, cy = 0, on = false;
      function paso() { if (!h.isConnected) return; cx += (tx - cx) * .08; cy += (ty - cy) * .08; h.style.setProperty('--px', cx.toFixed(3)); h.style.setProperty('--py', cy.toFixed(3)); if (Math.abs(tx - cx) > .002 || Math.abs(ty - cy) > .002) requestAnimationFrame(paso); else on = false; }
      function mover(x, y) { tx = Math.max(-1, Math.min(1, x)); ty = Math.max(-1, Math.min(1, y)); if (!on) { on = true; requestAnimationFrame(paso); } }
      window.addEventListener('pointermove', function (e) { if (h.isConnected) mover((e.clientX / innerWidth - .5) * 2, (e.clientY / innerHeight - .5) * 2); }, { passive: true });
      window.addEventListener('deviceorientation', function (e) { if (h.isConnected && e.gamma != null) mover(e.gamma / 22, ((e.beta || 50) - 50) / 22); }, { passive: true });
      h.addEventListener('pointermove', function (e) { var c = e.target.closest && e.target.closest('.fl-c'); if (c) { var r = c.getBoundingClientRect(); c.style.setProperty('--mx', (e.clientX - r.left) + 'px'); c.style.setProperty('--my', (e.clientY - r.top) + 'px'); } }, { passive: true });
      h.addEventListener('pointerdown', function (e) { var c = e.target.closest && e.target.closest('.fl-c'); if (c) { var r = c.getBoundingClientRect(); c.style.setProperty('--mx', (e.clientX - r.left) + 'px'); c.style.setProperty('--my', (e.clientY - r.top) + 'px'); } }, { passive: true });
    }
    function salida() { host.classList.add('fl-out'); setTimeout(function () { host.remove(); }, 650); }
    function paso1() {
      el.innerHTML = '<div class="fl-wrap">' + hero() + '<div class="fl-main"><h2>Elegí tu usuario</h2><p class="fl-lead">Tocá tu nombre y después poné tu clave.</p><div id="fl-cards" class="fl-cards"><div class="fl-c sk"></div></div><div id="fl-e0" style="text-align:center;color:#ff8a92;font-size:13px;font-weight:600">' + esc(msg || '') + '</div><button type="button" class="fl-link" id="fl-man">Escribir mi usuario a mano</button></div></div>' + FOOT;
      el.querySelector('#fl-man').onclick = function () { msg = ''; textoManual(); };
      var ultimo = ls('flota-usuario') || '';
      llamar('quienes', {}, 'x', 'x').then(function (j) {
        var l = (j.usuarios || []).slice(); if (!l.length) { msg = 'La lista de usuarios llegó vacía.'; textoManual(); return; }
        l.sort(function (x, y) { return (y.usuario === ultimo) - (x.usuario === ultimo) || (x.nombre < y.nombre ? -1 : 1); });
        el.querySelector('#fl-cards').innerHTML = l.map(function (x, k) {
          return '<button type="button" class="fl-c" style="--k:' + k + '" data-u="' + esc(x.usuario) + '" data-n="' + esc(x.nombre) + '"><span class="fl-av">' + esc(ini(x.nombre)) + '</span><span class="fl-nm">' + esc(x.nombre) + '</span>' + IR + '</button>';
        }).join('');
        Array.prototype.forEach.call(el.querySelectorAll('.fl-c[data-u]'), function (c) { c.onclick = function () { claveDe(c.getAttribute('data-u'), c.getAttribute('data-n'), c); }; });
      }).catch(function (e) { msg = 'No pude traer la lista de usuarios: ' + ((e && e.message) || 'error') + (e && e.code ? ' [' + e.code + ']' : ''); textoManual(); });
    }
    var mo = null;
    var EASE = 'cubic-bezier(.2,.8,.2,1)';
    function rootM() { return mo ? mo.sheet : el; }
    function abrirModal(html, origen) {
      if (mo) { mo.remove(); mo = null; }
      mo = document.createElement('div'); mo.className = 'fl-modal';
      mo.innerHTML = '<div class="fl-scrim"></div><div class="fl-sheet" role="dialog" aria-modal="true">' + html + '</div>';
      host.appendChild(mo); mo.sheet = mo.querySelector('.fl-sheet'); mo.origen = origen || null; host.classList.add('fl-mo');
      var sh = mo.sheet, mm = window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches;
      if (origen && sh.animate && !mm) {
        var R1 = origen.getBoundingClientRect(), R2 = sh.getBoundingClientRect();
        var av = sh.querySelector('.fl-av'), nm = sh.querySelector('.fl-yo .fl-nm'), oa = origen.querySelector('.fl-av'), on = origen.querySelector('.fl-nm');
        var A2 = av.getBoundingClientRect(), N2 = nm.getBoundingClientRect(), A1 = oa.getBoundingClientRect(), N1 = on.getBoundingClientRect();
        var dx = (R1.left + R1.width / 2) - (R2.left + R2.width / 2), dy = (R1.top + R1.height / 2) - (R2.top + R2.height / 2), D = 640;
        origen.style.visibility = 'hidden';
        sh.style.setProperty('--d', '.3s');
        var an = sh.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)', width: R1.width + 'px', height: R1.height + 'px', borderRadius: '26px', backgroundColor: 'rgba(12,32,68,.55)' }, { transform: 'translate(0,0)', width: R2.width + 'px', height: R2.height + 'px', borderRadius: '30px', backgroundColor: 'rgba(14,36,76,.78)' }], { duration: D, easing: EASE, fill: 'both' });
        an.onfinish = function () { try { an.cancel(); } catch (x) {} var i = sh.querySelector('input:not([hidden])'); if (i) try { i.focus({ preventScroll: true }); } catch (x) {} };
        function flip(n, d, g, esc_) { var tx = (d.left - (R1.left + (g.left - R2.left))), ty = (d.top - (R1.top + (g.top - R2.top))); n.animate([{ transform: 'translate(' + tx + 'px,' + ty + 'px)' + (esc_ ? ' scale(' + esc_ + ')' : '') }, { transform: 'none' }], { duration: D, easing: EASE }); }
        flip(av, A1, A2); flip(nm, N1, N2, N1.width && N2.width ? Math.min(1, +(N1.height / N2.height).toFixed(3)) : 1);
      } else { sh.classList.add('suave'); setTimeout(function () { var i = sh.querySelector('input:not([hidden])'); if (i) try { i.focus({ preventScroll: true }); } catch (x) {} }, 450); }
    }
    function cerrarModal(cb) {
      if (!mo) { if (cb) cb(); return; }
      var m = mo, sh = m.sheet, o = m.origen; mo = null; host.classList.remove('fl-mo');
      var fin = function () { if (o) o.style.visibility = ''; m.remove(); if (cb) cb(); };
      var mm = window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches;
      if (o && o.isConnected && sh.animate && !mm) {
        var R1 = o.getBoundingClientRect(), R2 = sh.getBoundingClientRect(), dx = (R1.left + R1.width / 2) - (R2.left + R2.width / 2), dy = (R1.top + R1.height / 2) - (R2.top + R2.height / 2);
        Array.prototype.forEach.call(sh.children, function (c) { if (!c.classList.contains('fl-yo')) { c.style.animation = 'none'; c.style.transition = 'opacity .18s'; c.style.opacity = '0'; } });
        var x = sh.querySelector('.fl-x'); if (x) { x.style.transition = 'opacity .15s'; x.style.opacity = '0'; }
        var sc = m.querySelector('.fl-scrim'); sc.style.animation = 'none'; sc.style.transition = 'opacity .45s'; sc.style.opacity = '0';
        var an = sh.animate([{ transform: 'translate(0,0)', width: R2.width + 'px', height: R2.height + 'px', borderRadius: '30px' }, { transform: 'translate(' + dx + 'px,' + dy + 'px)', width: R1.width + 'px', height: R1.height + 'px', borderRadius: '26px' }], { duration: 520, easing: EASE, fill: 'forwards' });
        var av = sh.querySelector('.fl-av'), nm = sh.querySelector('.fl-yo .fl-nm'), oa = o.querySelector('.fl-av'), on = o.querySelector('.fl-nm');
        if (av && oa && nm && on) {
          var A2 = av.getBoundingClientRect(), N2 = nm.getBoundingClientRect(), A1 = oa.getBoundingClientRect(), N1 = on.getBoundingClientRect();
          var f2 = function (n, d, g, sc) { var tx = d.left - (R1.left + (g.left - R2.left)), ty = d.top - (R1.top + (g.top - R2.top)); n.animate([{ transform: 'none' }, { transform: 'translate(' + tx + 'px,' + ty + 'px)' + (sc ? ' scale(' + sc + ')' : '') }], { duration: 520, easing: EASE, fill: 'forwards' }); };
          f2(av, A1, A2); f2(nm, N1, N2, N2.height ? Math.min(1, +(N1.height / N2.height).toFixed(3)) : 1);
        }
        an.onfinish = fin;
      } else { m.style.transition = 'opacity .25s'; m.style.opacity = '0'; setTimeout(fin, 260); }
    }
    function cambiarModal(html) {
      var sh = mo && mo.sheet; if (!sh) return;
      var h0 = sh.offsetHeight; sh.innerHTML = html; sh.style.setProperty('--d', '.18s');
      var h1 = sh.offsetHeight; if (sh.animate && h0 !== h1) sh.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: 380, easing: EASE });
      var i = sh.querySelector('input:not([hidden])'); if (i) try { i.focus({ preventScroll: true }); } catch (x) {}
    }
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && mo && host.isConnected && mo.sheet.querySelector('#fl-x')) cerrarModal(); });
    function claveDe(u, nombre, origen) {
      el.classList.add('re');
      var html = '<div class="fl-yo"><span class="fl-av">' + esc(ini(nombre)) + '</span><span class="fl-nm">' + esc(nombre) + '</span><button type="button" class="fl-x" id="fl-x" aria-label="Cerrar">&#215;</button></div>' +
        '<form autocomplete="on"><input type="text" name="username" autocomplete="username" value="' + esc(u) + '" hidden>' +
        '<label for="fl-c">Clave</label><input id="fl-c" type="password" name="password" autocomplete="current-password">' +
        '<div id="fl-e"></div><button id="fl-b" type="submit">Entrar</button></form>' +
        '<div class="fl-h">¿Te olvidaste la clave? Pedile a un administrador que te genere una nueva.</div>';
      abrirModal(html, origen);
      var sh = mo.sheet; sh.querySelector('#fl-x').onclick = function () { cerrarModal(); };
      enviar(u);
    }
    function textoManual() {
      el.classList.add('re');
      var html = '<p>Entrá con tu usuario y tu clave.</p><form autocomplete="on">' +
        '<label for="fl-n">Usuario</label><input id="fl-n" type="text" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" value="' + esc(ls('flota-usuario') || '') + '">' +
        '<label for="fl-c">Clave</label><input id="fl-c" type="password" name="password" autocomplete="current-password">' +
        '<div id="fl-e">' + esc(msg || '') + '</div><button id="fl-b" type="submit">Entrar</button></form>' +
        '<button type="button" class="fl-link" id="fl-vol">Volver a la lista</button>';
      abrirModal(html, null);
      mo.sheet.querySelector('#fl-vol').onclick = function () { msg = ''; cerrarModal(function () { paso1(); }); };
      enviar(null);
    }
    function enviar(fijo) {
      var r = rootM(), f = r.querySelector('form'), e = r.querySelector('#fl-e'), b = r.querySelector('#fl-b');
      f.onsubmit = async function (ev) {
        ev.preventDefault();
        var u = fijo || r.querySelector('#fl-n').value.trim().toLowerCase(), c = r.querySelector('#fl-c').value.trim();
        if (!u || !c) { e.textContent = 'Completá tu usuario y tu clave.'; return; }
        b.disabled = true; b.textContent = 'Verificando…'; e.textContent = '';
        try {
          S.usuario = u; S.clave = c;
          var j = await llamar('leer', { ver: null }, c, u);
          S.usuario = j.usuario || u; ls('flota-usuario', S.usuario);
          aplicarPerfil(j);
          if (j.cambiar) paso2(); else terminar(j);
        } catch (x) {
          S.clave = null; b.disabled = false; b.textContent = 'Entrar'; e.textContent = ''; void e.offsetWidth; e.textContent = fallaTxt(x);
        }
      };
    }
    function paso2() {
      var html = '<p>Hola, ' + esc(S.nombre || '') + '. Esta clave es temporal: elegí la tuya para seguir. Mínimo 6 caracteres.</p><form autocomplete="off">' +
        '<label for="fl-n1">Clave nueva</label><input id="fl-n1" type="password" autocomplete="new-password">' +
        '<label for="fl-n2">Repetí la clave nueva</label><input id="fl-n2" type="password" autocomplete="new-password">' +
        '<div id="fl-e"></div><button id="fl-b" type="submit">Guardar y entrar</button></form>';
      if (mo) cambiarModal(html); else { el.classList.add('re'); abrirModal(html, null); }
      var r = rootM(), f = r.querySelector('form'), e = r.querySelector('#fl-e'), b = r.querySelector('#fl-b');
      f.onsubmit = async function (ev) {
        ev.preventDefault();
        var n1 = r.querySelector('#fl-n1').value.trim(), n2 = r.querySelector('#fl-n2').value.trim();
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
      salida(); if (resolver) resolver(); arrancarPoll();
    }
    host.insertAdjacentHTML('afterbegin', BG); document.body.appendChild(host); parallax(host);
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
