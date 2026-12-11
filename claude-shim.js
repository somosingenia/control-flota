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
        '#flota-login{position:fixed;inset:0;z-index:200;overflow-x:hidden;overflow-y:auto;-webkit-overflow-scrolling:touch;font-family:Sora,Montserrat,system-ui,sans-serif;color:#fff;background:#03112a;--px:0;--py:0}' +
        '#flota-login *{box-sizing:border-box}' +
        '#flota-login .fl-bg{position:fixed;inset:0;overflow:hidden;pointer-events:none;background:linear-gradient(180deg,#0a2a5c 0%,#06183a 38%,#030d20 72%,#020816 100%)}' +
        '#flota-login .px{position:absolute;inset:0;will-change:transform}' +
        '#flota-login .p1{transform:translate3d(calc(var(--px)*-10px),calc(var(--py)*-8px),0)}#flota-login .p2{transform:translate3d(calc(var(--px)*-22px),calc(var(--py)*-12px),0)}#flota-login .p3{transform:translate3d(calc(var(--px)*-40px),0,0)}#flota-login .p0{transform:translate3d(calc(var(--px)*6px),calc(var(--py)*5px),0)}' +
        '#flota-login .fl-aur{position:absolute;border-radius:50%;will-change:transform}' +
        '#flota-login .a1{left:-30%;top:-18%;width:110vmax;height:80vmax;background:radial-gradient(closest-side,rgba(21,96,184,.75),rgba(21,96,184,0));animation:flA1 16s ease-in-out infinite alternate}' +
        '#flota-login .a2{right:-40%;bottom:-6%;width:90vmax;height:70vmax;background:radial-gradient(closest-side,rgba(230,57,70,.30),rgba(230,57,70,0));animation:flA2 19s ease-in-out infinite alternate}' +
        '@keyframes flA1{to{transform:translate3d(14vmax,9vmax,0) scale(1.12)}}@keyframes flA2{to{transform:translate3d(-12vmax,-8vmax,0) scale(1.18)}}' +
        '#flota-login .fl-star{position:absolute;border-radius:50%;background:#fff;opacity:.15;animation:flTw 3s ease-in-out infinite}@keyframes flTw{50%{opacity:.95}}' +
        '#flota-login .fl-sky{position:absolute;left:0;bottom:118px;width:2880px;height:190px;animation:flSky 44s linear infinite;will-change:transform}@keyframes flSky{to{transform:translate3d(-720px,0,0)}}' +
        '#flota-login .fl-sky.far{bottom:128px;opacity:.5;animation:flSkyF 90s linear infinite;transform-origin:left bottom}@keyframes flSkyF{from{transform:scale(.7)}to{transform:scale(.7) translate3d(-720px,0,0)}}' +
        '#flota-login .fl-road{position:absolute;left:0;right:0;bottom:0;height:132px;overflow:hidden;background:linear-gradient(180deg,#06142b 0%,#020a18 100%);box-shadow:0 -1px 0 rgba(255,255,255,.14),0 -22px 60px -10px rgba(21,96,184,.35)}' +
        '#flota-login .fl-lanes{position:absolute;left:0;top:50%;width:calc(100% + 120px);height:5px;margin-top:-2px;background:repeating-linear-gradient(90deg,rgba(255,255,255,.75) 0 52px,transparent 52px 120px);animation:flLane .5s linear infinite;will-change:transform}' +
        '@keyframes flLane{to{transform:translate3d(-120px,0,0)}}' +
        '#flota-login .fl-edge{position:absolute;left:0;right:0;height:2px;background:rgba(255,255,255,.2)}#flota-login .fl-edge.l{top:14px}#flota-login .fl-edge.r{bottom:12px}' +
        '#flota-login .fl-veh{position:absolute;bottom:54px;left:0;width:150px;height:52px;will-change:transform;animation:flDrive 15s cubic-bezier(.45,.05,.4,1) 1.1s infinite;transform:translate3d(-200px,0,0)}' +
        '@keyframes flDrive{0%{transform:translate3d(-200px,0,0)}46%{transform:translate3d(calc(100vw + 60px),0,0)}100%{transform:translate3d(calc(100vw + 60px),0,0)}}' +
        '#flota-login .fl-veh svg{width:100%;height:100%;display:block;animation:flBob .45s ease-in-out infinite alternate}@keyframes flBob{to{transform:translateY(-1.5px)}}' +
        '#flota-login .fl-streak{position:absolute;height:3px;border-radius:3px;will-change:transform;opacity:0}' +
        '#flota-login .s1{bottom:96px;right:0;width:110px;background:linear-gradient(270deg,rgba(255,70,80,0),#ff4650);box-shadow:0 0 16px 3px rgba(255,70,80,.55);animation:flS1 7.5s linear 3s infinite}@keyframes flS1{0%{opacity:0;transform:translate3d(130px,0,0)}4%{opacity:1}30%{opacity:1}34%,100%{opacity:0;transform:translate3d(calc(-100vw - 140px),0,0)}}' +
        '#flota-login .s2{bottom:78px;left:0;width:90px;background:linear-gradient(90deg,rgba(255,255,255,0),#fff);box-shadow:0 0 18px 4px rgba(190,220,255,.55);animation:flS2 11s linear 6s infinite}@keyframes flS2{0%{opacity:0;transform:translate3d(-120px,0,0)}3%{opacity:1}22%{opacity:1}26%,100%{opacity:0;transform:translate3d(calc(100vw + 140px),0,0)}}' +
        '#flota-login .fl-stage{position:relative;min-height:100%}' +
        '#flota-login .fl-wrap{min-height:100%;display:flex;flex-direction:column;align-items:center;padding:calc(env(safe-area-inset-top,0px) + 40px) 20px 170px}' +
        '#flota-login .fl-top{display:flex;flex-direction:column;align-items:center;text-align:center;width:100%;max-width:440px;margin-bottom:26px}' +
        '#flota-login .fl-icow{position:relative;width:88px;height:88px;animation:flIco 1s cubic-bezier(.2,.9,.25,1.15) .05s both}' +
        '@keyframes flIco{from{opacity:0;transform:translateY(-26px) scale(.5) rotate(-14deg)}to{opacity:1;transform:none}}' +
        '#flota-login .fl-icow:before,#flota-login .fl-icow:after{content:"";position:absolute;inset:0;border-radius:26px;border:2px solid rgba(120,175,255,.7);animation:flPulso2 2.8s ease-out 1s infinite}#flota-login .fl-icow:after{animation-delay:2.1s}' +
        '@keyframes flPulso2{0%{transform:scale(1);opacity:.7}100%{transform:scale(1.75);opacity:0}}' +
        '#flota-login .fl-ico{position:relative;width:88px;height:88px;border-radius:26px;display:block;box-shadow:0 18px 40px -14px rgba(0,0,0,.75),0 0 0 1px rgba(255,255,255,.16),0 0 64px -8px rgba(21,96,184,.95);animation:flFloat 4.5s ease-in-out 1.1s infinite alternate}@keyframes flFloat{to{transform:translateY(-5px)}}' +
        '#flota-login .fl-t{display:flex;flex-wrap:wrap;justify-content:center;margin-top:20px;font-weight:300;font-size:clamp(32px,10vw,44px);letter-spacing:-.04em;line-height:1.05}#flota-login .fl-t b{font-weight:700;display:inline-flex}#flota-login .fl-t .lt{display:inline-flex}' +
        '#flota-login .ch{display:inline-block;animation:flCh .8s cubic-bezier(.2,.85,.25,1) both;animation-delay:calc(.25s + var(--i)*.04s)}@keyframes flCh{from{opacity:0;transform:translateY(60%) rotate(5deg);filter:blur(7px)}to{opacity:1;transform:none;filter:none}}#flota-login .sp{display:inline-block;width:.26em}' +
        '#flota-login .fl-by{margin-top:8px;font-size:12px;font-weight:600;letter-spacing:.04em;color:rgba(255,255,255,.62);animation:flUp .7s cubic-bezier(.2,.8,.2,1) .95s both}#flota-login .fl-by i{font-style:normal;color:#fff;letter-spacing:0}#flota-login .fl-by i s{text-decoration:none;font-weight:300}#flota-login .fl-by i u{text-decoration:none;font-weight:700}' +
        '@keyframes flUp{from{opacity:0;transform:translateY(22px)}to{opacity:1;transform:none}}' +
        '#flota-login .fl-main{width:100%;max-width:440px}' +
        '#flota-login .fl-main>h2,#flota-login .fl-main>.fl-lead{animation:flUp .7s cubic-bezier(.2,.8,.2,1) 1.05s both}#flota-login .fl-main>.fl-lead{animation-delay:1.15s}' +
        '#flota-login h2{margin:0 0 4px;font-weight:600;font-size:20px;letter-spacing:-.01em}' +
        '#flota-login .fl-lead{margin:0 0 16px;color:rgba(255,255,255,.64);font-size:14px;line-height:1.45}' +
        '#flota-login .fl-cards{display:flex;flex-direction:column;gap:12px;perspective:800px}' +
        '#flota-login .fl-c{position:relative;overflow:hidden;width:100%;display:flex;align-items:center;gap:16px;min-height:78px;padding:12px 18px 12px 12px;border-radius:26px;border:1px solid rgba(255,255,255,.18);background:rgba(10,28,60,.46);-webkit-backdrop-filter:blur(18px) saturate(140%);backdrop-filter:blur(18px) saturate(140%);color:#fff;font:600 18px/1.2 Sora,Montserrat,sans-serif;text-align:left;cursor:pointer;box-shadow:0 18px 40px -22px rgba(0,0,0,.85);transition:transform .25s cubic-bezier(.2,.8,.2,1),border-color .25s,box-shadow .35s,opacity .35s,filter .35s;animation:flCard .8s cubic-bezier(.2,.85,.25,1) both;animation-delay:calc(1.25s + var(--k,0)*.1s)}' +
        '@keyframes flCard{from{opacity:0;transform:translateY(46px) rotateX(-18deg) scale(.94)}to{opacity:1;transform:none}}' +
        '#flota-login .fl-c:before{content:"";position:absolute;inset:0;background:radial-gradient(220px circle at var(--mx,50%) var(--my,50%),rgba(120,175,255,.30),rgba(120,175,255,0) 65%);opacity:0;transition:opacity .3s;pointer-events:none}' +
        '#flota-login .fl-c:hover:before,#flota-login .fl-c:active:before{opacity:1}#flota-login .fl-c:hover{border-color:rgba(160,200,255,.55)}#flota-login .fl-c:active{transform:scale(.97)}' +
        '#flota-login .fl-c.sk{height:78px;pointer-events:none;animation:flSk 1.2s ease-in-out infinite;opacity:.5}@keyframes flSk{50%{opacity:.22}}' +
        '#flota-login .fl-cards.go .fl-c:not(.sel){opacity:0;transform:scale(.9) translateY(14px);filter:blur(5px);pointer-events:none}' +
        '#flota-login .fl-cards.go .fl-c.sel{transform:scale(1.035);border-color:#fff;box-shadow:0 0 0 1px #fff,0 0 50px -4px rgba(120,175,255,.8)}' +
        '#flota-login .fl-av{position:relative;flex:none;width:54px;height:54px;border-radius:19px;display:grid;place-items:center;background:linear-gradient(145deg,#1d74dc,#0b3a7a);color:#fff;font:700 21px Sora,Montserrat,sans-serif;box-shadow:inset 0 0 0 1px rgba(255,255,255,.25),0 8px 20px -8px rgba(21,96,184,.9)}' +
        '#flota-login .fl-nm{position:relative;flex:1;min-width:0;overflow-wrap:break-word}' +
        '#flota-login .fl-go{position:relative;flex:none;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;background:rgba(255,255,255,.14);color:#fff;transition:transform .3s cubic-bezier(.2,.8,.2,1),background .3s}#flota-login .fl-go svg{width:16px;height:16px}#flota-login .fl-c:hover .fl-go{transform:translateX(4px);background:rgba(255,255,255,.26)}' +
        '#flota-login .fl-link{display:block;width:100%;margin:14px 0 0;padding:12px;background:none;border:0;color:rgba(255,255,255,.72);font:500 14px Sora,Montserrat,sans-serif;text-decoration:underline;text-underline-offset:4px;cursor:pointer;text-align:center;animation:flUp .7s cubic-bezier(.2,.8,.2,1) 1.7s both}' +
        '#flota-login .fl-card{padding:22px 20px 20px;border-radius:30px;background:rgba(10,28,60,.5);border:1px solid rgba(255,255,255,.18);-webkit-backdrop-filter:blur(22px) saturate(150%);backdrop-filter:blur(22px) saturate(150%);box-shadow:0 40px 80px -30px rgba(0,0,0,.8);animation:flPaso .85s cubic-bezier(.2,.85,.25,1) both}' +
        '@keyframes flPaso{from{opacity:0;transform:translateY(50px) scale(.94);filter:blur(8px)}to{opacity:1;transform:none;filter:none}}' +
        '#flota-login .fl-yo{display:flex;align-items:center;gap:14px;margin:0 0 18px;min-width:0;animation:flUp .6s cubic-bezier(.2,.8,.2,1) .2s both}#flota-login .fl-yo .fl-nm{font:600 20px/1.2 Sora,Montserrat,sans-serif}' +
        '#flota-login .fl-card>*:not(.fl-yo){animation:flUp .6s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(.3s + var(--q,0)*.07s)}#flota-login .fl-card>*:nth-child(2){--q:0}#flota-login .fl-card>*:nth-child(3){--q:1}#flota-login .fl-card>*:nth-child(4){--q:2}#flota-login .fl-card>*:nth-child(5){--q:3}#flota-login .fl-card>*:nth-child(6){--q:4}#flota-login .fl-card>*:nth-child(7){--q:5}' +
        '#flota-login .fl-card p{margin:0 0 18px;color:rgba(255,255,255,.74);font-size:14px;line-height:1.45}' +
        '#flota-login label{display:block;font:600 11px/1 Sora,Montserrat,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:rgba(255,255,255,.62);margin:0 0 8px 6px}' +
        '#flota-login input{width:100%;height:54px;padding:0 20px;border-radius:999px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.08);color:#fff;font:400 16px Sora,Montserrat,sans-serif;margin-bottom:16px;outline:0;transition:border-color .25s,background .25s,box-shadow .25s,transform .25s}' +
        '#flota-login input:focus{border-color:rgba(255,255,255,.75);background:rgba(255,255,255,.13);box-shadow:0 0 0 4px rgba(120,170,255,.24);transform:translateY(-1px)}' +
        '#flota-login #fl-e{min-height:20px;margin:-2px 0 10px 6px;color:#ff8a92;font-size:13px;font-weight:600;line-height:1.35}#flota-login #fl-e:not(:empty){animation:flShake .45s cubic-bezier(.3,.6,.3,1)}@keyframes flShake{20%{transform:translateX(-6px)}40%{transform:translateX(6px)}60%{transform:translateX(-4px)}80%{transform:translateX(3px)}}' +
        '#flota-login #fl-b{position:relative;overflow:hidden;width:100%;min-height:54px;border:0;border-radius:999px;background:#fff;color:#04152b;font:700 15px Sora,Montserrat,sans-serif;cursor:pointer;box-shadow:0 14px 34px -12px rgba(255,255,255,.55);transition:transform .16s,opacity .2s,box-shadow .3s}#flota-login #fl-b:active{transform:scale(.97)}#flota-login #fl-b:disabled{opacity:.65}' +
        '#flota-login #fl-b:before{content:"";position:absolute;top:0;bottom:0;width:60%;left:-70%;background:linear-gradient(100deg,transparent,rgba(21,96,184,.28),transparent);animation:flBrillo 3.2s ease-in-out 1.4s infinite}@keyframes flBrillo{0%{left:-70%}45%,100%{left:130%}}' +
        '#flota-login .fl-h{margin:14px 6px 0;font-size:12px;line-height:1.4;color:rgba(255,255,255,.52);text-align:center}' +
        '#flota-login .re .ch,#flota-login .re .fl-icow,#flota-login .re .fl-by,#flota-login .re .fl-ico{animation:none}#flota-login .re .fl-icow:before,#flota-login .re .fl-icow:after{animation:flPulso2 2.8s ease-out infinite}#flota-login .re .fl-main>h2,#flota-login .re .fl-main>.fl-lead{animation:flUp .5s cubic-bezier(.2,.8,.2,1) .05s both}#flota-login .re .fl-c{animation-delay:calc(.12s + var(--k,0)*.07s)}#flota-login .re .fl-link{animation-delay:.35s}' +
        '#flota-login.fl-out{pointer-events:none;animation:flOut .6s cubic-bezier(.55,0,.2,1) forwards}@keyframes flOut{to{opacity:0;transform:scale(1.12);filter:blur(10px)}}#flota-login.fl-out .fl-lanes{animation-duration:.1s}#flota-login.fl-out .fl-sky{animation-duration:3s}' +
        '@media (prefers-reduced-motion:reduce){#flota-login *,#flota-login *:before,#flota-login *:after{animation:none!important;transition-duration:.01s!important}#flota-login .fl-veh,#flota-login .fl-streak{display:none}}';
      document.head.appendChild(st);
    }
    var host = document.createElement('div'); host.id = 'flota-login'; host.innerHTML = ''; var el = document.createElement('div'); el.className = 'fl-stage'; host.appendChild(el);
    function chars(t, n) { var o = ''; for (var k = 0; k < t.length; k++) { var c = t.charAt(k); o += c === ' ' ? '<span class="sp"></span>' : '<span class="ch" style="--i:' + (n + k) + '">' + esc(c) + '</span>'; } return o; }
    function hero() { return '<div class="fl-top"><div class="fl-icow"><img class="fl-ico" src="assets/icon-192.png" alt=""></div><div class="fl-t"><b>' + chars('Control', 0) + '</b><span class="sp"></span><span class="lt">' + chars('de flota', 8) + '</span></div><div class="fl-by">by <i><s>iNGEN</s><u>IA</u></i></div></div>'; }
    var FOOT = '';
    var TORRES = (function () { var t = ''; for (var k = 0; k < 8; k++) { var x = k * 360; t += '<g transform="translate(' + x + ',0)"><path d="M170 190 L180 40 L190 190 M176 150 L184 150 M174 120 L186 120 M178 86 L182 86 M171 175 L189 135 M189 175 L171 135 M173 135 L187 95 M187 135 L173 95 M130 52 L230 52 M140 40 L220 40 M180 40 L180 22" fill="none" stroke="#0a1d3d" stroke-width="3.2" stroke-linecap="round"/><path d="M130 52 Q-10 92 -170 52 M230 52 Q370 92 530 52 M140 40 Q0 78 -160 40 M220 40 Q360 78 520 40" fill="none" stroke="rgba(150,190,255,.20)" stroke-width="1.4"/></g>'; } return '<svg viewBox="0 0 2880 190" width="2880" height="190" aria-hidden="true">' + t + '</svg>'; })();
    var TRUCK = '<svg viewBox="0 0 150 52" aria-hidden="true"><defs><linearGradient id="flbm" x1="0" x2="1"><stop offset="0" stop-color="#bfe0ff" stop-opacity=".55"/><stop offset="1" stop-color="#bfe0ff" stop-opacity="0"/></linearGradient></defs><path d="M96 30L150 18V44L96 40Z" fill="url(#flbm)"/><rect x="2" y="6" width="64" height="28" rx="4" fill="#e8eef8"/><path d="M66 12h18l11 11v11H66z" fill="#cdd8ea"/><rect x="74" y="15" width="11" height="8" rx="1.5" fill="#1560b8"/><rect x="2" y="30" width="93" height="3.5" fill="#e63946"/><circle cx="20" cy="38" r="6.5" fill="#06142b" stroke="#e8eef8" stroke-width="2.2"/><circle cx="48" cy="38" r="6.5" fill="#06142b" stroke="#e8eef8" stroke-width="2.2"/><circle cx="82" cy="38" r="6.5" fill="#06142b" stroke="#e8eef8" stroke-width="2.2"/><rect x="92" y="28" width="4" height="4" rx="1" fill="#fff6c2"/></svg>';
    var BG = '<div class="fl-bg"><div class="px p0"><div class="fl-aur a1"></div><div class="fl-aur a2"></div></div><div class="px p0" id="fl-stars"></div><div class="px p1"><div class="fl-sky far">' + TORRES + '</div></div><div class="px p2"><div class="fl-sky">' + TORRES + '</div></div><div class="fl-road"><div class="fl-edge l"></div><div class="fl-edge r"></div><div class="fl-lanes"></div></div><div class="fl-veh">' + TRUCK + '</div><div class="fl-streak s1"></div><div class="fl-streak s2"></div></div>';
    var IR = '<span class="fl-go"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3l5 5-5 5"/></svg></span>';
    var COLS = [];
    function col() { return ''; }
    function ini(n) { var p = String(n || '').trim().split(/\s+/); return ((p[0] || '?')[0] + (p[1] ? p[1][0] : '')).toUpperCase(); }
    function estrellas(h) {
      var c = h.querySelector('#fl-stars'); if (!c) return; var t = '';
      for (var k = 0; k < 38; k++) { var z = Math.random() < .2 ? 3 : 2; t += '<i class="fl-star" style="left:' + (Math.random() * 100).toFixed(1) + '%;top:' + (Math.random() * 52).toFixed(1) + '%;width:' + z + 'px;height:' + z + 'px;animation-delay:' + (Math.random() * 3).toFixed(2) + 's;animation-duration:' + (2.2 + Math.random() * 2.6).toFixed(1) + 's"></i>'; }
      c.innerHTML = t;
    }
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
      el.innerHTML = '<div class="fl-wrap">' + hero() + '<div class="fl-main"><h2>Elegí tu usuario</h2><p class="fl-lead">Tocá tu nombre y después poné tu clave.</p><div id="fl-cards" class="fl-cards"><div class="fl-c sk"></div></div><div id="fl-e" style="text-align:center">' + esc(msg || '') + '</div><button type="button" class="fl-link" id="fl-man">Escribir mi usuario a mano</button></div></div>' + FOOT;
      el.querySelector('#fl-man').onclick = function () { msg = ''; textoManual(); };
      var ultimo = ls('flota-usuario') || '';
      llamar('quienes', {}, 'x', 'x').then(function (j) {
        var l = (j.usuarios || []).slice(); if (!l.length) { msg = 'La lista de usuarios llegó vacía.'; textoManual(); return; }
        l.sort(function (x, y) { return (y.usuario === ultimo) - (x.usuario === ultimo) || (x.nombre < y.nombre ? -1 : 1); });
        el.querySelector('#fl-cards').innerHTML = l.map(function (x, k) {
          return '<button type="button" class="fl-c" style="--k:' + k + '" data-u="' + esc(x.usuario) + '" data-n="' + esc(x.nombre) + '"><span class="fl-av">' + esc(ini(x.nombre)) + '</span><span class="fl-nm">' + esc(x.nombre) + '</span>' + IR + '</button>';
        }).join('');
        Array.prototype.forEach.call(el.querySelectorAll('.fl-c[data-u]'), function (c) { c.onclick = function () { var cj = el.querySelector('#fl-cards'); if (cj.classList.contains('go')) return; c.classList.add('sel'); cj.classList.add('go'); setTimeout(function () { claveDe(c.getAttribute('data-u'), c.getAttribute('data-n')); }, 380); }; });
      }).catch(function (e) { msg = 'No pude traer la lista de usuarios: ' + ((e && e.message) || 'error') + (e && e.code ? ' [' + e.code + ']' : ''); textoManual(); });
    }
    function claveDe(u, nombre) {
      el.classList.add('re');
      el.innerHTML = '<div class="fl-wrap">' + hero() + '<div class="fl-main"><form class="fl-card" autocomplete="on"><div class="fl-yo"><span class="fl-av">' + esc(ini(nombre)) + '</span><span class="fl-nm">' + esc(nombre) + '</span></div>' +
        '<input type="text" name="username" autocomplete="username" value="' + esc(u) + '" hidden>' +
        '<label for="fl-c">Clave</label><input id="fl-c" type="password" name="password" autocomplete="current-password">' +
        '<div id="fl-e"></div><button id="fl-b" type="submit">Entrar</button>' +
        '<div class="fl-h">¿Te olvidaste la clave? Pedile a un administrador que te genere una nueva.</div></form>' +
        '<button type="button" class="fl-link" id="fl-at">No soy ' + esc(String(nombre).split(/\s+/)[0]) + '</button></div></div>' + FOOT;
      enviar(u); el.querySelector('#fl-at').onclick = function () { msg = ''; paso1(); };
      el.querySelector('#fl-c').focus();
    }
    function textoManual() {
      el.classList.add('re');
      el.innerHTML = '<div class="fl-wrap">' + hero() + '<div class="fl-main"><form class="fl-card" autocomplete="on"><p>Entrá con tu usuario y tu clave.</p>' +
        '<label for="fl-n">Usuario</label><input id="fl-n" type="text" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" value="' + esc(ls('flota-usuario') || '') + '">' +
        '<label for="fl-c">Clave</label><input id="fl-c" type="password" name="password" autocomplete="current-password">' +
        '<div id="fl-e">' + esc(msg || '') + '</div><button id="fl-b" type="submit">Entrar</button></form></div></div>' + FOOT;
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
      el.classList.add('re');
      el.innerHTML = '<div class="fl-wrap">' + hero() + '<div class="fl-main"><form class="fl-card" autocomplete="off"><p>Hola, ' + esc(S.nombre || '') + '. Esta clave es temporal: elegí la tuya para seguir. Mínimo 6 caracteres.</p>' +
        '<label for="fl-n1">Clave nueva</label><input id="fl-n1" type="password" autocomplete="new-password">' +
        '<label for="fl-n2">Repetí la clave nueva</label><input id="fl-n2" type="password" autocomplete="new-password">' +
        '<div id="fl-e"></div><button id="fl-b" type="submit">Guardar y entrar</button></form></div></div>' + FOOT;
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
      salida(); if (resolver) resolver(); arrancarPoll();
    }
    host.insertAdjacentHTML('afterbegin', BG); estrellas(host); document.body.appendChild(host); parallax(host);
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
