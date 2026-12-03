/* =========================================================
   balé — Área del estudio (estudio.html)
   Para Marifer, su asistente y las instructoras, con su cuenta de Supabase
   Auth (supabase-js en js/vendor, sesión en "bale-estudio-auth"). Todo pasa por
   las funciones estudio_* de la base de datos (docs/API.md), que deciden qué
   puede hacer cada rol; aquí solo se esconde lo que no le toca:
   - instructora: Mis clases (alumnas, lugar, primera vez y asistencia) y su .ics
   - asistente: Clases, Clientas, Cobros y Avisos
   - dueña: además Ajustes (pago, reservas, avisos, horario, precios, personal) y Exportar
   - dueña y asistente: Mensajes (envíos con foto a varias clientas, DECISIONES §67)
   Sin animaciones de entrada: es una herramienta. Lo que toca dinero o borra pide confirmación.
   ========================================================= */
(function(){
"use strict";
const NB = window.BALE;
const {$, esc} = NB;
const TZ = "America/Santo_Domingo";
const DIAS = ["Lunes","Martes","Miércoles","Jueves","Viernes","Sábado","Domingo"];
const PAGO = {pendiente:"Por pagar", pagado:"Pagada", membresia:"Membresía", cortesia:"Cortesía", certificado:"Certificado", revisar:"Revisar membresía"};
// Estado del pago de una reserva para el estudio: «revisar» si la clienta tiene membresía que no cubre la clase
const pagoDe = a=>a.pago_estado==="pendiente"&&a.revisar&&/membres/i.test(a.revisar)?"revisar":a.pago_estado;
// Las 4 opciones de pago al reservar o al cambiarlo (separadas: membresía no es «por pagar»)
const PAGO_OPC = [["membresia","Membresía (incluida, sin cobro)"],["pendiente","Por pagar (clase suelta)"],["pagado","Ya pagó"],["cortesia","Cortesía"],["certificado","Certificado (de regalo)"]];
const METODO = {transferencia:"Transferencia", tarjeta:"Tarjeta", efectivo:"Efectivo"};
let sb=null, YO=null, CAT=null, CFG=null;

/* ---------- Fechas (siempre las de La Vega) ---------- */
function nowLV(){
  const p={}; new Intl.DateTimeFormat("en-CA",{timeZone:TZ,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"})
    .formatToParts(new Date()).forEach(x=>{ p[x.type]=x.value; });
  return {fecha:`${p.year}-${p.month}-${p.day}`, hora:`${p.hour}:${p.minute}`};
}
const iso = d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const fromIso = s=>{ const [y,m,d]=s.split("-").map(Number); return new Date(y,m-1,d); };
const sumar = (s,n)=>{ const d=fromIso(s); d.setDate(d.getDate()+n); return iso(d); };
const hoy = ()=>nowLV().fecha;
const lunes = w=>{ const d=fromIso(hoy()); d.setDate(d.getDate()-((d.getDay()+6)%7)+7*w); return iso(d); };
const fmtDay = s=>fromIso(s).toLocaleDateString("es-DO",{weekday:"long",day:"numeric",month:"long"});
const fmtCorta = s=>fromIso(s).toLocaleDateString("es-DO",{day:"numeric",month:"short"}).replace(".","");
const h12 = t=>{ const [h,m]=t.split(":").map(Number); return `${h%12||12}:${String(m).padStart(2,"0")} ${h>=12?"pm":"am"}`; };
// Milisegundos de una fecha y hora de La Vega (UTC−4 todo el año)
const msLV = (f,t)=>{ const [y,mo,d]=f.split("-").map(Number), [h,mi]=(t||"00:00").split(":").map(Number); return Date.UTC(y,mo-1,d,h+4,mi); };
const finDeMes = s=>{ const d=fromIso(s); d.setMonth(d.getMonth()+1); d.setDate(d.getDate()-1); return iso(d); };
const dinero = n=>n==null||n===""?"":NB.money(+n);
const esAdmin = ()=>YO&&(YO.rol==="duena"||YO.rol==="asistente");
const esDuena = ()=>YO&&YO.rol==="duena";
// §75: quien maneja las redes solo ve «Ocupación» (números, sin nombres)
const esRedes = ()=>YO&&YO.rol==="redes";
const ROLES = {duena:"Dueña",asistente:"Asistente",instructora:"Instructora",redes:"Redes"};
// El administrador (César, bale.personal.admin): prueba los avisos y reanuda el WhatsApp en pausa (§57)
const esAdministrador = ()=>!!(YO&&YO.admin);

/* ---------- Avisos ---------- */
function aviso(msg,tipo){
  const a=$("#estAviso"); a.textContent=msg; a.hidden=!msg; a.className="estaviso"+(tipo?" "+tipo:"");
}
const listo = msg=>NB.toast(msg);

/* ---------- La base de datos ---------- */
class Prohibido extends Error {}
async function rpc(fn,args){
  const {data,error}=await sb.rpc(fn,args||{});
  if(error){
    if(error.code==="42501"||/no_autorizado|requiere_2fa/.test(error.message||"")){
      const e=new Prohibido(/requiere_2fa/.test(error.message||"")?"requiere_2fa":/no_autorizado/.test(error.message||"")?"no_autorizado":"permiso_base");
      e.hint=error.hint||""; throw e;
    }
    throw new Error(error.message||"error");
  }
  return data;
}
// Acción del personal: si sale bien devuelve los datos; si no, muestra el mensaje y devuelve null
async function hacer(fn,args,{dlg=false}={}){
  try{
    const r=await rpc(fn,args);
    if(r&&r.ok===false){ if(dlg) return r; aviso(r.mensaje||"No se pudo completar.","mal"); return null; }
    return r;
  }catch(e){
    if(e instanceof Prohibido){
      // 17/11/2026: un error de permiso en una acción no cierra la sesión si sigue vigente (antes sacaba a Bri al
      // cancelar por un fallo de la base). Solo se cierra si de verdad expiró, o si pide el segundo paso.
      if(e.message!=="requiere_2fa"&&await sesionViva()){
        const msg=e.message==="no_autorizado"
          ? (e.hint||"Tu cuenta no tiene permiso para esto.")+" Tu sesión sigue abierta."
          : "La base de datos no dejó completar esta acción por un permiso. Tu sesión sigue abierta. Si se repite, avísale a César con la hora.";
        if(dlg) return {ok:false,mensaje:msg};
        aviso(msg,"mal"); return null;
      }
      sesionTerminada(e.message); return null;
    }
    aviso("No hay conexión con la base de datos. Revisa el internet e inténtalo de nuevo.","mal");
    return dlg?{ok:false,mensaje:"No hay conexión con la base de datos. Inténtalo de nuevo."}:null;
  }
}
// ¿La sesión sigue vigente? Se pregunta al servidor de Auth (no basta el token guardado). Sin conexión, no se cierra.
async function sesionViva(){
  try{
    const {data,error}=await sb.auth.getUser();
    if(data&&data.user) return true;
    return !(error&&(error.status===401||error.status===403||/session|expired|jwt/i.test(error.name+" "+(error.message||""))));
  }catch(x){ return true; }
}
function sesionTerminada(cod){
  if(cerrarDlg) cerrarDlg(null);
  if(cod==="requiere_2fa"){ pedirSegundoPaso(); return; }
  aviso("Tu sesión terminó o tu cuenta no tiene permiso para esto. Vuelve a entrar.","mal");
  sb.auth.signOut().catch(()=>{}); mostrarEntrar();
}

/* ---------- Diálogo genérico ----------
   pedir({titulo, html, ok, accion(form) → true | "mensaje de error"}) → true si se aceptó */
let cerrarDlg=null;
function pedir({titulo, html, ok="Guardar", no="Cancelar", peligro=false, alAbrir, accion}){
  const dlg=$("#dlg"), form=$("#dlgForm");
  $("#dlgT").textContent=titulo; $("#dlgBody").innerHTML=html||"";
  const err=$("#dlgErr"); err.hidden=true; err.textContent="";
  const okB=$("#dlgOk"); okB.textContent=ok; okB.className="bbtn "+(peligro?"solid peligro":"solid"); okB.disabled=false;
  $("#dlgNo").textContent=no; $("#dlgNo").hidden=!no;
  return new Promise(res=>{
    const fin=v=>{ form.onsubmit=null; cerrarDlg=null; if(dlg.open) dlg.close(); res(v); };
    cerrarDlg=fin;
    $("#dlgNo").onclick=()=>fin(false); $("#dlgX").onclick=()=>fin(false);
    dlg.oncancel=e=>{ e.preventDefault(); fin(false); };
    form.onsubmit=async e=>{
      e.preventDefault();
      if(!accion){ fin(true); return; }
      okB.disabled=true; okB.setAttribute("aria-busy","true"); err.hidden=true;
      let r; try{ r=await accion(form); }catch(x){ r="No se pudo completar. Inténtalo de nuevo."; }
      okB.disabled=false; okB.removeAttribute("aria-busy");
      if(r===true||r===undefined){ fin(true); return; }
      if(r===null){ return; }                     // la sesión terminó: ya se cerró
      err.textContent=r; err.hidden=false; err.focus&&err.scrollIntoView({block:"nearest"});
    };
    dlg.showModal();
    if(alAbrir) alAbrir(form);
    const f=form.querySelector("#dlgBody input:not([type=hidden]),#dlgBody select,#dlgBody textarea"); (f||okB).focus();
  });
}
const v = (form,name)=>{ const el=form.querySelector(`[name="${name}"]`); return el?(el.type==="checkbox"?el.checked:el.value.trim()):""; };
const opt = (val,txt,sel)=>`<option value="${esc(val)}"${sel?" selected":""}>${esc(txt)}</option>`;

/* ---------- Sala: elegir un lugar (barra) ---------- */
function sala(){ const S=(CAT&&CAT.sala)||{filas:2,por_fila:8}; return {filas:+S.filas||2, por_fila:+S.por_fila||8}; }
// La sala real (foto «Ubicación de espacios», 8/11/2026): barra del espejo 9–16 y del fondo 7–8 arriba;
// tres barras de adelante 1–2, 3–4 y 5–6 abajo. Si la sala no tiene 16 lugares, filas en orden.
const ZONAS16=[{t:"Barra del fondo",ns:[7,8]},{t:"Barra del espejo",ns:[9,10,11,12,13,14,15,16]},{t:"Barras de adelante",ns:[1,2,3,4,5,6]}];
function zonas(){ const S=sala(), tot=S.filas*S.por_fila;
  return tot===16?ZONAS16:Array.from({length:S.filas},(_,f)=>({t:`Fila ${f+1}`,ns:Array.from({length:S.por_fila},(_,i)=>f*S.por_fila+i+1)})); }
function salaSVG(ocup){
  const set=new Set(ocup||[]), Z=zonas(), arriba=Z.length===3?[Z[0],Z[1]]:Z.slice(0,1), abajo=Z.length===3?[Z[2]]:Z.slice(1);
  const fila=(gs,y)=>{ let x=30, m=""; gs.forEach((g,gi)=>{ g.ns.forEach((n,i)=>{ if(Z.length===3&&g.t.startsWith("Barras")&&i&&i%2===0) x+=22;
      m+=`<g class="mk ${set.has(n)?"busy":"free"}"><line x1="${x-14}" y1="${y-15}" x2="${x+14}" y2="${y-15}"/><circle cx="${x}" cy="${y+4}" r="15"/><text x="${x}" y="${y+9}">${n}</text></g>`; x+=44; }); x+=22; }); return [m,x]; };
  const [m1,w1]=fila(arriba,56), [m2,w2]=fila(abajo,106), W=Math.max(w1,w2)+8;
  return `<svg viewBox="0 0 ${W} 136" role="presentation"><rect class="mirror" x="8" y="6" width="${W-16}" height="16" rx="4"/><text class="mtxt" x="${W/2}" y="18">ESPEJO</text>${m1}${m2}</svg>`;
}
// Botones de lugares dentro de un formulario; el elegido va en <input name="lugar">
function seatsHTML(ocup){
  const set=new Set(ocup||[]); let h=`<input type="hidden" name="lugar" value=""><div class="seats" data-seats>`;
  for(const z of zonas()){
    h+=`<div class="srow" role="group" aria-label="${z.t}"><span class="bar">${z.t} ${z.ns[0]}–${z.ns[z.ns.length-1]}</span><div style="--n:${Math.min(z.ns.length,8)}">`;
    for(const n of z.ns){ const b=set.has(n);
      h+=`<button type="button" class="seat ${b?"busy":""}" data-n="${n}" ${b?"disabled":""} aria-pressed="false" aria-label="Lugar ${n}, ${z.t.toLowerCase()}${b?", ocupado":""}">${n}</button>`; }
    h+=`</div></div>`;
  }
  return h+`</div>`;
}
function activarSeats(form){
  const box=form.querySelector("[data-seats]"); if(!box) return;
  box.addEventListener("click",e=>{ const b=e.target.closest("[data-n]"); if(!b||b.disabled) return;
    box.querySelectorAll(".seat").forEach(s=>s.setAttribute("aria-pressed",String(s===b)));
    form.querySelector('[name="lugar"]').value=b.dataset.n; });
}

/* =========================================================
   ENTRAR
   ========================================================= */
function mostrarEntrar(){
  YO=null; $("#app").hidden=true; $("#entrar").hidden=false; $("#salir").hidden=true; $("#cambiarClave").hidden=true; $("#seguridad").hidden=true; $("#quien").hidden=true;
  $("#fEntrar").hidden=false; $("#fNueva").hidden=true; $("#fCodigo").hidden=true;
}
/* ---------- Verificación en dos pasos (TOTP de Supabase Auth) ----------
   Si la cuenta tiene un factor verificado, después de la contraseña se pide el código.
   Si la dueña exige la verificación (exigir_2fa) y la cuenta todavía no la tiene, se le
   ofrece activarla ahí mismo; sin ella no entra. */
async function nivel2FA(){
  try{ const {data}=await sb.auth.mfa.getAuthenticatorAssuranceLevel(); return data||{}; }catch(e){ return {}; }
}
async function factorTotp(){
  try{ const {data}=await sb.auth.mfa.listFactors(); return ((data&&data.totp)||[]).find(f=>f.status==="verified")||null; }catch(e){ return null; }
}
async function pedirSegundoPaso(){
  const f=await factorTotp();
  if(!f){
    $("#app").hidden=true; $("#entrar").hidden=false; $("#fEntrar").hidden=true; $("#fCodigo").hidden=true;
    aviso("La dueña pidió la verificación en dos pasos para entrar. Actívala ahora: necesitas tu teléfono con una app de autenticación.","mal");
    const ok=await activar2FA(true);
    if(ok) entrarApp(); else { await sb.auth.signOut().catch(()=>{}); mostrarEntrar(); }
    return;
  }
  $("#app").hidden=true; $("#entrar").hidden=false; $("#fEntrar").hidden=true; $("#fNueva").hidden=true; $("#fCodigo").hidden=false;
  $("#eCodigo").value=""; $("#eCodigo").focus();
}
async function confirmarCodigo(e){
  e.preventDefault();
  const code=$("#eCodigo").value.replace(/\D/g,"");
  if(code.length!==6){ aviso("Escribe los 6 números del código.","mal"); return; }
  const f=await factorTotp(); if(!f){ mostrarEntrar(); return; }
  const b=$("#eCodBtn"); b.disabled=true;
  const {error}=await sb.auth.mfa.challengeAndVerify({factorId:f.id,code}).catch(()=>({error:{message:"red"}}));
  b.disabled=false;
  if(error){ aviso(error.message==="red"?"No hay conexión. Revisa el internet.":"Ese código no es válido o ya cambió. Escribe el que sale ahora en la app.","mal"); $("#eCodigo").select(); return; }
  $("#eCodigo").value=""; aviso(""); entrarApp();
}
async function entrarApp(){
  const n=await nivel2FA();
  if(n.nextLevel==="aal2"&&n.currentLevel!=="aal2"){ pedirSegundoPaso(); return; }
  let yo;
  try{ yo=await rpc("estudio_yo"); }
  catch(e){
    if(e instanceof Prohibido&&e.message==="requiere_2fa"){ pedirSegundoPaso(); return; }
    if(e instanceof Prohibido){ aviso("Tu cuenta no tiene acceso al área del estudio.","mal"); await sb.auth.signOut().catch(()=>{}); mostrarEntrar(); return; }
    aviso("No hay conexión con la base de datos. Inténtalo de nuevo en unos minutos.","mal"); mostrarEntrar(); return;
  }
  YO=yo; aviso("");
  // §75: «redes» solo tiene la ocupación (no pide los catálogos: cualquier otra función le daría «sin permiso»)
  const vacio={planes:[],horario:[],instructoras:[],tipos:[],sala:{filas:2,por_fila:8}};
  CAT=esRedes()?vacio:(await hacer("estudio_catalogos")||vacio);
  $("#entrar").hidden=true; $("#app").hidden=false; $("#salir").hidden=false; $("#cambiarClave").hidden=false;
  $("#seguridad").hidden=YO.rol==="instructora"||esRedes();
  const q=$("#quien"); q.hidden=false; q.textContent=`${YO.nombre} · ${ROLES[YO.rol]||""}`;
  montarTabs();
  pintarAlerta(null);   // §67: si WhatsApp pausó un mensaje, la franja sale en cualquier pestaña
}
async function login(e){
  e.preventDefault();
  const correo=$("#eCorreo").value.trim(), clave=$("#eClave").value;
  if(!correo||!clave){ aviso("Escribe tu correo y tu contraseña.","mal"); return; }
  const b=$("#eBtn"); b.disabled=true; b.textContent="Entrando…";
  const {error}=await sb.auth.signInWithPassword({email:correo,password:clave}).catch(()=>({error:{message:"red"}}));
  b.disabled=false; b.textContent="Entrar";
  if(error){ aviso(error.message==="red"?"No hay conexión. Revisa el internet.":"Correo o contraseña incorrectos.","mal"); return; }
  $("#eClave").value=""; entrarApp();
}
async function olvido(){
  const correo=$("#eCorreo").value.trim();
  if(!correo){ aviso("Escribe tu correo arriba y vuelve a pulsar «¿Olvidaste tu contraseña?».","mal"); $("#eCorreo").focus(); return; }
  await sb.auth.resetPasswordForEmail(correo,{redirectTo:location.origin+location.pathname}).catch(()=>{});
  aviso("Si ese correo es de una cuenta del estudio, te llegó un enlace para poner una contraseña nueva. Revisa también Spam.");
}
async function nuevaClave(e){
  e.preventDefault();
  const c=$("#eNueva").value;
  if(c.length<8){ aviso("La contraseña debe tener al menos 8 caracteres.","mal"); return; }
  const {error}=await sb.auth.updateUser({password:c}).catch(()=>({error:{}}));
  if(error){ aviso("No se pudo cambiar la contraseña. Pide otro enlace.","mal"); return; }
  $("#eNueva").value=""; aviso("Contraseña cambiada."); history.replaceState(null,"",location.pathname); entrarApp();
}
// Con la sesión iniciada: poner una contraseña nueva (no necesita correo)
async function cambiarClave(){
  const ok=await pedir({titulo:"Cambiar tu contraseña", ok:"Guardar contraseña",
    html:`<p class="privacy">Mínimo 8 caracteres. Mejor una frase que solo tú sepas.</p>
      <label class="fld">Contraseña nueva<input type="password" name="c1" autocomplete="new-password" minlength="8"></label>
      <label class="fld">Repítela<input type="password" name="c2" autocomplete="new-password" minlength="8"></label>`,
    accion:async f=>{
      const c1=f.querySelector('[name="c1"]').value, c2=f.querySelector('[name="c2"]').value;
      if(c1.length<8) return "La contraseña debe tener al menos 8 caracteres.";
      if(c1!==c2) return "Las dos contraseñas no son iguales.";
      const {error}=await sb.auth.updateUser({password:c1}).catch(()=>({error:{message:"red"}}));
      if(error) return error.message==="red"?"No hay conexión. Inténtalo de nuevo.":"No se pudo cambiar. Prueba con otra contraseña (más larga o distinta de la anterior).";
      return true; }});
  if(ok) listo("Contraseña cambiada");
}
// Activar la verificación en dos pasos: QR (o clave para escribir) → código de la app → verificado
async function activar2FA(obligatoria){
  // si quedó un intento a medias, se borra para empezar limpio
  try{ const {data}=await sb.auth.mfa.listFactors(); for(const f of ((data&&data.all)||[]).filter(x=>x.status!=="verified")) await sb.auth.mfa.unenroll({factorId:f.id}); }catch(e){}
  const {data:en,error}=await sb.auth.mfa.enroll({factorType:"totp",friendlyName:"balé"}).catch(()=>({error:{message:"red"}}));
  if(error||!en||!en.totp){ aviso(error&&error.message==="red"?"No hay conexión. Inténtalo de nuevo.":"No se pudo empezar la verificación en dos pasos. Avísale a César.","mal"); return false; }
  // Supabase da el QR como «data:image/svg+xml;utf-8,<svg…>» sin codificar: se vuelve a codificar para que el navegador lo pinte
  let svg=String(en.totp.qr_code||"");
  while(/^data:image\/svg\+xml[^,]*,/.test(svg)) svg=svg.replace(/^data:image\/svg\+xml[^,]*,/,"");
  if(!/^\s*</.test(svg)){ try{ svg=decodeURIComponent(svg); }catch(e){ svg=""; } }
  const qr=/^\s*<svg[\s>]/.test(svg)?"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg):"";
  const ok=await pedir({titulo:"Activar la verificación en dos pasos", ok:"Activar", no:obligatoria?"Salir":"Cancelar",
    html:`<ol class="pasos"><li>En tu teléfono, instala <b>Google Authenticator</b> o <b>Microsoft Authenticator</b> (gratis).</li>
      <li>En la app, pulsa <b>+</b> y escanea este código${qr?"":" (o escribe la clave)"}.${qr?` Si estás en el mismo teléfono, copia la clave y pégala en la app.`:""}</li>
      <li>Escribe aquí el código de 6 números que te muestra la app.</li></ol>
      ${qr?`<p class="qr2fa"><img src="${esc(qr)}" alt="Código QR para la app de autenticación" width="180" height="180"></p>`:""}
      <p class="privacy">Clave: <code class="clave2fa">${esc(en.totp.secret)}</code> <button class="linkbtn" type="button" data-copiar-clave>Copiar clave</button></p>
      <label class="fld">Código de la app<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}"></label>
      <p class="privacy">Desde ahora, al entrar te pediremos la contraseña y este código. Si cambias de teléfono, avísale a César antes.</p>`,
    alAbrir:f=>{ const b=f.querySelector("[data-copiar-clave]"); if(b) b.addEventListener("click",()=>copiar(en.totp.secret,"Clave")); },
    accion:async f=>{
      const code=v(f,"code").replace(/\D/g,""); if(code.length!==6) return "Escribe los 6 números del código.";
      const {error:e}=await sb.auth.mfa.challengeAndVerify({factorId:en.id,code}).catch(()=>({error:{message:"red"}}));
      if(e) return e.message==="red"?"No hay conexión. Inténtalo de nuevo.":"Ese código no es válido. Escribe el que sale ahora en la app (cambia cada 30 segundos).";
      return true; }});
  if(!ok){ sb.auth.mfa.unenroll({factorId:en.id}).catch(()=>{}); return false; }
  listo("Verificación en dos pasos activada");
  return true;
}
async function seguridad(){
  const f=await factorTotp(), n=await nivel2FA();
  if(!f){
    const ok=await pedir({titulo:"Seguridad de tu cuenta", ok:"Activar verificación en dos pasos",
      html:`<p>La verificación en dos pasos pide, además de la contraseña, un código que cambia cada 30 segundos en tu teléfono. Si alguien descubre tu contraseña, no puede entrar sin tu teléfono.</p>
        <p class="privacy">Es para la dueña y la asistente: son las cuentas que ven teléfonos y cobros.</p>`});
    if(ok) await activar2FA(false);
    return;
  }
  const quitar=await pedir({titulo:"Seguridad de tu cuenta", ok:"Quitar la verificación", no:"Cerrar", peligro:true,
    html:`<p><b>Verificación en dos pasos: activada</b>${f.created_at?` desde el ${esc(new Date(f.created_at).toLocaleDateString("es-DO",{timeZone:TZ,dateStyle:"long"}))}`:""}.</p>
      <p class="privacy">Quítala solo si cambias de teléfono (después la vuelves a activar con el nuevo).${n.currentLevel!=="aal2"?" Para quitarla tienes que haber entrado con el código.":""}</p>`,
    accion:async()=>{
      if(esDuena()&&aj("exigir_2fa",false)) return "Primero apaga «Exigir la verificación» en Ajustes → Seguridad.";
      const {error}=await sb.auth.mfa.unenroll({factorId:f.id}).catch(()=>({error:{message:"red"}}));
      if(error) return error.message==="red"?"No hay conexión.":"No se pudo quitar. Sal y vuelve a entrar con el código, y prueba otra vez.";
      return true; }});
  if(quitar){ await sb.auth.refreshSession().catch(()=>{}); listo("Verificación en dos pasos quitada"); }
}

/* =========================================================
   PESTAÑAS (según el rol)
   ========================================================= */
let TAB="";
function montarTabs(){
  // 13/11/2026: «Reseñas» (solo la dueña) y «Ballet niñas» (la dueña y la instructora asignada), si están encendidas
  // 15/11/2026: «Asistencia» para todos (la instructora ve solo sus clases; DECISIONES §55)
  const t=esRedes() ? [["ocupacion","Ocupación"]] : YO.rol==="instructora" ? [["clases","Mis clases"],["asistencia","Asistencia"]].concat(YO.ninas?[["ninas","Ballet niñas"]]:[])
    : [["clases","Clases"],["asistencia","Asistencia"],["clientas","Clientas"],["cobros","Cobros"],["pagos","Pagos"],["avisos","Avisos"]].concat(YO.mensajes?[["mensajes","Mensajes"]]:[]).concat(conComunidad()?[["comunidad","Comunidad"]]:[])
      .concat(YO.foro?[["foro","Conversación"]]:[]).concat(YO.resenas?[["resenas","Reseñas"]]:[]).concat(YO.ninas?[["ninas","Ballet niñas"]]:[])
      .concat(esDuena()?[["ingresos","Ingresos"],["ajustes","Ajustes"],["exportar","Exportar"]]:[]);
  $("#tabs").innerHTML=t.map(([id,n],i)=>`<button role="tab" type="button" id="t-${id}" aria-controls="p-${id}" aria-selected="${i===0}" tabindex="${i?-1:0}">${n}${id==="cobros"?' <span class="tcnt" id="cntEnlaces" hidden></span>':""}</button>`).join("");
  $("#tabs").hidden=t.length<2;
  vigilarTabs();
  PANELES.forEach(id=>{ $("#p-"+id).hidden=true; });
  $("#cInstW").hidden=YO.rol==="instructora";
  $("#cEspecial").hidden=!esAdmin();
  $("#icsWrap").hidden=YO.rol!=="instructora";
  $("#cInst").innerHTML=opt("","Todas")+CAT.instructoras.map(i=>opt(i.nombre,i.nombre)).join("");
  abrirTab(t[0][0]);
}
// Contador de Cobros: enlaces de tarjeta por enviar + transferencias por confirmar
const PANELES = ["ocupacion","clases","asistencia","clientas","cobros","pagos","avisos","mensajes","comunidad","foro","resenas","ninas","ingresos","ajustes","exportar"];
let CNT={enlaces:0,transf:0};
function pintarContador(){
  const b=$("#cntEnlaces"); if(!b) return;
  const n=CNT.enlaces+CNT.transf;
  b.hidden=!n; b.textContent=n||"";
  const partes=[CNT.enlaces?`${CNT.enlaces} ${CNT.enlaces===1?"enlace":"enlaces"} por enviar`:"",CNT.transf?`${CNT.transf} ${CNT.transf===1?"transferencia":"transferencias"} por confirmar`:""].filter(Boolean);
  $("#t-cobros").setAttribute("aria-label",partes.length?`Cobros, ${partes.join(" y ")}`:"Cobros");
}
async function contarEnlaces(){   // en silencio: el contador es una ayuda, no un error
  try{ const r=await rpc("estudio_enlaces_por_enviar",{}); if(r&&r.ok){ CNT.enlaces=+r.por_enviar||0; pintarContador(); } return r; }
  catch(e){ return null; }
}
async function contarTransf(){
  try{ const r=await rpc("estudio_transferencias",{}); if(r&&r.ok){ CNT.transf=+r.total||0; pintarContador(); } return r; }
  catch(e){ return null; }
}
// 16/11/2026 (punto 20 de Marifer): en el teléfono las pestañas siguen en una fila que se desliza; un degradado en el
// borde dice que hay más y la pestaña activa siempre queda a la vista. Desde 760 px pasan a una segunda línea (CSS).
function bordesTabs(){
  const el=$("#tabs"); if(!el) return;
  const max=el.scrollWidth-el.clientWidth;
  el.classList.toggle("hay-izq",el.scrollLeft>2);
  el.classList.toggle("hay-der",max>2&&el.scrollLeft<max-2);
}
function verTabActiva(){
  const el=$("#tabs"), b=el&&el.querySelector('[aria-selected="true"]'); if(!b) return;
  if(el.scrollWidth<=el.clientWidth){ bordesTabs(); return; }
  const margen=32, ini=b.getBoundingClientRect().left-el.getBoundingClientRect().left+el.scrollLeft, fin=ini+b.offsetWidth;
  if(ini<el.scrollLeft+margen) el.scrollLeft=Math.max(0,ini-margen);
  else if(fin>el.scrollLeft+el.clientWidth-margen) el.scrollLeft=fin-el.clientWidth+margen;
  bordesTabs();
}
let tabsVigiladas=false;
function vigilarTabs(){
  if(tabsVigiladas) return; tabsVigiladas=true;
  $("#tabs").addEventListener("scroll",bordesTabs,{passive:true});
  addEventListener("resize",verTabActiva,{passive:true});
}
function abrirTab(id){
  TAB=id;
  document.querySelectorAll('#tabs [role="tab"]').forEach(b=>{ const on=b.id==="t-"+id; b.setAttribute("aria-selected",on); b.tabIndex=on?0:-1; });
  verTabActiva();
  PANELES.forEach(x=>{ $("#p-"+x).hidden=x!==id; });
  ({ocupacion:cargarOcupacion, clases:()=>{ cargarSemana(); cargarSinReserva(); }, asistencia:cargarAsistencia, clientas:abrirClientas, cobros:cargarCobros, pagos:abrirPagos, avisos:cargarAvisos, mensajes:cargarMensajes, comunidad:cargarComunidad, foro:cargarForo, resenas:cargarResenas, ninas:cargarNinas, ingresos:cargarIngresos, ajustes:cargarAjustes, exportar:()=>{}})[id]();
  if(id!=="cobros"&&esAdmin()){ contarEnlaces(); contarTransf(); }
}

/* =========================================================
   OCUPACIÓN (§75: rol «redes»; solo números, nada que cambiar)
   ========================================================= */
async function cargarOcupacion(){
  const box=$("#ocuList");
  const r=await hacer("estudio_ocupacion"); if(!r) return;
  const ahora=nowLV().fecha;
  let dia="";
  box.innerHTML=(r.sesiones||[]).map(s=>{
    const head=s.fecha!==dia?`<li class="vday">${esc(fmtDay(s.fecha))}${s.fecha===ahora?" · hoy":""}</li>`:""; dia=s.fecha;
    let c, cls="";
    if(s.estado==="cancelada"){ c="Cancelada"; cls="full"; }
    else if(s.modo==="inscripcion") c="Por inscripción";
    else { const libres=Math.max(0,(+s.cupo||0)-(+s.reservadas||0)); c=`${s.reservadas}/${s.cupo} reservadas<small>${libres?`${libres} ${libres===1?"libre":"libres"}`:"Llena"}</small>`; if(!libres) cls="full"; }
    const notas=[s.instructora, s.en_web?"":"No está en la web", s.pasada?"Ya pasó":""].filter(Boolean).map(esc).join(" · ");
    return head+`<li><div class="vcls ocu${s.pasada?" pasada":""}"><span class="t">${esc(h12(s.inicio))}</span>
      <span class="n">${esc(s.clase)}<small>${notas}</small></span><span class="c ${cls}">${c}</span></div></li>`;
  }).join("")||`<li class="empty-state">No hay clases en estos días.</li>`;
  $("#ocuHora").textContent=`Actualizado a las ${h12(nowLV().hora)}.`;
}

/* =========================================================
   CLASES
   ========================================================= */
let cWeek=0, cSel=null, SEM=[];
async function cargarSemana(){
  const a=lunes(cWeek), b=sumar(a,6);
  $("#cLabel").textContent=`${fmtCorta(a)} – ${fmtCorta(b)}`;
  const r=await hacer("estudio_semana",{p_desde:a,p_hasta:b}); if(!r) return;
  SEM=r.sesiones||[];
  pintarSemana();
  const lista=SEM.filter(filtroInst);
  if(!lista.some(s=>s.id===cSel)){
    const ahora=Date.now(), prox=lista.find(s=>msLV(s.fecha,s.fin)>ahora)||lista[0];
    cSel=prox?prox.id:null;
  }
  pintarSemana();
  if(cSel) cargarClase(cSel); else $("#cDet").innerHTML="";
}
const filtroInst = s=>!$("#cInst").value||s.instructora===$("#cInst").value;
function cupoTxt(s){
  if(s.estado==="cancelada") return "Cancelada";
  if(s.modo==="inscripcion") return "Inscripción";
  return `${s.ocupados}/${s.capacidad}${s.en_espera?` · ${s.en_espera} en espera`:""}${s.por_revisar?` · ${s.por_revisar} por revisar`:""}`;
}
function pintarSemana(){
  let dia="";
  $("#cList").innerHTML=SEM.filter(filtroInst).map(s=>{
    const head=s.fecha!==dia?`<li class="vday">${esc(fmtDay(s.fecha))}${s.fecha===hoy()?" · hoy":""}</li>`:""; dia=s.fecha;
    const lleno=s.estado==="cancelada"||(s.modo!=="inscripcion"&&s.ocupados>=s.capacidad);
    return head+`<li><button type="button" class="vcls" data-s="${s.id}" aria-pressed="${s.id===cSel}">
      <span class="t">${esc(h12(s.inicio))}</span><span class="n">${esc(s.clase)}<small>${s.especial?"Especial · ":""}${esc(s.instructora)}${s.etiqueta?` · ${esc(s.etiqueta)}`:""}${s.edad?` · ${esc(s.edad)}`:""}</small></span>
      <span class="c ${lleno?"full":""}">${esc(cupoTxt(s))}</span></button></li>`;
  }).join("")||`<li class="empty-state">${YO.rol==="instructora"?"No tienes clases esta semana.":"Sin clases esta semana."}</li>`;
}
let CLASE=null;
async function cargarClase(id){
  const r=await hacer("estudio_clase",{p_sesion_id:id}); if(!r) return;
  CLASE=Object.assign({}, r, {sem:SEM.find(s=>s.id===id)||{}});
  pintarClase();
}
function pintarClase(){
  const {sesion:s, alumnas, espera, sem}=CLASE, box=$("#cDet"), admin=esAdmin();
  // Asistencia: desde una hora antes hasta 7 días después de que termina (DECISIONES §55)
  const asisDesde=msLV(s.fecha,sem.inicio)-60*60e3, asisHasta=msLV(s.fecha,sem.fin||sem.inicio)+7*864e5;
  const puedeAsis=Date.now()>=asisDesde&&Date.now()<=asisHasta, asisCerrada=Date.now()>asisHasta;
  const cancelada=s.estado==="cancelada", insc=s.modo==="inscripcion";
  const sinLugar=a=>s.modo==="lugares"&&!a.lugar;   // DECISIONES §56
  const tags=a=>[sinLugar(a)?`<span class="tagx pend">Lugar por asignar</span>`:"", a.origen==="fijo"?`<span class="tagx web">Miembro</span>`:"", a.primera_vez?`<span class="tagx prim">Primera vez</span>`:"",
    a.origen==="estudio"?`<span class="tagx">Por el estudio</span>`:"",
    admin&&a.pago_estado?(p=>`<span class="tagx ${p==="pendiente"||p==="revisar"?"pend":""}">${esc(PAGO[p]||p)}${p==="pendiente"&&a.monto!=null?` ${esc(dinero(a.monto))}`:""}</span>`)(pagoDe(a)):""].join("");
  box.innerHTML=`<h2>${esc(s.clase)}${s.etiqueta||s.edad?` <small>${esc(s.etiqueta||s.edad)}</small>`:""}</h2>
    <p class="meta">${esc(s.fecha_larga)} · ${esc(s.hora)} – ${esc(s.hora_fin)} · ${esc(s.instructora)}${insc?"":` · <b>${alumnas.length} de ${s.capacidad}</b>`}</p>
    ${sem.especial?`<p class="cupoinfo"><span class="tagx web">Clase especial</span> ${esc(sem.tipo||"")}${admin?` · ${sem.precio!=null?`Precio: ${esc(dinero(sem.precio))}`:"Precio de una clase suelta"}`:""} · ${sem.en_web?"Se muestra en la web":"No se muestra en la web"} · ${sem.cuenta_membresia?"Cuenta para la membresía":"No cuenta para la membresía"}</p>`:""}
    ${cancelada?`<p class="note">Clase cancelada${s.motivo_cancelacion?`: ${esc(s.motivo_cancelacion)}`:""}.</p>`:""}
    ${s.modo==="lugares"?`<div class="sala mini" aria-hidden="true">${salaSVG(s.lugares_ocupados)}</div>`:insc?`<p class="cupoinfo">Inscripción por WhatsApp con formulario; no se reserva por la web ni aquí.</p>`:`<p class="cupoinfo">Cupo por número, sin lugar fijo: ${s.capacidad} máquinas.</p>`}
    ${admin&&!cancelada&&!insc?`<div class="eacc"><button class="bbtn solid sm" type="button" data-a="reservar">Reservar para una clienta</button>
      ${sem.especial?`<button class="bbtn line sm" type="button" data-a="editar-especial">Editar clase especial</button>`:`<button class="bbtn line sm" type="button" data-a="instructora">Cambiar instructora</button>`}
      <button class="bbtn line sm peligro" type="button" data-a="cancelar-clase">Cancelar clase</button></div>`:""}
    ${admin&&cancelada?`<div class="eacc"><button class="bbtn line sm" type="button" data-a="reabrir">Reabrir clase</button></div>`:""}
    <h3>Alumnas (${alumnas.length})</h3>
    ${!puedeAsis&&alumnas.length?`<p class="privacy">${asisCerrada?"La asistencia se podía marcar o corregir hasta 7 días después de la clase.":"La asistencia se marca desde una hora antes de la clase."}</p>`:""}
    <ol class="roster est">${alumnas.map((a,i)=>`<li>
      <span class="seatno" title="${s.modo==="lugares"?"Lugar":"Orden"}"><span class="sr-only">${s.modo==="lugares"?"Lugar":"Número"} </span>${sinLugar(a)?`<span aria-hidden="true">—</span><span class="sr-only">por asignar</span>`:a.lugar||i+1}</span>
      <span class="nm">${esc(a.nombre)}${a.nombre_reserva?`<small>Reservó como ${esc(a.nombre_reserva)}</small>`:""}${a.telefono?`<small>${esc(a.telefono)}</small>`:admin&&a.clienta_id?`<small class="rev">Falta su WhatsApp</small>`:""}${a.revisar?`<small class="rev">${esc(a.revisar)}</small>`:""}</span>
      <span class="tgs">${tags(a)}</span>
      <span class="asis" role="group" aria-label="Asistencia de ${esc(a.nombre)}">
        <button type="button" class="abtn" data-asis="asistio" data-r="${a.reserva_id}" aria-pressed="${a.asistencia==="asistio"}" ${puedeAsis?"":"disabled"}>Asistió</button>
        <button type="button" class="abtn" data-asis="falto" data-r="${a.reserva_id}" aria-pressed="${a.asistencia==="falto"}" ${puedeAsis?"":"disabled"}>Faltó</button>
      </span>
      ${admin?`<span class="racc"><button class="linkbtn" type="button" data-editar="${a.reserva_id}">Editar</button>
        <button class="linkbtn" type="button" data-pago="${a.reserva_id}">Pago</button>
        ${a.origen!=="fijo"&&a.clienta_id&&s.horario_id&&!cancelada?`<button class="linkbtn" type="button" data-fijar="${a.reserva_id}">Dejar fijo</button>`:""}
        ${a.clienta_id?`<button class="linkbtn" type="button" data-ver-ficha="${a.clienta_id}">Ficha</button>`:""}
        <button class="linkbtn" type="button" data-cancel="${a.reserva_id}" data-nombre="${esc(a.nombre)}">Cancelar</button></span>`:""}
    </li>`).join("")||`<li class="vacio">Sin reservas.</li>`}</ol>
    <h3>Lista de espera</h3>
    ${espera.length?`<ol class="roster">${espera.map((e,i)=>`<li><span class="seatno">${i+1}</span><span class="nm">${esc(e.nombre)}${e.telefono?`<small>${esc(e.telefono)}</small>`:""}</span><span class="tagx">${e.estado==="avisada"?"Avisada":"Esperando"}</span></li>`).join("")}</ol>`:`<p class="privacy">Nadie en espera.</p>`}`;
}
async function marcarAsistencia(b){
  const val=b.getAttribute("aria-pressed")==="true"?"pendiente":b.dataset.asis;
  const r=await hacer("estudio_asistencia",{p_reserva_id:+b.dataset.r,p_asistencia:val}); if(!r) return;
  const a=CLASE.alumnas.find(x=>x.reserva_id===+b.dataset.r); if(a) a.asistencia=val;
  pintarClase(); const n=$(`#cDet [data-r="${b.dataset.r}"][data-asis="${b.dataset.asis}"]`); if(n) n.focus();
}
async function cancelarReserva(id,nombre){
  const s=CLASE.sesion;
  const ok=await pedir({titulo:`Cancelar la reserva de ${nombre}`, ok:"Cancelar reserva", no:"Volver", peligro:true,
    html:`<p>${esc(s.clase)}, ${esc(s.fecha_larga)} a las ${esc(s.hora)}.</p>
      <fieldset class="opts"><legend>¿Se cobra el cargo de cancelación tardía?</legend>
        <label class="radio"><input type="radio" name="cargo" value="auto" checked> Automático (si es el mismo día de la clase, sí)</label>
        <label class="radio"><input type="radio" name="cargo" value="si"> Sí, cobrar el cargo</label>
        <label class="radio"><input type="radio" name="cargo" value="no"> Sin cargo (por ejemplo, avisó a tiempo por WhatsApp)</label></fieldset>
      <p class="privacy">A la clienta no le llega ningún mensaje: si hace falta, avísale tú.</p>`,
    accion:async f=>{ const r=await hacer("estudio_cancelar_reserva",{p_reserva_id:id,p_cargo:f.querySelector('[name="cargo"]:checked').value,p_avisar:false},{dlg:true});
      if(!r) return null; if(r.ok===false) return r.mensaje; listo(r.tardia?`Reserva cancelada con cargo de ${dinero(r.cargo)}`:"Reserva cancelada"); return true; }});
  if(ok) recargarClase();
}
// Pago de una reserva, con las 4 opciones separadas
async function cambiarPago(id){
  const a=CLASE.alumnas.find(x=>x.reserva_id===id); if(!a) return;
  const actual=pagoDe(a);
  const ok=await pedir({titulo:`Pago de ${a.nombre}`, ok:"Guardar",
    html:`<p>Ahora: <b>${esc(PAGO[actual]||actual)}</b>${a.revisar?` · ${esc(a.revisar)}`:""}</p>
      <fieldset class="opts"><legend>¿Cómo queda esta clase?</legend>
        ${(sinMembresia(CLASE.sem)?PAGO_OPC.filter(([k])=>k!=="membresia"):PAGO_OPC).map(([k,n])=>`<label class="radio"><input type="radio" name="p" value="${k}" ${k===(actual==="revisar"?"membresia":actual)?"checked":""}> ${esc(n)}</label>`).join("")}</fieldset>
      <div data-met>${pagoRapidoHTML({metodo:a.pago_metodo})}</div>
      <p class="privacy">«Membresía» solo se guarda si su membresía cubre esta clase (fechas, tipo y clases que le quedan). Ningún cambio le manda mensaje a la clienta.</p>`,
    alAbrir:f=>{ const met=f.querySelector("[data-met]"), upd=()=>{ const c=f.querySelector('[name="p"]:checked'); met.hidden=!c||c.value!=="pagado"; };
      f.addEventListener("change",upd); upd(); activarPagoRapido(f); },
    accion:async f=>{ const c=f.querySelector('[name="p"]:checked'); if(!c) return "Elige cómo queda la clase."; const p=c.value;
      const pg=p==="pagado"?leerPagoRapido(f):{p_metodo:null}; if(typeof pg==="string") return pg;
      const r=await hacer("estudio_pago",{p_reserva_id:id,p_pago_estado:p,...pg},{dlg:true});
      if(!r) return null; if(r.ok===false) return r.mensaje; if(pg.p_metodo) recordarForma(pg.p_metodo); return true; }});
  if(ok){ listo("Pago guardado"); recargarClase(); }
}
// Corregir la reserva sin cancelarla: nombre, correo (y la ficha), lugar u otra clase
async function editarReserva(id){
  const s=CLASE.sesion, a=CLASE.alumnas.find(x=>x.reserva_id===id); if(!a) return;
  const barra=s.modo==="lugares", ocup=(s.lugares_ocupados||[]).filter(n=>n!==a.lugar);
  // §69: una reserva no se pasa a o desde una clase especial (el cobro es distinto)
  const otras=CLASE.sem.especial?[]:SEM.filter(x=>x.id!==s.id&&!x.especial&&x.modo!=="inscripcion"&&x.estado!=="cancelada"&&msLV(x.fecha,x.inicio)>Date.now());
  const ok=await pedir({titulo:`Editar la reserva de ${a.nombre}`, ok:"Guardar cambios",
    html:`<label class="fld">Nombre en la reserva<input name="nombre" value="${esc(a.nombre_reserva||a.nombre)}" maxlength="80"></label>
      <label class="fld">Correo<input name="correo" type="email" inputmode="email" value="${esc(a.correo||"")}"></label>
      ${telCampo(a.telefono||"","WhatsApp (de la ficha)")}
      <label class="check"><input type="checkbox" name="ficha"> Corregir también la ficha de la clienta (nombre, correo y WhatsApp)</label>
      <label class="fld">Clase<select name="ses">${opt(String(s.id),`Esta: ${s.clase}, ${s.fecha_larga} ${s.hora}`,true)}${otras.map(x=>opt(String(x.id),`${x.clase}, ${fmtCorta(x.fecha)} ${h12(x.inicio)} · ${x.instructora}`)).join("")}</select></label>
      ${barra?`<div data-sala><p class="steph">Lugar (ahora el ${a.lugar||"—"})</p>${seatsHTML(ocup)}</div>`:""}
      <p class="privacy">Cambiar de clase o de lugar sigue las reglas de reservar. Su lugar de ahora no se suelta hasta guardar.</p>`,
    alAbrir:f=>{
      if(barra) activarSeats(f);
      telActivar(f);
      const ses=f.querySelector('[name="ses"]'), sala=f.querySelector("[data-sala]");
      ses.addEventListener("change",()=>{ if(sala) sala.hidden=ses.value!==String(s.id); });
    },
    accion:async f=>{
      const args={p_reserva_id:id, p_corregir_ficha:v(f,"ficha")};
      const nom=v(f,"nombre").trim(), cor=v(f,"correo").trim(), [tel,telMal]=telLeer(f);
      if(telMal) return telMal;
      if(nom&&nom!==(a.nombre_reserva||a.nombre)) args.p_nombre=nom;
      if(cor&&cor.toLowerCase()!==(a.correo||"").toLowerCase()) args.p_correo=cor;
      if(tel&&soloDigitos(tel)!==soloDigitos(a.telefono)){ if(!args.p_corregir_ficha) return "El WhatsApp está en la ficha: marca «Corregir también la ficha»."; args.p_telefono=tel; }
      const ses=+v(f,"ses"); if(ses!==s.id) args.p_sesion_id=ses;
      if(barra&&ses===s.id){ const l=+v(f,"lugar"); if(l&&l!==a.lugar) args.p_lugar=l; }
      if(Object.keys(args).length===2) return "No cambiaste nada.";
      const r=await hacer("estudio_editar_reserva",args,{dlg:true}); if(!r) return null; if(r.ok===false) return r.mensaje;
      listo(r.sin_cambios?"Sin cambios":`Reserva corregida${r.reenviada?" · confirmación reenviada":""}`); return true;
    }});
  if(ok) recargarClase();
}
function recargarClase(){ cargarSemanaSinMover(); }
async function cargarSemanaSinMover(){
  const a=lunes(cWeek), r=await hacer("estudio_semana",{p_desde:a,p_hasta:sumar(a,6)}); if(!r) return;
  SEM=r.sesiones||[]; pintarSemana(); if(cSel) cargarClase(cSel);
}
async function accionClase(a){
  const s=CLASE.sesion;
  if(a==="cancelar-clase"){
    const n=CLASE.alumnas.length, confirmar=CLASE.sem.especial&&n>0;   // §69: clase especial con reservas
    const ok=await pedir({titulo:"Cancelar la clase", ok:"Cancelar la clase", no:"Volver", peligro:true,
      html:`<p><b>${esc(s.clase)}</b>, ${esc(s.fecha_larga)} a las ${esc(s.hora)}. Se cancelan sus ${n} reservas, sin cargo.</p>
        <label class="fld">Motivo (queda anotado en la clase)<input name="motivo" maxlength="200" placeholder="Ej.: la instructora está enferma"></label>
        ${confirmar?`<label class="check"><input type="checkbox" name="seguro"> Sí, cancelar la clase y sus ${n} reservas</label>`:""}
        <p class="privacy">A las alumnas no les llega ningún mensaje: avísales tú (por ejemplo, por el WhatsApp del estudio).</p>`,
      accion:async f=>{ if(confirmar&&!v(f,"seguro")) return `Tiene ${n} reservas: marca «Sí, cancelar la clase y sus ${n} reservas» para confirmar.`;
        const r=await hacer("estudio_cancelar_clase",{p_sesion_id:s.id,p_motivo:v(f,"motivo")||null,p_avisar:false},{dlg:true});
        if(!r) return null; if(r.ok===false) return r.mensaje; listo(`Clase cancelada (${r.reservas_canceladas} reservas)`); return true; }});
    if(ok) recargarClase();
  }else if(a==="reabrir"){
    const ok=await pedir({titulo:"Reabrir la clase", ok:"Reabrir", html:`<p>La clase vuelve a estar abierta. Las reservas canceladas no vuelven solas: resérvalas de nuevo si hace falta.</p>`,
      accion:async()=>{ const r=await hacer("estudio_reabrir_clase",{p_sesion_id:s.id},{dlg:true}); if(!r) return null; return r.ok===false?r.mensaje:true; }});
    if(ok) recargarClase();
  }else if(a==="instructora"){
    const ok=await pedir({titulo:"Cambiar instructora", ok:"Guardar",
      html:`<p>Solo para ${esc(s.fecha_larga)} (suplencia). El horario semanal no cambia.</p>
        <label class="fld">Instructora<select name="inst">${CAT.instructoras.map(i=>opt(i.id,i.nombre_completo||i.nombre,i.nombre===s.instructora)).join("")}</select></label>`,
      accion:async f=>{ const r=await hacer("estudio_editar_sesion",{p_sesion_id:s.id,p_instructora_id:v(f,"inst")},{dlg:true}); if(!r) return null; return r.ok===false?r.mensaje:true; }});
    if(ok){ listo("Instructora cambiada"); recargarClase(); }
  }else if(a==="editar-especial") claseEspecial(s.id);
  else if(a==="reservar") reservarPara();
}
// Reserva hecha por el estudio (por teléfono, en persona): clienta de la lista o nueva
async function reservarPara(){
  const s=CLASE.sesion, barra=s.modo==="lugares", sinMem=sinMembresia(CLASE.sem);
  const opcPago=sinMem?PAGO_OPC.filter(([k])=>k!=="membresia"):PAGO_OPC;
  let elegida=null, t=null;
  const ok=await pedir({titulo:`Reservar: ${s.clase}, ${s.hora}`, ok:"Reservar",
    html:`<label class="fld">Buscar clienta (nombre o WhatsApp)<input name="q" type="search" autocomplete="off"></label>
      <ul class="pick-cli" data-res></ul>
      <details class="nueva"><summary>O una clienta nueva</summary>
        <label class="fld">Nombre<input name="nombre" autocomplete="off"></label>
        ${waCampos()}
        <label class="fld">Correo (opcional)<input name="correo" type="email" inputmode="email"></label>
        <p class="privacy">Si no tiene WhatsApp, marca «No tiene WhatsApp»: el lugar queda apartado igual y, con su correo, le llegan los recordatorios de la clase.</p>
      </details>
      ${barra?`<p class="steph">Lugar</p>${seatsHTML(s.lugares_ocupados)}`:""}
      <label class="fld">Pago<select name="pago">${opcPago.map(([k,n])=>opt(k,n,k==="pendiente")).join("")}</select></label>
      <div data-ya-pago hidden>${pagoRapidoHTML()}</div>
      ${sinMem?`<p class="privacy">Clase especial: no cuenta para la membresía, así que también las miembros pagan ${CLASE.sem.precio!=null?`el cover (${esc(dinero(CLASE.sem.precio))})`:"la clase"} aparte. A la clienta no le sale el monto en sus mensajes: queda en Cobros como «Por pagar».</p>`:""}
      <p class="privacy" data-pago-nota hidden></p>
      <p class="note" data-aviso-mem role="status" hidden></p>
      <label class="check"><input type="checkbox" name="avisar" checked> Avisar a la clienta</label>
      <p class="privacy">Le llega la confirmación a los 30 minutos (si la cancelas o la cambias antes, sale con lo último o no sale): por correo y, si la reserva es después del recordatorio de la noche, un WhatsApp (nunca de noche). Desmárcala al corregir una reserva. Los recordatorios de su clase le llegan igual.</p>`,
    alAbrir:f=>{
      activarSeats(f); waActivar(f); activarPagoRapido(f);
      // §71: con «Ya pagó», la forma de pago (la última usada), la fecha (hoy) y el banco si es transferencia
      const selPago=f.querySelector('[name="pago"]'), yaPago=f.querySelector("[data-ya-pago]");
      const verPago=()=>{ yaPago.hidden=selPago.value!=="pagado"; };
      selPago.addEventListener("change",verPago);
      const q=f.querySelector('[name="q"]'), ul=f.querySelector("[data-res]");
      q.addEventListener("input",()=>{ clearTimeout(t); t=setTimeout(async()=>{
        const txt=q.value.trim(); if(txt.length<2){ ul.innerHTML=""; return; }
        const r=await hacer("estudio_clientas",{p_buscar:txt,p_limite:8}); if(!r) return;
        ul.innerHTML=r.clientas.map(c=>`<li><label class="radio"><input type="radio" name="cli" value="${c.id}" data-mem="${c.membresia?1:""}" data-nombre="${esc(c.nombre)}"> ${esc(c.nombre)} <small>${esc(c.telefono||c.correo||"Sin WhatsApp")}${c.membresia?` · ${esc(c.membresia)}`:""}</small></label></li>`).join("")||`<li class="privacy">Sin resultados: usa «O una clienta nueva».</li>`;
      },300); });
      // con membresía, «Membresía» de entrada; si no la cubre, la base la deja en «Revisar membresía» (sin cobro)
      // §70: si su membresía venció (o vence) antes de esta clase, se dice aquí, con «Renovar ahora»
      const avm=f.querySelector("[data-aviso-mem]");
      avm.addEventListener("click",e=>{ const b=e.target.closest("[data-renovar-aqui]"); if(!b) return;
        const d=b.dataset; if(cerrarDlg) cerrarDlg(false);
        setTimeout(()=>renovar(d.renovarAqui,d.hasta,d.nombre,{alTerminar:recargarClase}),0); });
      ul.addEventListener("change",async e=>{ if(e.target.name!=="cli") return;
        const id=+e.target.value, nombre=e.target.dataset.nombre||""; avm.hidden=true;
        const r=await hacer("estudio_aviso_membresia",{p_clienta_id:id,p_sesion_id:s.id});
        if(elegida!==id||!r||!r.vencida) return;
        avm.innerHTML=`<b>Su membresía${r.plan?` ${esc(r.plan)}`:""} ${r.ya_vencio?"venció":"termina"} el ${esc(fmtCorta(r.hasta))}</b>, antes de esta clase${r.fijos?`, y con ella ${r.fijos===1?"su lugar fijo":"sus lugares fijos"}`:""}. Si ya renovó, renuévala primero: así sus clases fijas se reservan solas y no hay que reservarlas a mano.
          <button class="bbtn line sm" type="button" data-renovar-aqui="${r.membresia_id}" data-hasta="${esc(r.hasta)}" data-nombre="${esc(nombre)}">Renovar ahora</button>`;
        avm.hidden=false; });
      ul.addEventListener("change",e=>{ elegida=+e.target.value; const sel=f.querySelector('[name="pago"]'), nota=f.querySelector("[data-pago-nota]");
        if(sinMem) return;   // §69: el cover se paga aparte
        const mem=!!e.target.dataset.mem; sel.value=mem?"membresia":"pendiente"; verPago();
        nota.hidden=!mem; nota.textContent=mem?"Tiene membresía: si esta clase no la cubre, queda en «Revisar membresía», sin cobro para ella.":""; });
    },
    accion:async f=>{
      const args={p_sesion_id:s.id, p_pago_estado:v(f,"pago")||null, p_avisar:v(f,"avisar")};
      if(args.p_pago_estado==="pagado"){ const pg=leerPagoRapido(f); if(typeof pg==="string") return pg;
        Object.assign(args,{p_pago_metodo:pg.p_metodo,p_pagado_en:pg.p_pagado_en,p_banco:pg.p_banco}); }
      if(barra){ const l=+v(f,"lugar"); if(!l) return "Elige el lugar en la sala."; args.p_lugar=l; }
      if(elegida) args.p_clienta_id=elegida;
      else{ if(!v(f,"nombre")) return "Elige una clienta de la lista o escribe el nombre de una nueva.";
        const wa=waLeer(f); if(typeof wa==="string") return wa;
        Object.assign(args,{p_nombre:v(f,"nombre"),p_correo:v(f,"correo")||null,...wa}); }
      const r=await hacer("estudio_reservar",args,{dlg:true}); if(!r) return null; if(r.ok===false) return r.mensaje;
      if(args.p_pago_metodo) recordarForma(args.p_pago_metodo);
      const falta=r.sin_whatsapp&&r.sin_correo?" Sin WhatsApp ni correo: no le llegan los recordatorios.":r.sin_whatsapp?" Sin WhatsApp: los recordatorios le llegan por correo.":"";
      const conf=r.confirmacion?" La confirmación le llega en 30 minutos.":"";
      listo((r.revisar?`Reservado: ${r.reserva.nombre}. Revisar membresía: ${r.revisar}`:`Reservado: ${r.reserva.nombre}, ${r.reserva.lugar_texto}`)+conf+falta); return true;
    }});
  if(ok) recargarClase();
}

/* ---------- Clase especial (DECISIONES §69): un solo día, fuera del horario semanal ---------- */
const sinMembresia = s=>!!(s&&s.especial&&!s.cuenta_membresia);
const semanaDe = f=>Math.floor((Date.parse(f+"T12:00:00")-Date.parse(lunes(0)+"T12:00:00"))/(7*864e5));
async function claseEspecial(id){
  let c=null;
  if(id){ const r=await hacer("estudio_clase_especial",{p_sesion_id:id}); if(!r) return; c=r.clase; }
  const tipos=(CAT.tipos||[]).filter(t=>t.modo!=="inscripcion");
  const sala=(CAT.sala&&CAT.sala.filas*CAT.sala.por_fila)||16;
  const maxDe=tid=>{ const t=tipos.find(x=>x.id===tid)||tipos[0]||{}; return t.modo==="lugares"?sala:(t.capacidad||sala); };
  const tipo0=c?c.tipo_id:((tipos.find(t=>t.familia==="barre"&&t.modo==="lugares")||tipos[0]||{}).id);
  const dur=c?c.duracion_min:60, durs=[30,45,50,60,75,90,120,150,180];
  const conRes=c&&c.reservas>0;
  const ok=await pedir({titulo:c?"Editar clase especial":"Clase especial", ok:c?"Guardar cambios":"Crear clase",
    html:`<p class="privacy">Una clase de un solo día, fuera del horario semanal. ${c?"Guardar":"Crearla"} no le avisa a nadie.</p>
      <label class="fld">Nombre de la clase<input name="titulo" maxlength="80" required value="${esc(c?c.titulo||"":"")}" placeholder="Ej.: Upsss 2000 and Flowers"></label>
      <div class="two"><label class="fld">Fecha<input type="date" name="fecha" min="${esc(hoy())}" required value="${esc(c?c.fecha:"")}" ${conRes?"disabled":""}></label>
      <label class="fld">Hora<input type="time" name="inicio" step="300" required value="${esc(c?c.inicio:"18:30")}"></label></div>
      ${conRes?`<p class="privacy">Tiene ${c.reservas} reservas: el día no se cambia (para otro día, cancela esta clase y crea otra).</p>`:""}
      <div class="two"><label class="fld">Duración<select name="dur">${(durs.includes(dur)?durs:durs.concat(dur).sort((a,b)=>a-b)).map(m=>opt(String(m),m%60?`${m>=60?Math.floor(m/60)+" h ":""}${m%60} min`:`${m/60} h`,m===dur)).join("")}</select></label>
      <label class="fld">Instructora<select name="inst">${CAT.instructoras.map(i=>opt(i.id,i.nombre_completo||i.nombre,c?i.id===c.instructora_id:false)).join("")}</select></label></div>
      <div class="two"><label class="fld">Tipo de clase<select name="tipo">${tipos.map(t=>opt(t.id,`${t.nombre} · ${t.modo==="lugares"?"lugares en la barra":"cupo por número"}`,t.id===tipo0)).join("")}</select></label>
      <label class="fld">Cupo<input type="number" name="cupo" inputmode="numeric" min="1" max="${maxDe(tipo0)}" required value="${esc(String(c?c.capacidad:maxDe(tipo0)))}"></label></div>
      <label class="fld">Precio o cover (RD$)<input type="number" name="precio" inputmode="numeric" min="0" step="1" value="${esc(c&&c.precio!=null?String(+c.precio):"")}" placeholder="Vacío: precio de una clase suelta"></label>
      <label class="check"><input type="checkbox" name="web" ${c&&c.en_web?"checked":""}> Mostrar en la web para reservar</label>
      <p class="privacy">Apagado, no aparece en la página pública: solo la reservan ustedes con «Reservar para una clienta».</p>
      <label class="check"><input type="checkbox" name="mem" ${c&&c.cuenta_membresia?"checked":""} ${conRes?"disabled":""}> Cuenta como clase de la membresía</label>
      <p class="privacy">Sin marcar, el cover se paga aparte, también las miembros. A la clienta no le sale el monto en sus mensajes: queda en Cobros como «Por pagar».</p>`,
    alAbrir:f=>{
      const tp=f.querySelector('[name="tipo"]'), cu=f.querySelector('[name="cupo"]');
      tp.addEventListener("change",()=>{ const m=maxDe(tp.value); cu.max=m; if(!c||+cu.value>m) cu.value=m; });
    },
    accion:async f=>{
      const titulo=v(f,"titulo"), fecha=c&&conRes?c.fecha:v(f,"fecha"), inicio=v(f,"inicio"), cupo=+v(f,"cupo"), pr=v(f,"precio");
      if(titulo.length<2) return "Escribe el nombre de la clase.";
      if(!fecha||!inicio) return "Elige la fecha y la hora.";
      if(!Number.isInteger(cupo)||cupo<1) return "Escribe el cupo.";
      if(pr!==""&&!(+pr>=0)) return "Revisa el precio.";
      const args={p_titulo:titulo,p_fecha:fecha,p_inicio:inicio,p_duracion_min:+v(f,"dur"),p_instructora_id:v(f,"inst"),
        p_tipo_id:v(f,"tipo"),p_capacidad:cupo,p_precio:pr===""?null:+pr,p_en_web:v(f,"web"),p_cuenta_membresia:c&&conRes?c.cuenta_membresia:v(f,"mem")};
      const r=await hacer(c?"estudio_clase_especial_editar":"estudio_clase_especial_crear",c?{p_sesion_id:c.id,...args}:args,{dlg:true});
      if(!r) return null; if(r.ok===false) return r.mensaje;
      listo(c?`Clase especial guardada${r.reservas_precio_nuevo?` · ${r.reservas_precio_nuevo} reservas con el precio nuevo`:""}`:"Clase especial creada");
      cWeek=semanaDe(fecha); cSel=r.sesion_id; return true;
    }});
  if(ok){ abrirTab("clases"); }
}

/* ---------- Calendario de la instructora (.ics) ---------- */
async function icsSemana(){
  const lista=SEM.filter(s=>s.estado!=="cancelada"); if(!lista.length){ listo("No tienes clases esta semana."); return; }
  const eventos=[];
  for(const s of lista){
    const r=await hacer("estudio_clase",{p_sesion_id:s.id}); if(!r) return;
    const al=r.alumnas||[];
    eventos.push({uid:`sesion-${s.id}@bale`, fecha:s.fecha, inicio:s.inicio, fin:s.fin, resumen:`${s.clase} · ${al.length}/${s.capacidad||"-"}`,
      descripcion:`Instructora: ${s.instructora}\n\nAlumnas:\n`+(al.map((a,i)=>`${a.lugar||i+1}. ${a.nombre}${a.primera_vez?" (primera vez)":""}${a.origen==="fijo"?" (miembro)":""}`).join("\n")||"Sin reservas todavía."),
      lugar:`balé, ${CFG.direccion||""}`});
  }
  window.BALE_ICS.descargar(window.BALE_ICS.archivo(`balé · ${YO.nombre}`,eventos),`bale-${(YO.instructora||YO.nombre).toLowerCase()}-${lunes(cWeek)}.ics`);
}

/* =========================================================
   CLIENTAS
   ========================================================= */
let qT=null, CLI=null;
async function abrirClientas(){ cargarControl(); cargarVencen(); cargarSinReserva(); buscarClientas(); }

/* ---------- Control de membresías (el Excel de Brittany) ---------- */
const EST_MEM = {activa:"Activa", renueva_pronto:"Renueva pronto", vencida:"Vencida"};
let CTRL=null; const ctrlF={estado:"",plan:"",clase:""};
async function cargarControl(){
  const r=await hacer("estudio_control_membresias",{}); if(!r) return;
  CTRL=r; pintarControl();
}
const claseTxt = id=>{ const h=(CAT.horario||[]).find(x=>x.id===id); return h?`${DIAS[h.dia_semana-1].slice(0,3)} ${h12(h.inicio)} · ${h.clase}`:id; };
function filtradas(){ return (CTRL.membresias||[]).filter(m=>(!ctrlF.estado||m.estado===ctrlF.estado)&&(!ctrlF.plan||m.plan_id===ctrlF.plan)&&(!ctrlF.clase||(m.horarios||[]).includes(ctrlF.clase))); }
function pintarControl(){
  const r=CTRL, c=r.contadores||{}, M=r.membresias||[];
  const planesUsados=[...new Map(M.map(m=>[m.plan_id,m.plan])).entries()];
  const clases=[...new Set(M.flatMap(m=>m.horarios||[]))].sort();
  const sel=(id,etq,opts)=>`<label class="fld">${etq}<select data-ctrl="${id}">${opt("","Todas")}${opts.map(([k,n])=>opt(k,n,ctrlF[id]===k)).join("")}</select></label>`;
  const L=filtradas();
  $("#control").innerHTML=`<h2>Control de membresías</h2>
    <ul class="kpis" aria-label="Resumen">
      <li><b>${+c.clientas||0}</b><span>clientas registradas</span></li>
      <li><b>${+c.activas||0}</b><span>membresías activas</span></li>
      <li class="${c.renuevan?"ojo":""}"><b>${+c.renuevan||0}</b><span>renuevan en ${r.dias} días</span></li>
      <li><b>${+c.vencidas||0}</b><span>vencidas</span></li></ul>
    <div id="ctrlSinRes">${sinReservaHTML()}</div>
    <div class="filtros">${sel("estado","Estado",Object.entries(EST_MEM))}${sel("plan","Plan",planesUsados)}${sel("clase","Clase fija",clases.map(h=>[h,claseTxt(h)]))}</div>
    ${L.length?`<div class="tablewrap"><table class="vtable ctrl"><caption class="sr-only">Membresías (${L.length})</caption><thead><tr>
      <th scope="col">Nombre</th><th scope="col">Clase fija y lugar</th><th scope="col">Correo</th><th scope="col">Teléfono</th><th scope="col">Plan</th>
      <th scope="col">Inicio</th><th scope="col">Último pago</th><th scope="col">Próximo pago</th><th scope="col">Monto</th><th scope="col">Método</th><th scope="col">Banco</th><th scope="col">Estado</th></tr></thead><tbody>
      ${L.map(m=>`<tr><th scope="row"><button class="linkbtn" type="button" data-ficha="${m.clienta_id}">${esc(m.nombre)}</button></th>
        <td>${esc(m.clases_fijas||"—")}</td><td>${esc(m.correo||"—")}</td><td class="nw">${esc(m.telefono||"")}</td><td>${esc(m.plan)}</td>
        <td class="nw">${esc(fmtCorta(m.desde))}</td><td class="nw">${m.pagado_en?esc(fmtCorta(m.pagado_en)):m.pago_estado==="cortesia"?"Cortesía":"<span class=\"pend\">Por pagar</span>"}</td>
        <td class="nw">${esc(fmtCorta(m.proximo_pago))}</td><td class="nw">${esc(dinero(m.monto))}</td><td>${esc(METODO[m.pago_metodo]||"—")}</td><td>${esc(m.banco||"—")}</td>
        <td><span class="est ${m.estado}">${esc(EST_MEM[m.estado])}</span></td></tr>`).join("")}
    </tbody></table></div>`:`<p class="privacy">${M.length?"Ninguna membresía con esos filtros.":"Todavía no hay membresías registradas."}</p>`}
    ${esDuena()?`<div class="eacc"><button class="bbtn line sm" type="button" data-exp-control>Exportar a Excel</button>
      <button class="bbtn line sm" type="button" data-importar>Importar membresías</button></div>`:""}`;
}
async function exportarControl(){
  const r=await hacer("estudio_exportar",{p_que:"control"}); if(!r) return;
  descargarCsv("control",r.filas||[],`bale-membresias-${hoy()}.csv`);
}

/* ---------- Importar membresías (solo la dueña): .xlsx o .csv → revisar fila por fila → importar ---------- */
function filasImport(r){
  const E={ok:["bien","OK"],ya_estaba:["","Ya estaba"],error:["mal","Error"]};
  return `<ul class="impfilas">${(r.filas||[]).map(f=>{ const [cl,et]=E[f.estado]||["",f.estado];
    return `<li class="${cl}"><p><b>Fila ${f.fila} · ${esc(f.nombre||"(sin nombre)")}</b> <span class="est ${cl}">${esc(et)}</span>${f.plan?`<small>${esc(f.plan)} · ${esc(fmtCorta(f.desde))} – ${esc(fmtCorta(f.hasta))}</small>`:""}</p>
      ${(f.fijos||[]).map(x=>`<small>Lugar fijo: ${esc(x.clase)}${x.lugar?`, lugar ${x.lugar}`:""}${x.estado==="ya_estaba"?" (ya estaba)":""}</small>`).join("")}
      ${(f.errores||[]).map(x=>`<small class="err">✗ ${esc(x)}</small>`).join("")}${(f.avisos||[]).map(x=>`<small>! ${esc(x)}</small>`).join("")}</li>`; }).join("")}</ul>`;
}
function resumenImport(s){
  const pl=(n,uno,varios)=>`${n} ${+n===1?uno:varios}`;
  return `<p><b>${pl(s.filas,"fila","filas")}</b> · <b>${s.con_error}</b> con error · ${pl(s.clientas_nuevas,"clienta nueva","clientas nuevas")} · ${pl(s.membresias_nuevas,"membresía nueva","membresías nuevas")} · ${pl(s.fijos_nuevos,"lugar fijo","lugares fijos")} · ${pl(s.reservas_fijas,"reserva fija","reservas fijas")}</p>
    ${(s.conflictos||[]).length?`<p class="privacy">Al reservar los lugares fijos, estas fechas chocaron (resérvalas a mano): ${s.conflictos.map(c=>esc(`${c.clienta||""} ${c.fecha||""}`)).join(", ")}</p>`:""}`;
}
async function importarMembresias(){
  let filas=null, paso="revisar";
  const ok=await pedir({titulo:"Importar membresías", ok:"Revisar el archivo",
    html:`<p class="privacy">Usa la plantilla de membresías (Excel .xlsx o .csv). Primero se revisa cada fila <b>sin guardar nada</b>; solo se importa si no hay ningún error. Repetirlo no duplica nada y no se manda ningún aviso a las clientas.</p>
      <label class="fld">Archivo<input type="file" name="archivo" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"></label>
      <div data-imp aria-live="polite"></div>`,
    alAbrir:f=>{ f.querySelector('[name="archivo"]').addEventListener("change",()=>{ filas=null; paso="revisar"; $("#dlgOk").textContent="Revisar el archivo"; f.querySelector("[data-imp]").innerHTML=""; }); },
    accion:async f=>{
      const box=f.querySelector("[data-imp]");
      if(paso==="listo") return true;
      if(paso==="revisar"){
        try{ filas=await window.BALE_HOJAS.leer(f.querySelector('[name="archivo"]').files[0]); }catch(e){ return e.message||"No se pudo leer el archivo."; }
        const r=await hacer("estudio_importar_membresias",{p_filas:filas,p_aplicar:false},{dlg:true});
        if(!r) return null; if(r.ok===false&&!r.filas) return r.mensaje;
        box.innerHTML=resumenImport(r.resumen||{})+filasImport(r);
        if((r.resumen||{}).con_error>0){ box.insertAdjacentHTML("afterbegin",`<p class="note">Hay filas con error: corrígelas en el archivo y vuelve a elegirlo. No se importó nada.</p>`); return null; }
        paso="importar"; $("#dlgOk").textContent=`Importar ${r.resumen.filas} ${r.resumen.filas===1?"fila":"filas"}`; return null;
      }
      const r=await hacer("estudio_importar_membresias",{p_filas:filas,p_aplicar:true},{dlg:true});
      if(!r) return null;
      if(!r.aplicado){ box.innerHTML=`<p class="note">No se importó: algo cambió desde la revisión. Vuelve a revisarlo.</p>`+filasImport(r); paso="revisar"; $("#dlgOk").textContent="Revisar el archivo"; return null; }
      box.innerHTML=`<p class="note bien">Listo: importado.</p>`+resumenImport(r.resumen||{});
      paso="listo"; $("#dlgOk").textContent="Cerrar"; $("#dlgNo").hidden=true; return null;
    }});
  if(ok||paso==="listo"){ listo("Membresías importadas"); abrirClientas(); }
}

/* ---------- Vencen esta semana: renovar una o todas ---------- */
let VENCEN=[];
async function cargarVencen(){
  const r=await hacer("estudio_vencen",{p_dias:7}); if(!r) return;
  const m=VENCEN=r.membresias||[];
  $("#vencen").innerHTML=`<h2>Vencen esta semana</h2>${m.length?`<ul class="pays">${m.map(x=>`<li><div><label class="check"><input type="checkbox" data-ren-sel="${x.membresia_id}" checked> <b>${esc(x.nombre)}</b></label><small>${esc(x.plan)}${x.detalle?` · ${esc(x.detalle)}`:""} · hasta ${esc(fmtCorta(x.hasta))}${x.fijos?` · ${x.fijos} ${x.fijos===1?"lugar fijo":"lugares fijos"}`:""}</small></div>
    <div class="eacc"><button class="bbtn solid sm" type="button" data-renovar="${x.membresia_id}" data-hasta="${esc(x.hasta)}" data-nombre="${esc(x.nombre)}">Renovar</button>
    <button class="bbtn line sm" type="button" data-ficha="${x.clienta_id}">Ver ficha</button></div></li>`).join("")}</ul>
    <div class="eacc"><button class="bbtn solid" type="button" data-renovar-todas>Renovar todas las de esta semana</button></div>`
    :`<p class="privacy">Ninguna membresía vence en los próximos 7 días.</p>`}`;
}
async function renovarTodas(){
  const ids=[...document.querySelectorAll("#vencen [data-ren-sel]:checked")].map(i=>+i.dataset.renSel);
  if(!ids.length){ aviso("Marca al menos una membresía para renovar.","mal"); return; }
  const rev=await hacer("estudio_renovar_varias",{p_ids:ids,p_aplicar:false}); if(!rev) return;
  const F=rev.filas||[], buenas=F.filter(x=>x.ok);
  const M={lugar_ocupado:"el lugar ya estaba reservado",clase_llena:"la clase ya estaba llena",ya_tiene_reserva:"ya tenía una reserva ese día",lugar_invalido:"ese lugar no existe en la sala"};
  const ok=await pedir({titulo:`Renovar ${buenas.length} ${buenas.length===1?"membresía":"membresías"}`, ok:buenas.length?`Renovar ${buenas.length}`:"Cerrar", no:buenas.length?"Cancelar":"",
    html:`<p>Mismo plan, mismo monto y mismos lugares fijos, por un mes. Cada una queda <b>por pagar</b> hasta que marques el pago.</p>
      <ul class="impfilas">${F.map(x=>`<li class="${x.ok?((x.fijos_no_copiados||[]).length||(x.conflictos||[]).length?"ojo":"bien"):"mal"}"><p><b>${esc(x.nombre||"")}</b>${x.ok?`<small>${esc(x.plan)} · ${esc(fmtCorta(x.desde))} – ${esc(fmtCorta(x.hasta))} · ${esc(dinero(x.monto))} · ${x.fijos} ${x.fijos===1?"lugar fijo":"lugares fijos"}</small>`:`<small class="err">${esc(x.mensaje||"No se puede renovar")}</small>`}</p>
        ${(x.fijos_no_copiados||[]).map(n=>`<small class="err">No se copia ${esc(claseTxt(n.horario_id))}, lugar ${n.lugar}: otra miembro ya lo tiene.</small>`).join("")}
        ${(x.conflictos||[]).map(c=>`<small class="err">${esc(fmtDay(c.fecha))}${c.lugar?` · lugar ${c.lugar}`:""}: ${esc(M[c.motivo]||c.motivo)} (resérvala a mano).</small>`).join("")}</li>`).join("")}</ul>`,
    accion:async()=>{
      if(!buenas.length) return true;
      const r=await hacer("estudio_renovar_varias",{p_ids:buenas.map(x=>+x.membresia_id),p_aplicar:true},{dlg:true});
      if(!r) return null; if(r.ok===false) return r.mensaje; listo(`${r.renovadas} ${r.renovadas===1?"membresía renovada":"membresías renovadas"} (por pagar)`); return true; }});
  if(ok&&buenas.length) abrirClientas();
}
/* Filtros (16/11/2026, DECISIONES §57): «Sin permiso de WhatsApp», «Falta WhatsApp» y «Falta correo», para revisar
   ficha por ficha y marcar el permiso solo a quien sí lo dio. Nada se marca solo. */
const FILTRO_CLI = {sin_permiso:"sin permiso de WhatsApp", sin_respuesta:"sin permiso de WhatsApp (nunca respondieron)", dijo_no:"que dijeron que no a WhatsApp", falta_whatsapp:"sin WhatsApp", falta_correo:"sin correo", no_promociones:"que no reciben promociones"};
async function buscarClientas(){
  const filtro=$("#fCliFiltro").value||null;
  const r=await hacer("estudio_clientas",{p_buscar:$("#qCli").value.trim()||null,p_limite:filtro?500:60,...(filtro?{p_filtro:filtro}:{})}); if(!r) return;
  const marcas=c=>[c.whatsapp_rechazo&&!c.acepta_whatsapp?"Dijo que no a WhatsApp":c.telefono&&!c.acepta_whatsapp?"Sin permiso de WhatsApp":"",c.whatsapp_invalido?"WhatsApp no válido":"",c.correo_no_entrega?"Correo no entrega":"",c.no_promociones?"No enviar promociones":""].filter(Boolean);
  $("#cliList").innerHTML=(filtro?`<li class="privacy cli-cuenta">${r.clientas.length} ${r.clientas.length===1?"clienta":"clientas"} ${esc(FILTRO_CLI[filtro])}. Abre cada ficha y marca el permiso solo si ella lo aceptó.</li>`:"")+
    (r.clientas.map(c=>`<li><button type="button" class="vcls cli" data-ficha="${c.id}" aria-pressed="${CLI&&CLI.clienta.id===c.id}">
    <span class="n">${esc(c.nombre)}<small>${[c.telefono||"Sin WhatsApp",c.correo||"Sin correo"].map(esc).join(" · ")}</small>${filtro||marcas(c).length?`<small class="marcas">${marcas(c).map(esc).join(" · ")}</small>`:""}</span>
    <span class="c">${c.membresia?esc(c.membresia):`${c.reservas} ${c.reservas===1?"reserva":"reservas"}`}</span></button></li>`).join("")||`<li class="empty-state">${filtro?"Ninguna clienta en esta lista.":"No hay clientas con esa búsqueda."}</li>`);
}
async function abrirFicha(id){
  const r=await hacer("estudio_clienta",{p_clienta_id:id}); if(!r) return;
  CLI=r; pintarFicha(); buscarClientas();
  // La ficha se pinta abajo (debajo de «Control de membresías» y «Vencen esta semana»): siempre se baja hasta
  // ella y se le da el foco. Antes solo se bajaba en el teléfono y en la computadora parecía que no abría (12/11/2026).
  const d=$("#cliDet"), h=d.querySelector("h2");
  d.scrollIntoView({block:"start"});
  if(h){ h.tabIndex=-1; h.focus({preventScroll:true}); }
}
// Desde la lista de una clase: deja fijo el lugar de esa alumna en esa clase, cada semana, mientras dure su membresía
async function dejarFijo(reservaId){
  const s=CLASE.sesion, a=CLASE.alumnas.find(x=>x.reserva_id===reservaId); if(!a) return;
  const r=await hacer("estudio_clienta",{p_clienta_id:a.clienta_id}); if(!r) return;
  const m=(r.membresias||[]).filter(x=>x.estado==="activa"&&x.desde<=s.fecha&&x.hasta>=s.fecha).sort((x,y)=>y.hasta.localeCompare(x.hasta))[0];
  const cuando=`${DIAS[(fromIso(s.fecha).getDay()+6)%7]} ${s.hora}`;
  if(!m){
    const ir=await pedir({titulo:"Primero, su membresía", ok:"Abrir su ficha",
      html:`<p><b>${esc(a.nombre)}</b> no tiene una membresía activa que incluya el ${esc(fmtDay(s.fecha))}.</p><p>Abre su ficha, registra su membresía con <b>Nueva membresía</b> y vuelve aquí para dejar fijo su lugar.</p>`});
    if(ir){ abrirTab("clientas"); abrirFicha(a.clienta_id); }
    return;
  }
  const lugar=s.modo==="lugares"?a.lugar:null;
  const porAsignar=!!(CAT.horario||[]).find(h=>h.id===s.horario_id&&h.por_asignar);
  if(s.modo==="lugares"&&!lugar&&!porAsignar){ aviso("Esa reserva no tiene lugar: elige uno con «Editar» y vuelve a intentarlo.","mal"); return; }
  let res=null;
  const ok=await pedir({titulo:"Dejar fijo su lugar", ok:"Dejar fijo",
    html:`<p><b>${esc(a.nombre)}</b> queda fija en <b>${esc(s.clase)}</b>, los <b>${esc(cuando)}</b>${lugar?`, <b>lugar ${lugar}</b>`:s.modo==="lugares"?", <b>lugar por asignar</b>":""}.</p>
      <p>Se le reserva sola cada semana hasta el ${esc(fmtDay(m.hasta))} (fin de su membresía: ${esc(m.plan)}). Al renovar la membresía, el lugar fijo se copia.</p>`,
    accion:async()=>{ const x=await hacer("estudio_guardar_fijo",{p_membresia_id:m.id,p_horario_id:s.horario_id,p_lugar:lugar},{dlg:true});
      if(!x) return null; if(x.ok===false) return x.mensaje; res=x; return true; }});
  if(!ok) return;
  listo(`Lugar fijo guardado: ${a.nombre}, ${cuando}${lugar?`, lugar ${lugar}`:""}`);
  // Las fechas en que ya tenía su reserva (como la de esta clase) se quedan como están: no es un problema
  avisarOmitidas(res);
  cargarClase(s.id);
}
const modoDe=id=>((CAT.horario||[]).find(h=>h.id===id)||{}).modo;
function pintarFicha(){
  const c=CLI.clienta, M=CLI.membresias||[], R=CLI.reservas||[], cargos=R.filter(x=>x.cancelacion_tardia);
  $("#cliDet").innerHTML=`<h2>${esc(c.nombre)}</h2>
    <p class="meta">${c.telefono?esc(c.telefono):"Sin WhatsApp"}${c.correo?` · ${esc(c.correo)}`:""} · ${c.acepta_whatsapp?"acepta avisos por WhatsApp":c.whatsapp_rechazo?"dijo que no a los avisos por WhatsApp":"sin avisos por WhatsApp"}</p>
    ${!c.anonimizada&&c.whatsapp_invalido?`<p class="note marca-wa">WhatsApp no válido: ese número no tiene WhatsApp, así que sus avisos salen solo por correo. Si lo corriges, se vuelve a intentar solo.
      <button class="linkbtn" type="button" data-wa-reintentar="${c.id}">Volver a intentar con este número</button></p>`:""}
    ${c.anonimizada?"":`<label class="check marca-correo"><input type="checkbox" data-correo-no-entrega="${c.id}" ${c.correo_no_entrega?"checked":""}> Correo no entrega (rebotó: mientras esté marcado no se le manda ningún correo)</label>
    <label class="check marca-promo"><input type="checkbox" data-no-promociones="${c.id}" ${c.no_promociones?"checked":""}> No enviar promociones (no recibe los mensajes de la sección Mensajes; sí sus recordatorios y avisos)</label>`}
    ${c.anonimizada?`<p class="note">Datos personales borrados. Solo queda el historial anónimo.</p>`:`
    <form class="form efich" id="fCli" novalidate>
      <label class="fld">Nombre<input name="nombre" value="${esc(c.nombre)}"></label>
      ${waCampos(c)}
      <label class="fld">Correo<input name="correo" type="email" value="${esc(c.correo||"")}"></label>
      <label class="fld">Notas (solo para el estudio; nada de salud)<textarea name="notas" rows="2" maxlength="500">${esc(c.notas||"")}</textarea></label>
      <div class="eacc"><button class="bbtn line sm" type="submit">Guardar datos</button></div>
    </form>`}
    <h3>Membresías</h3>
    ${M.map(m=>`<div class="mem ${m.estado!=="activa"?"off":""}">
      <p class="mt"><b>${esc(m.plan)}</b>${m.detalle?` · ${esc(m.detalle)}`:""}<small>${esc(fmtCorta(m.desde))} – ${esc(fmtCorta(m.hasta))} · ${esc(dinero(m.precio))} · ${esc(PAGO[m.pago_estado]||m.pago_estado)}${m.pago_metodo?` (${esc(METODO[m.pago_metodo])}${m.banco?`, ${esc(m.banco)}`:""})`:""}${m.pagado_en?` el ${esc(fmtCorta(m.pagado_en))}`:""}${m.estado!=="activa"?" · cancelada":""}</small>
        ${m.transferencia&&m.transferencia.estado==="por_confirmar"?`<small class="rev">Avisó una transferencia: confírmala en Cobros.</small>`:""}</p>
      <ul class="fijos">${(m.fijos||[]).map(f=>`<li><span>${esc(DIAS[f.dia_semana-1])} ${esc(h12(f.inicio))} · ${esc(f.clase)}${f.lugar?` · lugar ${f.lugar}`:modoDe(f.horario_id)==="lugares"?" · Lugar por asignar":""}<small>${esc(fmtCorta(f.desde))} – ${esc(fmtCorta(f.hasta))}</small></span>
        ${m.estado==="activa"?`<span class="racc"><button class="linkbtn" type="button" data-editar-fijo="${f.id}">Cambiar</button>
          <button class="linkbtn" type="button" data-quitar-fijo="${f.id}">Quitar</button></span>`:""}</li>`).join("")||`<li class="privacy">Sin lugares fijos.</li>`}</ul>
      ${m.estado==="activa"&&!c.anonimizada?`<div class="eacc"><button class="bbtn solid sm" type="button" data-fijo="${m.id}">Agregar lugar fijo</button>
        <button class="bbtn line sm" type="button" data-renovar="${m.id}" data-hasta="${esc(m.hasta)}" data-nombre="${esc(c.nombre)}">Renovar</button>
        ${m.pago_estado==="pendiente"&&+m.precio>0?`<button class="bbtn line sm" type="button" data-cobro-mem="${m.id}">Cobrar con tarjeta</button>`:""}
        <button class="bbtn line sm" type="button" data-mem="${m.id}">Editar</button>
        <button class="bbtn line sm peligro" type="button" data-cancel-mem="${m.id}">Cancelar membresía</button></div>`:""}
    </div>`).join("")||`<p class="privacy">Sin membresías.</p>`}
    ${c.anonimizada?"":`<div class="eacc"><button class="bbtn line sm" type="button" data-mem="nueva">Nueva membresía</button></div>`}
    <h3>Cargos por cancelación tardía</h3>
    ${cargos.length?`<ul class="pays">${cargos.map(x=>`<li><div><b>${esc(dinero(x.cargo))}</b><small>${esc(x.clase)} · ${esc(fmtCorta(x.fecha))} · ${esc({pendiente:"Pendiente",cobrado:"Cobrado",perdonado:"Perdonado"}[x.cargo_estado]||x.cargo_estado)}</small></div></li>`).join("")}</ul>`:`<p class="privacy">Sin cargos.</p>`}
    <h3>Historial de reservas</h3>
    ${R.length?`<div class="tablewrap"><table class="vtable"><caption class="sr-only">Historial de reservas</caption><thead><tr><th scope="col">Fecha</th><th scope="col">Clase</th><th scope="col">Lugar</th><th scope="col">Estado</th><th scope="col">Asistencia</th><th scope="col">Pago</th></tr></thead><tbody>
      ${R.map(x=>`<tr><td>${esc(fmtCorta(x.fecha))} ${esc(x.hora)}</td><td>${esc(x.clase)}</td><td>${x.lugar||"—"}</td><td>${x.estado==="activa"?"Activa":"Cancelada"}</td><td>${{asistio:"Asistió",falto:"Faltó",pendiente:"—"}[x.asistencia]}</td><td>${esc(PAGO[x.pago_estado]||x.pago_estado)}</td></tr>`).join("")}
    </tbody></table></div>`:`<p class="privacy">Sin reservas.</p>`}
    ${esDuena()&&!c.anonimizada?`<h3>Privacidad</h3><p class="privacy">Si la clienta lo pide (Ley 172-13), se borran su nombre, WhatsApp, correo y notas. Queda solo el historial anónimo.</p>
      <div class="eacc"><button class="bbtn line sm peligro" type="button" data-borrar="${c.id}">Borrar datos personales</button></div>`:""}`;
  const fc=$("#fCli"); if(fc) waActivar(fc);
}
// «Correo no entrega» se guarda al marcarlo (dueña y asistente)
async function marcarCorreo(el){
  const on=el.checked;
  const r=await hacer("estudio_marcar_clienta",{p_clienta_id:+el.dataset.correoNoEntrega,p_correo_no_entrega:on});
  if(!r){ el.checked=!on; return; }
  listo(on?"Marcado: no se le mandan correos":"Se le vuelven a mandar correos");
  if(CLI&&CLI.clienta) CLI.clienta.correo_no_entrega=on; buscarClientas();
}
// «No enviar promociones» (§67): se guarda al marcarlo; lo pendiente de un mensaje para ella ya no sale
async function marcarPromociones(el){
  const on=el.checked;
  const r=await hacer("estudio_marcar_clienta",{p_clienta_id:+el.dataset.noPromociones,p_no_promociones:on});
  if(!r){ el.checked=!on; return; }
  listo(on?"Marcado: no recibe promociones":"Vuelve a recibir promociones");
  if(CLI&&CLI.clienta) CLI.clienta.no_promociones=on; buscarClientas();
}
async function reintentarWhatsapp(id){
  const r=await hacer("estudio_marcar_clienta",{p_clienta_id:id,p_whatsapp_valido:true}); if(!r) return;
  listo("Se volverá a intentar por WhatsApp"); abrirFicha(id);
}
// §68 (20/11/2026): al crear o editar una ficha, el WhatsApp es obligatorio salvo «No tiene WhatsApp», y la pregunta
// «¿Acepta recibir avisos por WhatsApp?» (Sí / No, sin nada marcado de entrada) también. Un «No» queda en la ficha.
/* País del WhatsApp (01/12/2026): RD (+1) de entrada, sin escribir el código, igual que antes. Con otro país, el área
   le pone «+código» al número (sin el 0 de delante, salvo Italia) y la base lo guarda en E.164 sin el «+»
   (bale.normalizar_telefono). Si el número ya trae «+» o «00», se manda tal cual, sea cual sea el país. */
const TEL_PAISES=[["1","RD, EE. UU., Canadá y Puerto Rico (+1)"],["58","Venezuela (+58)"],["57","Colombia (+57)"],["34","España (+34)"],
  ["52","México (+52)"],["509","Haití (+509)"],["53","Cuba (+53)"],["51","Perú (+51)"],["507","Panamá (+507)"],["39","Italia (+39)"],
  ["33","Francia (+33)"],["otro","Otro país (escribe +código)"]];
// Separa un número guardado («809-555-0101» o «+34612345678») en país y número, para editarlo
function telPartir(t){
  t=String(t||"").trim();
  if(!t.startsWith("+")) return {pais:"1",num:t};
  const d=t.slice(1).replace(/\D/g,""), p=TEL_PAISES.find(([k])=>k!=="1"&&k!=="otro"&&d.startsWith(k));
  return p?{pais:p[0],num:d.slice(p[0].length)}:{pais:"otro",num:t};
}
function telCampo(valor="",etiqueta="WhatsApp",name="tel"){
  const {pais,num}=telPartir(valor);
  return `<div class="tel-pais" data-tel="${name}">
      <label class="fld">País<select name="${name}-pais">${TEL_PAISES.map(([k,n])=>opt(k,n,k===pais)).join("")}</select></label>
      <label class="fld">${esc(etiqueta)}<input name="${name}" type="tel" inputmode="tel" autocomplete="off" value="${esc(num)}"></label>
      <p class="privacy tel-queda" data-tel-queda hidden></p>
    </div>`;
}
// Lo que se manda a la base: [número, null] o [null, mensaje]
function telLeer(f,name="tel"){
  const crudo=v(f,name), pais=v(f,`${name}-pais`)||"1";
  if(!crudo) return ["",null];
  if(/^(\+|00)/.test(crudo)) return [crudo,null];
  if(pais==="1") return [crudo,null];
  if(pais==="otro") return [null,"Con «Otro país», escribe el número con + y el código del país (por ejemplo, +44…)."];
  let d=crudo.replace(/\D/g,""); if(pais!=="39") d=d.replace(/^0+/,"");
  return d?["+"+pais+d,null]:[null,"Ese WhatsApp no tiene números."];
}
function telActivar(f,name="tel"){
  const caja=f.querySelector(`[data-tel="${name}"]`); if(!caja) return;
  const sel=caja.querySelector("select"), inp=caja.querySelector("input"), queda=caja.querySelector("[data-tel-queda]");
  const pinta=()=>{
    const p=sel.value;
    inp.placeholder=p==="1"?"809-000-0000":p==="otro"?"+código y número":`Número sin el +${p}`;
    const [t]=telLeer(f,name), mostrar=!inp.disabled&&!!inp.value.trim()&&p!=="1"&&!!t;
    queda.hidden=!mostrar; queda.textContent=mostrar?`Se guarda como ${t.startsWith("00")?"+"+t.slice(2).replace(/\D/g,""):t.replace(/[^\d+]/g,"")}`:"";
  };
  sel.addEventListener("change",pinta); inp.addEventListener("input",pinta); pinta();
  caja._pinta=pinta;
}
function waCampos(c=null){
  const sin=!!c&&!c.telefono, r=c?(c.acepta_whatsapp?"si":c.whatsapp_rechazo?"no":""):"";
  return `${telCampo(c&&c.telefono||"")}
    <label class="check"><input type="checkbox" name="sinwa" ${sin?"checked":""}> No tiene WhatsApp</label>
    <fieldset class="opts wa-preg" data-wa-preg><legend>¿Acepta recibir avisos por WhatsApp?</legend>
      <label class="radio"><input type="radio" name="wa" value="si" ${r==="si"?"checked":""}> Sí</label>
      <label class="radio"><input type="radio" name="wa" value="no" ${r==="no"?"checked":""}> No</label></fieldset>`;
}
function waActivar(f){
  const sin=f.querySelector('[name="sinwa"]'), tel=f.querySelector('[name="tel"]'), pais=f.querySelector('[name="tel-pais"]'), preg=f.querySelector("[data-wa-preg]");
  if(!sin) return;
  telActivar(f);
  const caja=f.querySelector('[data-tel="tel"]');
  const pinta=()=>{ tel.disabled=sin.checked; pais.disabled=sin.checked; if(sin.checked) tel.value=""; preg.hidden=sin.checked; preg.style.display=sin.checked?"none":"";
    if(caja&&caja._pinta) caja._pinta(); };
  sin.addEventListener("change",pinta); pinta();
}
// Lo que se manda a la base, o el mensaje si falta algo
function waLeer(f){
  if(f.querySelector('[name="sinwa"]').checked) return {p_telefono:"",p_sin_whatsapp:true,p_acepta_whatsapp:false};
  const [tel,mal]=telLeer(f), r=f.querySelector('[name="wa"]:checked');
  if(mal) return mal;
  if(!tel) return "Escribe su WhatsApp o marca «No tiene WhatsApp».";
  if(!r) return "Responde si acepta avisos por WhatsApp.";
  return {p_telefono:tel,p_sin_whatsapp:false,p_acepta_whatsapp:r.value==="si"};
}
async function guardarCli(f){
  const wa=waLeer(f); if(typeof wa==="string"){ aviso(wa,"mal"); return; }
  const r=await hacer("estudio_guardar_clienta",{p_id:CLI.clienta.id,p_nombre:v(f,"nombre"),p_correo:v(f,"correo"),p_notas:v(f,"notas"),...wa});
  if(r){ listo("Datos guardados"); abrirFicha(CLI.clienta.id); }
}
async function nuevaClienta(){
  let id=null;
  const ok=await pedir({titulo:"Nueva clienta", ok:"Crear",
    html:`<label class="fld">Nombre<input name="nombre" autocomplete="off"></label>
      ${waCampos()}
      <label class="fld">Correo (opcional)<input name="correo" type="email" inputmode="email"></label>
      <label class="fld">Notas (solo para el estudio; nada de salud)<textarea name="notas" rows="2" maxlength="500"></textarea></label>`,
    alAbrir:waActivar,
    accion:async f=>{ const wa=waLeer(f); if(typeof wa==="string") return wa;
      const r=await hacer("estudio_guardar_clienta",{p_nombre:v(f,"nombre"),p_correo:v(f,"correo")||null,p_notas:v(f,"notas"),...wa},{dlg:true});
      if(!r) return null; if(r.ok===false) return r.mensaje; id=r.clienta_id; return true; }});
  if(ok&&id){ listo("Clienta creada"); abrirFicha(id); }
}
const planes = ()=>(CAT.planes||[]).filter(p=>p.tipo==="membresia");
/* ---------- «Ya pagó» rápido (DECISIONES §71) ----------
   Lo mismo en todas partes (reservar, «Pago», Cobros, cargos, membresías y renovar), pensado para el teléfono:
   la fecha sale con hoy, la forma de pago recuerda la última que se usó en este teléfono (bale-ultima-forma, sin
   datos de nadie) y el banco solo aparece si es transferencia: de la lista, o «Otro» con un texto corto. */
const BANCOS_RD = ["Banco Popular","Banreservas","BHD","Scotiabank","Banco Santa Cruz","APAP","Asociación Cibao","Banco Caribe","Banesco","Promerica","Banco López de Haro","Banco Vimenca","Qik"];
const FORMA_KEY = "bale-ultima-forma";
function ultimaForma(){ try{ const f=localStorage.getItem(FORMA_KEY); return METODO[f]?f:"transferencia"; }catch(e){ return "transferencia"; } }
function recordarForma(m){ try{ if(METODO[m]) localStorage.setItem(FORMA_KEY,m); }catch(e){ /* sin almacenamiento: no pasa nada */ } }
function pagoRapidoHTML({fecha,metodo,banco}={}){
  const m=METODO[metodo]?metodo:ultimaForma(), deLista=!!banco&&BANCOS_RD.includes(banco), otro=!!banco&&!deLista;
  return `<div class="pago-rapido" data-pago-rapido>
    <div class="two"><label class="fld">Forma de pago<select name="forma">${Object.entries(METODO).map(([k,n])=>opt(k,n,k===m)).join("")}</select></label>
      <label class="fld">Fecha del pago<input type="date" name="fecha_pago" max="${esc(hoy())}" value="${esc(fecha||hoy())}"></label></div>
    <div class="two" data-si-transf><label class="fld">Banco<select name="banco_sel">${opt("","Elige el banco…",!banco)}${BANCOS_RD.map(b=>opt(b,b,b===banco)).join("")}${opt("otro","Otro",otro)}</select></label>
      <label class="fld" data-banco-otro>¿Cuál banco?<input name="banco_otro" maxlength="40" autocomplete="off" value="${esc(otro?banco:"")}"></label></div></div>`;
}
function activarPagoRapido(f){
  const box=f.querySelector("[data-pago-rapido]"); if(!box) return;
  const forma=box.querySelector('[name="forma"]'), tr=box.querySelector("[data-si-transf]"), sel=box.querySelector('[name="banco_sel"]'), otro=box.querySelector("[data-banco-otro]");
  const upd=()=>{ tr.hidden=forma.value!=="transferencia"; otro.hidden=sel.value!=="otro"; };
  forma.addEventListener("change",upd);
  sel.addEventListener("change",()=>{ upd(); if(sel.value==="otro") otro.querySelector("input").focus(); });
  upd();
}
// Lo que se manda a la base ({p_metodo, p_pagado_en, p_banco}) o el mensaje si falta algo.
// bancoOpcional: al editar una membresía que ya estaba pagada (cambiar una nota no obliga a poner el banco)
function leerPagoRapido(f,{bancoOpcional=false}={}){
  const box=f.querySelector("[data-pago-rapido]"), m=v(box,"forma"), fe=v(box,"fecha_pago");
  if(!METODO[m]) return "Elige cómo pagó.";
  if(!fe) return "Pon la fecha del pago.";
  if(fe>hoy()) return "La fecha del pago no puede ser después de hoy.";
  let b=null;
  if(m==="transferencia"){
    const s=v(box,"banco_sel");
    if(!s){ if(bancoOpcional) return {p_metodo:m, p_pagado_en:fe, p_banco:null}; return "Elige el banco de la transferencia (o «Otro»)."; }
    b=s==="otro"?v(box,"banco_otro"):s;
    if(s==="otro"&&b.length<2) return "Escribe el banco.";
  }
  return {p_metodo:m, p_pagado_en:fe, p_banco:b};
}
// Para membresías y renovar: el estado del pago y, si es «Pagado», el «Ya pagó» rápido
const pagoSelect = (sel="pendiente",pago={})=>`<label class="fld">Pago<select name="pago">${opt("pendiente","Pendiente",sel==="pendiente")}${opt("pagado","Pagado",sel==="pagado")}${opt("cortesia","Cortesía",sel==="cortesia")}</select></label>
  <div data-ya-pago>${pagoRapidoHTML(pago)}</div>`;
function camposPago(f){
  const s=f.querySelector('[name="pago"]'), box=f.querySelector("[data-ya-pago]");
  const upd=()=>{ box.hidden=s.value!=="pagado"; };
  s.addEventListener("change",upd); upd(); activarPagoRapido(f);
}
// {p_pago_metodo, p_pagado_en, p_banco} si está «Pagado»; vacío si no; o el mensaje
function leerPagoMem(f,op={}){
  if(v(f,"pago")!=="pagado") return {p_pago_metodo:null, p_pagado_en:null, p_banco:null};
  const p=leerPagoRapido(f,op); if(typeof p==="string") return p;
  return {p_pago_metodo:p.p_metodo, p_pagado_en:p.p_pagado_en, p_banco:p.p_banco};
}
async function membresia(id){
  const m=id==="nueva"?null:CLI.membresias.find(x=>x.id===+id);
  // §70: si tiene una membresía anterior (vigente, por vencer o vencida hace 30 días o menos), se ofrece renovarla
  if(!m){ const prev=membresiaParaRenovar();
    if(prev){ const r=await renovar(prev.id,prev.hasta,CLI.clienta.nombre,{desdeNueva:true}); if(r!=="nueva") return; } }
  const desde=m?m.desde:hoy(), P=planes();
  let nueva=null, rango=null;
  const ok=await pedir({titulo:m?"Editar membresía":"Nueva membresía", ok:m?"Guardar":"Guardar y elegir sus clases fijas",
    html:`<label class="fld">Plan<select name="plan">${P.map(p=>opt(p.id,`${p.nombre}${p.detalle?` · ${p.detalle}`:""} (${dinero(p.precio)})`,m?m.plan_id===p.id:false)).join("")}</select></label>
      <div class="two"><label class="fld">Desde<input type="date" name="desde" value="${esc(desde)}"></label>
      <label class="fld">Hasta<input type="date" name="hasta" value="${esc(m?m.hasta:finDeMes(desde))}"></label></div>
      <label class="fld">Precio RD$<input type="number" name="precio" min="0" step="50" inputmode="numeric" value="${esc(m?m.precio:(P[0]||{}).precio||"")}"></label>
      ${pagoSelect(m?m.pago_estado:"pendiente",m?{fecha:m.pagado_en,metodo:m.pago_metodo,banco:m.banco}:{})}
      <label class="fld">Notas<input name="notas" maxlength="200" value="${esc(m?m.notas||"":"")}"></label>`,
    alAbrir:f=>{ if(!m) f.querySelector('[name="plan"]').addEventListener("change",e=>{ const p=P.find(x=>x.id===e.target.value); if(p) f.querySelector('[name="precio"]').value=p.precio; }); camposPago(f); },
    accion:async f=>{
      if(!v(f,"desde")||!v(f,"hasta")||v(f,"hasta")<v(f,"desde")) return "Revisa las fechas: «hasta» no puede ser antes de «desde».";
      // Al editar una membresía que ya estaba pagada, el banco es opcional; un pago nuevo por transferencia lo pide
      const pg=leerPagoMem(f,{bancoOpcional:!!m&&m.pago_estado==="pagado"}); if(typeof pg==="string") return pg;
      const r=await hacer("estudio_guardar_membresia",{p_id:m?m.id:null,p_clienta_id:CLI.clienta.id,p_plan_id:v(f,"plan"),p_desde:v(f,"desde"),p_hasta:v(f,"hasta"),
        p_precio:v(f,"precio")===""?null:+v(f,"precio"),p_pago_estado:v(f,"pago"),p_notas:v(f,"notas"),...pg},{dlg:true});
      if(!r) return null; if(r.ok===false) return r.mensaje; if(pg.p_pago_metodo) recordarForma(pg.p_pago_metodo); nueva=m?null:r.membresia_id; rango={desde:v(f,"desde"),hasta:v(f,"hasta")}; if(m) conflictos(r.fijos); return true; }});
  if(!ok) return;
  listo("Membresía guardada");
  if(nueva) await elegirFijos(nueva,rango);
  abrirFicha(CLI.clienta.id);
}
// Lo que la base de datos no pudo aplicar de los lugares fijos: el estudio decide
function conflictos(fj,noCopiados){
  const c=(fj&&fj.conflictos)||[], n=noCopiados||[];
  if(!c.length&&!n.length) return;
  const M={lugar_ocupado:"el lugar ya estaba reservado",clase_llena:"la clase ya estaba llena",ya_tiene_reserva:"ya tenía una reserva ese día",lugar_invalido:"ese lugar no existe en la sala"};
  setTimeout(()=>pedir({titulo:"Revisa estos lugares fijos", ok:"Entendido", no:"",
    html:`${c.length?`<p>No se pudo guardar el lugar en estas fechas; resérvalas a mano o cambia la reserva que ya existía:</p><ul class="lista">${c.map(x=>`<li>${esc(fmtDay(x.fecha))}${x.lugar?` · lugar ${x.lugar}`:""}: ${esc(M[x.motivo]||x.motivo)}</li>`).join("")}</ul>`:""}
      ${n.length?`<p>Estos lugares fijos no se copiaron porque otra miembro ya los tiene:</p><ul class="lista">${n.map(x=>`<li>${esc(x.horario_id)} · lugar ${x.lugar}</li>`).join("")}</ul>`:""}`}),50);
}
/* Renovar (DECISIONES §70): mismo plan, empieza al día siguiente del fin de la anterior (se puede cambiar) y, con la
   casilla marcada, copia sus lugares fijos: sus clases se reservan desde hoy, sin repetir las que ya tiene. No se le
   avisa (§52). op: {desdeNueva} desde «Nueva membresía» (ofrece «Membresía nueva, aparte»: devuelve "nueva"),
   {alTerminar} lo que se recarga después (Clases). Lo que se sabe de la membresía sale de infoRenovar. */
function infoRenovar(id){
  id=+id;
  const m=((CLI&&CLI.membresias)||[]).find(x=>x.id===id);
  if(m) return {clienta_id:CLI.clienta.id, plan:`${m.plan}${m.detalle?` · ${m.detalle}`:""}`, precio:m.precio,
    fijos:(m.fijos||[]).filter(f=>f.hasta>=m.hasta).map(f=>`${DIAS[f.dia_semana-1]} ${h12(f.inicio)} · ${f.clase}${f.lugar?`, lugar ${f.lugar}`:modoDe(f.horario_id)==="lugares"?", lugar por asignar":""}`)};
  const s=SINRES.find(x=>x.membresia_id===id);
  if(s) return {clienta_id:s.clienta_id, plan:`${s.plan}${s.detalle?` · ${s.detalle}`:""}`, fijos:s.fijos.map(fijoSinResTxt)};
  const w=VENCEN.find(x=>x.membresia_id===id);
  if(w) return {clienta_id:w.clienta_id, plan:`${w.plan}${w.detalle?` · ${w.detalle}`:""}`, fijos:w.fijos||0};
  return {fijos:null};
}
async function renovar(id,hasta,nombre,op={}){
  const desde=sumar(hasta,1), info=infoRenovar(id), F=info.fijos;
  const nF=Array.isArray(F)?F.length:F, vencio=hasta<hoy();
  let res=null, rango=null, que="renovar";
  const ok=await pedir({titulo:op.desdeNueva?`Membresía de ${nombre}`:`Renovar: ${nombre}`, ok:"Renovar",
    html:`${op.desdeNueva?`<p class="note">Tiene una membresía${info.plan?` ${esc(info.plan)}`:""} que ${vencio?"venció":"termina"} el <b>${esc(fmtCorta(hasta))}</b>${nF?` con ${nF===1?"un lugar fijo":`${nF} lugares fijos`}`:""}. Si es la misma membresía otra vez, renuévala: así sus clases fijas siguen reservándose solas.</p>
      <fieldset class="opts"><legend>¿Qué quieres registrar?</legend>
        <label class="radio"><input type="radio" name="que" value="renovar" checked> Renovar su membresía (el mismo plan)</label>
        <label class="radio"><input type="radio" name="que" value="nueva"> Una membresía nueva, aparte (otro plan; sus lugares fijos no se copian)</label></fieldset>`:""}
      <div data-ren>
      ${op.desdeNueva?"":`<p>Nueva membresía con el mismo plan${info.plan?` (${esc(info.plan)})`:""}.</p>`}
      <div class="two"><label class="fld">Desde<input type="date" name="desde" value="${esc(desde)}"></label>
      <label class="fld">Hasta<input type="date" name="hasta" value="${esc(finDeMes(desde))}"></label></div>
      <p class="privacy" data-desde-nota hidden>Empieza antes de hoy: sus clases fijas se reservan desde hoy.</p>
      <label class="fld">Precio RD$ (vacío = el del plan)<input type="number" name="precio" min="0" step="50" inputmode="numeric"></label>
      ${pagoSelect()}
      <p class="privacy" data-adelantado hidden>Si pagó por adelantado, pon la fecha en que pagó: la membresía empieza igual el día de «Desde».</p>
      ${nF===0?`<p class="privacy">Su membresía no tiene lugares fijos: después de renovar puedes elegirlos.</p>`:`<label class="check"><input type="checkbox" name="copiar" checked> Copiar sus lugares fijos</label>
      ${Array.isArray(F)&&F.length?`<ul class="lista" data-copiar-lista>${F.map(t=>`<li>${esc(t)}</li>`).join("")}</ul>`:""}
      <p class="privacy">Sus clases fijas se reservan solas hasta el fin de la membresía nueva; las que ya tiene reservadas no se repiten. Sin marcar, los eliges después. No se le avisa a la clienta.</p>`}
      </div>`,
    alAbrir:f=>{
      const d=f.querySelector('[name="desde"]'), nota=f.querySelector("[data-desde-nota]"), ren=f.querySelector("[data-ren]");
      const ad=f.querySelector("[data-adelantado]"), ps=f.querySelector('[name="pago"]');
      const upd=()=>{ nota.hidden=!(d.value&&d.value<hoy()); ad.hidden=!(ps.value==="pagado"&&d.value>hoy()); };
      d.addEventListener("change",()=>{ upd(); if(d.value) f.querySelector('[name="hasta"]').value=finDeMes(d.value); });
      ps.addEventListener("change",upd); camposPago(f); upd();
      f.querySelectorAll('[name="que"]').forEach(r=>r.addEventListener("change",()=>{ que=f.querySelector('[name="que"]:checked').value;
        ren.hidden=que!=="renovar"; $("#dlgOk").textContent=que==="renovar"?"Renovar":"Continuar"; }));
    },
    accion:async f=>{
      if(que==="nueva") return true;
      if(!v(f,"desde")||!v(f,"hasta")||v(f,"hasta")<v(f,"desde")) return "Revisa las fechas: «hasta» no puede ser antes de «desde».";
      const copiar=nF===0?true:v(f,"copiar");
      const pg=leerPagoMem(f); if(typeof pg==="string") return pg;
      const r=await hacer("estudio_renovar_membresia",{p_id:+id,p_desde:v(f,"desde"),p_hasta:v(f,"hasta"),p_precio:v(f,"precio")===""?null:+v(f,"precio"),
        p_pago_estado:v(f,"pago"),p_copiar_fijos:copiar,...pg},{dlg:true});
      if(!r) return null; if(r.ok===false) return r.mensaje; if(pg.p_pago_metodo) recordarForma(pg.p_pago_metodo); res=r; rango={desde:v(f,"desde"),hasta:v(f,"hasta")}; return true; }});
  if(!ok) return false;
  if(que==="nueva") return "nueva";
  listo(res.fijos_copiados?`Membresía renovada · ${res.fijos_copiados} ${res.fijos_copiados===1?"lugar fijo copiado":"lugares fijos copiados"}`:"Membresía renovada");
  // Los fijos que no se copiaron dejan clases por elegir: se ofrecen aquí mismo (§55), si es la ficha abierta
  const suFicha=CLI&&CLI.clienta&&(info.clienta_id==null||CLI.clienta.id===info.clienta_id);
  if(suFicha&&res.membresia_id) await elegirFijos(res.membresia_id,rango);
  conflictos(res.fijos,res.fijos_no_copiados); cargarVencen(); cargarSinReserva();
  if(suFicha) abrirFicha(CLI.clienta.id);
  if(op.alTerminar) op.alTerminar();
  return true;
}
// §70: la membresía que se puede renovar desde «Nueva membresía»: la última (no cancelada) que termina hoy o
// después, o que venció hace 30 días o menos
function membresiaParaRenovar(){
  const lim=sumar(hoy(),-30);
  return ((CLI&&CLI.membresias)||[]).filter(m=>m.estado==="activa"&&m.hasta>=lim)
    .sort((a,b)=>b.hasta.localeCompare(a.hasta)||b.id-a.id)[0]||null;
}

/* ---------- Fijos que se quedan sin reserva (DECISIONES §70) ----------
   Membresías con lugar fijo que vencen en 7 días o menos, o vencieron hace 30 o menos, sin renovar: al vencer,
   sus clases fijas ya no se reservan solas. En Control de membresías y arriba en Clases (dueña y asistente). */
let SINRES=[];
const fijoSinResTxt = x=>{ const c=x.clase||x.horario_id; return `${c.charAt(0).toUpperCase()}${c.slice(1)}${x.lugar?`, lugar ${x.lugar}`:modoDe(x.horario_id)==="lugares"?", lugar por asignar":""}`; };
async function cargarSinReserva(){
  if(!esAdmin()) return;
  const r=await hacer("estudio_fijos_sin_reserva",{p_dias:7,p_vencidas:30}); if(!r) return;
  SINRES=r.membresias||[]; pintarSinReserva();
}
function sinReservaLista(){
  return `<ul class="pays sinres">${SINRES.map(x=>`<li><div><b>${esc(x.nombre)}</b>
      <small>${esc(x.plan)}${x.detalle?` · ${esc(x.detalle)}`:""} · <span class="${x.vencida?"pend":""}">${x.vencida?"venció":"vence"} el ${esc(fmtCorta(x.hasta))}</span></small>
      ${(x.fijos||[]).map(f=>`<small>${esc(fijoSinResTxt(f))} · ${f.primera_sin_reserva?`sin reserva desde el <b>${esc(fmtDay(f.primera_sin_reserva))}</b>`:"sin clases próximas"}</small>`).join("")}</div>
    <div class="eacc"><button class="bbtn solid sm" type="button" data-renovar="${x.membresia_id}" data-hasta="${esc(x.hasta)}" data-nombre="${esc(x.nombre)}">Renovar</button>
      <button class="bbtn line sm" type="button" data-ficha="${x.clienta_id}" data-ver-ficha="${x.clienta_id}">Ver ficha</button></div></li>`).join("")}</ul>`;
}
const SINRES_TXT = "Membresías con lugar fijo que vencen en 7 días o menos, o que vencieron hace 30 días o menos, sin renovar. Al vencer, sus clases fijas ya no se reservan solas. Si renovó, usa «Renovar»: sus lugares fijos siguen y no se le avisa.";
function sinReservaHTML(){
  return `<section class="sinres-box" aria-labelledby="sinResT"><h3 id="sinResT">Fijos que se quedan sin reserva${SINRES.length?` (${SINRES.length})`:""}</h3>
    ${SINRES.length?`<p class="privacy">${SINRES_TXT}</p>${sinReservaLista()}`:`<p class="privacy">Ninguna miembro se queda sin reserva de su clase fija.</p>`}</section>`;
}
function pintarSinReserva(){
  const c=$("#ctrlSinRes"); if(c) c.innerHTML=sinReservaHTML();
  const b=$("#cSinRes"); if(!b) return;
  b.hidden=!SINRES.length;
  if(!SINRES.length){ b.innerHTML=""; return; }
  const abierto=!!b.querySelector("details[open]");
  b.innerHTML=`<details${abierto?" open":""}><summary><b>${SINRES.length} ${SINRES.length===1?"miembro se queda":"miembros se quedan"} sin reserva de su clase fija</b> <span class="privacy">Ver y renovar</span></summary>
    <p class="privacy">${SINRES_TXT}</p>${sinReservaLista()}</details>`;
}
// op (al registrar o renovar la membresía): {titulo, no, intro, enFlujo}. Devuelve lo guardado o null.
// Sus lugares fijos (de cualquier membresía activa) que se cruzan con las fechas de esta membresía, por clase:
// para no ofrecer una clase que ya tiene (§57). Al renovar, los de la membresía que termina no cuentan.
function fijosVigentes(memId,rango){
  const M=(CLI&&CLI.membresias)||[], m=M.find(x=>x.id===+memId)||rango||{};
  const d=m.desde&&m.desde>hoy()?m.desde:hoy(), h=m.hasta||"9999-12-31";
  const r=new Map();
  M.filter(x=>x.estado==="activa").forEach(x=>(x.fijos||[]).filter(f=>f.desde<=h&&f.hasta>=d).forEach(f=>{ if(!r.has(f.horario_id)) r.set(f.horario_id,f); }));
  return r;
}
const lugarDeFijo = f=>f.lugar?`lugar ${f.lugar}`:"lugar por asignar";
async function agregarFijo(memId,op={}){
  const clases=(CAT.horario||[]).filter(h=>h.modo!=="inscripcion");
  const suyos=fijosVigentes(memId,op.rango);
  let res=null, yaTiene=null;
  const ok=await pedir({titulo:op.titulo||"Agregar lugar fijo", ok:"Guardar", no:op.no,
    html:`${op.intro||"<p>Se repite cada semana mientras dure la membresía.</p>"}
      ${selClaseFija(clases,"",suyos)}
      <p class="privacy dlgnota" data-ya-fija hidden></p>
      ${lugaresFijoHTML()}`,
    alAbrir:f=>{ activarSeats(f); vigilarClaseFija(f,clases,{p_membresia_id:+memId});
      f.querySelector("[data-ya-fija]").addEventListener("click",e=>{ if(e.target.closest("[data-cambiar-su-lugar]")&&yaTiene){ const id=yaTiene.id; if(cerrarDlg) cerrarDlg(false); setTimeout(()=>editarFijo(id),0); } }); },
    accion:async f=>{
      const h=clases.find(x=>x.id===v(f,"h")); const l=+v(f,"lugar");
      if(!h) return "Elige el día y la hora de su clase fija.";
      const ya=suyos.get(h.id);
      if(ya) return mostrarYaFija(f,ya);
      if(h.modo==="lugares"&&!l&&!f.dataset.porAsignar) return "Elige el lugar en la sala.";
      const r=await hacer("estudio_guardar_fijo",{p_membresia_id:+memId,p_horario_id:h.id,p_lugar:h.modo==="lugares"&&l?l:null},{dlg:true});
      if(!r) return null;
      if(r.ok===false&&r.error==="conflicto"){ const f2=fijosVigentes(memId,op.rango).get(h.id)||fijosVigentes(null,{}).get(h.id); if(f2) return mostrarYaFija(f,f2); }
      if(r.ok===false) return r.mensaje; res=r; return true; }});
  function mostrarYaFija(f,fj){
    yaTiene=fj;
    const n=f.querySelector("[data-ya-fija]"); n.hidden=false;
    n.innerHTML=`Ya tiene esta clase fija (${esc(lugarDeFijo(fj))}). Para cambiar su lugar usa Cambiar. <button class="bbtn line sm" type="button" data-cambiar-su-lugar>Cambiar su lugar</button>`;
    n.scrollIntoView({block:"nearest"});
    return `Ya tiene esta clase fija (${lugarDeFijo(fj)}). Para cambiar su lugar usa Cambiar.`;
  }
  if(!ok) return null;
  if(op.enFlujo) return res;
  listo(res.por_asignar?"Lugar fijo guardado · lugar por asignar":"Lugar fijo guardado"); avisarOmitidas(res); abrirFicha(CLI.clienta.id);
  return res;
}
/* Al registrar o renovar una membresía (DECISIONES §55): ofrecer sus clases fijas en el mismo flujo, una por
   una, tantas como trae el plan (barre-4 = 1, barre-8 = 2…; la ilimitada, hasta que diga «Terminar»).
   Se puede dejar para después y hacerlo con «Agregar lugar fijo». Cada fijo reserva ya todas sus fechas. */
async function elegirFijos(memId,rango){
  const p=await hacer("estudio_fijos_plan",{p_membresia_id:memId}); if(!p) return;
  const total=p.ilimitada?null:p.faltan; if(total===0) return;
  const hechos=[];
  for(let i=1; total===null||i<=total; i++){
    const n=p.tiene+i;
    const intro=`<p>${i>1?"Ahora la siguiente.":total===null?"Su plan no tiene límite de clases: agrega las que vendrá cada semana.":
      `Su plan trae ${p.maximo} ${p.maximo===1?"clase fija":"clases fijas"} por semana${p.tiene?` y ya tiene ${p.tiene}`:""}. Elige el día, la hora y el lugar.`}
      Se le reservan ya todas las fechas hasta que termine la membresía.</p>`;
    const r=await agregarFijo(memId,{enFlujo:true, intro, rango,
      titulo:total===null?`Clase fija ${n}`:`Clase fija ${n} de ${p.maximo}`,
      no:i===1?"Elegir lugares después":total===null?"Terminar":"Elegir el resto después"});
    if(!r) break;
    hechos.push(r);
  }
  if(!hechos.length) return;
  listo(hechos.length===1?"Clase fija guardada":`${hechos.length} clases fijas guardadas`);
  const om=[...new Set(hechos.flatMap(r=>r.omitidas||[]))];
  if(om.length) avisarOmitidas({omitidas:om});
}
// La clase del lugar fijo: sin nada elegido de entrada, para que no se guarde una que no es
// suyos: sus clases fijas vigentes (Map horario → fijo); salen marcadas «ya es su clase fija» y no se pueden elegir
function selClaseFija(clases,actual,suyos){
  return `<label class="fld">Día y hora de su clase<select name="h" required><option value="">Elige la clase…</option>${clases.map(h=>{
    const ya=suyos&&suyos.has(h.id)&&h.id!==actual;
    return `<option value="${esc(h.id)}"${h.id===actual?" selected":""}${ya?" disabled":""}>${esc(`${DIAS[h.dia_semana-1]} ${h12(h.inicio)} · ${h.clase} (${h.instructora})${ya?" · ya es su clase fija":""}`)}</option>`; }).join("")}</select></label>`;
}
/* Estado de los lugares en «Agregar lugar fijo» y «Cambiar» (DECISIONES §54): al elegir la clase se pide
   estudio_lugares_fijo (una llamada). Fijo de otra clienta: ocupado y deshabilitado, con su nombre corto.
   Reservas sueltas en fechas que vienen: se puede elegir, con aviso; esas fechas se omiten al guardar.
   En «Cambiar», su lugar actual sale elegido. */
const fechasTxt=a=>a.length<2?`el ${a[0]||""}`:`el ${a.slice(0,-1).join(", el ")} y el ${a[a.length-1]}`;
function lugaresFijoHTML(){
  return `<div data-lugar>${seatsHTML([])}<p class="privacy" data-lhint aria-live="polite">Elige primero la clase.</p>
    <p class="privacy" data-lfijos hidden></p><p class="privacy seatnota" data-lnota aria-live="polite" hidden></p>
    <div class="porasignar" data-lsin hidden><p class="privacy">Esta clase está con <b>lugar por asignar</b>: puedes guardarla sin elegir lugar. Si eliges uno, se le reserva donde esté libre.</p>
      <button class="linkbtn" type="button" data-sinlugar>Sin lugar (por asignar)</button></div></div>
    <p class="privacy" data-cupo hidden>Pilates Reformer: ocupa una máquina, sin número de lugar.</p>`;
}
function vigilarClaseFija(f,clases,ref){
  const sel=f.querySelector('[name="h"]'), box=f.querySelector("[data-seats]"), inp=f.querySelector('[name="lugar"]');
  const hint=f.querySelector("[data-lhint]"), fij=f.querySelector("[data-lfijos]"), nota=f.querySelector("[data-lnota]"), sin=f.querySelector("[data-lsin]");
  sin.querySelector("[data-sinlugar]").addEventListener("click",()=>{ inp.value=""; notaDe(null);
    seats.forEach(b=>b.setAttribute("aria-pressed","false")); listo("Sin lugar: queda «Lugar por asignar»"); });
  const seats=[...box.querySelectorAll(".seat")]; let turno=0;
  seats.forEach(b=>{ b.dataset.al=b.getAttribute("aria-label"); });
  const limpiar=b=>{ b.className="seat"; b.disabled=true; b.removeAttribute("title"); delete b.dataset.fechas;
    b.setAttribute("aria-pressed","false"); b.setAttribute("aria-label",b.dataset.al); };
  const notaDe=b=>{ const fs=b&&b.dataset.fechas?b.dataset.fechas.split(","):[];
    nota.hidden=!fs.length; nota.textContent=fs.length?(f.dataset.porAsignar?`Este lugar está reservado ${fechasTxt(fs)}. Esas fechas quedan con lugar por asignar.`:`Este lugar está reservado ${fechasTxt(fs)}. Esas fechas no se le asignarán a esta clienta.`):""; };
  box.addEventListener("click",e=>{ const b=e.target.closest("[data-n]"); if(b&&!b.disabled) notaDe(b); });
  const upd=async()=>{
    const h=clases.find(x=>x.id===sel.value), lug=!!h&&h.modo==="lugares", t=++turno;
    f.querySelector("[data-lugar]").hidden=!!h&&!lug; f.querySelector("[data-cupo]").hidden=!h||lug;
    seats.forEach(limpiar); inp.value=""; notaDe(null); fij.hidden=true; hint.hidden=false; sin.hidden=true; delete f.dataset.porAsignar;
    if(!h){ hint.textContent="Elige primero la clase."; return; }
    if(!lug) return;
    hint.textContent="Cargando los lugares de esa clase…";
    const r=await hacer("estudio_lugares_fijo",{p_horario_id:h.id,...ref});
    if(t!==turno) return;   // ya eligió otra clase
    if(!r){ hint.textContent="No se pudieron cargar los lugares. Elige la clase otra vez."; return; }
    if(r.por_asignar){ f.dataset.porAsignar="1"; sin.hidden=false; }
    const est=new Map((r.lugares||[]).map(x=>[x.lugar,x]));
    seats.forEach(b=>{ const n=+b.dataset.n, x=est.get(n); b.disabled=false;
      if(r.propio===n){ b.setAttribute("aria-pressed","true"); inp.value=n; b.setAttribute("aria-label",`Lugar ${n}, su lugar actual`); b.title="Su lugar actual"; }
      else if(x&&x.fijo){ const l=`Lugar ${n}, fijo de ${x.fijo}`; b.classList.add("busy"); b.disabled=true; b.title=l; b.setAttribute("aria-label",l); }
      else if(x&&x.fechas){ const l=`Lugar ${n}, reservado ${fechasTxt(x.fechas)}`; b.classList.add("warn"); b.dataset.fechas=x.fechas.join(","); b.title=l; b.setAttribute("aria-label",l); }
    });
    const ocup=(r.lugares||[]).filter(x=>x.fijo), avisos=(r.lugares||[]).filter(x=>x.fechas);
    hint.hidden=!avisos.length; hint.textContent=avisos.length?"Los lugares con punto tienen reservas sueltas algunas fechas: se pueden elegir.":"";
    fij.hidden=!ocup.length; fij.textContent=ocup.length?`Fijos de otras clientas: ${ocup.map(x=>`lugar ${x.lugar}, ${x.fijo}`).join(" · ")}.`:"";
    const b=r.propio&&seats.find(x=>+x.dataset.n===r.propio); if(b) notaDe(b);
  };
  sel.addEventListener("change",upd); upd();
}
// Después de guardar: las fechas que no se le asignaron (el lugar ya estaba reservado) y otros choques
function avisarOmitidas(res){
  const om=(res&&res.omitidas)||[], fj=res&&res.fijos;
  const otros={...(fj||{}),conflictos:((fj&&fj.conflictos)||[]).filter(c=>c.motivo!=="ya_tiene_reserva"&&String(c.fijo_id)!==String(res.fijo_id))};
  if(!om.length){ conflictos(otros); return; }
  setTimeout(()=>pedir({titulo:"Lugar fijo guardado", ok:"Entendido", no:"",
    html:`<p>No se le asignó ${om.length>1?"estas fechas":"esta fecha"} porque el lugar ya estaba reservado: <b>${esc(om.join(", "))}</b>.</p>
      <p>Si hace falta, resérvale otro lugar ${om.length>1?"esos días":"ese día"} desde la clase.</p>`}),50);
}
// Cambiar un lugar fijo de clase (día y hora) o de número: las reservas fijas que vienen se mueven solas, sin avisar
async function editarFijo(id){
  const f0=(CLI.membresias||[]).flatMap(m=>m.fijos||[]).find(x=>x.id===id); if(!f0) return;
  const clases=(CAT.horario||[]).filter(h=>h.modo!=="inscripcion");
  let res=null;
  const ok=await pedir({titulo:"Cambiar lugar fijo", ok:"Guardar el cambio",
    html:`<p>Ahora: <b>${esc(DIAS[f0.dia_semana-1])} ${esc(h12(f0.inicio))} · ${esc(f0.clase)}${f0.lugar?`, lugar ${f0.lugar}`:modoDe(f0.horario_id)==="lugares"?", lugar por asignar":""}</b>.</p>
      ${selClaseFija(clases,f0.horario_id)}
      ${lugaresFijoHTML()}
      <p class="privacy">Sus reservas fijas que vienen se cancelan en la clase de antes y se crean en la nueva, sin cargo y sin avisarle. Las fechas en que el lugar ya está reservado no se le asignan.</p>`,
    alAbrir:f=>{ activarSeats(f); vigilarClaseFija(f,clases,{p_fijo_id:id}); },
    accion:async f=>{
      const h=clases.find(x=>x.id===v(f,"h")); const l=+v(f,"lugar");
      if(!h) return "Elige el día y la hora de su clase fija.";
      if(h.modo==="lugares"&&!l&&!f.dataset.porAsignar) return "Elige el lugar en la sala.";
      const r=await hacer("estudio_editar_fijo",{p_fijo_id:id,p_horario_id:h.id,p_lugar:h.modo==="lugares"&&l?l:null},{dlg:true});
      if(!r) return null; if(r.ok===false) return r.mensaje; res=r; return true; }});
  if(!ok) return;
  listo(`Lugar fijo cambiado${res.reservas_canceladas?`: ${res.reservas_canceladas} reserva(s) movida(s) a la clase nueva`:res.reservas_cambiadas?`: ${res.reservas_cambiadas} reserva(s) con el lugar nuevo`:""}`);
  // En su misma clase, las fechas con ese lugar ya tomado siguen «por asignar» (DECISIONES §56)
  const pa=res.por_asignar||[];
  if(pa.length) setTimeout(()=>pedir({titulo:"Lugar fijo cambiado", ok:"Entendido", no:"",
    html:`<p>${pa.length>1?"Estas fechas siguen":"Esta fecha sigue"} con <b>lugar por asignar</b> porque ese lugar ya estaba reservado: <b>${esc(pa.join(", "))}</b>.</p>
      <p>Su reserva sigue en pie. Si hace falta, dale otro lugar ese día con «Editar» en la clase.</p>`}),50);
  else avisarOmitidas(res);
  abrirFicha(CLI.clienta.id);
}
async function quitarFijo(id){
  const ok=await pedir({titulo:"Quitar lugar fijo", ok:"Quitar", peligro:true, html:`<p>Se cancelan las reservas futuras de ese lugar fijo (sin cargo ni aviso).</p>`,
    accion:async()=>{ const r=await hacer("estudio_quitar_fijo",{p_fijo_id:+id},{dlg:true}); if(!r) return null; return r.ok===false?r.mensaje:true; }});
  if(ok){ listo("Lugar fijo quitado"); abrirFicha(CLI.clienta.id); }
}
async function cancelarMem(id){
  const ok=await pedir({titulo:"Cancelar membresía", ok:"Cancelar membresía", no:"Volver", peligro:true,
    html:`<p>Se cancelan sus reservas fijas futuras. El pago ya registrado no cambia.</p>`,
    accion:async()=>{ const r=await hacer("estudio_cancelar_membresia",{p_id:+id},{dlg:true}); if(!r) return null; return r.ok===false?r.mensaje:true; }});
  if(ok){ listo("Membresía cancelada"); abrirFicha(CLI.clienta.id); }
}
async function borrarDatos(id){
  const ok=await pedir({titulo:"Borrar datos personales", ok:"Borrar para siempre", no:"Volver", peligro:true,
    html:`<p>Se borran el nombre, el WhatsApp, el correo y las notas de <b>${esc(CLI.clienta.nombre)}</b>, se cancelan sus reservas futuras y sus membresías activas. <b>No se puede deshacer.</b></p>
      <label class="fld">Para confirmar, escribe BORRAR<input name="conf" autocomplete="off"></label>`,
    accion:async f=>{ if(v(f,"conf").toUpperCase()!=="BORRAR") return "Escribe BORRAR para confirmar.";
      const r=await hacer("estudio_anonimizar_clienta",{p_clienta_id:+id},{dlg:true}); if(!r) return null; return r.ok===false?r.mensaje:true; }});
  if(ok){ listo("Datos personales borrados"); abrirFicha(+id); }
}

/* =========================================================
   COBROS
   ========================================================= */
const soloDigitos = t=>String(t||"").replace(/\D/g,"").replace(/^1(?=\d{10}$)/,"");
async function cargarCobros(){
  const [r,e,t]=await Promise.all([hacer("estudio_pendientes"),contarEnlaces(),contarTransf()]); if(!r) return;
  const E=(e&&e.cobros)||[], T=(t&&t.transferencias)||[];
  $("#cobTransf").innerHTML=T.map(x=>`<li><div><b>${esc(x.nombre)} · ${esc(dinero(+x.monto))}</b><small>${esc(x.concepto||"")}</small>
      <small>Transfirió el ${esc(fmtCorta(x.fecha))} desde ${esc(x.banco)}${x.avisos>1?` · avisó ${x.avisos} veces`:""} · ${esc(x.telefono)}</small>
      <small>${x.comprobante?`<button class="linkbtn" type="button" data-foto="${esc(x.comprobante)}" data-q="${esc(x.nombre)}">Ver comprobante</button>`:"Sin foto del comprobante"}</small></div>
    <div class="eacc"><button class="bbtn solid sm" type="button" data-transf="confirmada" data-id="${x.id}" data-q="${esc(x.nombre)}" data-m="${esc(x.monto)}">Confirmar</button>
      <button class="bbtn line sm" type="button" data-transf="rechazada" data-id="${x.id}" data-q="${esc(x.nombre)}" data-m="${esc(x.monto)}">Rechazar</button></div></li>`).join("")
    ||`<li class="empty-state">No hay transferencias por confirmar.</li>`;
  $("#cobMem").innerHTML=(r.membresias||[]).map(x=>`<li><div><b>${esc(x.nombre)} · ${esc(dinero(x.monto))}</b><small>${esc(x.plan)} · ${esc(fmtCorta(x.desde))} – ${esc(fmtCorta(x.hasta))}</small><small>${esc(x.telefono)}</small></div>
    <div class="eacc"><button class="bbtn solid sm" type="button" data-pagar-mem="${x.membresia_id}" data-q="${esc(x.nombre)}">Marcar pagada</button><button class="bbtn line sm" type="button" data-cobro-mem2="${x.membresia_id}">Cobrar con tarjeta</button><button class="bbtn line sm" type="button" data-cortesia-mem="${x.membresia_id}" data-q="${esc(x.nombre)}">Cortesía</button></div></li>`).join("")
    ||`<li class="empty-state">No hay membresías por pagar.</li>`;
  $("#cobPagadas").innerHTML=(r.pagadas||[]).map(x=>`<li><div><b>${esc(x.nombre)} · ${esc(dinero(x.monto))}</b><small>${esc(x.concepto)} · ${esc(METODO[x.metodo]||"sin método")} · ${esc(x.fecha?fmtCorta(String(x.fecha).slice(0,10)):"")}</small></div></li>`).join("")
    ||`<li class="empty-state">Nada pagado en los últimos 14 días.</li>`;
  $("#cobEnlaces").innerHTML=E.map(x=>`<li><div><b>${esc(x.nombre)} · ${esc(dinero(+x.monto))}</b><small>${esc(x.concepto)}</small>
      <small>WhatsApp ${esc(x.telefono)} <button class="linkbtn" type="button" data-copiar="${esc(soloDigitos(x.whatsapp))}" data-que="Teléfono">Copiar teléfono</button>
        · <button class="linkbtn" type="button" data-copiar="${esc(String(Math.round(+x.monto)))}" data-que="Monto">Copiar monto</button></small>
      <small>${x.estado==="enviado"?`Enlace enviado el ${esc(fmtCorta(String(x.enviado_en).slice(0,10)))}: falta que pague`:x.origen==="web"?"Lo pidió la clienta desde la web":"Lo pidió el estudio"}</small></div>
    <div class="eacc">${x.estado==="pedido"?`<button class="bbtn solid sm" type="button" data-enlace="enviado" data-id="${x.id}" data-q="${esc(x.nombre)}">Enlace enviado</button>`
      :`<button class="bbtn solid sm" type="button" data-enlace="pagado" data-id="${x.id}" data-q="${esc(x.nombre)}">Pagada (tarjeta)</button>`}
      <button class="bbtn line sm" type="button" data-enlace="anulado" data-id="${x.id}" data-q="${esc(x.nombre)}">Quitar</button></div></li>`).join("")
    ||`<li class="empty-state">No hay cobros con tarjeta pendientes.</li>`;
  const RV=$("#cobRevisar");
  if(RV) RV.innerHTML=(r.revisar||[]).map(x=>`<li><div><b>${esc(x.nombre)}</b><small>${esc(x.clase)} · ${esc(fmtCorta(x.fecha))} · ${esc(x.hora)}</small><small>${esc(x.revisar||"")}</small><small>${esc(x.telefono)}</small></div>
    <div class="eacc"><button class="bbtn solid sm" type="button" data-rev="membresia" data-id="${x.reserva_id}" data-q="${esc(x.nombre)}">Incluir en su membresía</button>
      <button class="bbtn line sm" type="button" data-rev="pendiente" data-id="${x.reserva_id}" data-q="${esc(x.nombre)}">Es clase suelta (por pagar)</button>
      <button class="bbtn line sm" type="button" data-rev="cortesia" data-id="${x.reserva_id}" data-q="${esc(x.nombre)}">Cortesía</button></div></li>`).join("")
    ||`<li class="empty-state">Nada para revisar.</li>`;
  $("#cobClases").innerHTML=(r.clases||[]).map(x=>`<li><div><b>${esc(x.nombre)}</b><small>${esc(x.clase)} · ${esc(fmtCorta(x.fecha))} · ${esc(x.hora)} · ${esc(dinero(x.monto))}</small><small>${esc(x.telefono)}</small></div>
    <div class="eacc"><button class="bbtn solid sm" type="button" data-pagar="${x.reserva_id}" data-q="${esc(x.nombre)}">Marcar pagada</button><button class="bbtn line sm" type="button" data-cobro-reserva="${x.reserva_id}">Cobrar con tarjeta</button><button class="bbtn line sm" type="button" data-cortesia="${x.reserva_id}" data-q="${esc(x.nombre)}">Cortesía</button></div></li>`).join("")
    ||`<li class="empty-state">No hay clases sin pagar.</li>`;
  $("#cobCargos").innerHTML=(r.cargos||[]).map(x=>`<li><div><b>${esc(x.nombre)} · ${esc(dinero(x.cargo))}</b><small>${esc(x.clase)} · ${esc(fmtCorta(x.fecha))} · ${esc(x.hora)}</small><small>${esc(x.telefono)}</small></div>
    <div class="eacc"><button class="bbtn solid sm" type="button" data-cargo="cobrado" data-r="${x.reserva_id}" data-q="${esc(x.nombre)}">Cobrado</button><button class="bbtn line sm" type="button" data-cargo="perdonado" data-r="${x.reserva_id}" data-q="${esc(x.nombre)}">Perdonado</button></div></li>`).join("")
    ||`<li class="empty-state">No hay cargos pendientes.</li>`;
}
// «Para revisar: membresía»: incluirla en la membresía, cobrarla como clase suelta o dejarla de cortesía (sin mensajes)
async function revisarPago(id,estado,nombre){
  const txt={membresia:"Queda incluida en su membresía (si la membresía cubre esa clase).",
    pendiente:"Queda como clase suelta, por pagar. Desde ahí la clienta ve el monto en su reserva (no se le manda ningún mensaje ahora).",
    cortesia:"Queda como cortesía del estudio, sin cobro."}[estado];
  const ok=await pedir({titulo:nombre, ok:"Guardar", html:`<p>${esc(txt)}</p>`,
    accion:async()=>{ const r=await hacer("estudio_pago",{p_reserva_id:id,p_pago_estado:estado,p_metodo:null},{dlg:true}); if(!r) return null; return r.ok===false?r.mensaje:true; }});
  if(ok){ listo("Guardado"); cargarCobros(); }
}
async function pagar(id,nombre,cortesia){
  const ok=await pedir({titulo:cortesia?`Cortesía para ${nombre}`:`Pago de ${nombre}`, ok:cortesia?"Marcar cortesía":"Marcar pagada",
    html:cortesia?`<p>La clase queda como cortesía del estudio (sin cobro).</p>`:pagoRapidoHTML(),
    alAbrir:f=>{ if(!cortesia) activarPagoRapido(f); },
    accion:async f=>{
      const pg=cortesia?{p_metodo:null}:leerPagoRapido(f); if(typeof pg==="string") return pg;
      const r=await hacer("estudio_pago",{p_reserva_id:+id,p_pago_estado:cortesia?"cortesia":"pagado",...pg},{dlg:true}); if(!r) return null;
      if(r.ok===false) return r.mensaje; if(pg.p_metodo) recordarForma(pg.p_metodo); return true; }});
  if(ok){ listo("Pago guardado"); cargarCobros(); }
}
async function enlace(id,estado,nombre){
  if(estado==="enviado"){
    const r=await hacer("estudio_enlace_pago",{p_id:+id,p_estado:"enviado"});
    if(r&&r.ok!==false){ listo("Marcado: enlace enviado"); cargarCobros(); } else if(r) aviso(r.mensaje,"mal");
    return;
  }
  const pagado=estado==="pagado";
  const ok=await pedir({titulo:pagado?`¿${nombre} pagó con tarjeta?`:`¿Quitar el cobro de ${nombre}?`, ok:pagado?"Sí, pagada":"Quitar",
    html:`<p>${pagado?"Mira primero en CardNET que el pago entró. La reserva (o la membresía) queda pagada con tarjeta."
      :"El cobro sale de la lista; la reserva o la membresía siguen sin pagar. Úsalo si se pidió por error o pagó de otra forma."}</p>`,
    accion:async()=>{ const r=await hacer("estudio_enlace_pago",{p_id:+id,p_estado:estado},{dlg:true}); if(!r) return null; return r.ok===false?r.mensaje:true; }});
  if(ok){ listo(pagado?"Pago con tarjeta guardado":"Cobro quitado"); cargarCobros(); }
}
async function cobrarConTarjeta(args,despues){
  const r=await hacer("estudio_cobro_tarjeta",args);
  if(!r) return;
  if(r.ok===false){ aviso(r.mensaje,"mal"); return; }
  listo("Agregado a «Enlaces por enviar» (pestaña Cobros)"); contarEnlaces(); if(despues) despues();
}
function copiar(valor,que){
  const ok=()=>NB.toast(`${que} copiado`), no=()=>NB.toast(`${que}: ${valor}`);
  if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(valor).then(ok,no); else no();
}
// Transferencia avisada por la clienta: confirmar (queda pagada) o rechazar con motivo
async function revisarTransf(id,estado,nombre,monto){
  const conf=estado==="confirmada";
  const ok=await pedir({titulo:conf?`¿Llegó la transferencia de ${nombre}?`:`Rechazar la transferencia de ${nombre}`, ok:conf?"Sí, confirmar":"Rechazar", peligro:!conf,
    html:conf?`<p>Mira primero en el banco que entraron <b>${esc(dinero(+monto))}</b>. Queda pagada por transferencia. A la clienta no le llega ningún mensaje.</p>`
      :`<label class="fld">Motivo (queda anotado; a la clienta no le llega ningún mensaje)<textarea name="motivo" rows="2" maxlength="200" placeholder="Ej.: no vemos el depósito en la cuenta"></textarea></label>`,
    accion:async f=>{
      if(!conf&&v(f,"motivo").length<3) return "Escribe el motivo del rechazo.";
      const r=await hacer("estudio_transferencia",{p_id:+id,p_estado:estado,p_motivo:conf?null:v(f,"motivo"),p_avisar:false},{dlg:true});
      if(!r) return null; return r.ok===false?r.mensaje:true; }});
  if(ok){ listo(conf?"Transferencia confirmada":"Transferencia rechazada"); cargarCobros(); }
}
async function verComprobante(ruta,nombre){
  const {data,error}=await sb.storage.from("comprobantes").createSignedUrl(ruta,120).catch(()=>({error:{}}));
  if(error||!data||!data.signedUrl){ aviso("No encontramos la foto: puede que la clienta no llegara a subirla.","mal"); return; }
  await pedir({titulo:`Comprobante de ${nombre}`, ok:"Cerrar", no:"",
    html:`<p class="comprob"><img src="${esc(data.signedUrl)}" alt="Foto del comprobante de transferencia de ${esc(nombre)}"></p><p class="privacy">El enlace de la foto caduca en 2 minutos.</p>`});
}
async function pagarMembresia(id,nombre,cortesia){
  const ok=await pedir({titulo:cortesia?`Cortesía para ${nombre}`:`Pago de la membresía de ${nombre}`, ok:cortesia?"Marcar cortesía":"Marcar pagada",
    html:cortesia?`<p>La membresía queda como cortesía del estudio (sin cobro).</p>`
      :pagoRapidoHTML(),
    alAbrir:f=>{ if(!cortesia) activarPagoRapido(f); },
    accion:async f=>{
      const pg=cortesia?{}:leerPagoRapido(f); if(typeof pg==="string") return pg;
      const r=await hacer("estudio_pago_membresia",cortesia?{p_id:+id,p_pago_estado:"cortesia"}:{p_id:+id,p_pago_estado:"pagado",...pg},{dlg:true});
      if(!r) return null; if(r.ok===false) return r.mensaje; if(pg.p_metodo) recordarForma(pg.p_metodo); return true; }});
  if(ok){ listo("Pago guardado"); cargarCobros(); }
}
async function cargo(id,estado,nombre){
  const ok=await pedir({titulo:estado==="cobrado"?`¿Cobraste el cargo a ${nombre}?`:`¿Perdonar el cargo a ${nombre}?`, ok:estado==="cobrado"?"Sí, cobrado":"Sí, perdonar",
    html:`<p>${estado==="cobrado"?"El cargo por cancelación tardía queda como cobrado.":"El cargo por cancelación tardía queda perdonado (no se cobra)."}</p>${estado==="cobrado"?pagoRapidoHTML():""}`,
    alAbrir:f=>{ if(estado==="cobrado") activarPagoRapido(f); },
    accion:async f=>{
      const pg=estado==="cobrado"?leerPagoRapido(f):{}; if(typeof pg==="string") return pg;
      const r=await hacer("estudio_cargo",{p_reserva_id:+id,p_cargo_estado:estado,...pg},{dlg:true}); if(!r) return null;
      if(r.ok===false) return r.mensaje; if(pg.p_metodo) recordarForma(pg.p_metodo); return true; }});
  if(ok){ listo("Cargo actualizado"); cargarCobros(); }
}

/* =========================================================
   PAGOS (27/11/2026, DECISIONES §71): un pago por fila, como el Excel que Bri le pasaba a Marifer.
   Dueña y asistente. Filtros que se aplican solos, total, «Corregir» y «Descargar en Excel».
   ========================================================= */
let PAGOS=null, pT=null;
const FORMA_TXT = {...METODO, sin:"Sin forma de pago", certificado:"Certificado"};
function abrirPagos(){
  if(!$("#pDesde").value){ $("#pDesde").value=hoy().slice(0,8)+"01"; $("#pHasta").value=hoy(); }
  cargarPagos();
}
function filtrosPagos(){
  return {p_desde:$("#pDesde").value||null, p_hasta:$("#pHasta").value||null, p_metodo:$("#pForma").value||null,
    p_banco:$("#pBanco").value||null, p_buscar:$("#pBuscar").value.trim()||null, p_falta:$("#pFalta").checked};
}
async function cargarPagos(){
  const f=filtrosPagos();
  if(!f.p_desde||!f.p_hasta||f.p_hasta<f.p_desde){ aviso("Revisa las fechas: «hasta» no puede ser antes de «desde».","mal"); return; }
  const r=await hacer("estudio_pagos",f); if(!r) return;
  PAGOS=r; pintarPagos();
}
function pintarPagos(){
  const r=PAGOS, L=r.pagos||[];
  // el filtro de banco: los bancos que ya tienen pagos más los de la lista
  const sb=$("#pBanco"), elegido=sb.value, bancos=[...new Set([...(r.bancos||[]),...BANCOS_RD])].sort((a,b)=>a.localeCompare(b,"es"));
  sb.innerHTML=opt("","Todos")+bancos.map(b=>opt(b,b,b===elegido)).join("");
  const fecha=p=>p.fecha?fmtCorta(p.fecha):`<span class="pend">Falta la fecha</span>`;
  $("#pagos").innerHTML=`<div class="ebox"><h2>Total: ${esc(dinero(r.total))}</h2>
    <p class="privacy">${r.cantidad} ${r.cantidad===1?"pago":"pagos"} del ${esc(fmtCorta(r.desde))} al ${esc(fmtCorta(r.hasta))}. Cuenta lo marcado como pagado: clases, membresías y cargos por cancelación. Las cortesías no; las clases con certificado de regalo salen en la lista, pero no suman.</p>
    ${r.certificados&&+r.certificados.cantidad?`<p class="privacy" data-certificados>${+r.certificados.cantidad} ${+r.certificados.cantidad===1?"clase":"clases"} con certificado de regalo (valor ${esc(dinero(r.certificados.valor))}), sin cobro.</p>`:""}
    ${(r.por_metodo||[]).length?`<ul class="kpis" aria-label="Por forma de pago">${r.por_metodo.map(x=>`<li><b>${esc(dinero(x.total))}</b><span>${esc(FORMA_TXT[x.metodo]||x.metodo)} · ${x.cantidad}</span></li>`).join("")}</ul>`:""}
    ${r.faltan&&!$("#pFalta").checked?`<p class="note">${r.faltan} ${r.faltan===1?"pago no tiene":"pagos no tienen"} la forma de pago o la fecha. <button class="linkbtn" type="button" data-ver-faltan>Ver solo esos</button></p>`:""}
    ${L.length?`<ul class="pays pagos-lista">${L.map((p,i)=>p.metodo==="certificado"?`<li><div><b>${esc(p.nombre||"")} · Sin cobro</b>
        <small>${esc(p.concepto)}</small>
        <small>${esc(fmtCorta(p.fecha))} · Certificado de regalo</small></div></li>`:`<li><div><b>${esc(p.nombre||"")} · ${esc(dinero(p.monto))}</b>
        <small>${esc(p.concepto)}</small>
        <small>${fecha(p)} · ${p.metodo?esc(METODO[p.metodo]||p.metodo):`<span class="pend">Falta la forma de pago</span>`}${p.banco?` · ${esc(p.banco)}`:""}</small></div>
      <div class="eacc"><button class="bbtn line sm" type="button" data-corregir="${i}">${p.falta?"Completar":"Corregir"}</button></div></li>`).join("")}</ul>`
      :`<p class="privacy">No hay pagos con esos filtros.</p>`}</div>`;
}
// Completar o corregir un pago: la fecha, la forma y el banco (la clienta no recibe nada)
async function corregirPago(i){
  const p=(PAGOS&&PAGOS.pagos||[])[i]; if(!p) return;
  const ok=await pedir({titulo:`Pago de ${p.nombre||""}`, ok:"Guardar",
    html:`<p><b>${esc(dinero(p.monto))}</b> · ${esc(p.concepto)}</p>${pagoRapidoHTML({fecha:p.fecha,metodo:p.metodo,banco:p.banco})}
      <p class="privacy">Solo cambia cómo quedó registrado el pago. A la clienta no le llega ningún mensaje.</p>`,
    alAbrir:activarPagoRapido,
    accion:async f=>{
      const pg=leerPagoRapido(f); if(typeof pg==="string") return pg;
      const [fn,args]=p.tipo==="membresia"?["estudio_pago_membresia",{p_id:p.id,p_pago_estado:"pagado",...pg}]
        :p.tipo==="cargo"?["estudio_cargo",{p_reserva_id:p.id,p_cargo_estado:"cobrado",...pg}]
        :["estudio_pago",{p_reserva_id:p.id,p_pago_estado:"pagado",...pg}];
      const r=await hacer(fn,args,{dlg:true}); if(!r) return null; if(r.ok===false) return r.mensaje;
      recordarForma(pg.p_metodo); return true; }});
  if(ok){ listo("Pago guardado"); cargarPagos(); }
}
function exportarPagos(){
  const L=(PAGOS&&PAGOS.pagos)||[];
  descargarCsv("pagos",L.map(p=>({fecha:p.fecha||"",nombre:p.nombre,concepto:p.concepto,monto:p.metodo==="certificado"?0:p.monto,
    forma:p.metodo?FORMA_TXT[p.metodo]||p.metodo:"Sin registrar",banco:p.banco||""})),`bale-pagos-${$("#pDesde").value}-a-${$("#pHasta").value}.csv`);
}

/* =========================================================
   AVISOS
   ========================================================= */
async function cargarAvisos(){
  const r=await hacer("estudio_estado"); if(!r) return;
  const vivos=(r.trabajadores||[]).filter(t=>t.activo), est=Object.assign({},...vivos.map(t=>t.estado||{}));
  /* Cada canal se mira en quien lo manda: el correo sale de Supabase y el WhatsApp del servidor de Oracle */
  const deCorreo=vivos.filter(t=>t.estado&&"correo" in t.estado);
  const correo=!deCorreo.length?["mal","el notificador no responde"]:deCorreo.some(t=>t.estado.correo==="error")?["mal","con errores"]:["bien","funcionando"];
  const pz=r.whatsapp_pausa&&r.whatsapp_pausa.activa?r.whatsapp_pausa:null;
  const wa=pz&&r.whatsapp_automatico?["mal","en pausa"]:est.whatsapp==="desconectado"?["mal","desconectado"]:!r.whatsapp_automatico||est.whatsapp==="desactivado"?["", "apagado"]:est.whatsapp!=="conectado"?["mal","desconectado"]:["bien",est.modo_prueba?"funcionando (modo prueba)":"funcionando"];
  const MOTIVO_WA={sin_vincular:"Falta vincular el teléfono.",cerrada:"WhatsApp cerró la sesión. Hay que volver a vincular el teléfono.",
    bloqueada:"WhatsApp restringió el número. Revisa el teléfono y no lo vuelvas a vincular todavía.",
    reemplazada:"Otro equipo abrió esta sesión. Hay que volver a vincular el teléfono."};
  const notaWa=wa[1]!=="desconectado"?"":`${est.whatsapp==="desconectado"?(MOTIVO_WA[est.whatsapp_motivo]||"Se está reconectando solo."):"El servidor de WhatsApp no responde."}${correo[0]==="bien"?" Los correos siguen saliendo.":""}`;
  const n=r.avisos_7_dias||{}, cnt=(c,e)=>+n[`${c}.${e}`]||0;
  const ult=(r.trabajadores||[]).map(t=>t.latido).sort().pop();
  $("#avEstado").innerHTML=`<h2>Estado de los avisos</h2>
    <ul class="estado"><li class="${correo[0]}"><b>Correo:</b> ${correo[1]}</li><li class="${wa[0]}"><b>WhatsApp:</b> ${wa[1]}</li></ul>
    ${notaWa?`<p class="privacy">${esc(notaWa)}</p>`:""}
    ${pz?pausaHtml(pz):""}
    ${r.whatsapp_envio?`<p class="privacy">WhatsApp: hasta ${esc(r.whatsapp_envio.por_minuto)} por minuto, ${esc(r.whatsapp_envio.por_hora)} por hora y ${esc(r.whatsapp_envio.por_dia)} por día, de ${esc(r.whatsapp_envio.pausa_min_s)} a ${esc(r.whatsapp_envio.pausa_max_s)} segundos entre uno y otro.${r.recordatorios?` Recordatorio de la clase: ${esc(textoLotes(r.recordatorios))}.`:""}</p>`:""}
    <p class="privacy">${ult?`Último latido del notificador: ${esc(new Date(ult).toLocaleString("es-DO",{timeZone:TZ,dateStyle:"medium",timeStyle:"short"}))}.`:"El notificador todavía no se ha conectado."}</p>
    ${esDuena()?`<div class="switches"><label class="check"><input type="checkbox" data-sw="correo_automatico" ${r.correo_automatico?"checked":""}> Enviar correos automáticos</label>
      <label class="check"><input type="checkbox" data-sw="whatsapp_automatico" ${r.whatsapp_automatico?"checked":""}> Enviar WhatsApp automáticos</label></div>`
      :`<p class="privacy">Correos automáticos: ${r.correo_automatico?"encendidos":"apagados"}. WhatsApp automáticos: ${r.whatsapp_automatico?"encendidos":"apagados"}.</p>`}
    <h3>Últimos 7 días</h3>
    <div class="tablewrap"><table class="vtable"><caption class="sr-only">Avisos de los últimos 7 días</caption><thead><tr><th scope="col">Canal</th><th scope="col">Enviados</th><th scope="col">En cola</th><th scope="col">Con error</th><th scope="col">Sin enviar</th></tr></thead><tbody>
      ${["correo","whatsapp"].map(c=>`<tr><th scope="row">${c==="correo"?"Correo":"WhatsApp"}</th><td>${cnt(c,"enviada")}</td><td>${cnt(c,"pendiente")+cnt(c,"enviando")}</td><td>${cnt(c,"error")}</td><td>${cnt(c,"vencida")+cnt(c,"omitida")+cnt(c,"anulada")}</td></tr>`).join("")}
    </tbody></table></div>
    ${esDuena()&&r.uso?usoPlan(r.uso):""}
    ${esAdministrador()?`<div class="eacc"><button class="bbtn line sm" type="button" data-rec-prueba>Enviarme una prueba del recordatorio</button></div>`:""}
    <h3>Errores recientes</h3>
    ${(r.errores||[]).length?`<ul class="lista">${r.errores.map(e=>`<li><b>${e.canal==="correo"?"Correo":"WhatsApp"}</b> · ${esc(e.plantilla)} · ${esc(new Date(e.creada).toLocaleString("es-DO",{timeZone:TZ,dateStyle:"short",timeStyle:"short"}))}<small>${esc(e.error||"")}</small></li>`).join("")}</ul>`:`<p class="privacy">Sin errores.</p>`}`;
  COLA=r.cola||null; pintarCola();
  if(esDuena()) cargarMiembros(); else $("#avMiembros").hidden=true;
}
/* WhatsApp en pausa (DECISIONES §57): la pone el notificador ante una restricción de WhatsApp (463), el tope de chats
   nuevos o fallos seguidos. Una desconexión normal no la pone. Solo el administrador la levanta; si fue por restricción,
   no antes de la hora que dio WhatsApp. Mientras tanto, el correo sigue saliendo. */
const MOTIVO_PAUSA={restriccion:"WhatsApp restringió el número para escribir a chats nuevos (código 463).",
  tope_chats:"WhatsApp avisó que se llegó al límite de chats nuevos.", fallos:"Varios WhatsApp seguidos fallaron con la conexión abierta."};
const fechaHora = t=>new Date(t).toLocaleString("es-DO",{timeZone:TZ,dateStyle:"medium",timeStyle:"short"});
function pausaHtml(p){
  const espera=p.motivo==="restriccion"&&p.hasta&&new Date(p.hasta)>new Date();
  return `<div class="wa-pausa" role="status"><p><b>WhatsApp en pausa.</b> ${esc(MOTIVO_PAUSA[p.motivo]||"")}${p.desde?` Desde: ${esc(fechaHora(p.desde))}.`:""}</p>
    <p>Mientras tanto, los recordatorios salen solo por correo.${p.hasta?` ${espera?"Se podrá reanudar a partir del":"WhatsApp indicó hasta el"} ${esc(fechaHora(p.hasta))}.`:""}</p>
    ${esAdministrador()?`<button class="bbtn solid sm" type="button" data-reanudar ${espera?"disabled":""}>${espera?"Reanudar (todavía no)":"Reanudar WhatsApp"}</button>`
      :`<p class="privacy">Solo el administrador puede reanudarlo.</p>`}</div>`;
}
async function reanudarWhatsapp(){
  const ok=await pedir({titulo:"Reanudar el WhatsApp", ok:"Reanudar",
    html:`<p>Los recordatorios pendientes vuelven a salir por WhatsApp, espaciados y dentro de los topes. Antes, revisa el teléfono del estudio.</p>`,
    accion:async()=>{ const r=await hacer("estudio_reanudar_whatsapp",{},{dlg:true}); if(!r) return null; return r.ok===false?r.mensaje:true; }});
  if(ok){ listo("WhatsApp reanudado"); cargarAvisos(); }
}
const textoLotes = c=>`lote de la noche a las ${h12(c.lote_noche||"20:00")}${c.lote_manana_activo?` y de la mañana a las ${h12(c.lote_manana||"08:00")} (clases desde ${c.minimo_horas||8} horas después)`:", lote de la mañana apagado"}`;
// Registro de avisos: lo de ayer, hoy y los próximos 2 días, con nombre corto (sin teléfonos ni correos)
let COLA=null;
const EST_COLA={pendiente:"Pendiente",enviado:"Enviado",fallido:"Fallido",cancelado:"Cancelado"};
function pintarCola(){
  const box=$("#avCola"); if(!COLA){ box.hidden=true; return; }
  box.hidden=false;
  const f=(box.querySelector("[data-cola-filtro]")||{}).value||"";
  const filas=COLA.filter(x=>!f||(f==="whatsapp"?x.canal==="whatsapp":f==="problemas"?["fallido","cancelado"].includes(x.estado):x.estado===f));
  box.innerHTML=`<h2>Registro de avisos</h2>
    <p class="privacy">De ayer a pasado mañana. «Cancelado» lleva el motivo (por ejemplo, sin permiso de WhatsApp en la ficha). Solo nombre corto: sin teléfonos ni correos.</p>
    <label class="fld cola-filtro">Mostrar<select data-cola-filtro>${opt("","Todos",!f)}${opt("pendiente","Pendientes",f==="pendiente")}${opt("enviado","Enviados",f==="enviado")}${opt("problemas","Fallidos o cancelados",f==="problemas")}${opt("whatsapp","Solo WhatsApp",f==="whatsapp")}</select></label>
    ${filas.length?`<div class="tablewrap"><table class="vtable cola"><caption class="sr-only">Registro de avisos</caption><thead><tr><th scope="col">Cuándo</th><th scope="col">Clienta</th><th scope="col">Aviso</th><th scope="col">Canal</th><th scope="col">Estado</th></tr></thead><tbody>
      ${filas.map(x=>`<tr><td>${esc(fechaHora(x.enviada||x.programada))}</td><td>${esc(x.nombre||"—")}</td><td>${esc(PLANT_NOMBRE[x.plantilla]||x.plantilla)}${x.clase?`<small>${esc(x.clase)}</small>`:""}</td><td>${x.canal==="correo"?"Correo":"WhatsApp"}</td><td class="e-${esc(x.estado)}">${esc(EST_COLA[x.estado]||x.estado)}${x.motivo?`<small>${esc(x.motivo)}</small>`:""}</td></tr>`).join("")}
    </tbody></table></div>`:`<p class="privacy">Nada en estos días.</p>`}`;
}
/* Correo a las miembros (solo la dueña, DECISIONES §57): asunto y mensaje, cuántas lo recibirán, vista previa,
   prueba a ella misma y confirmación final. Un correo individual a cada miembro activa, uno cada 10 s. Nunca WhatsApp. */
let MIEM=null;
const negritaHtml = t=>esc(t).replace(/\*([^*\n]+)\*/g,"<b>$1</b>");
async function cargarMiembros(){
  const box=$("#avMiembros");
  const [c,h]=await Promise.all([hacer("estudio_correo_miembros",{p_accion:"contar"}),hacer("estudio_correo_miembros",{p_accion:"historial"})]);
  if(!c||!h){ box.hidden=true; return; }
  MIEM=c; box.hidden=false;
  const prev={asunto:(box.querySelector('[name="asunto"]')||{}).value||"", mensaje:(box.querySelector('[name="mensaje"]')||{}).value||""};
  box.innerHTML=`<h2>Correo a las miembros</h2>
    <p class="privacy">Le llega a cada miembro activa con correo (<b>${esc(c.total)}</b> hoy${c.sin_correo?`; ${esc(c.sin_correo)} sin correo o con «correo no entrega» no lo reciben`:""}). Solo correo, nunca WhatsApp. Sale uno cada 10 segundos. <code>{nombre}</code> pone su primer nombre y <code>*así*</code> sale en negrita.</p>
    <form class="form" data-miembros novalidate>
      <label class="fld">Asunto<input name="asunto" maxlength="150" value="${esc(prev.asunto)}"></label>
      <label class="fld">Mensaje<textarea name="mensaje" rows="7" maxlength="4000">${esc(prev.mensaje)}</textarea></label>
      <p class="steph">Vista previa</p><div class="previa-rec" data-previa-miembros aria-live="polite"></div>
      <div class="eacc"><button class="bbtn line sm" type="button" data-miembros-prueba>Enviarme una prueba</button>
        <button class="bbtn solid sm" type="submit">Enviar a ${esc(c.total)} ${c.total===1?"miembro":"miembros"}</button></div>
    </form>
    <h3>Envíos anteriores</h3>
    ${(h.envios||[]).length?`<ul class="lista">${h.envios.map(e=>`<li><span><b>${esc(e.asunto)}</b><small>${esc(fechaHora(e.creado))} · ${esc(e.total)} ${e.total===1?"miembro":"miembros"}</small></span>
      <span>${esc(e.enviados)} enviados${e.pendientes?` · ${esc(e.pendientes)} en cola`:""}${e.fallidos?` · <b>${esc(e.fallidos)} sin enviar</b>`:""}</span></li>`).join("")}</ul>`:`<p class="privacy">Todavía no se ha enviado ninguno.</p>`}`;
  previaMiembros();
}
function previaMiembros(){
  const f=$("[data-miembros]"); if(!f) return;
  const a=v(f,"asunto"), m=f.querySelector('[name="mensaje"]').value.replace(/\{nombre\}/g,"Laura");
  f.querySelector("[data-previa-miembros]").innerHTML=a||m?`<b>Asunto: ${esc(a)}</b>\n\n${negritaHtml(m)}`:"Escribe el asunto y el mensaje.";
}
const datosMiembros = f=>({a:v(f,"asunto"), m:f.querySelector('[name="mensaje"]').value.trim()});
async function pruebaMiembros(){
  const f=$("[data-miembros]"), d=datosMiembros(f);
  if(d.a.length<3||d.m.length<10){ aviso("Escribe el asunto y el mensaje.","mal"); return; }
  const r=await hacer("estudio_correo_miembros",{p_accion:"prueba",p_asunto:d.a,p_mensaje:d.m}); if(r) listo("Prueba enviada a tu correo");
}
async function enviarMiembros(f){
  const d=datosMiembros(f);
  if(d.a.length<3||d.m.length<10){ aviso("Escribe el asunto (3 letras o más) y el mensaje (10 o más).","mal"); return; }
  const n=MIEM?MIEM.total:0, min=Math.max(1,Math.ceil(n*10/60));
  const ok=await pedir({titulo:`Enviar a ${n} ${n===1?"miembro":"miembros"}`, ok:`Sí, enviar a ${n}`, peligro:true,
    html:`<p>Se manda un correo a cada miembro activa con correo, uno cada 10 segundos (unos ${min} min). No se puede deshacer.</p>
      <p><b>${esc(d.a)}</b></p><p class="privacy">¿Ya te enviaste una prueba para revisarlo?</p>`,
    accion:async()=>{ const r=await hacer("estudio_correo_miembros",{p_accion:"enviar",p_asunto:d.a,p_mensaje:d.m,p_total:n},{dlg:true});
      if(!r) return null; if(r.ok===false){ if(r.total!=null&&MIEM) MIEM.total=r.total; return r.mensaje; } return true; }});
  if(!ok) return;
  listo(`En cola: ${n} correos`); f.reset(); cargarMiembros();
}
// Plan gratis de Supabase: base de datos (500 MB), fotos de comprobantes (1 GB) y correos de Gmail (unos 500 al día)
function usoPlan(u){
  const f=(x,l,txt)=>{ const p=l?Math.round(100*(+x||0)/l):0; return `<li class="${p>=80?"mal":p>=60?"":"bien"}"><b>${txt}:</b> ${esc(String(x))} de ${esc(String(l))} (${p} %)${p>=80?" · avísale a César":""}</li>`; };
  return `<h3>Uso del plan gratis</h3><ul class="estado">${f(u.base_mb,u.base_limite_mb,"Base de datos (MB)")}${f(u.fotos_mb,u.fotos_limite_mb,"Fotos de comprobantes (MB)")}${f(u.correos_hoy,u.correos_limite_dia,"Correos enviados hoy")}</ul>`;
}
async function interruptor(el){
  const on=el.checked, nom=el.dataset.sw==="correo_automatico"?"los correos":"los WhatsApp";
  el.checked=!on;
  const ok=await pedir({titulo:on?`Encender ${nom} automáticos`:`Apagar ${nom} automáticos`, ok:on?"Encender":"Apagar",
    html:`<p>${on?`Se empiezan a enviar ${nom} de la bandeja.`:`Mientras esté apagado, ${nom} que toquen no se envían (quedan como «sin enviar»).`}</p>`,
    accion:async()=>{ const r=await hacer("estudio_guardar_ajuste",{p_clave:el.dataset.sw,p_valor:on},{dlg:true}); if(!r) return null; return r.ok===false?r.mensaje:true; }});
  if(ok){ listo("Guardado"); cargarAvisos(); }
}

/* =========================================================
   AJUSTES (dueña)
   ========================================================= */
let AJ={}, PLANT=[];
const aj = (k,d)=>AJ[k]?AJ[k].valor:d;
const VARIABLES = ["nombre","cuando","clase","fecha_larga","fecha_corta","hora","hora_fin","instructora","lugar_texto","pago_texto","cancelacion_texto","cargo_texto","enlace_reserva","enlace_horario","direccion","whatsapp_estudio","motivo"];
const VAR_ESTUDIO = ["nombre_completo","telefono","correo","primera_vez","revisar"];
const EJEMPLO = {nombre:"Laura", clase:"Hot Barre", fecha_larga:"lunes 2 de noviembre", fecha_corta:"lun 2 nov", hora:"5:30 pm", hora_fin:"6:30 pm", instructora:"Marifer",
  lugar_texto:"Lugar 7, fila 1", pago_texto:"RD$900. Pago por transferencia: te enviamos los datos por WhatsApp.", cancelacion_texto:"Si cancelas el mismo día de la clase, se aplica un cargo de RD$300 por cancelación tardía.",
  cuando:"hoy", cargo_texto:"", enlace_reserva:"https://…/mi-reserva.html#t=…", enlace_horario:"https://…/#horario", direccion:"C. José Horacio Rodríguez #30, La Vega", whatsapp_estudio:"+1 849-638-6337", motivo:"",
  nombre_completo:"Laura Pérez", telefono:"809-555-0101", correo:"laura@example.com", primera_vez:"Sí", revisar:""};
const PLANT_NOMBRE = {reserva_confirmada:"Reserva confirmada", recordatorio_dia_antes:"Recordatorio del día antes", recordatorio_horas_antes:"Recordatorio horas antes",
  reserva_cancelada:"Reserva cancelada", clase_cancelada:"Clase cancelada", lugar_liberado:"Se liberó un lugar", estudio_nueva_reserva:"Al estudio: nueva reserva", estudio_cancelacion:"Al estudio: cancelación",
  membresia_por_vencer:"Membresía por vencer", transferencia_confirmada:"Transferencia confirmada", transferencia_rechazada:"Transferencia rechazada",
  membresia_confirmada:"Membresía nueva", membresia_renovada:"Membresía renovada",
  resena_pedido:"Reseña: «¿Cómo te fue?»", resena_gracias:"Reseña: gracias", cambio_de_hora:"Cambio de hora de la clase",
  recordatorio_horas_antes:"Recordatorio de la clase", prueba_admin:"Prueba del administrador", aviso_duena:"Correo a las miembros",
  confirmacion_estudio:"Confirmación (reserva del área)",
  estudio_whatsapp_pausa:"Al administrador: WhatsApp en pausa", estudio_whatsapp_desconectado:"Al estudio: WhatsApp desconectado"};
// Se editan en su propia sección (o no se editan): no salen en «Textos de los avisos»
const PLANT_APARTE = /^(recordatorio_horas_antes|recordatorio_dia_antes|prueba_admin|aviso_duena)\./;
/* Texto del recordatorio (DECISIONES §57): variables de una llave. Debe ser igual a bale.recordatorio_textos() y
   bale.render_recordatorio() de la base: la línea con una variable vacía (p. ej. sin lugar) se quita entera. */
const REC_TEXTO = {
  texto:"¡Hola, {nombre}! 💗\n¡{Dia} tenemos una cita en balé! Tu clase de {clase} te espera a las {hora}. 🎀\nTu lugar: {lugar}.\n*Te pedimos llegar unos 10 minutos antes para prepararte y empezar a tiempo con el grupo. Si llegas tarde, el acceso a la clase será limitado.*\n¡No olvides tus medias antideslizantes! 🧦✨\n{cancelar}",
  linea_noche:"Si no puedes venir, respóndenos hoy por aquí para liberar tu lugar sin cargo.",
  linea_manana:"Si no puedes venir, respóndenos por aquí para liberar tu lugar. Como la clase es hoy, cancelar tiene un cargo de {cargo}.",
  asunto:"Recordatorio: tu clase de {clase} es {dia} a las {hora}",
  correo_noche:"Con el botón puedes ver o cancelar tu reserva. Cancelar es gratis hasta las 11:59 pm de hoy.",
  correo_manana:"Con el botón puedes ver o cancelar tu reserva. Como la clase es hoy, cancelar tiene un cargo de {cargo}."};
function renderRec(t,d){
  return String(t||"").replace(/\r/g,"").split("\n")
    .filter(l=>![...l.matchAll(/\{([A-Za-z_]+)\}/g)].some(m=>Object.prototype.hasOwnProperty.call(d,m[1])&&(d[m[1]]==null||d[m[1]]==="")))
    .map(l=>l.replace(/\{([A-Za-z_]+)\}/g,(m,k)=>Object.prototype.hasOwnProperty.call(d,k)?String(d[k]??""):m)).join("\n").trim();
}
function armarRec(T,{manana,canal,lugar}){
  const cargo=dinero((aj("cancelacion",{})||{}).cargo??300), Dia=manana?"Hoy":"Mañana";
  const d={nombre:"Laura",clase:"Hot Barre",hora:"5:30 pm",lugar:lugar?"7 (barra del espejo)":"",Dia,dia:Dia.toLowerCase(),cargo};
  // §60: en el correo no va la línea de cancelar (invita a responder y el Gmail no se lee de noche): la nota lleva al botón
  d.cancelar=canal==="correo"?"":renderRec(manana?T.linea_manana:T.linea_noche,d);
  const txt=renderRec(T.texto,d);
  return canal==="correo"?{asunto:renderRec(T.asunto,d),cuerpo:`${txt}\n\n${renderRec(manana?T.correo_manana:T.correo_noche,d)}`}:{cuerpo:txt};
}
const VAR_MEM = ["plan","membresia","clases_texto","desde_larga","hasta_larga","fijos_texto","pago_linea","enlace_membresia","monto","pago_texto","enlace_pago","concepto","motivo"];
Object.assign(EJEMPLO,{plan:"Barre · 8 clases al mes", desde_larga:"lunes 2 de noviembre", hasta_larga:"martes 1 de diciembre", monto:"RD$6,800",
  enlace_pago:"https://…/mi-reserva.html#m=…", concepto:"tu membresía", membresia:"Barre", clases_texto:"8 clases al mes",
  fijos_texto:"Tu horario fijo:\n- Lunes 5:30 pm, Hot Barre con Marifer (Lugar 7, fila 1)", pago_linea:"Te esperamos para completar el pago en el estudio. Si te queda más cómodo, también puedes transferir o pagar con tarjeta desde el enlace de tu membresía.",
  enlace_membresia:"https://…/mi-reserva.html#m=…",
  enlace_resena:"https://…/resena.html#r=…", google_texto:"Si te provoca, también puedes contar tu experiencia en Google. Nos ayuda a que más personas conozcan balé:\nhttps://g.page/…"});
const VAR_RES = ["enlace_resena","google_texto"];
const VAR_HORA = ["sigue_texto","hora_anterior"];
Object.assign(EJEMPLO,{sigue_texto:"Tu lugar sigue igual.", hora_anterior:"5:45 pm"});
const render = (t,d)=>String(t||"").replace(/\{\{([a-z_]+)\}\}/g,(m,k)=>d[k]||"").replace(/[ \t]+\n/g,"\n").replace(/\n{3,}/g,"\n\n").trim();

async function cargarAjustes(){
  const [a,p,per]=await Promise.all([hacer("estudio_ajustes"),hacer("estudio_plantillas"),hacer("estudio_personal")]);
  if(!a||!p||!per) return;
  CAT=await hacer("estudio_catalogos")||CAT;
  AJ=a.ajustes||{}; PLANT=p.plantillas||[];
  const pago=aj("pago",{}), tr=pago.transferencia||{}, rec=Object.assign({lote_noche:"20:00",lote_manana_activo:false,lote_manana:"08:00",minimo_horas:8},aj("recordatorios",{})), sil=aj("horas_silencio",{});
  const n2fa=await nivel2FA();
  const sinPC=x=>/por confirmar/i.test(x||"")?"":x||"";
  const sec=(id,titulo,cuerpo,nota="")=>`<form class="ebox form" data-aj="${id}" novalidate><h2>${titulo}</h2>${nota?`<p class="privacy">${nota}</p>`:""}${cuerpo}<div class="eacc"><button class="bbtn solid sm" type="submit">Guardar</button></div></form>`;
  $("#ajustes").innerHTML=
    sec("pago","Pago",`<label class="fld">Texto del pago (sale en la confirmación y los avisos)<input name="texto" value="${esc(pago.texto||"")}" maxlength="200"></label>
      <div class="two"><label class="fld">Banco<input name="banco" value="${esc(sinPC(tr.banco))}"></label><label class="fld">Tipo de cuenta<input name="tipo" value="${esc(sinPC(tr.tipo_cuenta))}"></label></div>
      <div class="two"><label class="fld">Número de cuenta<input name="cuenta" value="${esc(sinPC(tr.cuenta))}"></label><label class="fld">Titular<input name="titular" value="${esc(sinPC(tr.titular))}"></label></div>`,
      "Mientras falte algún dato de la transferencia, la confirmación dice «te enviamos los datos por WhatsApp». La tarjeta (CardNET) va por cobro: la clienta pulsa «Pagar con tarjeta» y el cobro aparece en Cobros → Enlaces por enviar.")+
    sec("reservas","Reservas por la web",`<div class="two"><label class="fld">Cierran (minutos antes de la clase)<input name="cierre" type="number" min="0" max="1440" value="${esc(aj("cierre_reserva_min",30))}"></label>
      <label class="fld">Reservas sueltas pendientes por persona<input name="max" type="number" min="1" max="20" value="${esc(aj("max_reservas_futuras",3))}"></label></div>
      <label class="fld">Se puede reservar hasta (días adelante)<input name="dias" type="number" min="1" max="60" value="${esc(aj("dias_abiertos",28))}"></label>`)+
    sec("mensajes","Mensajes a varias clientas",`<label class="fld">Días mínimos entre dos mensajes a la misma clienta<input name="dias" type="number" min="1" max="60" value="${esc(aj("campanas_cada_dias",7))}"></label>`,
      "Una clienta no recibe más de un mensaje de la sección Mensajes en ese tiempo. El ritmo, el horario y los cupos de WhatsApp son fijos (DECISIONES §67).")+
    sec("recordatorios","Recordatorio de la clase",`<label class="fld">Lote de la noche anterior (todas las clases del día siguiente)<input name="noche" type="time" value="${esc(rec.lote_noche||"20:00")}"></label>
      <label class="check"><input type="checkbox" name="manana" ${rec.lote_manana_activo?"checked":""}> Lote de la mañana (el mismo día de la clase)</label>
      <div class="two" data-manana-campos ${rec.lote_manana_activo?"":"hidden"}><label class="fld">Hora del lote de la mañana<input name="hm" type="time" value="${esc(rec.lote_manana||"08:00")}"></label>
        <label class="fld">Solo clases que empiezan al menos (horas después)<input name="min" type="number" min="1" max="14" value="${esc(rec.minimo_horas??8)}"></label></div>
      <p class="aviso-cargo" data-aviso-manana ${rec.lote_manana_activo?"":"hidden"}>Ojo: el lote de la mañana sale el mismo día de la clase, cuando cancelar ya tiene cargo de ${esc(dinero((aj("cancelacion",{})||{}).cargo??300))}. Esos recordatorios dicen el cargo; las demás clases lo reciben la noche anterior.</p>
      <div class="two"><label class="fld">Sin WhatsApp desde<input name="sd" type="time" value="${esc(sil.desde||"21:00")}"></label><label class="fld">hasta<input name="sh" type="time" value="${esc(sil.hasta||"07:00")}"></label></div>
      <p class="aviso-cargo" data-aviso-silencio hidden></p>`,
      "Un solo recordatorio por reserva, a todas las reservas activas (web, área y lugares fijos), por correo y, si la ficha tiene el permiso, por WhatsApp. Una reserva hecha después de su lote no lo recibe. Si el WhatsApp está caído, se reintenta hasta 2 horas antes de la clase; el correo sale igual. Al guardar, los pendientes se reprograman.")+
    `<form class="ebox form" data-aj="rectexto" novalidate><h2>Texto del recordatorio</h2>
      <p class="privacy">Variables: <code>{nombre}</code> <code>{clase}</code> <code>{hora}</code> <code>{Dia}</code> (Hoy o Mañana) <code>{dia}</code> (en minúscula) <code>{lugar}</code> <code>{cargo}</code> <code>{cancelar}</code> (la línea de cancelar de abajo; solo en WhatsApp, en el correo se quita y queda la nota con el botón). Una línea con <code>{lugar}</code> se quita sola si no tiene lugar. <code>*así*</code> sale en negrita. WhatsApp no lleva enlaces; el correo lleva el botón «Ver o cancelar mi reserva».</p>
      <label class="fld">Mensaje (WhatsApp y correo)<textarea name="texto" rows="9" maxlength="1500">${esc(recT().texto)}</textarea></label>
      <label class="fld">Línea de cancelar en WhatsApp, noche anterior (sin cargo)<input name="linea_noche" maxlength="300" value="${esc(recT().linea_noche)}"></label>
      <label class="fld">Línea de cancelar en WhatsApp, mismo día (con cargo)<input name="linea_manana" maxlength="300" value="${esc(recT().linea_manana)}"></label>
      <label class="fld">Asunto del correo<input name="asunto" maxlength="300" value="${esc(recT().asunto)}"></label>
      <label class="fld">Nota del correo, noche anterior (junto al botón para cancelar)<input name="correo_noche" maxlength="300" value="${esc(recT().correo_noche)}"></label>
      <label class="fld">Nota del correo, mismo día (junto al botón para cancelar)<input name="correo_manana" maxlength="300" value="${esc(recT().correo_manana)}"></label>
      <fieldset class="checks previa-opc"><legend>Vista previa</legend>
        <div class="previa-grupo" role="radiogroup" aria-label="Cuándo sale">
          <label class="radio"><input type="radio" name="pv_cuando" value="noche" checked> Noche anterior</label>
          <label class="radio"><input type="radio" name="pv_cuando" value="manana"> Mismo día</label></div>
        <div class="previa-grupo" role="radiogroup" aria-label="Canal">
          <label class="radio"><input type="radio" name="pv_canal" value="whatsapp" checked> WhatsApp</label>
          <label class="radio"><input type="radio" name="pv_canal" value="correo"> Correo</label></div>
        <label class="check"><input type="checkbox" name="pv_lugar" checked> Con lugar asignado</label></fieldset>
      <div class="previa-rec" data-previa-rec aria-live="polite"></div>
      <div class="eacc"><button class="bbtn line sm" type="button" data-rec-restaurar>Volver al texto de siempre</button>
        ${esAdministrador()?`<button class="bbtn line sm" type="button" data-rec-prueba>Enviarme una prueba</button>`:""}
        <button class="bbtn solid sm" type="submit">Guardar texto</button></div></form>`+
    sec("membresias","Membresías",`<label class="fld">«Renueva pronto» en el control: cuando falten (días)<input name="pronto" type="number" min="1" max="60" value="${esc(aj("renueva_pronto_dias",7))}"></label>`,
      "Desde el área no se avisa a la clienta: quien renueva pronto se ve aquí y en el control de membresías.")+
    sec("seguridad","Seguridad",`<label class="check"><input type="checkbox" name="exigir" ${aj("exigir_2fa",false)?"checked":""}> Exigir la verificación en dos pasos a la dueña y a la asistente</label>`,
      `Primero actívala tú (botón «Seguridad», arriba) y entra con el código. Cuando la enciendas aquí, la asistente tendrá que activarla la próxima vez que entre. ${n2fa.currentLevel==="aal2"?"Ahora mismo entraste con el código.":"Ahora mismo entraste sin el código: todavía no puedes exigirla."}`)+
    sec("otros","Instructoras y dirección pública",`<label class="check"><input type="checkbox" name="tel" ${aj("instructoras_ven_telefono",false)?"checked":""}> Las instructoras ven el WhatsApp de sus alumnas</label>
      <label class="fld">Dirección pública de la página (base de los enlaces de los avisos)<input name="url" type="url" value="${esc(aj("url_publica",""))}"></label>
`)+
    // 13/11/2026 (DECISIONES §43): funciones nuevas, apagadas hasta que se enciendan aquí
    ("resenas_activas" in AJ?sec("nuevas","Reseñas y Ballet niñas",`<h3>Reseña después de la clase</h3>
      <label class="check"><input type="checkbox" name="res" ${aj("resenas_activas",false)?"checked":""}> Pedir por correo, al día siguiente, la opinión de quien asistió (como mucho una vez por semana a cada clienta)</label>
      <label class="check"><input type="checkbox" name="resWa" ${aj("resenas_whatsapp",false)?"checked":""}> Además, un WhatsApp corto «¿Te gustó tu clase? Responde 1 o 2» (solo a quien dio permiso de WhatsApp)</label>
      <label class="fld">Enlace para dejar una reseña en Google (opcional)<input name="google" type="url" value="${esc(aj("enlace_resena_google",""))}" placeholder="https://g.page/r/…/review"></label>
      <h3>Asistencia de Ballet niñas</h3>
      <label class="check"><input type="checkbox" name="nin" ${aj("asistencia_ninas_activa",false)?"checked":""}> Llevar la lista de asistencia de Ballet niñas en el área</label>
      <label class="fld">Instructora que la marca<select name="ninInst">${opt("","Solo la dueña",!aj("instructora_ballet_ninas",""))}${(CAT.instructoras||[]).map(i=>opt(i.id,i.nombre,aj("instructora_ballet_ninas","")===i.id)).join("")}</select></label>
      <fieldset class="checks"><legend>Campos opcionales</legend>
        <label class="check"><input type="checkbox" name="ninLle" ${(aj("asistencia_ninas_campos",{})||{}).llegada?"checked":""}> Hora de llegada</label>
        <label class="check"><input type="checkbox" name="ninSal" ${(aj("asistencia_ninas_campos",{})||{}).salida?"checked":""}> Hora de salida</label>
        <label class="check"><input type="checkbox" name="ninRec" ${(aj("asistencia_ninas_campos",{})||{}).recoge?"checked":""}> Quién la recoge</label></fieldset>
      ${"comunidad_foro" in AJ?`<h3>Conversación de alumnas</h3>
      <label class="check"><input type="checkbox" name="foro" ${aj("comunidad_foro",false)?"checked":""}> Abrir la conversación de alumnas en Comunidad (solo texto, se borra a los 10 días; la moderan la dueña y la asistente)</label>`:""}`,
      "La reseña no es anónima y solo la ves tú, en la pestaña «Reseñas». Si pones el enlace de Google, el correo de agradecimiento lo ofrece a todas las que respondieron (Google no permite pedírsela solo a las contentas). La lista de Ballet niñas guarda solo el nombre de la niña y el de su representante; la ven tú y la instructora que elijas."):"")+
    `<form class="ebox form" data-aj="plantilla" novalidate><h2>Textos de los avisos</h2>
      <label class="fld">Aviso<select name="id">${PLANT.filter(t=>!PLANT_APARTE.test(t.id)).map(t=>{ const [k,c]=t.id.split("."); return opt(t.id,`${PLANT_NOMBRE[k]||k} · ${c==="correo"?"correo":"WhatsApp"}`); }).join("")}</select></label>
      <label class="fld" data-asunto>Asunto<input name="asunto" maxlength="200"></label>
      <label class="fld">Texto<textarea name="cuerpo" rows="10" maxlength="4000"></textarea></label>
      <p class="privacy">Variables: ${VARIABLES.map(x=>`<code>{{${x}}}</code>`).join(" ")}. Solo en los avisos al estudio: ${VAR_ESTUDIO.map(x=>`<code>{{${x}}}</code>`).join(" ")}. En los de membresía y transferencia: ${VAR_MEM.map(x=>`<code>{{${x}}}</code>`).join(" ")}. En los de reseña: ${VAR_RES.map(x=>`<code>{{${x}}}</code>`).join(" ")}. En el de cambio de hora: ${VAR_HORA.map(x=>`<code>{{${x}}}</code>`).join(" ")}.</p>
      <p class="steph">Vista previa</p><pre class="previa" data-previa></pre>
      <div class="eacc"><button class="bbtn solid sm" type="submit">Guardar texto</button></div></form>`+
    `<div class="ebox"><h2>Horario semanal</h2><p class="privacy">Cambia o quita una clase desde una fecha. Las fechas que ya tienen reservas no se tocan: se muestran para que decidas.</p>
      <ul class="lista hor">${(CAT.horario||[]).map(h=>`<li><span><b>${esc(DIAS[h.dia_semana-1])} ${esc(h12(h.inicio))}</b> · ${esc(h.clase)} · ${esc(h.instructora)}${h.etiqueta?` · ${esc(h.etiqueta)}`:""}${h.edad?` · ${esc(h.edad)}`:""}</span>
        <button class="linkbtn" type="button" data-hor="${esc(h.id)}">Cambiar</button></li>`).join("")}</ul>
      <div class="eacc"><button class="bbtn line sm" type="button" data-hor="nueva">Nueva clase en el horario</button></div></div>`+
    `<form class="ebox form" data-aj="precios" novalidate><h2>Precios de los planes</h2><p class="privacy">Es lo que usa la base de datos para cobrar. La página muestra los de <code>precios.json</code>: cámbialos también en el panel del negocio.</p>
      ${(CAT.planes||[]).map(p=>`<label class="prow"><span>${esc(p.nombre)}<small>${esc(p.detalle||"")}</small></span><input type="number" min="0" step="50" inputmode="numeric" data-plan="${esc(p.id)}" data-antes="${esc(p.precio)}" value="${esc(p.precio)}" aria-label="Precio de ${esc(p.nombre)} ${esc(p.detalle||"")}"></label>`).join("")}
      <div class="eacc"><button class="bbtn solid sm" type="submit">Guardar precios</button></div></form>`+
    `<div class="ebox"><h2>Personal</h2><p class="privacy">Primero César crea la cuenta en Supabase (Authentication → Users). Después aquí le das acceso con el mismo correo.</p>
      <ul class="lista">${(per.personal||[]).map(x=>`<li><span><b>${esc(x.nombre)}</b> · ${esc(ROLES[x.rol])}${x.activo?"":" · sin acceso"}<small>${esc(x.correo)}</small></span>
        <button class="linkbtn" type="button" data-per="${esc(x.correo)}">Cambiar</button></li>`).join("")}</ul>
      <div class="eacc"><button class="bbtn line sm" type="button" data-per="">Dar acceso</button></div></div>`;
  const fp=$('[data-aj="plantilla"]'); plantillaSel(fp);
  fp.querySelector('[name="id"]').addEventListener("change",()=>plantillaSel(fp));
  fp.addEventListener("input",()=>previa(fp));
  const fr=$('[data-aj="recordatorios"]'), ft=$('[data-aj="rectexto"]');
  const lotes=()=>{ const on=fr.querySelector('[name="manana"]').checked; fr.querySelector("[data-manana-campos]").hidden=!on; fr.querySelector("[data-aviso-manana]").hidden=!on;
    // El lote de la noche dentro de las horas de silencio: el WhatsApp esperaría a la mañana (el correo sale igual)
    const n=v(fr,"noche"), d=v(fr,"sd"), h=v(fr,"sh"), sil=d&&h&&d!==h&&(d>h?(n>=d||n<h):(n>=d&&n<h)), a=fr.querySelector("[data-aviso-silencio]");
    a.hidden=!sil; a.textContent=sil?"El lote de la noche cae en las horas sin WhatsApp: ese WhatsApp saldría a la mañana siguiente. El correo sale igual.":""; };
  fr.addEventListener("input",lotes); fr.addEventListener("change",lotes); lotes();
  ft.addEventListener("input",()=>previaRec(ft)); ft.addEventListener("change",()=>previaRec(ft)); previaRec(ft);
  ft.addEventListener("click",e=>{ if(e.target.closest("[data-rec-restaurar]")){ Object.keys(REC_TEXTO).forEach(k=>{ const el=ft.querySelector(`[name="${k}"]`); if(el) el.value=REC_TEXTO[k]; }); previaRec(ft); listo("Texto de siempre puesto: guárdalo para usarlo"); }
    if(e.target.closest("[data-rec-prueba]")) pruebaRecordatorio(); });
  $("#ajustes").__per=per.personal||[];
}
const recT = ()=>Object.assign({},REC_TEXTO,aj("recordatorio_texto",{})||{});
const textosRec = f=>Object.fromEntries(Object.keys(REC_TEXTO).map(k=>[k,(f.querySelector(`[name="${k}"]`)||{}).value||""]));
function previaRec(f){
  const manana=f.querySelector('[name="pv_cuando"]:checked').value==="manana", canal=f.querySelector('[name="pv_canal"]:checked').value;
  const m=armarRec(textosRec(f),{manana,canal,lugar:f.querySelector('[name="pv_lugar"]').checked});
  f.querySelector("[data-previa-rec]").innerHTML=canal==="correo"?`<b>Asunto: ${esc(m.asunto)}</b>\n\n${negritaHtml(m.cuerpo)}\n<span class="btn-previa">Ver o cancelar mi reserva</span>`:negritaHtml(m.cuerpo);
}
// «Enviarme una prueba» (solo el administrador): con el texto guardado, a su correo y, si lo pone, a su WhatsApp
async function pruebaRecordatorio(){
  let r=null, wa="";
  const ok=await pedir({titulo:"Enviarme una prueba", ok:"Enviar la prueba",
    html:`<p>Te llega el recordatorio con datos de ejemplo, con el <b>texto guardado</b> (guarda antes si lo cambiaste). Nunca a una clienta.</p>
      <label class="fld">Tu WhatsApp (opcional; si lo dejas vacío, solo correo)<input name="wa" type="tel" value="${esc(YO.whatsapp_prueba||"")}"></label>
      <label class="check"><input type="checkbox" name="manana"> Como el lote de la mañana (dice «Hoy» y el cargo)</label>`,
    accion:async f=>{ wa=v(f,"wa"); r=await hacer("estudio_probar_recordatorio",{p_whatsapp:wa||null,p_manana:v(f,"manana")},{dlg:true}); if(!r) return null; return r.ok===false?r.mensaje:true; }});
  if(ok){ if(r.whatsapp) YO.whatsapp_prueba=wa; listo(r.whatsapp?"Prueba enviada a tu correo y a tu WhatsApp":"Prueba enviada a tu correo"); }
}
function plantillaSel(f){
  const t=PLANT.find(x=>x.id===v(f,"id"))||{}, correo=/\.correo$/.test(t.id||"");
  f.querySelector("[data-asunto]").hidden=!correo;
  f.querySelector('[name="asunto"]').value=t.asunto||""; f.querySelector('[name="cuerpo"]').value=t.cuerpo||"";
  previa(f);
}
function previa(f){ const correo=!f.querySelector("[data-asunto]").hidden;
  f.querySelector("[data-previa]").textContent=(correo?`Asunto: ${render(v(f,"asunto"),EJEMPLO)}\n\n`:"")+render(v(f,"cuerpo"),EJEMPLO); }
async function guardarAjustes(f){
  const id=f.dataset.aj, ajuste=(k,val)=>hacer("estudio_guardar_ajuste",{p_clave:k,p_valor:val});
  const num=(n,min,max)=>{ const x=+v(f,n); return Number.isInteger(x)&&x>=min&&x<=max?x:null; };
  let ok=true;
  if(id==="pago"){
    const t={banco:v(f,"banco")||"POR CONFIRMAR",tipo_cuenta:v(f,"tipo")||"POR CONFIRMAR",cuenta:v(f,"cuenta")||"POR CONFIRMAR",titular:v(f,"titular")||"POR CONFIRMAR"};
    const conf=await pedir({titulo:"Guardar los datos de pago",ok:"Guardar",html:`<p>Estos datos salen en la confirmación de cada reserva por pagar. Revísalos bien.</p>`});
    if(!conf) return;
    ok=!!await ajuste("pago",{texto:v(f,"texto")||"Pago por transferencia: te enviamos los datos por WhatsApp.",cardnet_url:aj("pago",{}).cardnet_url||null,transferencia:t});   // el enlace fijo ya no se usa, pero no se borra
  }else if(id==="reservas"){
    const c=num("cierre",0,1440), m=num("max",1,20), d=num("dias",1,60);
    if(c==null||m==null||d==null){ aviso("Revisa los números de las reservas.","mal"); return; }
    ok=!!await ajuste("cierre_reserva_min",c)&&!!await ajuste("max_reservas_futuras",m)&&!!await ajuste("dias_abiertos",d);
  }else if(id==="mensajes"){
    const d=num("dias",1,60); if(d==null){ aviso("Los días entre mensajes van de 1 a 60.","mal"); return; }
    ok=!!await hacer("estudio_campanas_ajuste",{p_dias:d}); if(ok) AJ.campanas_cada_dias={valor:d};
  }else if(id==="recordatorios"){ const rec0=aj("recordatorios",{});
    const on=v(f,"manana"), m=on?num("min",1,14):(rec0.minimo_horas??8);
    if(!v(f,"noche")||!v(f,"sd")||!v(f,"sh")||(on&&(!v(f,"hm")||m==null))){ aviso("Revisa las horas.","mal"); return; }
    if(on&&!rec0.lote_manana_activo){ const c=await pedir({titulo:"Encender el lote de la mañana",ok:"Encender",
      html:`<p>Las clases que empiezan al menos ${esc(m)} horas después de las ${esc(h12(v(f,"hm")))} recibirán el recordatorio ese mismo día. Como cancelar el mismo día tiene cargo, esos mensajes lo dicen.</p>`}); if(!c) return; }
    const val={...rec0,lote_noche:v(f,"noche"),lote_manana_activo:on,lote_manana:on?v(f,"hm"):(rec0.lote_manana||"08:00"),minimo_horas:m};
    ok=!!await ajuste("recordatorios",val)&&!!await ajuste("horas_silencio",{desde:v(f,"sd"),hasta:v(f,"sh")});
    if(ok){ AJ.recordatorios={valor:val}; AJ.horas_silencio={valor:{desde:v(f,"sd"),hasta:v(f,"sh")}}; }
  }else if(id==="rectexto"){
    const t=textosRec(f);
    if(t.texto.trim().length<10){ aviso("El mensaje del recordatorio no puede quedar vacío.","mal"); return; }
    ok=!!await ajuste("recordatorio_texto",t);
    if(ok) AJ.recordatorio_texto={valor:t};
  }else if(id==="membresias"){
    const p=num("pronto",1,60);
    if(p==null){ aviso("Revisa los días: «renueva pronto» de 1 a 60.","mal"); return; }
    ok=!!await ajuste("renueva_pronto_dias",p);
    if(ok) AJ.renueva_pronto_dias={valor:p};
  }else if(id==="seguridad"){
    const on=v(f,"exigir");
    if(on&&!aj("exigir_2fa",false)){ const c=await pedir({titulo:"Exigir la verificación en dos pasos",ok:"Exigir",
      html:`<p>La dueña y la asistente tendrán que escribir el código de su app cada vez que entren. Si la asistente aún no la tiene, se le pedirá activarla al entrar.</p>`}); if(!c){ f.querySelector('[name="exigir"]').checked=false; return; } }
    const r=await hacer("estudio_guardar_ajuste",{p_clave:"exigir_2fa",p_valor:on});
    ok=!!r; if(r) AJ.exigir_2fa={valor:on}; else f.querySelector('[name="exigir"]').checked=!on;
  }else if(id==="otros"){
    const url=v(f,"url"); if(url&&!/^https:\/\/\S+$/i.test(url)){ aviso("La dirección pública debe empezar por https://","mal"); return; }
    ok=!!await ajuste("instructoras_ven_telefono",v(f,"tel"))&&(!url||!!await ajuste("url_publica",url));
  }else if(id==="nuevas"){
    const g=v(f,"google"); if(g&&!/^https:\/\/\S+$/i.test(g)){ aviso("El enlace de Google debe empezar por https://","mal"); return; }
    const campos={llegada:v(f,"ninLle"),salida:v(f,"ninSal"),recoge:v(f,"ninRec")};
    if(v(f,"res")&&!aj("resenas_activas",false)){ const c=await pedir({titulo:"Encender las reseñas",ok:"Encender",
      html:`<p>Desde mañana, a cada clienta marcada como «Asistió» le llega al día siguiente, a las 10 am, un correo con «¿Cómo te fue en tu clase?». Revisa antes el texto en «Textos de los avisos» → «Reseña».</p>`}); if(!c) return; }
    ok=!!await ajuste("resenas_activas",v(f,"res"))&&!!await ajuste("resenas_whatsapp",v(f,"resWa"))&&!!await ajuste("enlace_resena_google",g)
      &&!!await ajuste("asistencia_ninas_activa",v(f,"nin"))&&!!await ajuste("instructora_ballet_ninas",v(f,"ninInst"))&&!!await ajuste("asistencia_ninas_campos",campos)
      &&(!("comunidad_foro" in AJ)||!!await ajuste("comunidad_foro",v(f,"foro")));
    if(ok&&"comunidad_foro" in AJ) AJ.comunidad_foro={valor:v(f,"foro")};
    if(ok){ Object.assign(AJ,{resenas_activas:{valor:v(f,"res")},resenas_whatsapp:{valor:v(f,"resWa")},enlace_resena_google:{valor:g},
      asistencia_ninas_activa:{valor:v(f,"nin")},instructora_ballet_ninas:{valor:v(f,"ninInst")},asistencia_ninas_campos:{valor:campos}});
      listo("Guardado. Las pestañas nuevas aparecen al volver a entrar."); return; }
  }else if(id==="plantilla"){
    const r=await hacer("estudio_guardar_plantilla",{p_id:v(f,"id"),p_asunto:v(f,"asunto"),p_cuerpo:f.querySelector('[name="cuerpo"]').value});
    if(r){ const t=PLANT.find(x=>x.id===v(f,"id")); if(t){ t.asunto=v(f,"asunto"); t.cuerpo=f.querySelector('[name="cuerpo"]').value; } listo("Texto guardado"); }
    return;
  }else if(id==="precios"){
    const cambios=[...f.querySelectorAll("[data-plan]")].filter(i=>i.value!==""&&+i.value!==+i.dataset.antes);
    if(!cambios.length){ listo("No cambiaste ningún precio."); return; }
    if(cambios.some(i=>!(+i.value>=0))){ aviso("Cada precio debe ser un número.","mal"); return; }
    const conf=await pedir({titulo:"Cambiar precios",ok:"Guardar precios",html:`<ul class="lista">${cambios.map(i=>`<li>${esc(i.getAttribute("aria-label").replace("Precio de ",""))}: ${esc(dinero(i.dataset.antes))} → <b>${esc(dinero(i.value))}</b></li>`).join("")}</ul><p class="privacy">Las reservas nuevas se cobran con el precio nuevo. Cámbialo también en el panel del negocio para que la página lo muestre.</p>`});
    if(!conf) return;
    for(const i of cambios){ if(!await hacer("estudio_guardar_plan",{p_id:i.dataset.plan,p_precio:+i.value})){ ok=false; break; } i.dataset.antes=i.value; }
  }
  if(ok){ listo("Guardado"); aviso(""); }
}
async function editarHorario(id){
  const h=id==="nueva"?null:(CAT.horario||[]).find(x=>x.id===id);
  const tipo=h?(CAT.tipos.find(t=>t.nombre===h.clase)||{}).id:"", inst=h?(CAT.instructoras.find(i=>i.nombre===h.instructora)||{}).id:"";
  let res=null;
  const ok=await pedir({titulo:h?`Cambiar: ${DIAS[h.dia_semana-1]} ${h12(h.inicio)}`:"Nueva clase en el horario", ok:"Guardar",
    html:`${h?"":`<label class="fld">Código (día y hora, ej. mar-1900)<input name="id" pattern="[a-z0-9-]{3,20}" autocomplete="off"></label>`}
      <div class="two"><label class="fld">Día<select name="dia">${DIAS.map((d,i)=>opt(i+1,d,h?h.dia_semana===i+1:i===0)).join("")}</select></label>
      <label class="fld">Desde la fecha<input type="date" name="desde" value="${esc(hoy())}"></label></div>
      <div class="two"><label class="fld">Empieza<input type="time" name="ini" value="${esc(h?h.inicio:"18:00")}"></label><label class="fld">Termina<input type="time" name="fin" value="${esc(h?h.fin:"19:00")}"></label></div>
      <div class="two"><label class="fld">Clase<select name="tipo">${CAT.tipos.map(t=>opt(t.id,t.nombre,t.id===tipo)).join("")}</select></label>
      <label class="fld">Instructora<select name="inst">${CAT.instructoras.map(i=>opt(i.id,i.nombre,i.id===inst)).join("")}</select></label></div>
      <div class="two"><label class="fld">Etiqueta<select name="et">${opt("","Ninguna")}${opt("avanzado","Solo nivel avanzado",h&&h.etiqueta==="avanzado")}${opt("miembros","Exclusiva para miembros",h&&h.etiqueta==="miembros")}${opt("primera","Sesión de primera clase",h&&h.etiqueta==="primera")}</select></label>
      <label class="fld">Edad (solo ballet niñas)<input name="edad" value="${esc(h&&h.edad||"")}"></label></div>
      ${h?`<label class="check"><input type="checkbox" name="mover"> Mover también las fechas que ya tienen reservas (cada alumna conserva su reserva y su lugar)</label>
      <label class="check"><input type="checkbox" name="quitar"> Quitar esta clase del horario desde esa fecha</label>`:""}
      <p class="privacy">Recuerda cambiar también <code>horario.json</code> (los textos de la página sin sistema).</p>`,
    accion:async f=>{
      const cid=h?h.id:v(f,"id");
      if(!/^[a-z0-9-]{3,20}$/.test(cid||"")) return "El código solo puede tener minúsculas, números y guiones (ej. mar-1900).";
      if(!v(f,"ini")||!v(f,"fin")||v(f,"fin")<=v(f,"ini")) return "La hora de terminar debe ser después de la de empezar.";
      const mover=h&&v(f,"mover")&&!v(f,"quitar");
      const r=await hacer("estudio_guardar_horario",{p_id:cid,p_dia_semana:+v(f,"dia"),p_inicio:v(f,"ini"),p_fin:v(f,"fin"),p_tipo_id:v(f,"tipo"),p_instructora_id:v(f,"inst"),
        p_etiqueta:v(f,"et")||null,p_edad:v(f,"edad")||null,p_activo:!v(f,"quitar"),p_desde:v(f,"desde")||null,
        ...(mover?{p_mover_reservadas:true}:{})},{dlg:true});
      if(!r) return null; if(r.ok===false) return r.mensaje; res=r; return true; }});
  if(ok){
    const mv=res.movidas||[];
    listo(`Horario guardado (${res.sesiones_actualizadas} fechas actualizadas${mv.length?`, ${mv.length} con reservas movidas: avísales tú de la hora nueva`:""})`);
    const c=res.con_reservas||[];
    if(c.length) setTimeout(()=>pedir({titulo:"Fechas con reservas", ok:"Entendido", no:"",
      html:`<p>Estas fechas ya tenían reservas y se quedaron como estaban${mv.length?" (cambió el día o el tipo de clase, o la clase ya empezó)":""}. Decide en <b>Clases</b> si las cancelas (avisando a las alumnas) o las mantienes:</p><ul class="lista">${c.map(x=>`<li>${esc(fmtDay(x.fecha))}: ${x.reservas} ${x.reservas===1?"reserva":"reservas"}</li>`).join("")}</ul>`}),50);
    cargarAjustes();
  }
}
async function editarPersonal(correo){
  const p=($("#ajustes").__per||[]).find(x=>x.correo===correo);
  const ok=await pedir({titulo:p?`Acceso de ${p.nombre}`:"Dar acceso", ok:"Guardar",
    html:`<label class="fld">Correo de su cuenta<input name="correo" type="email" value="${esc(p?p.correo:"")}" ${p?"readonly":""}></label>
      <label class="fld">Nombre<input name="nombre" value="${esc(p?p.nombre:"")}"></label>
      <div class="two"><label class="fld">Rol<select name="rol">${opt("asistente","Asistente",p&&p.rol==="asistente")}${opt("instructora","Instructora",p&&p.rol==="instructora")}${opt("duena","Dueña",p&&p.rol==="duena")}${opt("redes","Redes (solo ve la ocupación)",p&&p.rol==="redes")}</select></label>
      <label class="fld">Instructora (si es instructora)<select name="inst">${opt("","—")}${CAT.instructoras.map(i=>opt(i.id,i.nombre,p&&p.instructora_id===i.id)).join("")}</select></label></div>
      <label class="check"><input type="checkbox" name="activo" ${!p||p.activo?"checked":""}> Tiene acceso</label>`,
    accion:async f=>{
      if(v(f,"rol")==="instructora"&&!v(f,"inst")) return "Elige qué instructora es.";
      const r=await hacer("estudio_guardar_personal",{p_correo:v(f,"correo"),p_nombre:v(f,"nombre"),p_rol:v(f,"rol"),p_instructora_id:v(f,"inst")||null,p_activo:v(f,"activo")},{dlg:true});
      if(!r) return null; return r.ok===false?r.mensaje:true; }});
  if(ok){ listo("Acceso guardado"); cargarAjustes(); }
}

/* =========================================================
   ASISTENCIA (DECISIONES §55): por clase y por clienta, con filtros y CSV.
   Dueña y asistente, todo; instructora, solo sus clases. No avisa a nadie.
   ========================================================= */
let ASIS=null, asisLista=false;
const ASIS_TXT={asistio:"Asistió", falto:"Faltó", pendiente:"Sin marcar"};
function filtrosAsis(){
  return {p_desde:$("#aDesde").value, p_hasta:$("#aHasta").value, p_clase:$("#aClase").value||null,
    p_instructora:YO.rol==="instructora"?null:$("#aInst").value||null, p_clienta:$("#aCli").value.trim()||null};
}
function cargarAsistencia(){
  if(!asisLista){
    asisLista=true;
    $("#aDesde").value=sumar(hoy(),-6); $("#aHasta").value=hoy();
    const clases=[...new Set((CAT.horario||[]).filter(h=>h.modo!=="inscripcion").map(h=>h.clase))];
    $("#aClase").innerHTML=opt("","Todas")+clases.map(c=>opt(c,c)).join("");
    $("#aInst").innerHTML=opt("","Todas")+(CAT.instructoras||[]).map(i=>opt(i.nombre,i.nombre)).join("");
    $("#aInstW").hidden=YO.rol==="instructora";
  }
  verAsistencia();
}
async function verAsistencia(){
  const f=filtrosAsis(), box=$("#asistencia");
  if(!f.p_desde||!f.p_hasta||f.p_hasta<f.p_desde){ aviso("Revisa las fechas: «hasta» no puede ser antes de «desde».","mal"); return; }
  box.innerHTML=`<p class="privacy">Cargando…</p>`;
  const r=await hacer("estudio_reporte_asistencia",f); if(!r){ box.innerHTML=""; return; }
  ASIS=r; pintarAsistencia();
}
function pintarAsistencia(){
  const {clases:C=[], clientas:K=[]}=ASIS, box=$("#asistencia");
  if(!C.length){ box.innerHTML=`<div class="ebox"><p class="empty-state">No hay reservas en esas fechas con esos filtros.</p></div>`; return; }
  const sum=k=>C.reduce((a,c)=>a+(+c[k]||0),0), pend=C.filter(c=>c.pasada&&c.sin_marcar>0);
  const titulo=c=>`${fmtCorta(c.fecha)} · ${c.hora} · ${c.clase} · ${c.instructora}`;
  const cuenta=c=>`${c.asistio} asistió · ${c.falto} faltó · ${c.sin_marcar} sin marcar`;
  const ir=(c,txt)=>`<button class="bbtn line sm" type="button" data-ir-clase="${c.sesion_id}" data-fecha="${esc(c.fecha)}">${txt}</button>`;
  box.innerHTML=`<div class="ebox">
      <h2>Resumen</h2>
      <p class="meta"><b>${C.length}</b> ${C.length===1?"clase":"clases"} · <b>${sum("asistio")}</b> asistencias · <b>${sum("falto")}</b> faltas · <b>${sum("sin_marcar")}</b> sin marcar</p>
      ${pend.length?`<div class="asis-pend" role="note"><p><b>${pend.length} ${pend.length===1?"clase pasada quedó":"clases pasadas quedaron"} sin marcar</b></p>
        <ul class="lista">${pend.map(c=>`<li><span>${esc(titulo(c))}<small>${c.sin_marcar} sin marcar</small></span>${c.editable?ir(c,"Marcar"):`<small>Pasaron más de 7 días</small>`}</li>`).join("")}</ul></div>`:""}
    </div>
    <div class="ebox"><h2>Por clase</h2>
      <ul class="asis-clases">${C.map(c=>`<li class="${c.pasada&&c.sin_marcar>0?"pend":""}"><details>
        <summary><span class="t">${esc(titulo(c))}</span><span class="c">${esc(cuenta(c))}${c.pasada&&c.sin_marcar>0?' <span class="tagx pend">Sin marcar</span>':""}</span></summary>
        <ul class="lista">${c.alumnas.map(a=>`<li><span>${a.lugar?`${a.lugar} · `:""}${esc(a.nombre)}</span><span class="asis-est ${a.asistencia}">${ASIS_TXT[a.asistencia]||esc(a.asistencia)}</span></li>`).join("")}</ul>
        ${c.editable?`<div class="eacc">${ir(c,"Marcar en la clase")}</div>`:""}
      </details></li>`).join("")}</ul>
    </div>
    <div class="ebox"><h2>Por clienta</h2>
      <div class="tablewrap"><table class="vtable asis-tabla"><caption class="sr-only">Asistencias y faltas por clienta</caption><thead><tr><th scope="col">Clienta</th><th scope="col" class="num">Asistió</th><th scope="col" class="num">Faltó</th><th scope="col" class="num">Sin marcar</th></tr></thead><tbody>
      ${K.map(x=>`<tr><th scope="row">${esc(x.nombre)}</th><td class="num">${x.asistio}</td><td class="num">${x.falto}</td><td class="num">${x.sin_marcar}</td></tr>`).join("")}
      </tbody></table></div>
      <p class="privacy">«Sin marcar» cuenta solo las clases que ya pasaron.</p>
    </div>`;
}
// De Asistencia a la clase, en su semana, para marcar
function irAClase(id,fecha){
  const d=fromIso(fecha); d.setDate(d.getDate()-((d.getDay()+6)%7));
  cWeek=Math.round((d-fromIso(lunes(0)))/(7*864e5)); cSel=+id;
  if($("#cInst").value) $("#cInst").value="";
  abrirTab("clases");
}
async function csvAsistencia(f){
  const r=await hacer("estudio_reporte_asistencia",{...f,p_exportar:true}); if(!r) return;
  descargarCsv("asistencia",r.filas||[],`bale-asistencia-${f.p_desde}-a-${f.p_hasta}.csv`);
}

/* =========================================================
   EXPORTAR (dueña): CSV con BOM para que Excel lea los acentos
   ========================================================= */
const COLS = {correos_miembros:{nombre:"Nombre",correo:"Correo"}, clientas:{nombre:"Nombre",whatsapp:"WhatsApp",correo:"Correo",acepta_whatsapp:"Acepta WhatsApp",alta:"Alta",reservas:"Reservas activas",asistencias:"Asistencias"},
  reservas:{fecha:"Fecha",hora:"Hora",clase:"Clase",instructora:"Instructora",clienta:"Clienta",whatsapp:"WhatsApp",lugar:"Lugar",estado:"Estado",origen:"Origen",asistencia:"Asistencia",pago:"Pago",metodo:"Método",monto:"Monto",cancelacion_tardia:"Cancelación tardía",cargo:"Cargo",cargo_estado:"Estado del cargo"},
  membresias:{clienta:"Clienta",whatsapp:"WhatsApp",plan:"Plan",detalle:"Detalle",desde:"Desde",hasta:"Hasta",precio:"Precio",pago:"Pago",metodo:"Método",pagado_en:"Último pago",banco:"Banco",estado:"Estado"},
  // las mismas columnas del Excel de Brittany
  control:{nombre:"Nombre",clases_fijas:"Clase fija y lugar",correo:"Correo",telefono:"Teléfono",plan:"Plan",desde:"Fecha de inicio",pagado_en:"Último pago",
    proximo_pago:"Próximo pago / renovación",monto:"Monto",pago_metodo:"Método de pago",banco:"Banco",estado:"Estado"},
  ingresos:{mes:"Mes",concepto:"Concepto",metodo:"Forma de pago",cantidad:"Cantidad",total:"Total RD$"},
  // §71: las columnas del Excel de pagos de Bri
  pagos:{fecha:"Fecha del pago",nombre:"Clienta",concepto:"Concepto",monto:"Monto RD$",forma:"Forma de pago",banco:"Banco"},
  asistencia:{fecha:"Fecha",hora:"Hora",clase:"Clase",instructora:"Instructora",clienta:"Clienta",lugar:"Lugar",asistencia:"Asistencia"},
  apuntadas:{nombre:"Nombre",telefono:"WhatsApp",correo:"Correo",estado:"Estado",creada:"Se apuntó"}};
const TEXTO_CELDA = {estado:EST_MEM, pago_metodo:METODO};
const METODO_ING = {transferencia:"Transferencia", tarjeta:"Tarjeta", efectivo:"Efectivo", sin_registrar:"Sin registrar"};
function csv(que,filas){
  const C=COLS[que], keys=Object.keys(C);
  const val=(k,x)=>que==="ingresos"&&k==="metodo"?METODO_ING[x]||x:TEXTO_CELDA[k]&&que==="control"?TEXTO_CELDA[k][x]||x||"":x;
  // Un texto que empieza por = + - @ (p. ej. un nombre escrito en la web) Excel lo tomaría como fórmula: se le antepone '
  const cel=x=>{ let s=x==null?"":typeof x==="boolean"?(x?"Sí":"No"):String(x); if(typeof x==="string"&&/^[=+\-@\t\r]/.test(s)) s="'"+s;
    return /[",\n\r;]/.test(s)?`"${s.replace(/"/g,'""')}"`:s; };
  return "﻿"+[keys.map(k=>cel(C[k])).join(","), ...filas.map(f=>keys.map(k=>cel(val(k,f[k]))).join(","))].join("\r\n")+"\r\n";
}
function descargarCsv(que,filas,nombre){
  const blob=new Blob([csv(que,filas)],{type:"text/csv;charset=utf-8"}), a=document.createElement("a");
  a.href=URL.createObjectURL(blob); a.download=nombre||`bale-${que}-${hoy()}.csv`; document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),1500);
  listo(`Descargado: ${filas.length} ${filas.length===1?"fila":"filas"}`);
}
async function exportar(e){
  e.preventDefault();
  const que=$("#xQue").value, args={p_que:que};
  if(que==="asistencia"){ csvAsistencia({p_desde:$("#xDesde").value||sumar(hoy(),-30), p_hasta:$("#xHasta").value||hoy()}); return; }
  if(que==="correos_miembros"){ const r=await hacer("estudio_correos_miembros"); if(r) descargarCsv(que,r.filas||[]); return; }
  if(que==="reservas"||que==="ingresos"){ args.p_desde=$("#xDesde").value||null; args.p_hasta=$("#xHasta").value||null; }
  const r=await hacer("estudio_exportar",args); if(!r) return;
  descargarCsv(que,r.filas||[]);
}

/* =========================================================
   INGRESOS (dueña): por mes, forma de pago y concepto; cortesías aparte
   ========================================================= */
const sumarMeses = (s,n)=>{ const d=fromIso(s); d.setDate(1); d.setMonth(d.getMonth()+n); return iso(d); };
const primeroDeMes = s=>s.slice(0,8)+"01";
const fmtMes = m=>{ const [y,mo]=m.split("-").map(Number); const t=new Date(y,mo-1,1).toLocaleDateString("es-DO",{month:"long",year:"numeric"}); return t.charAt(0).toUpperCase()+t.slice(1); };
async function cargarIngresos(){
  const d=$("#iDesde").value, h=$("#iHasta").value;
  if(!d||!h||h<d){ aviso("Revisa las fechas: «hasta» no puede ser antes de «desde».","mal"); return; }
  const r=await hacer("estudio_ingresos",{p_desde:d,p_hasta:h}); if(!r) return;
  const tabla=(cap,cols,filas)=>filas.length?`<div class="tablewrap"><table class="vtable"><caption class="sr-only">${esc(cap)}</caption><thead><tr>${cols.map(c=>`<th scope="col">${esc(c)}</th>`).join("")}</tr></thead><tbody>${filas.map(f=>`<tr>${f.map((x,i)=>i===0?`<th scope="row">${esc(x)}</th>`:`<td class="${i===f.length-1?"num":""}">${esc(x)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`:`<p class="privacy">Sin movimientos.</p>`;
  // §71: las «Ya pagó» sin fecha de pago cuentan en el mes de la clase hasta que se completen en Pagos
  const sf=r.sin_fecha||{}, sinFecha=+sf.cantidad>0?`<p class="note">${+sf.cantidad} ${+sf.cantidad===1?"pago":"pagos"} sin fecha de pago: ${esc(dinero(sf.total))}. Cuentan en el mes de la clase; complétalos en <button class="linkbtn" type="button" data-ir-pagos>Pagos</button> y pasarán al mes en que se pagaron.</p>`:"";
  $("#ingresos").innerHTML=`<div class="ebox"><h2>Total cobrado: ${esc(dinero(r.total))}</h2>${sinFecha}<p class="privacy">Del ${esc(fmtCorta(r.desde))} al ${esc(fmtCorta(r.hasta))}. Cuenta lo marcado como pagado (y los cargos de RD$300 cobrados). Las cortesías y los certificados de regalo no suman: salen abajo.</p>
      <h3>Por mes</h3>${tabla("Ingresos por mes",["Mes","Pagos","Total"],(r.por_mes||[]).map(x=>[fmtMes(x.mes),x.cantidad,dinero(x.total)]))}
      <h3>Por forma de pago</h3>${tabla("Ingresos por forma de pago",["Forma de pago","Pagos","Total"],(r.por_metodo||[]).map(x=>[METODO_ING[x.metodo]||x.metodo,x.cantidad,dinero(x.total)]))}
      <h3>Por plan o clase suelta</h3>${tabla("Ingresos por concepto",["Concepto","Pagos","Total"],(r.por_concepto||[]).map(x=>[x.concepto,x.cantidad,dinero(x.total)]))}
      <h3>Cortesías</h3>${tabla("Cortesías",["Mes","Concepto","Cantidad","Valor"],(r.cortesias||[]).map(x=>[fmtMes(x.mes),x.concepto,x.cantidad,dinero(x.valor)]))}
      <h3>Certificados de regalo</h3>${tabla("Certificados de regalo",["Mes","Concepto","Cantidad","Valor"],(r.certificados||[]).map(x=>[fmtMes(x.mes),x.concepto,x.cantidad,dinero(x.valor)]))}
      <h3>Detalle</h3>${tabla("Detalle por mes, concepto y forma de pago",["Mes","Concepto","Forma de pago","Pagos","Total"],(r.filas||[]).map(x=>[fmtMes(x.mes),x.concepto,METODO_ING[x.metodo]||x.metodo,x.cantidad,dinero(x.total)]))}</div>`;
}
async function exportarIngresos(){
  const r=await hacer("estudio_exportar",{p_que:"ingresos",p_desde:$("#iDesde").value||null,p_hasta:$("#iHasta").value||null}); if(!r) return;
  descargarCsv("ingresos",(r.filas||[]).map(x=>Object.assign({},x,{mes:fmtMes(x.mes)})),`bale-ingresos-${hoy()}.csv`);
}

/* =========================================================
   ARRANQUE
   ========================================================= */
/* =========================================================
   MENSAJES (18/11/2026, DECISIONES §67): envíos con foto a varias clientas, para la dueña y la asistente.
   Redactar → vista previa y prueba (obligatoria, de ese mismo mensaje) → destinatarias → envío.
   El texto sale EXACTO como lo escriben: aquí no se corrige ni se agrega nada; solo {nombre} lo cambia la base
   por el nombre de pila. El ritmo, el horario y los cupos los pone la base (no se pueden cambiar desde aquí).
   ========================================================= */
const MSJ_EJEMPLO = "Laura";
const MSJ_ESTADO = {borrador:"Borrador", programada:"Programado", enviando:"Enviándose", pausada:"En pausa", terminada:"Terminado", cancelada:"Cancelado"};
let MSJ=null, MSJ_DATOS=null, MSJ_RES=null, MSJ_DET=null, MSJ_PASO=1, MSJ_RELOJ=null;
const MSJ_SEL=new Map();   // selección a mano: id → nombre
const msjNuevo = ()=>({id:null,texto:"",asunto:"",foto:null,canales:["whatsapp","correo"],grupos:["activas"],dias_vencida:60,ids:[],probada:false});
const msjDe = c=>({id:+c.id,texto:c.texto,asunto:c.asunto||"",foto:c.foto||null,canales:c.canales||[],grupos:c.grupos||["activas"],
  dias_vencida:c.dias_vencida||60,ids:(c.ids||[]).map(Number),probada:!!c.probada});
// *negrita* y _cursiva_ como en WhatsApp (sobre el texto ya escapado)
const fmtWa = t=>esc(t||"").replace(/\*([^*\n]+)\*/g,"<b>$1</b>").replace(/(^|[\s(¡¿>])_([^_\n]+)_(?=$|[\s.,;:!?)<])/gm,"$1<i>$2</i>").replace(/\n/g,"<br>");
// El correo (§73): *así* y **así** (también en dos líneas o con un enlace) en negrita y sin asteriscos; los sueltos se quedan
const NEGRITA_CO=/(^|[\s(¡¿"'«])(\*\*|\*)(?=[^\s*])([^*]*?[^\s*])\2(?=$|[\s.,;:!?)"'»])/g;
const fmtCorreo = t=>esc(String(t||"").replace(/[\u0001\u0002]/g,"").replace(NEGRITA_CO,(_,a,_m,x)=>`${a}\u0001${x}\u0002`))
  .replace(/(^|[\s(¡¿>\u0001])_([^_\n]+)_(?=$|[\s.,;:!?)<\u0002])/gm,"$1<i>$2</i>").replace(/\n/g,"<br>").replace(/\u0001/g,"<b>").replace(/\u0002/g,"</b>");
const fmtTel = t=>{ const d=String(t||"").replace(/\D/g,"").slice(-10); return d.length===10?`${d.slice(0,3)}-${d.slice(3,6)}-${d.slice(6)}`:String(t||""); };
const msjConteo = (c,canal,est)=>((c.conteos||{})[canal]||{})[est]||0;
function partesLV(ts){
  const p={}; new Intl.DateTimeFormat("en-CA",{timeZone:TZ,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"})
    .formatToParts(new Date(ts)).forEach(x=>{ p[x.type]=x.value; });
  return {fecha:`${p.year}-${p.month}-${p.day}`, hora:`${p.hour}:${p.minute}`};
}
function cuandoTxt(ts){
  const {fecha,hora}=partesLV(ts), h=h12(hora);
  return fecha===hoy()?`hoy a las ${h}`:fecha===sumar(hoy(),1)?`mañana a las ${h}`:`el ${fmtDay(fecha)} a las ${h}`;
}
const fechaMsj = ts=>{ if(!ts) return ""; const {fecha,hora}=partesLV(ts); return `${fmtCorta(fecha)} · ${h12(hora)}`; };
const duracionTxt = min=>{ if(min<60) return `unos ${Math.max(1,min)} min`; const h=Math.floor(min/60), m=min%60; return `unas ${h} h${m?` ${m} min`:""}`; };
function estimacionTxt(e){
  if(!e||!e.mensajes) return "No hay WhatsApp que enviar.";
  if(e.sin_horario) return "Ahora mismo no hay horario disponible para enviar.";
  const n=e.mensajes===1?"1 WhatsApp":`${e.mensajes} WhatsApp`;
  if(!e.otro_dia) return `${n}: ${duracionTxt(e.minutos)}. Empieza ${cuandoTxt(e.inicio)} y termina ${cuandoTxt(e.fin)}.`;
  return `${n}: empieza ${cuandoTxt(e.inicio)} y sigue solo los días siguientes (de lunes a sábado, de 9:00 am a 7:45 pm). Termina ${cuandoTxt(e.fin)}.`;
}
const avisoTodas = `<p class="aviso-cargo">Incluye clientas que no vienen hace tiempo; enviar a muchas personas que no esperan el mensaje aumenta el riesgo de que WhatsApp limite el número.</p>`;

async function cargarMensajes(){
  const r=await hacer("estudio_campanas"); if(!r) return;
  MSJ_DATOS=r;
  if(!MSJ){ MSJ=r.borrador?msjDe(r.borrador):msjNuevo(); MSJ_PASO=1; }
  MSJ_DET=r.activa?await rpc("estudio_campana_detalle",{p_id:+r.activa.id}).catch(()=>null):null;
  pintarActiva(); pintarNuevo(); pintarHistorial(); pintarAlerta(r);
  clearInterval(MSJ_RELOJ);
  if(r.activa) MSJ_RELOJ=setInterval(refrescarActiva,15000);
}
async function refrescarActiva(){
  if(TAB!=="mensajes"||document.hidden) return;
  const r=await rpc("estudio_campanas").catch(()=>null); if(!r||!r.ok) return;
  MSJ_DATOS=r;
  MSJ_DET=r.activa?await rpc("estudio_campana_detalle",{p_id:+r.activa.id}).catch(()=>null):null;
  pintarActiva(); pintarAlerta(r);
  if(!r.activa){ clearInterval(MSJ_RELOJ); pintarHistorial(); if(MSJ_PASO===4) pintarNuevo(); }
}
// Franja arriba del área cuando WhatsApp pausó la campaña (en todas las pestañas)
function pintarAlerta(r){
  const a=$("#alertaCampana"); if(!a) return;
  const hay=r?!!(r.activa&&r.activa.pausa_whatsapp):!!(YO&&YO.campana_alerta);
  a.hidden=!hay;
  if(hay) a.innerHTML=`<p><b>El mensaje que se estaba enviando se pausó solo:</b> WhatsApp limitó el número y lo que falta no sale hasta que se reanude.
    ${esAdministrador()?"Revisa Avisos y reanúdalo en Mensajes cuando WhatsApp lo permita.":"Solo el administrador puede reanudarlo: avísale a César."}</p>
    <button class="bbtn line sm" type="button" data-ir-mensajes>Ver el mensaje</button>`;
}
function pintarActiva(){
  const box=$("#msjActiva"), c=MSJ_DATOS&&MSJ_DATOS.activa, d=MSJ_DET&&MSJ_DET.ok?MSJ_DET:null;
  box.hidden=!c; if(!c){ box.innerHTML=""; return; }
  const fila=(canal,nombre)=>{ if(!(c.canales||[]).includes(canal)) return "";
    const env=msjConteo(c,canal,"enviada"), pen=msjConteo(c,canal,"pendiente")+msjConteo(c,canal,"enviando"),
      fal=msjConteo(c,canal,"error")+msjConteo(c,canal,"omitida")+msjConteo(c,canal,"vencida");
    return `<li><b>${nombre}</b><span>${env} ${env===1?"enviado":"enviados"} · ${pen} ${pen===1?"pendiente":"pendientes"} · ${fal} ${fal===1?"fallido":"fallidos"}</span></li>`; };
  const pausa=c.estado==="pausada", soloAdm=pausa&&c.pausa_whatsapp&&!esAdministrador();
  const estado=MSJ_ESTADO[c.estado]+(c.estado==="programada"&&c.programada_para?`: empieza ${cuandoTxt(c.programada_para)}`:"")
    +(pausa?(c.pausa_whatsapp?". WhatsApp limitó el número.":". Se pausó desde aquí."):"");
  box.innerHTML=`<h2>Mensaje en curso</h2>
    <p class="msj-estado${pausa?" mal":""}">${esc(estado)}</p>
    <p class="msj-texto">${fmtWa(c.texto.length>240?c.texto.slice(0,240)+"…":c.texto)}</p>
    <ul class="msj-conteo">${fila("whatsapp","WhatsApp")}${fila("correo","Correo")}</ul>
    ${d&&d.estimacion&&d.estimacion.mensajes&&!pausa?`<p class="privacy">Faltan ${esc(estimacionTxt(d.estimacion))}</p>`:""}
    ${d&&d.fallidas.length?`<details><summary>No les llegó (${d.fallidas.length})</summary><ul class="lista">${d.fallidas.map(f=>`<li>${esc(f.nombre||"—")} · ${f.canal==="whatsapp"?"WhatsApp":"correo"}: ${esc(f.motivo)}</li>`).join("")}</ul></details>`:""}
    ${d&&d.sin_whatsapp.length?`<p class="aviso-cargo">Números sin WhatsApp (ya quedaron marcados en su ficha; revísalos): ${esc(d.sin_whatsapp.join(", "))}</p>`:""}
    <div class="eacc">${pausa?`<button class="bbtn solid sm" type="button" data-msj="reanudar"${soloAdm?" disabled":""}>Reanudar</button>`:`<button class="bbtn line sm" type="button" data-msj="pausar">Pausar</button>`}
      <button class="bbtn line sm peligro" type="button" data-msj="cancelar">Cancelar lo pendiente</button>
      <button class="bbtn line sm" type="button" data-msj-ver="${c.id}">Ver detalle</button></div>
    ${soloAdm?`<p class="privacy">Solo el administrador puede reanudarlo.</p>`:""}`;
}
function pintarNuevo(){
  const pasos=["Redactar","Vista previa y prueba","Destinatarias","Envío"];
  $("#msjNuevo").innerHTML=`<h2>Nuevo mensaje</h2>
    <ol class="msj-pasos">${pasos.map((p,i)=>`<li class="${i+1===MSJ_PASO?"on":i+1<MSJ_PASO?"hecho":""}"${i+1===MSJ_PASO?' aria-current="step"':""}>${i+1}. ${p}</li>`).join("")}</ol>
    <div id="msjPaso">${[msjPaso1,msjPaso2,msjPaso3,msjPaso4][MSJ_PASO-1]()}</div>`;
  if(MSJ_PASO===3) pintarSeleccion();
}
function msjPaso1(){
  const m=MSJ, max=m.foto?1000:4000;
  return `<form class="form msj-form" id="msjF1" novalidate>
    <label class="fld">Mensaje<textarea name="texto" rows="9" maxlength="${max}" aria-describedby="msjCnt">${esc(m.texto)}</textarea></label>
    <p class="privacy" id="msjCnt"><span id="msjCntN">${m.texto.length} de ${max} letras</span>${m.foto?" (con foto, WhatsApp no deja más)":""}. Sale exactamente como lo escribas: <code>*así*</code> sale en negrita y <code>_así_</code> en cursiva. En el correo no se ven los asteriscos de la negrita.</p>
    <div class="eacc"><button class="bbtn line sm" type="button" data-msj-nombre>Insertar {nombre}</button></div>
    <p class="privacy"><code>{nombre}</code> se cambia por el nombre de cada clienta. Si no lo pones, no se agrega nada.</p>
    <fieldset class="opts"><legend>Foto (opcional)</legend>
      ${m.foto?`<img class="msj-foto" src="${esc(m.foto)}" alt="Foto del mensaje"><div class="eacc"><button class="bbtn line sm" type="button" data-msj-quitar-foto>Quitar la foto</button></div>`:""}
      <label class="fld">${m.foto?"Cambiar la foto":"Elegir una foto"}<input type="file" name="foto" accept="image/jpeg,image/png,image/webp"></label>
      <p class="privacy">JPG, PNG o WebP. Se reduce a 1080 px de ancho y se le quitan los datos de la cámara.</p>
      <p class="error" id="msjFotoErr" role="alert" hidden></p></fieldset>
    <fieldset class="opts"><legend>Por dónde se envía</legend>
      <label class="check"><input type="checkbox" name="c_whatsapp"${m.canales.includes("whatsapp")?" checked":""}> WhatsApp</label>
      <label class="check"><input type="checkbox" name="c_correo"${m.canales.includes("correo")?" checked":""}> Correo</label>
      <p class="privacy">Con los dos, quien no tiene WhatsApp válido lo recibe solo por correo.</p></fieldset>
    <label class="fld" data-asunto${m.canales.includes("correo")?"":" hidden"}>Asunto del correo<input name="asunto" maxlength="150" value="${esc(m.asunto)}"></label>
    <div class="eacc"><button class="bbtn solid sm" type="submit">Guardar y ver la vista previa</button></div></form>`;
}
function msjPaso2(){
  const m=MSJ, wa=m.canales.includes("whatsapp"), co=m.canales.includes("correo"), tel=YO.whatsapp_prueba;
  const txt=m.texto.split("{nombre}").join(MSJ_EJEMPLO);
  return `<p class="privacy">Así lo verá una clienta llamada ${MSJ_EJEMPLO}.</p>
    ${wa?`<h3>WhatsApp</h3><div class="wa-chat"><div class="wa-burbuja">${m.foto?`<img src="${esc(m.foto)}" alt="Foto del mensaje">`:""}<p>${fmtWa(txt)}</p><span class="wa-hora">${esc(h12(nowLV().hora))}</span></div></div>`:""}
    ${co?`<h3>Correo</h3><div class="co-prev"><p class="co-asunto"><b>Asunto:</b> ${esc(m.asunto.split("{nombre}").join(MSJ_EJEMPLO))}</p>
      <div class="co-cuerpo">${m.foto?`<img src="${esc(m.foto)}" alt="Foto del mensaje">`:""}${txt.split(/\n{2,}/).map(p=>`<p>${fmtCorreo(p)}</p>`).join("")}</div></div>`:""}
    <h3>Prueba</h3>
    ${wa?(tel?`<p class="privacy">La prueba por WhatsApp va a tu número de prueba, ${esc(fmtTel(tel))}. <button class="linkbtn" type="button" data-msj-tel>Cambiarlo</button></p>`
      :`<form class="form" id="msjTel" novalidate><label class="fld">Tu WhatsApp de prueba<input name="tel" inputmode="tel" autocomplete="tel" placeholder="809 000 0000"></label>
        <p class="privacy">Antes de probar, escribe tu número: la prueba te llega solo a ti.</p>
        <div class="eacc"><button class="bbtn line sm" type="submit">Guardar mi WhatsApp de prueba</button></div></form>`):""}
    ${co?`<p class="privacy">La prueba por correo va a tu correo y al del estudio.</p>`:""}
    <p class="msj-estado${m.probada?" bien":""}">${m.probada?"Ya te enviaste una prueba de este mensaje.":"Antes de enviarlo, envíate una prueba. Si cambias el texto o la foto, hace falta otra."}</p>
    <div class="eacc"><button class="bbtn line sm" type="button" data-msj-paso="1">Cambiar el mensaje</button>
      <button class="bbtn ${m.probada?"line":"solid"} sm" type="button" data-msj="probar"${wa&&!tel?" disabled":""}>Enviarme una prueba</button>
      <button class="bbtn solid sm" type="button" data-msj-paso="3"${m.probada?"":" disabled"}>Elegir destinatarias</button></div>`;
}
function msjPaso3(){
  const m=MSJ, g=k=>m.grupos.includes(k)?" checked":"";
  return `<form class="form msj-form" id="msjF3" novalidate>
    <fieldset class="opts"><legend>A quién se envía (puedes marcar varios; nadie lo recibe dos veces)</legend>
      <label class="check"><input type="checkbox" name="g_activas"${g("activas")}> Miembros activas</label>
      <label class="check"><input type="checkbox" name="g_vencidas"${g("vencidas")}> Membresía vencida hace poco</label>
      <label class="fld msj-diasfld">Vencida en los últimos (días)<input type="number" name="dias" min="1" max="365" value="${m.dias_vencida}" inputmode="numeric"></label>
      <label class="check"><input type="checkbox" name="g_todas"${g("todas")}> Todas las clientas</label>
      <div data-aviso-todas${m.grupos.includes("todas")?"":" hidden"}>${avisoTodas}</div>
      <label class="check"><input type="checkbox" name="g_manual"${g("manual")}> Elegir a mano</label>
    </fieldset>
    <div data-manual${m.grupos.includes("manual")?"":" hidden"}>
      <label class="fld">Buscar clienta<input type="search" name="buscar" placeholder="Nombre" autocomplete="off"></label>
      <ul class="msj-busca" id="msjBusca"></ul>
      <p class="privacy" id="msjSelN" aria-live="polite"></p><ul class="msj-sel" id="msjSel"></ul>
    </div>
    <div class="eacc"><button class="bbtn line sm" type="button" data-msj-paso="2">Volver</button><button class="bbtn solid sm" type="submit">Ver a quién le llega</button></div></form>
    <div id="msjResumen" aria-live="polite"></div>`;
}
function pintarSeleccion(){
  const n=$("#msjSelN"), ul=$("#msjSel"); if(!n) return;
  const ids=MSJ.ids;
  n.textContent=ids.length?`${ids.length} ${ids.length===1?"clienta elegida":"clientas elegidas"}.`:"Busca y marca a las clientas.";
  ul.innerHTML=ids.map(id=>`<li><span>${esc(MSJ_SEL.get(id)||`Clienta n.º ${id}`)}</span><button class="linkbtn" type="button" data-msj-quitar="${id}" aria-label="Quitar a ${esc(MSJ_SEL.get(id)||"esta clienta")}">Quitar</button></li>`).join("");
}
let msjBuscarT=null;
function buscarParaMensaje(q){
  clearTimeout(msjBuscarT);
  msjBuscarT=setTimeout(async()=>{
    const ul=$("#msjBusca"); if(!ul) return;
    if(q.trim().length<2){ ul.innerHTML=""; return; }
    const r=await hacer("estudio_clientas",{p_buscar:q.trim(),p_limite:20}); if(!r) return;
    ul.innerHTML=(r.clientas||[]).map(c=>`<li><label class="check"><input type="checkbox" data-msj-elegir="${c.id}" data-nombre="${esc(c.nombre)}"${MSJ.ids.includes(+c.id)?" checked":""}> ${esc(c.nombre)}${c.no_promociones?" <small>(no enviar promociones)</small>":""}</label></li>`).join("")
      ||`<li class="note">No hay clientas con ese nombre.</li>`;
  },250);
}
function pintarResumen(r){
  const s=r.resumen, lista=a=>a.map(x=>typeof x==="string"?esc(x):`${esc(x.nombre)} <small>(${esc(x.motivo||"")})</small>`).join(", ");
  $("#msjResumen").innerHTML=`<h3>A quién le llega</h3>
    <ul class="msj-conteo"><li><b>${s.n_whatsapp}</b><span>por WhatsApp</span></li><li><b>${s.solo_correo.length}</b><span>solo por correo</span></li><li><b>${s.fuera.length}</b><span>quedan fuera</span></li></ul>
    ${s.whatsapp.length?`<details><summary>WhatsApp (${s.whatsapp.length})</summary><p>${lista(s.whatsapp)}</p></details>`:""}
    ${s.solo_correo.length?`<details><summary>Solo correo (${s.solo_correo.length})</summary><p>${lista(s.solo_correo)}</p></details>`:""}
    ${s.fuera.length?`<details open><summary>Quedan fuera (${s.fuera.length})</summary><p>${lista(s.fuera)}</p></details>`:""}
    <p class="privacy">Una clienta recibe como mucho un mensaje de estos cada ${r.cada_dias} días.</p>
    ${msjRecientes(r)}
    ${r.otra_activa?`<p class="aviso-cargo">Ya hay un mensaje enviándose: este se podrá enviar cuando termine o canceles lo pendiente.</p>`:""}
    <div class="eacc"><button class="bbtn solid sm" type="button" data-msj-paso="4"${s.n_personas&&!r.otra_activa?"":" disabled"}>Seguir</button></div>`;
}
// §73: quien recibió otra campaña hace poco. Con «Elegir a mano» (y nada más), la dueña puede marcar «Enviar igual».
const diaMes = f=>{ const p=String(f||"").split("-"); return p.length===3?`${+p[2]}/${+p[1]}`:""; };
function msjRecientes(r){
  const rec=(r.resumen&&r.resumen.recientes)||[], ig=r.enviar_igual||{};
  if(!rec.length) return "";
  const max=ig.max||5, n=rec.filter(x=>x.enviar_igual).length;
  const nota=ig.puede?`Si quieres que le llegue igual, marca «Enviar igual» (como mucho ${max} por mensaje). Lo demás no cambia: permiso de WhatsApp, horario y ritmo de envío.`
    :ig.solo_manual?"Solo la dueña puede enviarle igual.":"«Enviar igual» solo se puede cuando eliges a las clientas a mano, sin grupos.";
  return `<div class="msj-igual"><h4>Recibieron otro mensaje hace poco (${rec.length})</h4>
    <p class="privacy">${esc(nota)}</p>
    <ul class="msj-sel">${rec.map(x=>{
      const det=`recibió otra campaña el ${diaMes(x.reciente_el)}${x.enviar_igual&&!x.recibe&&x.motivo?`; no le llega: ${x.motivo}`:""}`;
      return `<li><span>${esc(x.nombre)} <small>(${esc(det)})</small></span>${ig.puede
        ?`<label class="check"><input type="checkbox" data-msj-igual="${+x.id}"${x.enviar_igual?" checked":n>=max?" disabled":""}> Enviar igual</label>`
        :x.enviar_igual?"<small>Enviar igual</small>":""}</li>`; }).join("")}</ul>
    ${ig.puede?`<p class="privacy" aria-live="polite">${n} de ${max} con «Enviar igual».</p>`:""}</div>`;
}
function msjPaso4(){
  const r=MSJ_RES;
  return `<form class="form msj-form" id="msjF4" novalidate>
    <fieldset class="opts"><legend>Cuándo</legend>
      <label class="radio"><input type="radio" name="cuando" value="ahora" checked> Enviar ahora</label>
      <label class="radio"><input type="radio" name="cuando" value="luego"> Elegir día y hora</label>
      <div class="two" data-luego hidden><label class="fld">Día<input type="date" name="dia" min="${hoy()}" value="${hoy()}"></label>
        <label class="fld">Hora<input type="time" name="hora" value="09:00"></label></div>
    </fieldset>
    <p class="msj-estim" id="msjEstim" aria-live="polite">${esc(estimacionTxt(r&&r.estimacion))}</p>
    <p class="privacy">Sale un WhatsApp cada 100 a 140 segundos, solo de lunes a sábado de 9:00 am a 7:45 pm. Lo que no alcance sigue solo el siguiente día a las 9:00 am. Los correos salen de 3 en 3. No se puede acelerar.</p>
    ${MSJ.grupos.includes("todas")?avisoTodas:""}
    <div class="eacc"><button class="bbtn line sm" type="button" data-msj-paso="3">Volver</button><button class="bbtn solid sm" type="submit">Enviar</button></div></form>`;
}
function pintarHistorial(){
  const h=(MSJ_DATOS&&MSJ_DATOS.historial)||[];
  const res=c=>[ (c.canales||[]).includes("whatsapp")?`${msjConteo(c,"whatsapp","enviada")} de ${c.total_whatsapp??msjConteo(c,"whatsapp","enviada")} WhatsApp`:"",
    (c.canales||[]).includes("correo")?`${msjConteo(c,"correo","enviada")} de ${c.total_correo??msjConteo(c,"correo","enviada")} correos`:""].filter(Boolean).join(" · ");
  $("#msjHistorial").innerHTML=`<h2>Mensajes enviados</h2>${h.length?`<ul class="msj-hist">${h.map(c=>`<li><div>
      <b>${esc(fechaMsj(c.enviada_en||c.creada))}</b> · ${esc(MSJ_ESTADO[c.estado]||c.estado)}${c.enviada_por?` · ${esc(c.enviada_por)}`:""}
      <small>${esc(res(c))}${c.n_enviar_igual?` · ${c.n_enviar_igual} con «Enviar igual»`:""}</small><span class="msj-extracto">${esc(c.texto.replace(/\s+/g," ").slice(0,90))}${c.texto.length>90?"…":""}</span></div>
      <button class="bbtn line sm" type="button" data-msj-ver="${c.id}">Ver</button></li>`).join("")}</ul>`:`<p class="note">Todavía no hay mensajes enviados.</p>`}`;
}
async function verMensaje(id){
  const r=await hacer("estudio_campana_detalle",{p_id:id}); if(!r) return;
  const c=r.campana, quien=[["Creado",c.creada_por],["probado",c.probada_por],["enviado",c.enviada_por],["pausado",c.pausada_por],["cancelado",c.cancelada_por]]
    .filter(x=>x[1]).map(x=>`${x[0]} por ${x[1]}`).join(", ");
  const linea=(canal,n)=>(c.canales||[]).includes(canal)?`<li><b>${n}</b><span>${msjConteo(c,canal,"enviada")} enviados · ${msjConteo(c,canal,"pendiente")+msjConteo(c,canal,"enviando")} pendientes · ${msjConteo(c,canal,"error")+msjConteo(c,canal,"omitida")+msjConteo(c,canal,"vencida")} fallidos</span></li>`:"";
  await pedir({titulo:`Mensaje del ${fechaMsj(c.enviada_en||c.creada)}`, ok:"Cerrar", no:"", html:`
    <p class="privacy">${esc(MSJ_ESTADO[c.estado]||c.estado)}.${quien?` ${esc(quien)}.`:""}</p>
    ${c.foto?`<img class="msj-foto" src="${esc(c.foto)}" alt="Foto del mensaje">`:""}
    ${c.asunto?`<p class="privacy"><b>Asunto del correo:</b> ${esc(c.asunto)}</p>`:""}
    <p class="msj-texto">${fmtWa(c.texto)}</p>
    <ul class="msj-conteo">${linea("whatsapp","WhatsApp")}${linea("correo","Correo")}</ul>
    ${r.fallidas.length?`<h3>No les llegó (${r.fallidas.length})</h3><ul class="lista">${r.fallidas.map(f=>`<li>${esc(f.nombre||"—")} · ${f.canal==="whatsapp"?"WhatsApp":"correo"}: ${esc(f.motivo)}</li>`).join("")}</ul>`:""}
    ${r.sin_whatsapp.length?`<p class="aviso-cargo">Números sin WhatsApp (ya quedaron marcados en su ficha; revísalos): ${esc(r.sin_whatsapp.join(", "))}</p>`:""}
    ${(r.enviar_igual||[]).length?`<p class="privacy">Enviado con «Enviar igual»${c.igual_por?` (lo marcó ${esc(c.igual_por)})`:""} a: ${esc(r.enviar_igual.join(", "))}.</p>`:""}
    <h3>Lo recibieron (${r.recibieron.length})</h3>
    <label class="fld">Nombres, uno por línea<textarea class="msj-copia" readonly rows="8">${esc(r.recibieron.join("\n"))}</textarea></label>
    <div class="eacc"><button class="bbtn line sm" type="button" data-copiar-lista>Copiar la lista</button></div>`, accion:()=>true});
}
// La foto: se reduce a 1080 px de ancho, sale como JPEG (sin los datos de la cámara) y se sube al bucket «mensajes»
async function subirFotoMensaje(file){
  if(!/^image\/(jpeg|png|webp)$/.test(file.type)&&!/\.(jpe?g|png|webp)$/i.test(file.name)) throw new Error("Elige una foto JPG, PNG o WebP.");
  if(file.size>25*1024*1024) throw new Error("La foto pesa demasiado (máximo 25 MB).");
  const bmp=await createImageBitmap(file).catch(()=>{ throw new Error("No se pudo leer la foto. Prueba con un JPG."); });
  const k=Math.min(1,1080/bmp.width), w=Math.round(bmp.width*k), h=Math.round(bmp.height*k);
  const cv=document.createElement("canvas"); cv.width=w; cv.height=h;
  const cx=cv.getContext("2d"); cx.fillStyle="#fff"; cx.fillRect(0,0,w,h); cx.drawImage(bmp,0,0,w,h);
  let blob=await new Promise(ok=>cv.toBlob(ok,"image/jpeg",.86));
  if(blob&&blob.size>1.8*1024*1024) blob=await new Promise(ok=>cv.toBlob(ok,"image/jpeg",.7));
  if(!blob) throw new Error("Este navegador no puede preparar la foto. Prueba en Chrome.");
  const hex=[...crypto.getRandomValues(new Uint8Array(16))].map(b=>b.toString(16).padStart(2,"0")).join("");
  const ruta=`campanas/${hoy().slice(0,7)}/${hex}.jpg`;
  const {error}=await sb.storage.from("mensajes").upload(ruta,blob,{contentType:"image/jpeg",upsert:false});
  if(error) throw new Error("No se pudo subir la foto. Revisa el internet e inténtalo de nuevo.");
  return `${CFG.sistema.url.replace(/\/+$/,"")}/storage/v1/object/public/mensajes/${ruta}`;
}
function leerPaso1(f){
  MSJ.texto=f.querySelector('[name="texto"]').value;   // tal cual: sin recortar espacios ni cambiar nada
  MSJ.canales=[v(f,"c_whatsapp")?"whatsapp":"",v(f,"c_correo")?"correo":""].filter(Boolean);
  MSJ.asunto=f.querySelector('[name="asunto"]').value;
}
function leerPaso3(f){
  MSJ.grupos=["activas","vencidas","todas","manual"].filter(g=>v(f,"g_"+g));
  MSJ.dias_vencida=Math.min(365,Math.max(1,parseInt(v(f,"dias"),10)||60));
}
async function guardarMsj(){
  const m=MSJ;
  const r=await hacer("estudio_campana_guardar",{p_id:m.id,p_texto:m.texto,p_asunto:m.asunto||null,p_foto:m.foto,
    p_canales:m.canales,p_grupos:m.grupos,p_dias:m.dias_vencida,p_ids:m.ids});
  if(!r) return false;
  const sel=m.ids; Object.assign(MSJ,msjDe(r.campana)); MSJ.ids=sel;
  return true;
}
const cuandoEs = f=>{ const r=f.querySelector('[name="cuando"]:checked'); return r?r.value:"ahora"; };   // v() lee el primer radio: aquí, el marcado
const cuandoMsj = f=>cuandoEs(f)==="luego"&&v(f,"dia")&&v(f,"hora")?new Date(msLV(v(f,"dia"),v(f,"hora"))).toISOString():null;
async function enviarMsj(f){
  const cuando=cuandoMsj(f);
  if(cuandoEs(f)==="luego"&&!cuando){ aviso("Elige el día y la hora.","mal"); return; }
  const d=await hacer("estudio_campana_destinatarias",{p_id:MSJ.id,p_cuando:cuando}); if(!d) return;
  const s=d.resumen, n=s.n_personas;
  const txt=`Vas a enviar a ${n} ${n===1?"clienta":"clientas"} (${s.n_whatsapp} por WhatsApp${MSJ.canales.includes("correo")?` y ${s.n_correo} por correo`:""}). ¿Enviar?`;
  const igual=(s.recientes||[]).filter(x=>x.enviar_igual&&x.recibe).map(x=>x.nombre);
  const ok=await pedir({titulo:"Confirmar el envío", ok:"Enviar", html:`<p><b>${esc(txt)}</b></p><p>${esc(estimacionTxt(d.estimacion))}</p>${d.aviso_todas?avisoTodas:""}
    ${igual.length?`<p class="aviso-cargo">Con «Enviar igual» (recibieron otro mensaje hace poco): ${esc(igual.join(", "))}.</p>`:""}`,
    accion:async()=>{ const r=await hacer("estudio_campana_enviar",{p_id:MSJ.id,p_cuando:cuando},{dlg:true}); if(!r) return null; if(r.ok===false) return r.mensaje; return true; }});
  if(!ok) return;
  listo(cuando?"Mensaje programado":"Mensaje en camino");
  MSJ=msjNuevo(); MSJ_RES=null; MSJ_PASO=1; MSJ_SEL.clear();
  cargarMensajes();
}
async function accionMsj(a){
  const c=MSJ_DATOS&&MSJ_DATOS.activa;
  if(a==="probar"){
    if(!await guardarMsj()) return;
    const r=await hacer("estudio_campana_probar",{p_id:MSJ.id}); if(!r) return;
    Object.assign(MSJ,{probada:!!r.campana.probada});
    listo(`Prueba enviada (${r.enviados}): revisa tu WhatsApp y tu correo`); pintarNuevo(); return;
  }
  if(!c) return;
  if(a==="pausar"){ const r=await hacer("estudio_campana_pausar",{p_id:+c.id}); if(r){ listo("Mensaje en pausa"); cargarMensajes(); } return; }
  if(a==="reanudar"){ const r=await hacer("estudio_campana_reanudar",{p_id:+c.id}); if(r){ listo("Mensaje reanudado"); cargarMensajes(); } return; }
  if(a==="cancelar"){
    const ok=await pedir({titulo:"Cancelar lo pendiente", ok:"Cancelar lo pendiente", no:"Volver", peligro:true,
      html:`<p>Lo que todavía no salió ya no se envía. Lo enviado no se toca.</p>`,
      accion:async()=>{ const r=await hacer("estudio_campana_cancelar",{p_id:+c.id},{dlg:true}); if(!r) return null; if(r.ok===false) return r.mensaje; return true; }});
    if(ok){ listo("Se canceló lo pendiente"); cargarMensajes(); }
  }
}
function eventosMensajes(){
  document.addEventListener("click",e=>{ if(e.target.closest("[data-ir-mensajes]")) abrirTab("mensajes"); });
  $("#dlg").addEventListener("click",e=>{ const b=e.target.closest("[data-copiar-lista]"); if(!b) return;
    const t=$("#dlg .msj-copia"); if(!t) return;
    (navigator.clipboard?navigator.clipboard.writeText(t.value):Promise.reject()).then(()=>listo("Lista copiada"),()=>{ t.select(); listo("Selecciona y copia la lista"); }); });
  const p=$("#p-mensajes");
  p.addEventListener("click",async e=>{
    const b=e.target.closest("button"); if(!b) return;
    if(b.dataset.msj){ accionMsj(b.dataset.msj); return; }
    if(b.dataset.msjVer){ verMensaje(+b.dataset.msjVer); return; }
    if(b.dataset.msjPaso){
      const ir=+b.dataset.msjPaso;
      if(ir===3&&!MSJ.probada) return;
      if(ir===4&&!MSJ_RES) return;
      MSJ_PASO=ir; pintarNuevo(); $("#msjNuevo").scrollIntoView({block:"start"}); return;
    }
    if(b.hasAttribute("data-msj-nombre")){
      const t=$("#msjF1 [name=texto]"); const i=t.selectionStart??t.value.length, j=t.selectionEnd??i;
      t.setRangeText("{nombre}",i,j,"end"); t.focus(); t.dispatchEvent(new Event("input",{bubbles:true})); return;
    }
    if(b.hasAttribute("data-msj-quitar-foto")){ leerPaso1($("#msjF1")); MSJ.foto=null; pintarNuevo(); return; }
    if(b.hasAttribute("data-msj-tel")){ YO.whatsapp_prueba=null; pintarNuevo(); const t=$("#msjTel [name=tel]"); if(t) t.focus(); return; }
    if(b.dataset.msjQuitar){ MSJ.ids=MSJ.ids.filter(x=>x!==+b.dataset.msjQuitar); pintarSeleccion();
      const c=$(`#msjBusca [data-msj-elegir="${b.dataset.msjQuitar}"]`); if(c) c.checked=false; }
  });
  p.addEventListener("input",e=>{
    if(e.target.matches("#msjF1 [name=texto]")){ const max=MSJ.foto?1000:4000, n=e.target.value.length;
      $("#msjCntN").textContent=`${n} de ${max} letras`; }
    if(e.target.matches("#msjF3 [name=buscar]")) buscarParaMensaje(e.target.value);
  });
  p.addEventListener("change",async e=>{
    const t=e.target;
    if(t.matches("#msjF1 [name=c_correo]")){ $("#msjF1 [data-asunto]").hidden=!t.checked; return; }
    if(t.matches("#msjF1 [name=foto]")&&t.files&&t.files[0]){
      const err=$("#msjFotoErr"); err.hidden=true; t.disabled=true;
      try{ leerPaso1($("#msjF1")); MSJ.foto=await subirFotoMensaje(t.files[0]); pintarNuevo(); listo("Foto lista"); }
      catch(x){ err.textContent=x.message; err.hidden=false; t.disabled=false; }
      return;
    }
    if(t.matches("#msjF3 [name=g_todas]")){ $("#msjF3 [data-aviso-todas]").hidden=!t.checked; }
    if(t.matches("#msjF3 [name=g_manual]")){ $("#msjF3").parentNode.querySelector("[data-manual]").hidden=!t.checked; }
    if(t.dataset.msjElegir){ const id=+t.dataset.msjElegir;
      if(t.checked){ if(!MSJ.ids.includes(id)) MSJ.ids.push(id); MSJ_SEL.set(id,t.dataset.nombre); } else MSJ.ids=MSJ.ids.filter(x=>x!==id);
      pintarSeleccion(); }
    if(t.dataset.msjIgual){
      const ids=[...document.querySelectorAll("#msjResumen [data-msj-igual]:checked")].map(x=>+x.dataset.msjIgual);
      const max=(MSJ_RES&&MSJ_RES.enviar_igual&&MSJ_RES.enviar_igual.max)||5;
      if(ids.length>max){ t.checked=false; aviso(`Como mucho ${max} clientas con «Enviar igual» por mensaje.`,"mal"); return; }
      document.querySelectorAll("#msjResumen [data-msj-igual]").forEach(x=>{ x.disabled=true; });
      const ok=await hacer("estudio_campana_enviar_igual",{p_id:MSJ.id,p_ids:ids});
      const r=await hacer("estudio_campana_destinatarias",{p_id:MSJ.id});
      if(r){ MSJ_RES=r; pintarResumen(r); }
      if(ok) listo(t.checked?"Le llegará igual":"Quitado «Enviar igual»");
      return;
    }
    if(t.matches("#msjF3 input")) $("#msjResumen").innerHTML="";
    if(t.matches("#msjF4 input")){
      const f=$("#msjF4"); f.querySelector("[data-luego]").hidden=cuandoEs(f)!=="luego";
      const d=await hacer("estudio_campana_destinatarias",{p_id:MSJ.id,p_cuando:cuandoMsj(f)});
      if(d){ MSJ_RES=d; $("#msjEstim").textContent=estimacionTxt(d.estimacion); }
    }
  });
  p.addEventListener("submit",async e=>{
    const f=e.target; e.preventDefault();
    if(f.id==="msjF1"){
      leerPaso1(f);
      if(!MSJ.texto.trim()){ aviso("Escribe el mensaje.","mal"); return; }
      if(!MSJ.canales.length){ aviso("Elige WhatsApp, correo o los dos.","mal"); return; }
      if(await guardarMsj()){ aviso(""); MSJ_PASO=2; pintarNuevo(); }
      return;
    }
    if(f.id==="msjTel"){
      const r=await hacer("estudio_guardar_whatsapp_prueba",{p_whatsapp:v(f,"tel")});
      if(r){ YO.whatsapp_prueba=r.whatsapp_prueba; listo("WhatsApp de prueba guardado"); pintarNuevo(); }
      return;
    }
    if(f.id==="msjF3"){
      leerPaso3(f);
      if(!MSJ.grupos.length){ aviso("Elige a quién se envía.","mal"); return; }
      if(MSJ.grupos.includes("manual")&&!MSJ.ids.length){ aviso("Marca al menos una clienta.","mal"); return; }
      if(!await guardarMsj()) return;
      const r=await hacer("estudio_campana_destinatarias",{p_id:MSJ.id}); if(!r) return;
      aviso(""); MSJ_RES=r; pintarResumen(r); return;
    }
    if(f.id==="msjF4") enviarMsj(f);
  });
}

function eventos(){
  $("#fEntrar").addEventListener("submit",login);
  $("#eOlvido").addEventListener("click",olvido);
  $("#fNueva").addEventListener("submit",nuevaClave);
  $("#cambiarClave").addEventListener("click",cambiarClave);
  $("#seguridad").addEventListener("click",seguridad);
  $("#fCodigo").addEventListener("submit",confirmarCodigo);
  $("#eCodSalir").addEventListener("click",async()=>{ await sb.auth.signOut().catch(()=>{}); aviso(""); mostrarEntrar(); });
  $("#fIng").addEventListener("submit",e=>{ e.preventDefault(); cargarIngresos(); });
  $("#fAsis").addEventListener("submit",e=>{ e.preventDefault(); verAsistencia(); });
  $("#aCsv").addEventListener("click",()=>{ const f=filtrosAsis(); if(!f.p_desde||!f.p_hasta||f.p_hasta<f.p_desde){ aviso("Revisa las fechas.","mal"); return; } csvAsistencia(f); });
  $("#asistencia").addEventListener("click",e=>{ const b=e.target.closest("[data-ir-clase]"); if(b) irAClase(b.dataset.irClase,b.dataset.fecha); });
  $("#iExp").addEventListener("click",exportarIngresos);
  // §71: «complétalos en Pagos» abre Pagos con las mismas fechas y solo los que les falta la fecha o la forma
  $("#ingresos").addEventListener("click",e=>{ if(!e.target.closest("[data-ir-pagos]")) return;
    $("#pDesde").value=$("#iDesde").value; $("#pHasta").value=$("#iHasta").value; $("#pFalta").checked=true; abrirTab("pagos"); });
  $("#salir").addEventListener("click",async()=>{ await sb.auth.signOut().catch(()=>{}); aviso("Saliste del área del estudio."); mostrarEntrar(); });
  $("#tabs").addEventListener("click",e=>{ const t=e.target.closest('[role="tab"]'); if(t) abrirTab(t.id.slice(2)); });
  $("#tabs").addEventListener("keydown",e=>{ const d=e.key==="ArrowRight"?1:e.key==="ArrowLeft"?-1:0; if(!d) return;
    e.preventDefault();   // la flecha no debe desplazar además la fila de pestañas
    const tabs=[...document.querySelectorAll('#tabs [role="tab"]')], i=tabs.findIndex(t=>t.getAttribute("aria-selected")==="true"), n=tabs[(i+d+tabs.length)%tabs.length];
    abrirTab(n.id.slice(2)); n.focus({preventScroll:true}); verTabActiva(); });
  // Clases
  $("#ocuAct").addEventListener("click",cargarOcupacion);
  $("#cPrev").addEventListener("click",()=>{ cWeek--; cSel=null; cargarSemana(); });
  $("#cNext").addEventListener("click",()=>{ cWeek++; cSel=null; cargarSemana(); });
  $("#cInst").addEventListener("change",()=>{ cSel=null; pintarSemana(); const s=SEM.find(filtroInst); cSel=s?s.id:null; pintarSemana(); if(cSel) cargarClase(cSel); else $("#cDet").innerHTML=""; });
  $("#cList").addEventListener("click",e=>{ const b=e.target.closest("[data-s]"); if(!b) return; cSel=+b.dataset.s; pintarSemana(); cargarClase(cSel);
    $(`#cList [data-s="${cSel}"]`).focus(); if(matchMedia("(max-width:899px)").matches) $("#cDet").scrollIntoView({block:"start"}); });
  $("#cDet").addEventListener("click",e=>{
    const a=e.target.closest("[data-asis]"); if(a&&!a.disabled){ marcarAsistencia(a); return; }
    const c=e.target.closest("[data-cancel]"); if(c){ cancelarReserva(+c.dataset.cancel,c.dataset.nombre); return; }
    const ed=e.target.closest("[data-editar]"); if(ed){ editarReserva(+ed.dataset.editar); return; }
    const pg=e.target.closest("[data-pago]"); if(pg){ cambiarPago(+pg.dataset.pago); return; }
    const fj=e.target.closest("[data-fijar]"); if(fj){ dejarFijo(+fj.dataset.fijar); return; }
    const vf=e.target.closest("[data-ver-ficha]"); if(vf){ abrirTab("clientas"); abrirFicha(+vf.dataset.verFicha); return; }
    const x=e.target.closest("[data-a]"); if(x) accionClase(x.dataset.a);
  });
  $("#cEspecial").addEventListener("click",()=>claseEspecial());
  // §70: «Fijos que se quedan sin reserva», arriba en Clases
  $("#cSinRes").addEventListener("click",e=>{
    const rn=e.target.closest("[data-renovar]"); if(rn){ renovar(rn.dataset.renovar,rn.dataset.hasta,rn.dataset.nombre,{alTerminar:recargarClase}); return; }
    const vf=e.target.closest("[data-ver-ficha]"); if(vf){ abrirTab("clientas"); abrirFicha(+vf.dataset.verFicha); }
  });
  $("#icsSemana").addEventListener("click",icsSemana);
  // Clientas
  $("#qCli").addEventListener("input",()=>{ clearTimeout(qT); qT=setTimeout(buscarClientas,300); });
  $("#fCliFiltro").addEventListener("change",buscarClientas);
  $("#p-clientas").addEventListener("change",e=>{ const c=e.target.closest("[data-correo-no-entrega]"); if(c) marcarCorreo(c);
    const p=e.target.closest("[data-no-promociones]"); if(p) marcarPromociones(p); });
  $("#nuevaCli").addEventListener("click",nuevaClienta);
  $("#p-clientas").addEventListener("change",e=>{ const s=e.target.closest("[data-ctrl]"); if(s&&CTRL){ ctrlF[s.dataset.ctrl]=s.value; pintarControl(); const n=$(`#control [data-ctrl="${s.dataset.ctrl}"]`); if(n) n.focus(); } });
  $("#p-clientas").addEventListener("click",e=>{
    if(e.target.closest("[data-renovar-todas]")){ renovarTodas(); return; }
    if(e.target.closest("[data-exp-control]")){ exportarControl(); return; }
    if(e.target.closest("[data-importar]")){ importarMembresias(); return; }
    const wr=e.target.closest("[data-wa-reintentar]"); if(wr){ reintentarWhatsapp(+wr.dataset.waReintentar); return; }
    const t=e.target.closest("[data-ficha],[data-renovar],[data-fijo],[data-quitar-fijo],[data-editar-fijo],[data-mem],[data-cancel-mem],[data-borrar],[data-cobro-mem]"); if(!t) return;
    const d=t.dataset;
    if(d.cobroMem) cobrarConTarjeta({p_membresia_id:+d.cobroMem});
    else if(d.renovar) renovar(d.renovar,d.hasta,d.nombre);
    else if(d.ficha) abrirFicha(+d.ficha);
    else if(d.fijo) agregarFijo(d.fijo);
    else if(d.quitarFijo) quitarFijo(d.quitarFijo);
    else if(d.editarFijo) editarFijo(+d.editarFijo);
    else if(d.mem) membresia(d.mem);
    else if(d.cancelMem) cancelarMem(d.cancelMem);
    else if(d.borrar) borrarDatos(d.borrar);
  });
  $("#p-clientas").addEventListener("submit",e=>{ if(e.target.id==="fCli"){ e.preventDefault(); guardarCli(e.target); } });
  // Pagos (§71): los filtros se aplican solos
  $("#fPagos").addEventListener("submit",e=>{ e.preventDefault(); cargarPagos(); });
  $("#fPagos").addEventListener("change",e=>{ if(e.target.id!=="pBuscar") cargarPagos(); });
  $("#pBuscar").addEventListener("input",()=>{ clearTimeout(pT); pT=setTimeout(cargarPagos,350); });
  $("#pCsv").addEventListener("click",exportarPagos);
  $("#pagos").addEventListener("click",e=>{
    const c=e.target.closest("[data-corregir]"); if(c){ corregirPago(+c.dataset.corregir); return; }
    if(e.target.closest("[data-ver-faltan]")){ $("#pFalta").checked=true; cargarPagos(); }
  });
  // Cobros
  $("#p-cobros").addEventListener("click",e=>{
    const rv=e.target.closest("[data-rev]"); if(rv){ revisarPago(+rv.dataset.id,rv.dataset.rev,rv.dataset.q); return; }
    const p=e.target.closest("[data-pagar]"); if(p){ pagar(p.dataset.pagar,p.dataset.q,false); return; }
    const c=e.target.closest("[data-cortesia]"); if(c){ pagar(c.dataset.cortesia,c.dataset.q,true); return; }
    const g=e.target.closest("[data-cargo]"); if(g){ cargo(g.dataset.r,g.dataset.cargo,g.dataset.q); return; }
    const en=e.target.closest("[data-enlace]"); if(en){ enlace(en.dataset.id,en.dataset.enlace,en.dataset.q); return; }
    const cp=e.target.closest("[data-copiar]"); if(cp){ copiar(cp.dataset.copiar,cp.dataset.que); return; }
    const cr=e.target.closest("[data-cobro-reserva]"); if(cr){ cobrarConTarjeta({p_reserva_id:+cr.dataset.cobroReserva},cargarCobros); return; }
    const tr=e.target.closest("[data-transf]"); if(tr){ revisarTransf(tr.dataset.id,tr.dataset.transf,tr.dataset.q,tr.dataset.m); return; }
    const fo=e.target.closest("[data-foto]"); if(fo){ verComprobante(fo.dataset.foto,fo.dataset.q); return; }
    const pm=e.target.closest("[data-pagar-mem]"); if(pm){ pagarMembresia(pm.dataset.pagarMem,pm.dataset.q,false); return; }
    const cm=e.target.closest("[data-cortesia-mem]"); if(cm){ pagarMembresia(cm.dataset.cortesiaMem,cm.dataset.q,true); return; }
    const tm=e.target.closest("[data-cobro-mem2]"); if(tm) cobrarConTarjeta({p_membresia_id:+tm.dataset.cobroMem2},cargarCobros);
  });
  // Avisos y ajustes
  $("#p-avisos").addEventListener("change",e=>{ if(e.target.dataset.sw) interruptor(e.target); if(e.target.matches("[data-cola-filtro]")){ pintarCola(); const s=$("#avCola [data-cola-filtro]"); if(s) s.focus(); } });
  $("#p-avisos").addEventListener("click",e=>{ if(e.target.closest("[data-reanudar]")) reanudarWhatsapp(); if(e.target.closest("[data-miembros-prueba]")) pruebaMiembros();
    if(e.target.closest("[data-rec-prueba]")) pruebaRecordatorio(); });
  $("#p-avisos").addEventListener("input",e=>{ if(e.target.closest("[data-miembros]")) previaMiembros(); });
  $("#p-avisos").addEventListener("submit",e=>{ const f=e.target.closest("[data-miembros]"); if(f){ e.preventDefault(); enviarMiembros(f); } });
  $("#ajustes").addEventListener("submit",e=>{ const f=e.target.closest("[data-aj]"); if(f){ e.preventDefault(); guardarAjustes(f); } });
  $("#ajustes").addEventListener("click",e=>{ const h=e.target.closest("[data-hor]"); if(h){ editarHorario(h.dataset.hor); return; }
    const p=e.target.closest("[data-per]"); if(p) editarPersonal(p.dataset.per); });
  // Exportar
  $("#xQue").addEventListener("change",()=>{ $("#xFechas").hidden=!["reservas","ingresos","asistencia"].includes($("#xQue").value); });
  $("#iDesde").value=primeroDeMes(sumarMeses(hoy(),-5)); $("#iHasta").value=hoy();
  $("#xDesde").value=sumar(hoy(),-30); $("#xHasta").value=sumar(hoy(),30);
  $("#fExp").addEventListener("submit",exportar);
  eventosComunidad();
  eventosNinas();
  eventosForo();
  eventosMensajes();
}

/* =========================================================
   COMUNIDAD (dueña y asistente): publicaciones, apuntadas, comentarios y aviso por correo.
   Se ve con data/config.json → sistema.comunidad = true (después de aplicar la migración).
   Fotos: se re-codifican aquí a WebP (máx. 1600 px, sin metadatos: el canvas no copia el EXIF
   ni la ubicación) y se suben al bucket público «comunidad».
   ========================================================= */
const conComunidad = ()=>!!(CFG&&CFG.sistema&&CFG.sistema.comunidad===true);
let PUBS=[];
const TIPO_PUB={actividad:"Actividad",anuncio:"Anuncio",foto:"Foto"}, EST_PUB={borrador:"Borrador",publicada:"Publicada",archivada:"Archivada"};
const fotoUrl = f=>f.ruta?`${CFG.sistema.url.replace(/\/+$/,"")}/storage/v1/object/public/comunidad/${f.ruta}`:f.src;
function cuerpoHtml(t){
  return String(t||"").replace(/\r/g,"").split(/\n{2,}/).map(b=>{
    const ls=b.split("\n"), neg=s=>esc(s).replace(/\*\*(.+?)\*\*/g,"<b>$1</b>");
    return ls.every(l=>/^\s*-\s+/.test(l))?`<ul>${ls.map(l=>`<li>${neg(l.replace(/^\s*-\s+/,""))}</li>`).join("")}</ul>`:`<p>${ls.map(neg).join("<br>")}</p>`;
  }).join("");
}
async function cargarComunidad(){
  const r=await hacer("estudio_publicaciones",{}); if(!r) return;
  PUBS=r.publicaciones||[];
  $("#comAvisosEst").textContent="Las actividades se ven en la página de la comunidad; desde el área no se avisa por correo.";
  $("#comLista").innerHTML=PUBS.length?PUBS.map(p=>`<li>
      <div><b>${esc(p.titulo)}</b> <span class="note">${esc(TIPO_PUB[p.tipo])} · ${esc(EST_PUB[p.estado])}${p.visibilidad==="comunidad"?" · solo comunidad":""}</span>
        <small>${p.fecha?esc(p.fecha_larga)+(p.hora?` · ${esc(p.hora)}`:""):""}${p.tipo==="actividad"?` · ${p.apuntadas}${p.cupo?` de ${p.cupo}`:""} apuntadas${p.en_espera?` · ${p.en_espera} en espera`:""}`:""}${p.comentarios_pendientes?` · ${p.comentarios_pendientes} comentarios por revisar`:""}${p.avisada_en?" · ya avisada por correo":""}</small></div>
      <div class="eacc">
        <button class="bbtn line sm" type="button" data-pub-editar="${p.id}">Editar</button>
        ${p.estado!=="publicada"?`<button class="bbtn solid sm" type="button" data-pub-estado="publicada" data-id="${p.id}">Publicar</button>`:`<button class="bbtn line sm" type="button" data-pub-estado="archivada" data-id="${p.id}">Archivar</button>`}
        ${p.estado==="archivada"?`<button class="bbtn line sm" type="button" data-pub-estado="borrador" data-id="${p.id}">Volver a borrador</button>`:""}
        ${p.tipo==="actividad"?`<button class="bbtn line sm" type="button" data-pub-apuntadas="${p.id}">Quién se apuntó</button>`:""}

      </div></li>`).join(""):`<li class="empty-state">Todavía no hay publicaciones. Crea la primera con «Nueva publicación».</li>`;
  const c=await hacer("estudio_comentarios",{p_estado:"pendiente"});
  const cs=(c&&c.comentarios)||[];
  $("#comComent").innerHTML=cs.length?cs.map(m=>`<li><div><b>${esc(m.nombre)}</b> en «${esc(m.publicacion)}»<small>${esc(m.texto)}</small></div>
      <div class="eacc"><button class="bbtn solid sm" type="button" data-com="aprobado" data-id="${m.id}">Aprobar</button><button class="bbtn line sm" type="button" data-com="rechazado" data-id="${m.id}">Rechazar</button></div></li>`).join("")
    :`<li class="empty-state">No hay comentarios por revisar.</li>`;
}
// Re-codificar una foto a WebP (sin metadatos) y subirla
async function subirFoto(file){
  if(!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type)&&!/\.(jpe?g|png|webp|heic)$/i.test(file.name)) throw new Error("Elige una foto (JPG, PNG o WebP).");
  if(file.size>25*1024*1024) throw new Error("La foto pesa demasiado (máximo 25 MB).");
  const bmp=await createImageBitmap(file).catch(()=>{ throw new Error("No se pudo leer la foto. Prueba con un JPG."); });
  const k=Math.min(1,1600/Math.max(bmp.width,bmp.height)), w=Math.round(bmp.width*k), h=Math.round(bmp.height*k);
  const cv=document.createElement("canvas"); cv.width=w; cv.height=h; cv.getContext("2d").drawImage(bmp,0,0,w,h);
  let blob=await new Promise(ok=>cv.toBlob(ok,"image/webp",.82));
  if(!blob||blob.type!=="image/webp") throw new Error("Este navegador no puede preparar la foto. Prueba en Chrome.");
  if(blob.size>1.5*1024*1024) blob=await new Promise(ok=>cv.toBlob(ok,"image/webp",.65));
  const hex=[...crypto.getRandomValues(new Uint8Array(16))].map(b=>b.toString(16).padStart(2,"0")).join("");
  const ruta=`${hoy().slice(0,7)}/${hex}.webp`;
  const {error}=await sb.storage.from("comunidad").upload(ruta,blob,{contentType:"image/webp",upsert:false});
  if(error) throw new Error("No se pudo subir la foto. Revisa el internet e inténtalo de nuevo.");
  return ruta;
}
function vistaPrevia(f,fotos){
  const v=k=>f.querySelector(`[name="${k}"]`).value;
  const act=v("tipo")==="actividad";
  return `<div class="pv-pub"><p class="note">Así se verá en la página Comunidad:</p>
    <h3>${esc(v("titulo")||"Sin título")}</h3>${act?`<p class="privacy">${esc([v("fecha"),v("hora"),v("lugar"),v("precio")?NB.money(+v("precio")):"Gratis",v("cupo")?`${v("cupo")} lugares`:""].filter(Boolean).join(" · "))}</p>`:""}
    ${cuerpoHtml(v("cuerpo"))}${fotos.map(x=>`<img src="${esc(fotoUrl(x))}" alt="${esc(x.alt)}" style="max-width:120px;border-radius:12px;margin:4px">`).join("")}</div>`;
}
async function editarPublicacion(p){
  p=p||{tipo:"actividad",titulo:"",cuerpo:"",fotos:[],visibilidad:"publica",permite_comentarios:false};
  let fotos=(p.fotos||[]).map(x=>({...x}));
  const ctl=new AbortController(), sig={signal:ctl.signal};   // el formulario del diálogo se reutiliza: los oyentes se van al cerrar
  const pintarFotos=f=>{ f.querySelector("[data-fotos]").innerHTML=fotos.map((x,i)=>`<div class="two"><img src="${esc(fotoUrl(x))}" alt="" style="width:72px;height:90px;object-fit:cover;border-radius:10px">
      <label class="fld">Descripción de la foto (para quien no la ve)<input data-alt="${i}" value="${esc(x.alt||"")}" maxlength="200"></label>
      <button class="bbtn line sm" type="button" data-quitar="${i}">Quitar</button></div>`).join(""); };
  const ok=await pedir({titulo:p.id?"Editar publicación":"Nueva publicación", ok:"Guardar",
    html:`<label class="fld">Tipo<select name="tipo">${Object.entries(TIPO_PUB).map(([k,n])=>`<option value="${k}" ${p.tipo===k?"selected":""}>${n}</option>`).join("")}</select></label>
      <label class="fld">Título<input name="titulo" maxlength="120" value="${esc(p.titulo)}" required></label>
      <div class="fld">Texto <span class="privacy">(**negrita** y listas empezando la línea con «- »)</span>
        <div class="eacc"><button class="bbtn line sm" type="button" data-fmt="b"><b>Negrita</b></button><button class="bbtn line sm" type="button" data-fmt="l">Lista</button></div>
        <textarea name="cuerpo" rows="6" maxlength="4000">${esc(p.cuerpo||"")}</textarea></div>
      <div data-act>
        <div class="two"><label class="fld">Fecha<input type="date" name="fecha" value="${esc(p.fecha||"")}"></label><label class="fld">Hora<input type="time" name="hora" value="${esc(p.hora||"")}"></label></div>
        <label class="fld">Lugar<input name="lugar" maxlength="120" value="${esc(p.lugar||"")}"></label>
        <div class="two"><label class="fld">Cupo (vacío: sin límite)<input type="number" min="1" max="500" name="cupo" value="${p.cupo||""}"></label><label class="fld">Precio RD$ (vacío: gratis)<input type="number" min="0" step="50" name="precio" value="${p.precio??""}"></label></div>
      </div>
      <label class="fld">Quién la ve<select name="visibilidad"><option value="publica" ${p.visibilidad!=="comunidad"?"selected":""}>Todo el mundo</option><option value="comunidad" ${p.visibilidad==="comunidad"?"selected":""}>Solo la comunidad (clientas con cuenta)</option></select></label>
      <label class="chk"><input type="checkbox" name="comentarios" ${p.permite_comentarios?"checked":""}> Permitir comentarios (cada uno se aprueba aquí antes de verse)</label>
      <div class="two"><label class="fld">Botón de WhatsApp (opcional)<input name="boton" maxlength="60" value="${esc(p.boton||"")}" placeholder="Pregunta por tu fiesta"></label><label class="fld">Mensaje que se escribe<input name="mensaje" maxlength="400" value="${esc(p.mensaje||"")}"></label></div>
      <label class="fld">Fotos (hasta 6; se preparan en WebP sin datos de ubicación)<input type="file" name="foto" accept="image/*" multiple></label>
      <div data-fotos></div><p class="note" data-subiendo hidden aria-live="polite"></p>
      <div data-prev aria-live="polite"></div>
      <p class="privacy">Recuerda: fotos solo con el fondo beige y sin hombres.</p>`,
    alAbrir:f=>{
      const act=()=>{ f.querySelector("[data-act]").hidden=f.querySelector('[name="tipo"]').value!=="actividad"; };
      const prev=()=>{ f.querySelector("[data-prev]").innerHTML=vistaPrevia(f,fotos); };
      act(); pintarFotos(f); prev();
      f.addEventListener("input",e=>{ if(e.target.dataset.alt!=null) fotos[+e.target.dataset.alt].alt=e.target.value; act(); prev(); },sig);
      f.addEventListener("change",async e=>{
        if(e.target.name!=="foto") return;
        const st=f.querySelector("[data-subiendo]"), fs=[...e.target.files].slice(0,6-fotos.length);
        for(const [i,file] of fs.entries()){
          st.hidden=false; st.textContent=`Preparando foto ${i+1} de ${fs.length}…`;
          try{ fotos.push({ruta:await subirFoto(file),alt:""}); }catch(x){ st.textContent=x.message; e.target.value=""; return; }
        }
        st.textContent=fs.length?"Listo. Escribe la descripción de cada foto.":""; e.target.value=""; pintarFotos(f); prev();
      },sig);
      f.addEventListener("click",e=>{
        const q=e.target.closest("[data-quitar]"); if(q){ fotos.splice(+q.dataset.quitar,1); pintarFotos(f); prev(); return; }
        const fm=e.target.closest("[data-fmt]"); if(!fm) return;
        const ta=f.querySelector('[name="cuerpo"]'), a=ta.selectionStart, b=ta.selectionEnd, sel=ta.value.slice(a,b);
        const nuevo=fm.dataset.fmt==="b"?`**${sel||"texto"}**`:(sel||"elemento").split("\n").map(l=>"- "+l.replace(/^\s*-\s+/,"")).join("\n");
        ta.setRangeText(nuevo,a,b,"end"); ta.focus(); prev();
      },sig);
    },
    accion:async f=>{
      const v=k=>f.querySelector(`[name="${k}"]`).value.trim();
      if(v("titulo").length<3) return "El título debe tener al menos 3 letras.";
      if(v("tipo")==="actividad"&&!v("fecha")) return "Una actividad necesita su fecha.";
      if(fotos.some(x=>(x.alt||"").trim().length<3)) return "Escribe la descripción de cada foto (lo que se ve en ella).";
      if(!!v("boton")!==!!v("mensaje")) return "Si pones un botón de WhatsApp, escribe su texto y el mensaje.";
      const act=v("tipo")==="actividad";
      const r=await hacer("estudio_guardar_publicacion",{p_id:p.id||null,p_tipo:v("tipo"),p_titulo:v("titulo"),p_cuerpo:f.querySelector('[name="cuerpo"]').value,
        p_fotos:fotos.map(x=>x.ruta?{ruta:x.ruta,alt:x.alt.trim()}:{src:x.src,alt:x.alt.trim()}),
        p_fecha:act?v("fecha")||null:null,p_hora:act?v("hora")||null:null,p_lugar:act?v("lugar")||null:null,
        p_cupo:act&&v("cupo")?+v("cupo"):null,p_precio:act&&v("precio")!==""?+v("precio"):null,
        p_visibilidad:v("visibilidad"),p_comentarios:f.querySelector('[name="comentarios"]').checked,p_boton:v("boton")||null,p_mensaje:v("mensaje")||null},{dlg:true});
      if(!r) return "No hay conexión con la base de datos.";
      if(r.ok===false) return r.mensaje||"Revisa los datos.";
      return true;
    }});
  ctl.abort();
  if(ok){ listo(p.id?"Publicación guardada":"Publicación guardada como borrador: publícala cuando esté lista."); cargarComunidad(); }
}
async function verApuntadas(id){
  const p=PUBS.find(x=>x.id===id); const r=await hacer("estudio_apuntadas",{p_id:id}); if(!r) return;
  const a=r.apuntadas||[], E={apuntada:"Apuntada",espera:"En espera",cancelada:"Canceló"};
  await pedir({titulo:`Quién se apuntó · ${p?p.titulo:""}`, ok:"Descargar CSV", no:"Cerrar",
    html:a.length?`<ul class="pays">${a.map(x=>`<li><div><b>${esc(x.nombre)}</b> <span class="note">${esc(E[x.estado]||x.estado)}</span><small>${esc(x.telefono||"")} · ${esc(x.correo||"")}</small></div></li>`).join("")}</ul>`:`<p class="privacy">Todavía nadie se apuntó.</p>`,
    accion:async()=>{ descargarCsv("apuntadas",a.map(x=>({...x,estado:E[x.estado]||x.estado})),`bale-apuntadas-${id}-${hoy()}.csv`); return true; }});
}
function eventosComunidad(){
  $("#comNueva").addEventListener("click",()=>editarPublicacion(null));
  $("#p-comunidad").addEventListener("click",async e=>{
    const b=e.target.closest("button"); if(!b) return;
    if(b.dataset.pubEditar){ editarPublicacion(PUBS.find(x=>x.id===+b.dataset.pubEditar)); return; }
    if(b.dataset.pubEstado){ const r=await hacer("estudio_publicacion_estado",{p_id:+b.dataset.id,p_estado:b.dataset.pubEstado}); if(r){ listo({publicada:"Publicada",archivada:"Archivada",borrador:"Pasó a borrador"}[b.dataset.pubEstado]); cargarComunidad(); } return; }
    if(b.dataset.pubApuntadas){ verApuntadas(+b.dataset.pubApuntadas); return; }
    if(b.dataset.com){ const r=await hacer("estudio_moderar_comentario",{p_id:+b.dataset.id,p_estado:b.dataset.com}); if(r){ listo(b.dataset.com==="aprobado"?"Comentario aprobado":"Comentario rechazado"); cargarComunidad(); } }
  });
}

/* =========================================================
   CONVERSACIÓN DE ALUMNAS: moderar (dueña y asistente; 13/11/2026, DECISIONES §44)
   ========================================================= */
let FORO=null;
const cuandoForo = iso=>new Date(iso).toLocaleString("es-DO",{timeZone:TZ,day:"numeric",month:"short",hour:"numeric",minute:"2-digit"});
async function cargarForo(){
  const r=await hacer("estudio_foro",{}); if(!r) return;
  FORO=r;
  const item=(tipo,x)=>`<div><b>${esc(x.autor)}</b>${x.fijado?" · fijado":""}${x.reportes?` · <span class="rev">${x.reportes} ${x.reportes===1?"reporte":"reportes"}</span>`:""}
      <small>${esc(cuandoForo(x.creado))}${x.borra_en_dias!=null?` · se borra en ${x.borra_en_dias} días`:""}${x.clienta_id?` · clienta ${x.clienta_id}`:""}</small><p class="rescom">${esc(x.texto)}</p></div>
    <div class="eacc">${tipo==="post"?`<button class="bbtn line sm" type="button" data-foro-mod="${x.fijado?"desfijar":"fijar"}" data-tipo="post" data-id="${x.id}">${x.fijado?"Quitar fijado":"Fijar"}</button>`:""}
      <button class="bbtn line sm peligro" type="button" data-foro-mod="borrar" data-tipo="${tipo}" data-id="${x.id}">Borrar</button>
      ${x.clienta_id?`<button class="bbtn line sm" type="button" data-foro-susp="${x.clienta_id}" data-nombre="${esc(x.autor)}">Suspender</button>`:""}</div>`;
  $("#foroEst").innerHTML=`<div class="ebox"><h2>Conversación de alumnas</h2>
      <p class="privacy">${r.activo?"Está abierta en la página Comunidad.":"Está cerrada (Ajustes → Reseñas y Ballet niñas)."} Solo texto; todo se borra a los 10 días, salvo lo fijado. Lo que borres o suspendas queda en la auditoría.</p>
      <form class="form" id="foroEstNuevo" novalidate><label class="fld">Publicar como el estudio<textarea name="t" rows="3" maxlength="500"></textarea></label>
        <label class="check"><input type="checkbox" name="fijo"> Fijarlo arriba (no se borra)</label>
        <div class="eacc"><button class="bbtn solid sm" type="submit">Publicar</button></div></form></div>
    <h2 class="vh2">Reportes por revisar</h2>
    <ul class="pays">${(r.reportes||[]).map(x=>`<li><div><b>${esc(x.autor)}</b> <small>${x.tipo==="post"?"Publicación":"Comentario"} · ${esc(cuandoForo(x.creado))}${x.motivo?` · «${esc(x.motivo)}»`:""}</small><p class="rescom">${esc(x.texto||"")}</p></div>
      <div class="eacc"><button class="bbtn line sm peligro" type="button" data-foro-mod="borrar" data-tipo="${x.tipo}" data-id="${x.objeto_id}">Borrar</button>
        <button class="bbtn line sm" type="button" data-foro-mod="resolver" data-tipo="reporte" data-id="${x.id}">Está bien, dejarlo</button>
        ${x.autora_id?`<button class="bbtn line sm" type="button" data-foro-susp="${x.autora_id}" data-nombre="${esc(x.autor)}">Suspender</button>`:""}</div></li>`).join("")||`<li class="empty-state">No hay reportes.</li>`}</ul>
    <h2 class="vh2">Publicaciones</h2>
    <ul class="pays">${(r.posts||[]).map(p=>`<li>${item("post",p)}</li>${(p.comentarios||[]).map(k=>`<li class="foro-com-est">${item("comentario",k)}</li>`).join("")}`).join("")||`<li class="empty-state">Todavía no hay publicaciones.</li>`}</ul>
    <h2 class="vh2">Suspendidas</h2>
    <ul class="pays">${(r.suspendidas||[]).map(s=>`<li><div><b>${esc(s.nombre)}</b><small>Desde ${esc(cuandoForo(s.desde))}${s.motivo?` · ${esc(s.motivo)}`:""}</small></div>
      <div class="eacc"><button class="bbtn line sm" type="button" data-foro-react="${s.clienta_id}">Volver a dejarla participar</button></div></li>`).join("")||`<li class="empty-state">Nadie suspendida.</li>`}</ul>`;
}
function eventosForo(){
  $("#p-foro").addEventListener("submit",async e=>{
    if(e.target.id!=="foroEstNuevo") return; e.preventDefault();
    const f=e.target, t=f.querySelector('[name="t"]').value.trim();
    if(t.length<2){ aviso("Escribe de 2 a 500 caracteres.","mal"); return; }
    const r=await hacer("estudio_foro_publicar",{p_texto:t,p_fijado:v(f,"fijo")}); if(r){ listo("Publicado"); cargarForo(); }
  });
  $("#p-foro").addEventListener("click",async e=>{
    const b=e.target.closest("button"); if(!b) return;
    if(b.dataset.foroMod){
      const acc=b.dataset.foroMod;
      if(acc==="borrar"){ const ok=await pedir({titulo:"Borrar",ok:"Borrar",peligro:true,html:`<p>Se borra para todas (con sus comentarios y «me gusta»). Queda en la auditoría.</p>`}); if(!ok) return; }
      const r=await hacer("estudio_foro_moderar",{p_tipo:b.dataset.tipo,p_id:+b.dataset.id,p_accion:acc});
      if(r){ listo({borrar:"Borrado",fijar:"Fijado",desfijar:"Ya no está fijado",resolver:"Reporte cerrado"}[acc]); cargarForo(); } return;
    }
    if(b.dataset.foroSusp){
      const ok=await pedir({titulo:`Suspender a ${b.dataset.nombre}`,ok:"Suspender",peligro:true,
        html:`<p>Podrá leer la conversación, pero no publicar, comentar ni dar «me gusta». Puedes volver a dejarla participar cuando quieras.</p><label class="fld">Motivo (solo lo ve el estudio)<input name="m" maxlength="200"></label>`,
        accion:async f=>{ const r=await hacer("estudio_foro_suspender",{p_clienta_id:+b.dataset.foroSusp,p_suspender:true,p_motivo:v(f,"m")||null},{dlg:true}); if(!r) return null; return r.ok===false?(r.mensaje||"No se pudo."):true; }});
      if(ok){ listo("Suspendida"); cargarForo(); } return;
    }
    if(b.dataset.foroReact){ const r=await hacer("estudio_foro_suspender",{p_clienta_id:+b.dataset.foroReact,p_suspender:false}); if(r){ listo("Puede volver a participar"); cargarForo(); } }
  });
}

/* =========================================================
   RESEÑAS (solo la dueña; 13/11/2026, DECISIONES §43)
   No es anónima: cada respuesta con su clienta y su clase.
   ========================================================= */
const estrellas = n=>`<span class="stars" aria-label="${n} de 5 estrellas">${"★".repeat(n)}<span aria-hidden="true">${"★".repeat(5-n)}</span></span>`;
let RES_F={desde:"",hasta:"",instructora:"",clase:"",estrellas:""};
async function cargarResenas(){
  if(!RES_F.desde){ RES_F.desde=sumar(hoy(),-90); RES_F.hasta=hoy(); }
  const r=await hacer("estudio_resenas",{p_desde:RES_F.desde,p_hasta:RES_F.hasta,p_instructora:RES_F.instructora||null,p_clase:RES_F.clase||null,p_estrellas:RES_F.estrellas?+RES_F.estrellas:null});
  if(!r) return;
  const T=r.totales||{}, prom=x=>x==null?"—":String(x).replace(".",",");
  const tabla=(tit,filas,col)=>filas.length?`<div class="tablewrap"><table class="vtable"><caption class="sr-only">${esc(tit)}</caption><thead><tr><th scope="col">${esc(col)}</th><th scope="col">Respuestas</th><th scope="col">Promedio</th></tr></thead><tbody>
    ${filas.map(x=>`<tr><td>${esc(x.clase||x.instructora)}</td><td class="num">${x.respuestas}</td><td class="num">${prom(x.promedio)}</td></tr>`).join("")}</tbody></table></div>`:`<p class="privacy">Todavía sin respuestas.</p>`;
  $("#resenas").innerHTML=`<div class="ebox"><h2>Reseñas</h2>
      ${r.activas?"":`<p class="privacy">Los pedidos de reseña están apagados (Ajustes → Reseñas y Ballet niñas). Aquí siguen las respuestas que ya llegaron.</p>`}
      <form class="filtros" id="resF" novalidate>
        <label class="fld">Desde<input type="date" name="desde" value="${esc(RES_F.desde)}"></label>
        <label class="fld">Hasta<input type="date" name="hasta" value="${esc(RES_F.hasta)}"></label>
        <label class="fld">Instructora<select name="instructora">${opt("","Todas")}${(CAT.instructoras||[]).map(i=>opt(i.nombre,i.nombre,RES_F.instructora===i.nombre)).join("")}</select></label>
        <label class="fld">Clase<select name="clase">${opt("","Todas")}${(r.clases||[]).map(c=>opt(c,c,RES_F.clase===c)).join("")}</select></label>
        <label class="fld">Estrellas<select name="estrellas">${opt("","Todas")}${[5,4,3,2,1].map(n=>opt(String(n),`${n} ${n===1?"estrella":"estrellas"}`,RES_F.estrellas===String(n))).join("")}</select></label>
      </form>
      <ul class="kpis"><li><b>${T.pedidas||0}</b><span>pedidas</span></li><li><b>${T.respondidas||0}</b><span>respondidas</span></li><li><b>${prom(T.promedio)}</b><span>promedio de 5</span></li></ul>
    </div>
    <div class="ebox"><h3>Por clase</h3>${tabla("Promedio por clase",r.por_clase||[],"Clase")}<h3>Por instructora</h3>${tabla("Promedio por instructora",r.por_instructora||[],"Instructora")}</div>
    <h2 class="vh2">Respuestas</h2>
    <ul class="pays">${(r.resenas||[]).map(x=>`<li><div>${estrellas(x.estrellas)} <b>${esc(x.nombre)}</b>
      <small>${esc(x.clase)} con ${esc(x.instructora)} · ${esc(x.fecha_corta||fmtCorta(x.fecha))} ${esc(x.hora||"")} · reserva ${x.reserva_id}</small>
      ${x.comentario?`<p class="rescom">${esc(x.comentario)}</p>`:""}</div></li>`).join("")||`<li class="empty-state">Sin respuestas con estos filtros.</li>`}</ul>`;
}

/* =========================================================
   BALLET NIÑAS: la libreta de asistencia (13/11/2026, DECISIONES §43)
   Solo la dueña y la instructora asignada (lo decide la base de datos).
   Solo nombre de la niña y del representante. Sin exportar a CSV ni Excel.
   ========================================================= */
let NIN=null, NIN_G=null, NIN_F="", NIN_DIA=null;
const EST_NIN = {asistio:"Asistió", falto:"Faltó", cancelada:"Clase cancelada"};
async function cargarNinas(){
  const r=await hacer("estudio_ninas",{}); if(!r) return;
  NIN=r;
  if(!NIN_G||!r.grupos.some(g=>g.id===NIN_G)) NIN_G=(r.grupos.find(g=>g.activo)||r.grupos[0]||{}).id||null;
  const g=r.grupos.find(x=>x.id===NIN_G);
  if(!NIN_F) NIN_F=r.hoy;
  const fechas=g?g.fechas.filter(f=>f.fecha<=r.hoy):[];
  if(g&&!fechas.some(f=>f.fecha===NIN_F)&&NIN_F!==r.hoy&&!r.puede_corregir) NIN_F=r.hoy;
  $("#ninas").innerHTML=`<div class="ebox"><h2>Ballet niñas: asistencia</h2>
      <p class="privacy">La lista se marca el día de la clase y cierra a las 23:59. Después solo la dueña corrige, con el motivo. Solo se guarda el nombre de la niña y el de su representante.</p>
      <div class="filtros">
        <label class="fld">Grupo<select id="ninG">${r.grupos.map(x=>opt(String(x.id),`${x.nombre}${x.activo?"":" (inactivo)"}`,x.id===NIN_G)).join("")}</select></label>
        <label class="fld">Fecha de la clase<select id="ninFs">${opt(r.hoy,`Hoy, ${fmtCorta(r.hoy)}`,NIN_F===r.hoy)}${fechas.filter(f=>f.fecha!==r.hoy).reverse().map(f=>opt(f.fecha,`${fmtCorta(f.fecha)} ${f.hora}${f.cancelada?" (cancelada)":""}`,NIN_F===f.fecha)).join("")}</select></label>
        ${r.puede_corregir?`<label class="fld">Otra fecha<input type="date" id="ninF" max="${esc(r.hoy)}" value="${esc(NIN_F)}"></label>`:""}
      </div>
      <div id="ninDia"></div>
    </div>
    <div class="ebox"><h2>Alumnas del grupo</h2>
      <ul class="lista">${g?g.alumnas.map(a=>`<li><span><b>${esc(a.nombre)}</b>${a.activa?"":" · de baja"}<small>Representante: ${esc(a.representante)}${a.baja_en?` · baja el ${esc(fmtCorta(a.baja_en))}`:""}</small></span>
        <span class="racc"><button class="linkbtn" type="button" data-nin-editar="${a.id}">Editar</button>
        <button class="linkbtn" type="button" data-nin-baja="${a.id}" data-baja="${a.activa}">${a.activa?"Dar de baja":"Volver a dar de alta"}</button></span></li>`).join("")||`<li class="vacio">Todavía no hay alumnas en este grupo.</li>`:""}</ul>
      <div class="eacc"><button class="bbtn solid sm" type="button" data-nin-editar="nueva">Agregar alumna</button>
        <button class="bbtn line sm" type="button" data-nin-grupo="${g?g.id:""}">Editar grupo</button>
        <button class="bbtn line sm" type="button" data-nin-grupo="nuevo">Nuevo grupo</button></div>
    </div>
    <div class="ebox"><h2>Resumen del mes</h2>
      <p class="privacy">Fechas, presentes y ausentes, y quién marcó. Para guardarlo en PDF, en la ventana de imprimir elige «Guardar como PDF».</p>
      <div class="filtros"><label class="fld">Mes<input type="month" id="ninMes" value="${esc(r.hoy.slice(0,7))}" max="${esc(r.hoy.slice(0,7))}"></label></div>
      <div class="eacc"><button class="bbtn line sm" type="button" id="ninResumen">Ver el resumen</button><button class="bbtn solid sm" type="button" id="ninImprimir">Imprimir o guardar en PDF</button></div>
      <div id="ninRes" class="nin-res"></div>
    </div>`;
  if(g) cargarDiaNinas();
}
async function cargarDiaNinas(){
  const r=await hacer("estudio_ninas_dia",{p_grupo_id:NIN_G,p_fecha:NIN_F}); if(!r) return;
  NIN_DIA=r;
  const C=NIN.campos||{}, ed=r.puede_marcar;
  $("#ninDia").innerHTML=`<h3>${esc(r.fecha_larga)}</h3>
    ${r.futura?`<p class="privacy">Todavía no es el día de esta clase: la lista se marca ese día.</p>`:""}
    ${r.cerrada?`<p class="privacy">${ed?"Este día ya cerró: lo que cambies queda como corrección, con el motivo, lo de antes y quién lo cambió.":"Este día ya cerró (23:59). Solo la dueña puede corregirlo."}</p>`:""}
    <form id="ninForm" novalidate>
    <ol class="roster est nin">${r.alumnas.map(a=>`<li data-nin="${a.id}">
      <span class="nm">${esc(a.nombre)}<small>${esc(a.representante)}${a.marcada_por?` · marcó ${esc(a.marcada_por)}${a.marcada_en?`, ${esc(new Date(a.marcada_en).toLocaleTimeString("es-DO",{timeZone:TZ,hour:"numeric",minute:"2-digit"}))}`:""}`:""}${a.corregida?" · corregida":""}</small></span>
      <span class="asis" role="group" aria-label="Asistencia de ${esc(a.nombre)}">${["asistio","falto","cancelada"].map(e=>`<button type="button" class="abtn" data-nin-est="${e}" aria-pressed="${a.estado===e}" ${ed?"":"disabled"}>${EST_NIN[e]}</button>`).join("")}</span>
      ${C.llegada||C.salida||C.recoge?`<span class="nin-ext">${C.llegada?`<label class="fld">Llegó<input type="time" name="lle" value="${esc(a.llegada||"")}" ${ed?"":"disabled"}></label>`:""}${C.salida?`<label class="fld">Salió<input type="time" name="sal" value="${esc(a.salida||"")}" ${ed?"":"disabled"}></label>`:""}${C.recoge?`<label class="fld">La recoge<input name="rec" maxlength="80" value="${esc(a.recoge||"")}" ${ed?"":"disabled"}></label>`:""}</span>`:""}
    </li>`).join("")||`<li class="vacio">No hay alumnas activas en este grupo.</li>`}</ol>
    ${ed&&r.alumnas.length?`${r.cerrada?`<label class="fld">Motivo de la corrección (obligatorio)<input name="motivo" maxlength="300" required></label>`:""}
      <div class="eacc"><button class="bbtn solid sm" type="submit">Guardar la asistencia</button><button class="bbtn line sm" type="button" data-nin-todas="cancelada">Marcar: clase cancelada</button></div>`:""}
    </form>`;
}
async function guardarDiaNinas(f){
  const marcas=[...f.querySelectorAll("[data-nin]")].map(li=>{
    const p=li.querySelector('[data-nin-est][aria-pressed="true"]'), q=n=>{ const x=li.querySelector(`[name="${n}"]`); return x?x.value.trim():""; };
    return p?{alumna_id:+li.dataset.nin,estado:p.dataset.ninEst,llegada:q("lle"),salida:q("sal"),recoge:q("rec")}:null; }).filter(Boolean);
  if(!marcas.length){ aviso("Marca al menos a una alumna.","mal"); return; }
  const motivo=v(f,"motivo");
  if(NIN_DIA.cerrada&&motivo.length<5){ aviso("Para corregir un día cerrado, escribe el motivo.","mal"); const m=f.querySelector('[name="motivo"]'); if(m) m.focus(); return; }
  const r=await hacer("estudio_ninas_marcar",{p_grupo_id:NIN_G,p_fecha:NIN_F,p_marcas:marcas,p_motivo:motivo||null}); if(!r) return;
  aviso(""); listo(r.correcciones?`Corrección guardada (${r.correcciones})`:"Asistencia guardada"); cargarDiaNinas();
}
async function editarAlumna(id){
  const g=NIN.grupos.find(x=>x.id===NIN_G), a=id?NIN.grupos.flatMap(x=>x.alumnas.map(y=>Object.assign({grupo_id:x.id},y))).find(x=>x.id===id):null;
  const ok=await pedir({titulo:a?"Editar alumna":"Agregar alumna", ok:"Guardar",
    html:`<p class="privacy">Solo el nombre de la niña y el de su representante. Nada más: ni teléfonos, ni fecha de nacimiento, ni salud.</p>
      <label class="fld">Nombre de la niña<input name="n" maxlength="80" value="${esc(a?a.nombre:"")}" autocomplete="off"></label>
      <label class="fld">Nombre del representante<input name="r" maxlength="80" value="${esc(a?a.representante:"")}" autocomplete="off"></label>
      <label class="fld">Grupo<select name="g">${NIN.grupos.map(x=>opt(String(x.id),x.nombre,x.id===(a?a.grupo_id:g&&g.id))).join("")}</select></label>`,
    accion:async f=>{ const r=await hacer("estudio_ninas_guardar_alumna",{p_id:a?a.id:null,p_grupo_id:+v(f,"g"),p_nombre:v(f,"n"),p_representante:v(f,"r")},{dlg:true});
      if(!r) return null; if(r.ok===false) return r.mensaje||"Revisa los nombres."; return true; }});
  if(ok){ listo("Alumna guardada"); cargarNinas(); }
}
async function editarGrupo(id){
  const g=id?NIN.grupos.find(x=>x.id===id):null;
  const ok=await pedir({titulo:g?"Editar grupo":"Nuevo grupo", ok:"Guardar",
    html:`<label class="fld">Nombre<input name="n" maxlength="60" value="${esc(g?g.nombre:"Ballet niñas ")}"></label>
      <label class="fld">Edad<select name="e">${["3 a 5 años","6 a 11 años"].map(e=>opt(e,e,g&&g.edad===e)).join("")}</select></label>
      ${g?`<label class="check"><input type="checkbox" name="a" ${g.activo?"checked":""}> Grupo activo</label>`:""}`,
    accion:async f=>{ const r=await hacer("estudio_ninas_guardar_grupo",{p_id:g?g.id:null,p_nombre:v(f,"n"),p_edad:v(f,"e"),p_activo:g?v(f,"a"):true},{dlg:true});
      if(!r) return null; if(r.ok===false) return r.mensaje||"Revisa el nombre."; if(!g) NIN_G=r.id; return true; }});
  if(ok){ listo("Grupo guardado"); cargarNinas(); }
}
async function resumenNinas(imprimir){
  const mes=($("#ninMes")||{}).value||NIN.hoy.slice(0,7);
  const r=await hacer("estudio_ninas_resumen",{p_grupo_id:NIN_G,p_mes:mes+"-01"}); if(!r) return;
  const F=r.fechas||[], letra={asistio:"P",falto:"A",cancelada:"C"}, nombreDe=id=>((r.alumnas||[]).find(a=>a.id===id)||{}).nombre||"";
  const mesTxt=fromIso(r.desde).toLocaleDateString("es-DO",{month:"long",year:"numeric"});
  $("#ninRes").innerHTML=`<div class="nin-print"><h3>${esc(r.grupo)} · ${esc(mesTxt)}</h3>
    <p class="privacy">P = presente · A = ausente · C = clase cancelada · — = sin marcar. Impreso el ${esc(fmtDay(hoy()))}.</p>
    ${F.length?`<div class="tablewrap"><table class="vtable ctrl"><caption class="sr-only">Asistencia de ${esc(r.grupo)}, ${esc(mesTxt)}</caption>
      <thead><tr><th scope="col">Alumna</th>${F.map(f=>`<th scope="col" class="nw">${esc(f.fecha_corta)}</th>`).join("")}<th scope="col">Presente</th><th scope="col">Ausente</th></tr></thead><tbody>
      ${(r.alumnas||[]).map(a=>{ const m=a.marcas||{}, p=F.filter(f=>m[f.fecha]==="asistio").length, au=F.filter(f=>m[f.fecha]==="falto").length;
        return `<tr><th scope="row">${esc(a.nombre)}${a.activa?"":" (baja)"}<small class="nin-rep">${esc(a.representante)}</small></th>${F.map(f=>`<td class="num">${letra[m[f.fecha]]||"—"}</td>`).join("")}<td class="num">${p}</td><td class="num">${au}</td></tr>`; }).join("")}
      <tr><th scope="row">Presentes / ausentes</th>${F.map(f=>`<td class="num nw">${f.cancelada?"C":`${f.presentes}/${f.ausentes}`}</td>`).join("")}<td></td><td></td></tr>
      <tr><th scope="row">Marcó</th>${F.map(f=>`<td class="nw">${esc((f.marcaron||[]).join(", "))}</td>`).join("")}<td></td><td></td></tr>
      </tbody></table></div>`:`<p class="privacy">Sin asistencia marcada este mes.</p>`}
    ${(r.correcciones||[]).length?`<h4>Correcciones</h4><ul class="lista">${r.correcciones.map(k=>`<li><span>${esc(fmtCorta(k.fecha))} · ${esc(nombreDe(k.alumna_id))}: ${esc(EST_NIN[k.antes]||"sin marcar")} → <b>${esc(EST_NIN[k.despues]||k.despues)}</b><small>${esc(k.quien||"")} · ${esc(k.motivo)}</small></span></li>`).join("")}</ul>`:""}
  </div>`;
  if(imprimir){ document.body.classList.add("imprimir-ninas"); setTimeout(()=>{ window.print(); },60); }
}
function eventosNinas(){
  window.addEventListener("afterprint",()=>document.body.classList.remove("imprimir-ninas"));
  $("#p-ninas").addEventListener("change",e=>{
    if(e.target.id==="ninG"){ NIN_G=+e.target.value; NIN_F=NIN.hoy; $("#ninRes").innerHTML=""; cargarNinas(); }
    else if(e.target.id==="ninFs"||e.target.id==="ninF"){ if(!e.target.value) return; NIN_F=e.target.value; const o=$(e.target.id==="ninFs"?"#ninF":"#ninFs"); if(o&&o.tagName==="INPUT") o.value=NIN_F; cargarDiaNinas(); }
  });
  $("#p-ninas").addEventListener("click",e=>{
    const b=e.target.closest("button"); if(!b||b.disabled) return;
    if(b.dataset.ninEst){ const g=b.closest(".asis"); g.querySelectorAll("[data-nin-est]").forEach(x=>x.setAttribute("aria-pressed",String(x===b))); return; }
    if(b.dataset.ninTodas){ document.querySelectorAll(`#ninForm [data-nin-est="${b.dataset.ninTodas}"]`).forEach(x=>{ x.closest(".asis").querySelectorAll("[data-nin-est]").forEach(y=>y.setAttribute("aria-pressed",String(y===x))); }); return; }
    if(b.dataset.ninEditar){ editarAlumna(b.dataset.ninEditar==="nueva"?null:+b.dataset.ninEditar); return; }
    if(b.dataset.ninGrupo){ editarGrupo(b.dataset.ninGrupo==="nuevo"?null:+b.dataset.ninGrupo); return; }
    if(b.dataset.ninBaja){ const baja=b.dataset.baja==="true";
      pedir({titulo:baja?"Dar de baja":"Volver a dar de alta",ok:baja?"Dar de baja":"Dar de alta",html:`<p>${baja?"Deja de salir en la lista. Su historial de asistencia no se borra.":"Vuelve a salir en la lista del grupo."}</p>`})
        .then(async ok=>{ if(!ok) return; const r=await hacer("estudio_ninas_baja",{p_id:+b.dataset.ninBaja,p_baja:baja}); if(r){ listo(baja?"Dada de baja":"Dada de alta"); cargarNinas(); } });
      return; }
    if(b.id==="ninResumen"){ resumenNinas(false); return; }
    if(b.id==="ninImprimir"){ resumenNinas(true); }
  });
  $("#p-ninas").addEventListener("submit",e=>{ if(e.target.id==="ninForm"){ e.preventDefault(); guardarDiaNinas(e.target); } });
  $("#p-resenas").addEventListener("change",e=>{ const f=e.target.closest("#resF"); if(!f) return;
    RES_F={desde:v(f,"desde")||RES_F.desde,hasta:v(f,"hasta")||RES_F.hasta,instructora:v(f,"instructora"),clase:v(f,"clase"),estrellas:v(f,"estrellas")};
    const id=e.target.name; cargarResenas().then(()=>{ const n=$(`#resF [name="${id}"]`); if(n) n.focus(); }); });
}

NB.ready.then(async cfg=>{
  CFG=cfg;
  const S=cfg.sistema||{};
  if(!(S.activo===true&&/^https:\/\/[^\s/]+\.supabase\.co\/?$/.test(S.url||"")&&/^sb_publishable_/.test(S.clave_publicable||""))||!window.supabase){
    $("#entrar").hidden=false; $("#fEntrar").hidden=true;
    aviso("El área del estudio todavía no está conectada a la base de datos (data/config.json → sistema). Ver docs/CONFIGURAR-SUPABASE.md.","mal");
    return;
  }
  // Volver de "¿Olvidaste tu contraseña?": el enlace del correo trae type=recovery
  const recuperando=/type=recovery/.test(location.hash);
  sb=window.supabase.createClient(S.url.replace(/\/+$/,""),S.clave_publicable,{auth:{storageKey:"bale-estudio-auth",persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  eventos();
  sb.auth.onAuthStateChange(ev=>{ if(ev==="PASSWORD_RECOVERY"){ $("#entrar").hidden=false; $("#app").hidden=true; $("#fEntrar").hidden=true; $("#fNueva").hidden=false; $("#eNueva").focus(); } });
  const {data}=await sb.auth.getSession().catch(()=>({data:{}}));
  if(recuperando){ $("#entrar").hidden=false; $("#fEntrar").hidden=true; $("#fNueva").hidden=false; return; }
  if(data&&data.session) entrarApp(); else mostrarEntrar();
}).catch(()=>aviso("No se pudo cargar la configuración. Recarga la página.","mal"));
})();
