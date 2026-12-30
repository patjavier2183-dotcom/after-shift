// 5:30 preview: NEVER connect this branch to AFTER SHIFT production data.
const FIVE30_CONFIG=window.FIVE30_CONFIG||{};
const SUPABASE_URL=FIVE30_CONFIG.supabaseUrl||"";
const SUPABASE_KEY=FIVE30_CONFIG.supabaseAnonKey||"";
const FIVE30_BACKEND_READY=Boolean(SUPABASE_URL&&SUPABASE_KEY);
const five30NoBackend=()=>{const error={message:"La base de datos independiente de 5:30 aún no está configurada."};const value={data:{user:null,session:null},error,count:0};const chain=new Proxy(function(){return chain},{get(_t,k){if(k==="then")return (resolve,reject)=>Promise.resolve(value).then(resolve,reject);return chain},apply(){return chain}});return chain};
const supabaseClient=FIVE30_BACKEND_READY?supabase.createClient(SUPABASE_URL,SUPABASE_KEY):five30NoBackend();
if(!FIVE30_BACKEND_READY)document.addEventListener("DOMContentLoaded",()=>{const note=document.createElement("div");note.setAttribute("role","status");note.style.cssText="background:#30220f;color:#f4d8a4;text-align:center;padding:12px;font:13px system-ui";note.textContent="Vista previa 5:30: cuentas, publicaciones y pagos no disponibles hasta conectar una base de datos independiente.";document.body.prepend(note);});
// Trial signups are closed. Paid access requires server-verified payment.
const AFTER_SHIFT_NEW_SUBSCRIPTIONS_PAUSED=true;
const creators=[{name:"Valentina",handle:"@valentina",sub:"US$9.99",tag:"DEMO",bio:"Contenido exclusivo y comunidad."},{name:"Sofía",handle:"@sofia",sub:"US$12.00",tag:"DEMO",bio:"Contenido premium para suscriptores."},{name:"Isabella",handle:"@isabella",sub:"US$8.99",tag:"DEMO",bio:"Nuevas publicaciones cada semana."},{name:"Camila",handle:"@camila",sub:"US$14.99",tag:"DEMO",bio:"Perfil ilustrativo de 5:30."}];
const grid=document.getElementById("creatorGrid");
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c]));
async function five30CompleteMfaIfRequired(){
 const {data:levels,error:levelError}=await supabaseClient.auth.mfa.getAuthenticatorAssuranceLevel();
 if(levelError)throw new Error("No se pudo comprobar la verificación de seguridad.");
 if(levels?.nextLevel!=="aal2"||levels.currentLevel==="aal2")return true;
 const {data:factors,error:factorsError}=await supabaseClient.auth.mfa.listFactors();
 if(factorsError)throw new Error("No se pudieron consultar los factores de seguridad.");
 const factor=(factors?.totp||[]).find(f=>f.status==="verified");
 if(!factor)throw new Error("No se encontró un autenticador activo.");
 return new Promise(resolve=>{
  const overlay=document.createElement("div");overlay.className="five30-mfa-login-overlay";
  overlay.style.cssText="position:fixed;inset:0;z-index:2147483640;background:rgba(0,0,0,.94);display:flex;align-items:center;justify-content:center;padding:20px";
  const form=document.createElement("form");form.style.cssText="width:min(100%,400px);padding:24px;border:1px solid #9c7d53;border-radius:16px;background:#191714;color:#f6eee3;display:grid;gap:15px";
  const heading=document.createElement("h2");heading.textContent="Verificación de seguridad";
  const explanation=document.createElement("p");explanation.textContent="Abre tu autenticador, copia los 6 dígitos y vuelve aquí. Esta pantalla permanecerá abierta.";
  const input=document.createElement("input");input.type="text";input.inputMode="numeric";input.autocomplete="one-time-code";input.maxLength=6;input.pattern="[0-9]{6}";input.placeholder="Código de 6 dígitos";input.required=true;input.style.cssText="padding:15px;border:1px solid #9c7d53;border-radius:9px;background:#292522;color:white;font-size:20px;letter-spacing:4px;width:100%;box-sizing:border-box";
  const message=document.createElement("p");message.setAttribute("role","status");
  const submit=document.createElement("button");submit.type="submit";submit.textContent="Verificar y entrar";submit.style.cssText="padding:14px;border-radius:9px;background:#d5b587;color:#1c1711;font-weight:bold";
  const cancel=document.createElement("button");cancel.type="button";cancel.textContent="Cancelar";cancel.style.cssText="padding:10px;background:transparent;color:#eee;border:1px solid #65513a;border-radius:8px";
  form.append(heading,explanation,input,message,submit,cancel);overlay.append(form);document.body.append(overlay);
  const close=value=>{overlay.remove();resolve(value);};
  cancel.onclick=()=>close(false);
  form.onsubmit=async event=>{event.preventDefault();const code=input.value.trim();if(!/^[0-9]{6}$/.test(code)){message.textContent="Escribe los seis dígitos.";return;}submit.disabled=true;message.textContent="Verificando…";
   const {data:challenge,error:challengeError}=await supabaseClient.auth.mfa.challenge({factorId:factor.id});
   if(challengeError){message.textContent="No se pudo iniciar la verificación. Intenta nuevamente.";submit.disabled=false;return;}
   const {error}=await supabaseClient.auth.mfa.verify({factorId:factor.id,challengeId:challenge.id,code});
   if(error){message.textContent="Código incorrecto o vencido. Solicita uno nuevo en tu autenticador.";input.value="";submit.disabled=false;return;}
   close(true);
  };
 });
}
// Editable profile settings. Only the signed-in user's profile may be changed.
document.addEventListener("DOMContentLoaded",()=>{
 const form=document.getElementById("accountProfileForm");
 if(!form)return;
 const name=document.getElementById("accountDisplayName"),handle=document.getElementById("accountUsername"),bio=document.getElementById("accountBio"),status=document.getElementById("accountProfileStatus"),save=document.getElementById("accountProfileSave");
 async function populate(){
  const p=await getMyProfile();
  if(!p)return;
  if(document.activeElement===name||document.activeElement===handle||document.activeElement===bio)return;
  name.value=p.display_name||"";handle.value=p.username||"";bio.value=p.bio||"";
 }
 const settings=document.getElementById("accountDeletionSettings");
 settings?.addEventListener("toggle",()=>{if(settings.querySelector("details")?.open)populate();},true);
 settings?.querySelector("summary")?.addEventListener("click",()=>setTimeout(populate,0));
 form.addEventListener("submit",async(e)=>{
  e.preventDefault();status.textContent="";
  const user=await currentUser();if(!user){status.textContent="Inicia sesión nuevamente.";return;}
  const display=name.value.trim(),username=handle.value.trim().replace(/^@/,"").toLowerCase(),about=bio.value.trim();
  if(!display||display.length>80||!/^[a-z0-9_.-]{3,24}$/.test(username)||about.length>500){status.textContent="Revisa el nombre y el usuario (3 a 24 caracteres, letras, números, punto, guion o guion bajo).";return;}
  save.disabled=true;
  try{
   const photoUpdates={};
   const photoFields=[["accountAvatarFile","avatar_url"],["accountCoverFile","cover_url"]];
   for(const [inputId,column] of photoFields){
     const input=document.getElementById(inputId);
     const file=input?.files?.[0];
     if(!file)continue;
     if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>5*1024*1024)throw new Error("Las fotos deben ser JPG, PNG o WebP y no superar 5 MB.");
     const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[file.type];
     const path=user.id+"/"+column+"-"+crypto.randomUUID()+"."+ext;
     const {error:uploadError}=await supabaseClient.storage.from("profile-media").upload(path,file,{contentType:file.type,upsert:false});
     if(uploadError)throw uploadError;
     photoUpdates[column]=supabaseClient.storage.from("profile-media").getPublicUrl(path).data.publicUrl;
   }
   const {data:existing,error:checkError}=await supabaseClient.from("profiles").select("id").eq("username",username).neq("id",user.id).maybeSingle();
   if(checkError)throw checkError;
   if(existing){status.textContent="Ese nombre de usuario ya está ocupado.";return;}
   const {error}=await supabaseClient.from("profiles").update({display_name:display,username,bio:about,...photoUpdates}).eq("id",user.id);
   if(error)throw error;
   status.textContent="Cambios guardados correctamente.";
   await loadAccount(user);
  }catch(err){status.textContent=err?.code==="23505"?"Ese nombre de usuario ya está ocupado.":("No se pudieron guardar los cambios: "+(err?.message||"Error desconocido"));}
  finally{save.disabled=false;}
 });
});
// Account deletion intake: never claim data is erased before backend review completes.
document.addEventListener("DOMContentLoaded",()=>{
 const button=document.getElementById("accountDeletionRequestBtn");
 const status=document.getElementById("accountDeletionStatus");
 if(!button||!status)return;
 button.addEventListener("click",async()=>{
  const user=await currentUser();if(!user){status.textContent="Inicia sesión para continuar.";return;}
  const {data:existing}=await supabaseClient.from("five30_account_deletion_requests").select("status").eq("user_id",user.id).maybeSingle();
  if(existing?.status==="pending"||existing?.status==="reviewing"){status.textContent="Tu solicitud de eliminación ya está registrada y pendiente de gestión.";return;}
  const value=prompt("Esta acción inicia una solicitud de eliminación, NO borra la cuenta inmediatamente. Para confirmar escribe exactamente: ELIMINAR MI CUENTA");
  if(value===null)return;
  if(value!=="ELIMINAR MI CUENTA"){status.textContent="Confirmación incorrecta. No se envió ninguna solicitud.";return;}
  button.disabled=true;status.textContent="Registrando solicitud…";
  const {error}=await supabaseClient.rpc("five30_request_account_deletion",{p_confirmation:value});
  button.disabled=false;
  status.textContent=error?"No se pudo registrar la solicitud. Las cuentas administrativas requieren un procedimiento supervisado.":"Solicitud registrada. Tu cuenta sigue activa mientras revisamos las obligaciones y la eliminación segura de los datos.";
 });
});
async function currentUser(){const{data}=await supabaseClient.auth.getUser();return data.user;}
async function getMyProfile(){const user=await currentUser();if(!user)return null;const{data}=await supabaseClient.from("profiles").select("id,username,display_name,role,bio,subscription_price").eq("id",user.id).maybeSingle();return data||null;}
async function loadAccount(userOverride){
  const user=userOverride||await currentUser();
  if(!user){
    const panel=document.getElementById("accountSection");
    panel.dataset.open="false";
    panel.style.display="none";
    closeMySubscriptions();
    document.getElementById("mySubscriptionsList").textContent="";
    const loginButton=document.getElementById("loginBtn");
    loginButton.textContent="Iniciar sesión";
    document.getElementById("signupBtn").style.display="inline-block";
    return;
  }const p=await getMyProfile();const{count:fc}=await supabaseClient.from("follows").select("*",{count:"exact",head:true}).eq("follower_id",user.id);const{count:sc}=await supabaseClient.from("subscriptions").select("*",{count:"exact",head:true}).eq("subscriber_id",user.id).eq("status","active");const accountBox=document.getElementById("accountSection");accountBox.style.display=accountBox.dataset.open==="true"?"block":"none";document.getElementById("accountTitle").textContent="Hola, "+(p?.display_name||user.email);document.getElementById("accountEmail").textContent=user.email;document.getElementById("accountRole").textContent="Rol: "+(p?.role||"user")+" · @"+(p?.username||"usuario");document.getElementById("followCount").textContent=fc||0;document.getElementById("subCount").textContent=sc||0;document.getElementById("loginBtn").textContent="Mi cuenta";document.getElementById("signupBtn").style.display="none";const professionalCreator=document.getElementById("professionalCreator");if(professionalCreator){professionalCreator.hidden=p?.role==="creator";professionalCreator.style.display=p?.role==="creator"?"none":"";}const cb=document.getElementById("creatorBtn");cb.style.display="inline-block";cb.textContent="Creator Studio";cb.style.display=p?.role==="creator"?"inline-block":"none";cb.onclick=()=>openCreatorStudio();if(!document.getElementById("mySubscriptionsPanel").hidden)refreshMySubscriptions(user);}


/* Real active subscriptions for the signed-in account.
   The reader queries only the viewer's own subscriptions under Supabase RLS. */
let mySubscriptionsRequest=0;
function closeMySubscriptions(){
  const panel=document.getElementById("mySubscriptionsPanel");
  panel.hidden=true;
  document.getElementById("mySubscriptionsTrigger").setAttribute("aria-expanded","false");
  mySubscriptionsRequest++;
}
async function showMySubscriptions(userOverride){
  const panel=document.getElementById("mySubscriptionsPanel");
  panel.hidden=false;
  document.getElementById("mySubscriptionsTrigger").setAttribute("aria-expanded","true");
  panel.scrollIntoView({behavior:"smooth",block:"nearest"});
  return refreshMySubscriptions(userOverride);
}
async function refreshMySubscriptions(userOverride){
  const list=document.getElementById("mySubscriptionsList");
  const request=++mySubscriptionsRequest;
  list.innerHTML='<p class="my-subscriptions-loading">Cargando tus suscripciones...</p>';
  try{
    const user=userOverride||await currentUser();
    if(request!==mySubscriptionsRequest)return;
    if(!user){
      list.textContent="Inicia sesión para ver tus suscripciones.";
      return;
    }
    const{data:subscriptions,error:subscriptionError}=await supabaseClient.from("subscriptions")
      .select("creator_id,status,created_at")
      .eq("subscriber_id",user.id).eq("status","active")
      .order("created_at",{ascending:false});
    if(request!==mySubscriptionsRequest)return;
    if(subscriptionError)throw subscriptionError;
    if(!subscriptions?.length){
      list.innerHTML='<p class="my-subscriptions-empty">Todavía no tienes suscripciones activas.</p>';
      return;
    }
    const ids=[...new Set(subscriptions.map(s=>s.creator_id).filter(Boolean))];
    const{data:profiles,error:profileError}=await supabaseClient.from("profiles")
      .select("id,display_name,username,bio,subscription_price")
      .in("id",ids);
    if(request!==mySubscriptionsRequest)return;
    if(profileError)throw profileError;
    const byId=new Map((profiles||[]).map(p=>[p.id,p]));
    list.innerHTML=subscriptions.map(row=>{
      const creator=byId.get(row.creator_id);
      if(!creator)return '<div class="my-subscription-card"><div><strong>Suscripción activa</strong><p>No pudimos encontrar el perfil de este creador.</p></div></div>';
      const name=esc(creator.display_name||creator.username||"Creador");
      const handle=esc("@"+(creator.username||"creador"));
      const initial=esc((creator.display_name||creator.username||"C").slice(0,1).toUpperCase());
      const date=row.created_at&&!Number.isNaN(Date.parse(row.created_at))
        ?new Date(row.created_at).toLocaleDateString("es-CL",{day:"2-digit",month:"short",year:"numeric"})
        :"";
      return `<article class="my-subscription-card">
        <div class="my-subscription-avatar" aria-hidden="true">${initial}</div>
        <div class="my-subscription-info"><strong>${name}</strong><span>${handle}</span>
          <small>Activa · suscripción de prueba, sin cobros reales${date?" · desde "+esc(date):""}</small></div>
        <button type="button" class="my-subscription-open" data-creator-id="${esc(row.creator_id)}">Ver perfil y gestionar →</button>
      </article>`;
    }).join("");
    list.querySelectorAll(".my-subscription-open").forEach(button=>button.onclick=()=>{
      const creator=byId.get(button.dataset.creatorId);
      if(!creator)return;
      const entry={
        id:creator.id,name:creator.display_name||creator.username,
        handle:"@"+creator.username,sub:"US$"+Number(creator.subscription_price||0).toFixed(2),
        bio:creator.bio||"",db:true,portrait:"",cover:""
      };
      openProfile(0,[entry]);
    });
  }catch(error){
    if(request!==mySubscriptionsRequest)return;
    console.error("Error consultando suscripciones:",error);
    list.innerHTML='<div class="my-subscriptions-error">No pudimos cargar tus suscripciones. <button id="retryMySubscriptions" type="button" class="my-subscription-open">Reintentar</button></div>';
    list.querySelector("#retryMySubscriptions").onclick=()=>refreshMySubscriptions(userOverride);
  }
}
document.getElementById("mySubscriptionsTrigger").onclick=()=>{
  const panel=document.getElementById("mySubscriptionsPanel");
  if(panel.hidden)showMySubscriptions();
  else closeMySubscriptions();
};
document.getElementById("hideSubscriptions").onclick=closeMySubscriptions;

let visibleCreatorList=[];
let creatorDirectoryLoadError="";
function drawCreatorGrid(search=""){
  // Accept @username and @display-name as well as ordinary names on mobile.
  const q=String(search||"").trim().toLowerCase().replace(/^@+\s*/,"");
  const filtered=visibleCreatorList.map((creator,index)=>({creator,index}))
    .filter(item=>!q||(item.creator.name+" "+item.creator.handle+" "+item.creator.bio).toLowerCase().includes(q));
  grid.innerHTML=filtered.length?filtered.map(({creator:c,index})=>{
    // A zero-dollar database value is a closed test price, not a real subscription offer.
    const cardPrice=c.privateTest?"Prueba privada · sin pagos":c.db?(Number(String(c.sub).replace("US$",""))>0?esc(c.sub)+"/mes · pagos pendientes":"Precio por definir"):esc(c.sub)+"/mes";
    const photo=c.portrait||"";
    const art=c.spriteIndex!==undefined?'<div class="creator-photo-sprite sprite-'+c.spriteIndex+'" role="img" aria-label="Imagen ilustrativa de '+esc(c.name)+'"></div>':photo?'<img class="creator-photo" src="'+esc(photo)+'" alt="Retrato de '+esc(c.name)+'" loading="lazy" referrerpolicy="no-referrer">':'<div class="creator-photo-fallback">'+esc(c.name.charAt(0))+'</div>';
    return '<article class="card"><div class="cover">'+art+'</div><div class="info"><div class="name">'+esc(c.name)+'</div><div class="handle">'+esc(c.handle)+'</div>'+(c.db?'':'<span class="creator-demo">Perfil de demostración</span>')+'<div class="card-footer"><span class="card-price">'+cardPrice+'</span><button class="profile-open" type="button" data-index="'+index+'">Ver perfil</button></div></div></article>';
  }).join(""):creatorDirectoryLoadError
    ? '<div class="empty-creators" role="status">No se pudieron cargar los perfiles reales. <button id="retryCreators" type="button" class="text-btn">Reintentar</button></div>'
    : '<div class="empty-creators">No encontramos creadores con ese nombre.</div>';
  grid.querySelector("#retryCreators")?.addEventListener("click",()=>render());
  grid.querySelectorAll(".profile-open").forEach(btn=>btn.onclick=()=>openProfile(Number(btn.dataset.index),visibleCreatorList));
}
async function render(){
  // First try optional portrait/cover columns; older live databases may lack them.
  // A failed optional-field query must never make the whole creator directory disappear.
  let {data:dbCreators,error}=await supabaseClient.from("profiles")
    .select("id,display_name,username,bio,subscription_price,avatar_url,cover_url,main_photo_url")
    .eq("role","creator").order("display_name");
  if(error){
    console.warn("Directorio: intentando consulta compatible sin columnas opcionales:",error.message);
    const fallback=await supabaseClient.from("profiles")
      .select("id,display_name,username,bio,subscription_price")
      .eq("role","creator").order("display_name");
    dbCreators=fallback.data;
    error=fallback.error;
  }
  if(error)console.warn("No se pudieron cargar los creadores reales:",error.message);
  creatorDirectoryLoadError=error?.message||"";
  const dynamic=(dbCreators||[]).map(p=>({
    id:p.id,name:p.display_name||p.username,handle:"@"+p.username,
    sub:"US$"+Number(p.subscription_price||0).toFixed(2),tag:"CREATOR",
    bio:p.bio||"Contenido exclusivo y comunidad.",db:true,
    portrait:p.avatar_url||"",cover:p.cover_url||""
  }));
  // Private testing directory: only authenticated accounts explicitly allowed by the server RPC.
  // Test creators remain unverified, with no real subscription offer.
  let testCreators=[];
  try {
    const {data:sessionData}=await supabaseClient.auth.getUser();
    if(sessionData?.user){
      const {data:privateProfiles,error:privateError}=await supabaseClient.rpc("five30_private_test_creators");
      if(!privateError)testCreators=(privateProfiles||[]).filter(p=>!dynamic.some(c=>c.id===p.id)).map(p=>({
        id:p.id,name:p.display_name||p.username,handle:"@"+p.username,
        sub:"US$0.00",tag:"PRUEBA PRIVADA",bio:p.bio||"Perfil de prueba autorizado.",
        db:true,privateTest:true,portrait:"",cover:""
      }));
    }
  }catch(e){console.warn("Directorio privado no disponible",e);}
  const demo=creators.filter(c=>!(dbCreators||[]).some(p=>p.username===c.handle.replace("@","")))
    .map((c,i)=>({...c,portrait:"",spriteIndex:i}));
  visibleCreatorList=[...dynamic,...testCreators,...demo];
  drawCreatorGrid(document.getElementById("creatorSearch")?.value||"");
}
// Demo cards are illustrative and never create subscriptions or claim verified identities.
function openDemoProfile(c){
  const overlay=document.createElement("div");
  overlay.className="profile-overlay";
  overlay.innerHTML=`<section class="creator-profile demo-profile">
    <button class="profile-close" type="button" aria-label="Cerrar">×</button>
    <div class="profile-cover"></div>
    <div class="profile-head">
      <div class="avatar sprite-avatar sprite-${c.spriteIndex}"><span class="visually-hidden">${esc(c.name)}</span></div>
      <div class="profile-main"><h2>${esc(c.name)}</h2><div class="profile-handle">${esc(c.handle)}</div><p>${esc(c.bio)}</p></div>
      <div class="profile-actions"><button class="action-btn action-primary" type="button" disabled>PERFIL DE EJEMPLO</button></div>
    </div>
    <div class="profile-tabs"><span class="profile-tab active">Contenido</span><span class="profile-tab">Sobre mí</span><span class="profile-tab">Suscripción</span></div>
    <div class="profile-panel-extra"><h3>Perfil de demostración</h3><p>Esta imagen representa solamente una vista de ejemplo del diseño de 5:30. No corresponde a una cuenta verificada ni permite suscripciones reales.</p></div>
  </section>`;
  document.body.appendChild(overlay);
  overlay.querySelector(".profile-close").onclick=()=>overlay.remove();
  overlay.addEventListener("click",e=>{if(e.target===overlay)overlay.remove()});
  // The demonstration profile uses only the approved editorial image sprite.
}
// Private media: signed links are issued only after Supabase Storage RLS authorizes access.
async function secureMediaUrl(post){
  const raw=post.media_url||post.image_url;
  if(!raw)return "";
  const token="/storage/v1/object/public/post-media/";
  const idx=raw.indexOf(token);
  if(idx<0)return ""; // Never render unknown direct links for subscriber content.
  const path=decodeURIComponent(raw.slice(idx+token.length).split("?")[0]);
  const {data,error}=await supabaseClient.storage.from("post-media").createSignedUrl(path,300);
  return error?"":(data?.signedUrl||"");
}
async function authorizePostMedia(posts,creatorId,subscribed,viewerId){
  return Promise.all(posts.map(async p=>{
    const allowed=p.access==="public"||subscribed||viewerId===creatorId;
    return {...p,display_media_url:allowed?await secureMediaUrl(p):""};
  }));
}
// Visible deterrent for test subscribers; browser-side marks are NOT screenshot protection.
function renderViewerMedia(post, viewerMark){
  const url=post.display_media_url;
  if(!url)return '<div class="secured-media-unavailable">No se pudo cargar el archivo protegido.</div>';
  const video=post.media_type==="video";
  const media=video
    ? `<video class="post-media" src="${esc(url)}" controls playsinline preload="metadata" controlsList="nodownload nofullscreen noremoteplayback" disablePictureInPicture></video>`
    : `<img class="post-media" src="${esc(url)}" alt="${esc(post.title)}" draggable="false">`;
  if(post.access!=="subscriber")return media;
  const stamp=esc(viewerMark);
  return `<div class="secured-media-frame">${media}<div class="secured-watermark" aria-hidden="true"><span class="secured-watermark-viewer">${stamp}</span></div></div>`;
}
// Open the full publication in 5:30 instead of a native browser alert.
// Fetch a new signed URL after checking the CURRENT subscription state.
async function openPostDetail(post,creator,viewerMark){
  const detail=document.createElement("div");
  detail.className="post-detail-overlay";
  detail.innerHTML=`<section class="post-detail-card" role="dialog" aria-modal="true" aria-labelledby="postDetailHeading">
    <button class="post-detail-close" type="button" aria-label="Cerrar publicación">×</button>
    <div class="post-detail-loading" role="status">Cargando publicación...</div>
  </section>`;
  document.body.appendChild(detail);
  let isOpen=true;
  const close=()=>{
    if(!isOpen)return;
    isOpen=false;
    document.removeEventListener("keydown",handleEscape);
    detail.remove();
  };
  const handleEscape=e=>{if(e.key==="Escape"){e.preventDefault();close();}};
  document.addEventListener("keydown",handleEscape);
  detail.querySelector(".post-detail-close").onclick=close;
  detail.addEventListener("click",e=>{if(e.target===detail)close();});
  const showFailure=msg=>{
    if(!isOpen)return;
    const loading=detail.querySelector(".post-detail-loading");
    if(loading){loading.textContent=msg;loading.setAttribute("role","alert");}
  };
  try{
    const viewer=await currentUser();
    if(!viewer){showFailure("Inicia sesión para ver esta publicación.");return;}
    if(post.access==="subscriber"&&viewer.id!==creator.id){
      const{data:active,error:subscriptionError}=await supabaseClient.from("subscriptions")
        .select("status").eq("subscriber_id",viewer.id).eq("creator_id",creator.id)
        .eq("status","active").maybeSingle();
      if(subscriptionError)throw subscriptionError;
      if(!active){
        showFailure("Tu suscripción no está activa. Vuelve al perfil para actualizar el acceso.");
        return;
      }
    }
    const hasMedia=!!(post.media_url||post.image_url);
    // Original media is in private Storage. Never reuse a cached access URL.
    const signedUrl=hasMedia?await secureMediaUrl(post):"";
    if(hasMedia&&!signedUrl){
      showFailure("No se pudo autorizar el archivo protegido. Inténtalo nuevamente.");
      return;
    }
    const{data:content,error:contentError}=await supabaseClient.from("post_content")
      .select("body").eq("post_id",post.id).maybeSingle();
    if(contentError)throw contentError;
    if(!isOpen)return;
    const body=(content?.body||"").trim();
    const description=body||(post.preview&&post.preview!==post.title?post.preview:"");
    const authorizedPost={...post,display_media_url:signedUrl};
    const media=hasMedia?renderViewerMedia(authorizedPost,viewerMark):"";
    const card=detail.querySelector(".post-detail-card");
    card.innerHTML=`<button class="post-detail-close" type="button" aria-label="Cerrar publicación">×</button>
      <div class="post-detail-head"><span class="post-detail-eyebrow">${post.access==="subscriber"?"CONTENIDO EXCLUSIVO":"PUBLICACIÓN"}</span>
        <h2 id="postDetailHeading">${esc(post.title||"Publicación")}</h2>
        <p>Por ${esc(creator.display_name||"Creador")}</p></div>
      ${media?'<div class="post-detail-media">'+media+'</div>':""}
      ${description?'<p class="post-detail-description">'+esc(description)+'</p>':!media?'<p class="post-detail-description">Sin contenido adicional.</p>':""}
    `;
    card.querySelector(".post-detail-close").onclick=close;
  }catch(error){
    console.error("No se pudo abrir la publicación:",error);
    showFailure("No se pudo abrir la publicación. Comprueba tu conexión e inténtalo nuevamente.");
  }
}
async function getPosts(creatorId){const{data,error}=await supabaseClient.from("posts").select("id,title,preview,access,image_url,media_type,media_url,created_at").eq("creator_id",creatorId).order("created_at",{ascending:false});return error?[]:(data||[]);}
function showProfileLoginNotice(){
  if(document.getElementById("five30-profile-login-notice"))return;
  const previousFocus=document.activeElement;
  const notice=document.createElement("dialog");
  notice.id="five30-profile-login-notice";
  notice.className="subscription-confirm-card";
  notice.style.cssText="position:fixed;inset:0;margin:auto;width:min(calc(100vw - 32px),420px);max-width:100%;height:max-content;text-align:center;box-sizing:border-box;";
  notice.setAttribute("aria-labelledby","five30-profile-login-heading");
  notice.innerHTML='<h2 id="five30-profile-login-heading">Primero debes registrarte o ingresar.</h2><form method="dialog"><button type="submit" class="action-btn action-primary" autofocus>Aceptar</button></form>';
  notice.addEventListener("close",()=>{notice.remove();if(previousFocus?.isConnected)previousFocus.focus();},{once:true});
  document.body.appendChild(notice);
  notice.showModal();
}
async function openProfile(i,list=creators,options={}){const c=list[i];if(!c.db){openDemoProfile(c);return;}const user=await currentUser();if(!user){showProfileLoginNotice();return;}const testViewer=await getMyProfile();const canUsePaymentLab=["aftershift","pat"].includes(String(testViewer?.username||"").toLowerCase());const creator=c.db?{id:c.id,display_name:c.name,username:c.handle.replace("@",""),bio:c.bio,subscription_price:Number(String(c.sub).replace("US$",""))}:await (async()=>{const{data}=await supabaseClient.from("profiles").select("id,display_name,username,bio,subscription_price").eq("username",c.handle.replace("@","")).maybeSingle();return data;})();if(!creator){alert("Este creador todavía no está registrado en la base de datos V0.");return;}const{data:follow}=await supabaseClient.from("follows").select("creator_id").eq("follower_id",user.id).eq("creator_id",creator.id).maybeSingle();const{data:sub}=await supabaseClient.from("subscriptions").select("creator_id,status").eq("subscriber_id",user.id).eq("creator_id",creator.id).maybeSingle();const subscribed=sub?.status==="active";const displayPrice=Number(creator.subscription_price||0)>0?"US$"+Number(creator.subscription_price).toFixed(2)+"/mes":"Precio por definir";const canViewExclusive=subscribed||user.id===creator.id;const posts=await authorizePostMedia(await getPosts(creator.id),creator.id,subscribed,user.id);const viewerMark=`ID ${user.id.replace(/-/g,"").slice(0,16).toUpperCase()}`;const overlay=document.createElement("div");overlay.className="profile-overlay";overlay.innerHTML=`<section class="creator-profile">
<button class="profile-close" id="closeProfile" aria-label="Cerrar">×</button>
<div class="profile-cover"></div>
<div class="profile-head">
 <div class="avatar">${c.portrait?'<img src="'+esc(c.portrait)+'" alt="" loading="lazy">':esc(creator.display_name.charAt(0))}</div>
 <div class="profile-main"><div class="eyebrow">CREATOR</div><h2>${esc(creator.display_name)}</h2><div class="profile-handle">@${esc(creator.username)}</div><p>${esc(creator.bio||c.bio)}</p></div>
 <div class="profile-actions"><button class="action-btn" id="followAction">${follow?"SIGUIENDO ✓":"SEGUIR"}</button><button class="action-btn action-primary" id="subAction">${subscribed?"SUSCRITO ✓":"VER SUSCRIPCIÓN"}</button></div>
</div>
<div class="profile-tabs" role="tablist" aria-label="Secciones del creador">
 <button class="profile-tab active" type="button" data-tab="content" role="tab" aria-selected="true">Contenido</button>
 <button class="profile-tab" type="button" data-tab="about" role="tab" aria-selected="false">Sobre mí</button>
 <button class="profile-tab" type="button" data-tab="subscription" role="tab" aria-selected="false">Suscripción</button>
</div>
<div class="profile-panel" data-panel="content">
<div class="post-heading"><div><div class="eyebrow">PUBLICACIONES</div><h3>Contenido de ${esc(creator.display_name)}</h3></div></div>
<div class="posts">${posts.length?posts.map(p=>`<article class="post-card">${p.access==="subscriber"&&!canViewExclusive?`<div class="post-media" style="display:flex;align-items:center;justify-content:center;flex-direction:column;min-height:175px;background:linear-gradient(135deg,#5b4438,#231b1c 53%,#4c3830);position:relative;overflow:hidden"><div aria-hidden="true" style="position:absolute;inset:-35px;background:radial-gradient(circle at 65% 42%,#b98c75 0%,#523c3b 39%,#231e22 75%);filter:blur(36px);opacity:.8"></div><div style="position:relative;color:white;font-size:26px">🔒</div><strong style="position:relative;color:white;font-size:11px;margin-top:8px">CONTENIDO EXCLUSIVO</strong><button type="button" class="unlock-post-action" style="position:relative;margin-top:13px;padding:9px 11px;background:#ffd35a;color:#17212b;border:0;border-radius:7px;font-weight:700;font-size:11px">VER SUSCRIPCIÓN</button></div>`:(p.media_url||p.image_url)?renderViewerMedia(p,viewerMark):``}<div class="post-label">${p.access==="public"?"PÚBLICO":"SOLO SUSCRIPTORES"}</div><h4>${esc(p.title)}</h4><p>${esc(p.preview||"")}</p>${p.access==="subscriber"&&!canViewExclusive?'<div class="locked">🔒 Acceso exclusivo mediante suscripción</div>':'<button class="read-post" data-post="'+p.id+'">VER PUBLICACIÓN</button>'}</article>`).join(""):'<div class="empty-posts">Este creador todavía no tiene publicaciones.</div>'}</div>
</div>
<div class="profile-panel profile-panel-extra" data-panel="about" hidden><h3>Sobre ${esc(creator.display_name)}</h3><p>${esc(creator.bio||c.bio||"Contenido exclusivo y comunidad.")}</p></div>
<div class="profile-panel profile-panel-extra" data-panel="subscription" hidden><h3>Suscripción</h3><p>Precio comercial: <strong>${esc(displayPrice)}</strong>.</p><p>Los pagos todavía no están habilitados. El contenido exclusivo se desbloqueará únicamente después de verificar un pago; por ahora no se activan nuevas suscripciones gratuitas.</p><button type="button" class="action-btn action-primary" id="tabSubscribe">${subscribed?"GESTIONAR SUSCRIPCIÓN":"VER DISPONIBILIDAD"}</button></div>
</section>`;if(options.previousOverlay?.isConnected){
  const scrollPosition=options.previousOverlay.scrollTop;
  options.previousOverlay.replaceWith(overlay);
  overlay.scrollTop=scrollPosition;
}else{
  document.body.appendChild(overlay);
}
if(options.notice){
  const toast=document.createElement("div");
  toast.className="profile-feedback";
  toast.setAttribute("role","status");
  toast.textContent=options.notice;
  overlay.appendChild(toast);
  setTimeout(()=>toast.remove(),4000);
}
overlay.querySelector("#closeProfile").onclick=()=>overlay.remove();
 if(window.AfterShiftVIP)window.AfterShiftVIP.mountProfile(overlay,{creatorId:creator.id,subscribed,owner:user.id===creator.id});
if(window.AfterShiftLiveLab)window.AfterShiftLiveLab.mount(overlay,{creatorId:creator.id,creatorName:creator.display_name,subscribed,owner:user.id===creator.id});
if(c.cover){
  try{const coverUrl=new URL(c.cover);if(coverUrl.protocol==="https:")overlay.querySelector(".profile-cover").style.backgroundImage='linear-gradient(90deg,#00000035,#00000012),url("'+coverUrl.href.replaceAll('"',"%22")+'")';}catch{}
}else if(c.portrait){
  try{const coverUrl=new URL(c.portrait);if(coverUrl.protocol==="https:")overlay.querySelector(".profile-cover").style.backgroundImage='linear-gradient(90deg,#00000035,#00000012),url("'+coverUrl.href.replaceAll('"',"%22")+'")';}catch{}
}
overlay.querySelectorAll(".profile-tab").forEach(btn=>btn.onclick=()=>{
  const tab=btn.dataset.tab;
  overlay.querySelectorAll(".profile-tab").forEach(el=>{el.classList.toggle("active",el.dataset.tab===tab);el.setAttribute("aria-selected",String(el.dataset.tab===tab));});
  overlay.querySelectorAll(".profile-panel").forEach(panel=>panel.hidden=panel.dataset.panel!==tab);
});
overlay.querySelector("#tabSubscribe").onclick=()=>overlay.querySelector("#subAction").click();
overlay.querySelectorAll(".unlock-post-action").forEach(btn=>btn.onclick=e=>{e.preventDefault();e.stopPropagation();overlay.querySelector("#subAction")?.click();});
overlay.querySelectorAll(".post-card").forEach(card=>{
  const lock=card.querySelector(".locked");
  if(!lock)return;
  const preview=card.querySelector(".post-media");
  const subscribe=()=>overlay.querySelector("#subAction")?.click();
  if(preview){preview.style.cursor="pointer";preview.setAttribute("role","button");preview.setAttribute("tabindex","0");preview.setAttribute("aria-label","Suscribirse para desbloquear contenido");preview.onclick=subscribe;preview.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();subscribe();}};}
  lock.style.cursor="pointer";lock.setAttribute("role","button");lock.setAttribute("tabindex","0");lock.onclick=subscribe;lock.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();subscribe();}};
});
let isFollowing=!!follow;
overlay.querySelector("#followAction").onclick=async()=>{
  const button=overlay.querySelector("#followAction");
  if(button.disabled)return;
  button.disabled=true;
  const{error}=isFollowing
    ?await supabaseClient.from("follows").delete().eq("follower_id",user.id).eq("creator_id",creator.id)
    :await supabaseClient.from("follows").insert({follower_id:user.id,creator_id:creator.id});
  button.disabled=false;
  if(error){alert("No pudimos cambiar el seguimiento: "+error.message);return;}
  isFollowing=!isFollowing;
  button.textContent=isFollowing?"SIGUIENDO ✓":"SEGUIR";
  await loadAccount();
};
// Todas las entradas (botón superior, miniatura y candado) pasan por confirmación.
const subscriptionAction=overlay.querySelector("#subAction");

async function updateSubscription(){
  // Existing test accounts can cancel their old trial. No browser flow creates new access.
  if(!subscribed)return showSubscriptionUnavailable();
  if(subscriptionAction.disabled)return;
  if(!confirm("¿Quieres cancelar tu suscripción de prueba a "+creator.display_name+"?"))return;
  subscriptionAction.disabled=true;
  subscriptionAction.textContent="Cancelando...";
  try{
    const {error}=await supabaseClient.from("subscriptions").delete()
      .eq("subscriber_id",user.id).eq("creator_id",creator.id);
    if(error)throw error;
    await openProfile(i,list,{previousOverlay:overlay,notice:"Suscripción de prueba cancelada. El contenido volvió a bloquearse."});
    await loadAccount();
    await render();
  }catch(err){
    subscriptionAction.disabled=false;
    subscriptionAction.textContent="SUSCRITO ✓";
    const notice=document.createElement("div");
    notice.className="profile-feedback";
    notice.setAttribute("role","alert");
    notice.textContent="No se pudo cancelar la suscripción: "+(err?.message||"Inténtalo de nuevo.");
    overlay.appendChild(notice);
    setTimeout(()=>notice.remove(),5000);
  }
}
function showSubscriptionUnavailable(){
  if(overlay.querySelector(".subscription-confirm-overlay"))return;
  const dialog=document.createElement("div");
  dialog.className="subscription-confirm-overlay";
  dialog.setAttribute("role","presentation");
  const displayedPrice=esc(displayPrice);
  dialog.innerHTML='<section class="subscription-confirm-card" role="dialog" aria-modal="true" aria-labelledby="subscriptionConfirmTitle" aria-describedby="subscriptionConfirmDesc">'+
    '<button type="button" class="subscription-confirm-close" aria-label="Cerrar">×</button>'+
    '<div class="eyebrow">5:30 · SUSCRIPCIONES</div>'+
    '<h2 id="subscriptionConfirmTitle">Acceso exclusivo</h2>'+
    '<p id="subscriptionConfirmDesc">Suscripción a <strong>'+esc(creator.display_name)+'</strong>.</p>'+
    '<div class="subscription-confirm-price"><span>Precio comercial pendiente de habilitación</span><strong>'+displayedPrice+'</strong></div>'+
    '<p class="subscription-confirm-note"><strong>Los pagos todavía no están habilitados.</strong> Para acceder a este contenido será necesario completar una compra y verificar el pago. Durante las pruebas no permitimos activar nuevas suscripciones gratuitas.</p>'+
    '<div class="subscription-confirm-actions">'+
      (canUsePaymentLab?'<button type="button" class="action-btn payment-lab-launch">PROBAR PAGOS (SIMULACIÓN)</button>':'')+
      '<button type="button" class="action-btn action-primary subscription-confirm-cancel">ENTENDIDO</button>'+
    '</div></section>';
  overlay.appendChild(dialog);
  const previousFocus=document.activeElement;
  const close=()=>{dialog.remove();if(previousFocus?.isConnected)previousFocus.focus();};
  dialog.querySelector(".subscription-confirm-close").onclick=close;
  dialog.querySelector(".subscription-confirm-cancel").onclick=close;
  const labButton=dialog.querySelector(".payment-lab-launch");
  if(labButton)labButton.onclick=()=>{
    close();
    if(window.AfterShiftPaymentLab){
      // Only this pre-authorized TEST pair can ask Supabase to refresh a 2-hour
      // controlled entitlement. The server validates identity and allowlist.
      const testAccess=(testViewer?.username==="aftershift"&&creator.username==="pat")?{
        async grant(){
          const {data,error}=await supabaseClient.rpc("v0_trial_access",{p_creator_id:creator.id,p_action:"grant"});
          if(error)throw error;
          if(!data?.ok||!data?.active)throw new Error("Supabase no confirmó la autorización de prueba.");
          return data;
        },
        async revoke(){
          const {data,error}=await supabaseClient.rpc("v0_trial_access",{p_creator_id:creator.id,p_action:"revoke"});
          if(error)throw error;
          if(!data?.ok||data?.active)throw new Error("Supabase no confirmó la revocación de prueba.");
          return data;
        },
        async onClose(){
          await openProfile(i,list,{previousOverlay:overlay,notice:"Perfil actualizado desde Supabase."});
          await loadAccount();
        }
      }:null;
      window.AfterShiftPaymentLab.open({creatorId:creator.id,creatorName:creator.display_name,testAccess});
    }
    else alert("El laboratorio todavía se está cargando. Actualiza 5:30 e inténtalo otra vez.");
  };
  dialog.addEventListener("click",e=>{if(e.target===dialog)close();});
  dialog.addEventListener("keydown",e=>{if(e.key==="Escape"){e.preventDefault();close();}});
  dialog.querySelector(".subscription-confirm-cancel").focus();
}
subscriptionAction.onclick=()=>subscribed?updateSubscription():showSubscriptionUnavailable();
overlay.querySelectorAll(".read-post").forEach(btn=>btn.onclick=()=>{
  const post=posts.find(p=>p.id===btn.dataset.post);
  if(post)openPostDetail(post,creator,viewerMark);
});}
async function becomeCreator(){
  const user=await currentUser();if(!user)return;
  const p=await getMyProfile();
  if(p?.role==="creator"){openCreatorStudio();return;}
  // No role elevation from the browser: identity/age review must be enforced by a server-side process.
  alert("El registro de creadores está en preparación. Antes de publicar necesitamos verificar identidad, mayoría de edad y derechos del contenido. Tu cuenta actual no cambiará.");
}
async function openCreatorStudio(){const user=await currentUser();if(!user)return;let p=await getMyProfile();if(!p)return;if(p.role!=="creator"){const ok=confirm("¿Quieres convertir tu cuenta en creador? Podrás publicar contenido desde 5:30.");if(ok)await becomeCreator();return;}const posts=await authorizePostMedia(await getPosts(user.id),user.id,false,user.id);const overlay=document.createElement("div");overlay.className="profile-overlay";overlay.innerHTML=`<section class="creator-studio"><button class="profile-close" id="closeStudio" aria-label="Cerrar">×</button><div class="studio-head"><div><div class="eyebrow">5:30</div><h2>Creator Studio</h2><p>Publica y administra tu contenido.</p></div><div class="studio-actions"><button class="action-btn" id="studioPricingBtn" type="button">Planes y promociones</button><button class="action-btn action-primary" id="newPostBtn" type="button">+ NUEVA PUBLICACIÓN</button></div></div><div class="studio-profile"><div><strong>${esc(p.display_name)}</strong><span>@${esc(p.username)}</span></div><div><strong id="studioDraftPrice">${window.AfterShiftPricing.hasSaved(user.id)?"US$"+window.AfterShiftPricing.get(user.id).price.toFixed(2).replace(".",","):"Sin configurar"}</strong><span>Precio comercial propuesto (borrador)</span><small class="studio-live-price">Precio activo de prueba: US$${Number(p.subscription_price||0).toFixed(2).replace(".",",")}</small></div></div><div class="post-heading"><div><div class="eyebrow">MIS PUBLICACIONES</div><h3>${posts.length} publicación${posts.length===1?"":"es"}</h3></div></div><div class="posts" id="studioPosts">${posts.length?posts.map(x=>`<article class="post-card studio-post"><div>${(x.media_url||x.image_url)?(x.media_type==="video"?`<video class="post-media studio-image" src="${esc(x.display_media_url)}" controls playsinline preload="metadata"></video>`:`<img class="post-media studio-image" src="${esc(x.display_media_url)}" alt="${esc(x.title)}">`):``}<div class="post-label">${x.access==="public"?"PÚBLICO":"SOLO SUSCRIPTORES"}</div><h4>${esc(x.title)}</h4><p>${esc(x.preview)}</p></div><button class="delete-post" data-id="${x.id}">ELIMINAR</button></article>`).join(""):'<div class="empty-posts">Todavía no has publicado nada.</div>'}</div></section>`;document.body.appendChild(overlay);
if(window.AfterShiftLiveManager)window.AfterShiftLiveManager.mount(overlay,{creatorId:user.id,creatorName:p.display_name});
if(window.AfterShiftVIP)window.AfterShiftVIP.mountStudio(overlay,{creatorId:user.id,creatorName:p.display_name});
 overlay.querySelector("#closeStudio").onclick=()=>overlay.remove();overlay.querySelector("#newPostBtn").onclick=()=>openNewPostForm(overlay,user.id);overlay.querySelector("#studioPricingBtn").onclick=()=>window.AfterShiftPricing.open(overlay,user.id);overlay.querySelectorAll(".delete-post").forEach(btn=>btn.onclick=async()=>{if(!confirm("¿Eliminar esta publicación?"))return;const{error}=await supabaseClient.from("posts").delete().eq("id",btn.dataset.id).eq("creator_id",user.id);if(error){alert(error.message);return;}overlay.remove();openCreatorStudio();});}
// Upload first with a client-generated UUID, then INSERT the complete post.
// This avoids a posts UPDATE operation, which the existing RLS does not authorize.
async function publishMediaPost({creatorId,title,body,access,mediaFile}){
  const mediaTypes={
    "image/jpeg":"jpg","image/png":"png","image/webp":"webp",
    "video/mp4":"mp4","video/webm":"webm"
  };
  const extension=mediaTypes[mediaFile.type];
  if(!extension)throw new Error("Formato no permitido.");
  const max=mediaFile.type.startsWith("video/")?50:8;
  if(mediaFile.size>max*1024*1024)throw new Error("El archivo supera el límite de "+max+" MB.");
  const postId=crypto.randomUUID();
  const storage=supabaseClient.storage.from("post-media");
  const path=creatorId+"/"+postId+"."+extension;
  const {error:uploadError}=await storage.upload(path,mediaFile,{upsert:false,contentType:mediaFile.type});
  if(uploadError)throw new Error("No se pudo subir el archivo: "+uploadError.message);
  let postInserted=false;
  try{
    // This is an object identifier only; it does not grant public read access
    // while post-media remains private.
    const mediaUrl=storage.getPublicUrl(path).data.publicUrl;
    const mediaType=mediaFile.type.startsWith("video/")?"video":"image";
    const {error:postError}=await supabaseClient.from("posts").insert({
      id:postId,creator_id:creatorId,title,preview:title,access,
      image_url:mediaType==="image"?mediaUrl:null,
      media_type:mediaType,media_url:mediaUrl
    });
    if(postError)throw new Error("No se pudo guardar la publicación: "+postError.message);
    postInserted=true;
    const {error:contentError}=await supabaseClient.from("post_content").insert({
      post_id:postId,body:body||""
    });
    if(contentError)throw new Error("No se pudo guardar el texto: "+contentError.message);
    return postId;
  }catch(error){
    if(postInserted)await supabaseClient.from("posts").delete().eq("id",postId).eq("creator_id",creatorId);
    await storage.remove([path]);
    throw error;
  }
}
function openNewPostForm(parent,creatorId){
  const formOverlay=document.createElement("div");
  formOverlay.className="form-overlay";
  formOverlay.innerHTML=`<form class="post-form" id="postForm">
    <button type="button" class="profile-close" id="closeForm" aria-label="Cerrar">×</button>
    <div class="eyebrow">NUEVA PUBLICACIÓN</div><h2>Publicar contenido</h2>
    <label>Título<input id="postTitle" maxlength="120" required placeholder="Ej. Nueva publicación"></label>
    <label>Descripción o texto (opcional)<textarea id="postBody" maxlength="3000" placeholder="Escribe algo para tus suscriptores..."></textarea></label>
    <label>Imagen o video<input id="postMedia" type="file" required accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"></label>
    <label>Acceso<select id="postAccess"><option value="subscriber" selected>Solo suscriptores</option><option value="public">Público — todos pueden verlo</option></select></label>
    <div class="form-actions"><button type="button" class="action-btn" id="cancelForm">Cancelar</button>
    <button class="action-btn action-primary" id="publishPostButton" type="submit">PUBLICAR</button></div>
    <div id="formMsg" class="form-msg" role="status" aria-live="polite"></div>
  </form>`;
  parent.appendChild(formOverlay);
  formOverlay.querySelector("#closeForm").onclick=()=>formOverlay.remove();
  formOverlay.querySelector("#cancelForm").onclick=()=>formOverlay.remove();
  formOverlay.querySelector("#postForm").onsubmit=async e=>{
    e.preventDefault();
    const title=formOverlay.querySelector("#postTitle").value.trim();
    const body=formOverlay.querySelector("#postBody").value.trim();
    const access=formOverlay.querySelector("#postAccess").value;
    const mediaFile=formOverlay.querySelector("#postMedia").files[0];
    const msg=formOverlay.querySelector("#formMsg");
    const button=formOverlay.querySelector("#publishPostButton");
    if(!title){msg.textContent="Escribe un título.";return;}
    if(!mediaFile){msg.textContent="Selecciona una imagen o video.";return;}
    if(button.disabled)return;
    button.disabled=true;
    button.textContent="PUBLICANDO...";
    msg.textContent="Subiendo archivo y guardando publicación...";
    try{
      await publishMediaPost({creatorId,title,body,access,mediaFile});
      formOverlay.remove();
      parent.remove();
      await render();
      await openCreatorStudio();
    }catch(err){
      msg.textContent=err?.message||"No se pudo publicar. Inténtalo de nuevo.";
    }finally{
      button.disabled=false;
      button.textContent="PUBLICAR";
    }
  };
}
document.getElementById("creatorSearch").addEventListener("input",e=>drawCreatorGrid(e.target.value));
document.getElementById("navSubscriptions").onclick=async()=>{
  const user=await currentUser();
  if(!user){document.getElementById("loginBtn").click();return;}
  showAccountPanel();
  await showMySubscriptions(user);
};
document.getElementById("exploreBtn").onclick=()=>document.getElementById("creators").scrollIntoView({behavior:"smooth"});
document.getElementById("allBtn").onclick=()=>{document.getElementById("creatorSearch").value="";drawCreatorGrid();document.getElementById("creators").scrollIntoView({behavior:"smooth"});};
document.getElementById("logoutBtn").onclick=async()=>{await supabaseClient.auth.signOut();location.reload()};

async function ensureProfile(user){
  if(!user)return null;
  const existing=await getMyProfile();
  if(existing)return existing;
  const username=(user.user_metadata?.username||user.user_metadata?.display_name||user.email?.split("@")[0]||"usuario").trim().replace(/\s+/g,"").replace(/^@/,"").toLowerCase().replace(/[^a-z0-9_.-]/g,"").slice(0,24)||("user"+user.id.slice(0,8));
  const display=(user.user_metadata?.display_name||username).trim();
  const {data,error}=await supabaseClient.from("profiles").insert({id:user.id,username,display_name:display,role:"user"}).select("id,username,display_name,role,bio,subscription_price").maybeSingle();
  return error?null:data;
}

// Open the panel synchronously: never wait for a network request to reveal "Mi cuenta".
function showAccountPanel(){
  const panel=document.getElementById("accountSection");
  panel.dataset.open="true";
  panel.style.display="block";
  panel.scrollIntoView({behavior:"smooth",block:"start"});
}
async function finishLogin(user){
  if(!user)return;
  showAccountPanel();
  try{
    await ensureProfile(user);
    await loadAccount(user);
    await render();
  }catch(error){
    console.error("Error al cargar Mi cuenta:",error);
    document.getElementById("accountRole").textContent="No pudimos cargar tus datos. Inténtalo nuevamente.";
  }
}

document.getElementById("signupBtn").onclick=async()=>{
  const existing=await currentUser();
  if(existing){const box=document.getElementById("accountSection");box.dataset.open="true";await loadAccount();box.scrollIntoView({behavior:"smooth"});return;}
  const email=prompt("Correo electrónico:");
  if(!email)return;
  const password=prompt("Contraseña (mínimo 6 caracteres):");
  if(!password)return;
  if(password.length<6){alert("La contraseña debe tener al menos 6 caracteres.");return;}
  const username=prompt("Nombre de usuario:");
  if(!username)return;
  const clean=username.trim().replace(/\s+/g,"").replace(/^@/,"").toLowerCase();
  if(!/^[a-z0-9_.-]{3,24}$/.test(clean)){alert("Usa 3 a 24 caracteres: letras, números, punto, guion o guion bajo.");return;}
  const {data,error}=await supabaseClient.auth.signUp({email:email.trim(),password,options:{data:{username:clean,display_name:username.trim()}}});
  if(error){alert("No se pudo crear la cuenta: "+error.message);return;}
  if(data.session&&data.user){
    if(await five30CompleteMfaIfRequired())await finishLogin(data.user);
  }else{
    alert("Cuenta creada correctamente. Revisa tu correo para confirmar la cuenta y después pulsa «Ingresar».");
  }
};

document.getElementById("loginBtn").onclick=async()=>{
  const existing=await currentUser();
  if(existing){await finishLogin(existing);return;}
  const email=prompt("Correo electrónico:");
  if(!email)return;
  const password=prompt("Contraseña:");
  if(!password)return;
  const {data,error}=await supabaseClient.auth.signInWithPassword({email:email.trim(),password});
  if(error){
    if(error.message.toLowerCase().includes("email not confirmed")){
      alert("La cuenta existe, pero falta confirmar el correo. Revisa tu bandeja de entrada y luego vuelve a ingresar.");
    }else{
      alert("No pudimos iniciar sesión: "+error.message);
    }
    return;
  }
  if(await five30CompleteMfaIfRequired())await finishLogin(data.user);
};

function handleVerificationReturn(){
  const params=new URLSearchParams(window.location.search);
  if(params.get("verified")==="1"){
    window.history.replaceState({},document.title,window.location.pathname);
    setTimeout(async()=>{
      const user=await currentUser();
      if(user) await finishLogin(user);
      else alert("Correo confirmado. Ahora pulsa «Ingresar» para entrar a 5:30.");
    },400);
  }
}
handleVerificationReturn();

// Supabase warns against awaiting other auth calls inside onAuthStateChange.
// Defer account loading until the auth callback has returned.
supabaseClient.auth.onAuthStateChange((event,session)=>{
  setTimeout(async()=>{
    try{
      if(session?.user){
        await ensureProfile(session.user);
        await loadAccount(session.user);
        await render();
      }else{
        await loadAccount();
        await render();
      }
    }catch(error){
      console.error("No se pudo actualizar la sesión:",error);
    }
  },0);
});
render();
loadAccount().catch(error=>console.error("Error inicial de cuenta:",error));
(async()=>{
 try{
  const existing=await currentUser();
  if(existing)await five30CompleteMfaIfRequired();
 }catch(error){console.error("No se pudo verificar el segundo factor:",error);}
})();

// 5:30: reusable sign-up, login and email-based password recovery.
(function(){
  const modal=document.getElementById("authModal");
  const form=document.getElementById("authForm");
  const title=document.getElementById("authTitle");
  const hint=document.getElementById("authHint");
  const userLabel=document.getElementById("authUserLabel");
  const emailLabel=document.getElementById("authEmailLabel");
  const passwordLabel=document.getElementById("authPasswordLabel");
  const username=document.getElementById("authUsername");
  const email=document.getElementById("authEmail");
  const password=document.getElementById("authPassword");
  const passwordToggle=document.getElementById("authPasswordToggle");
  const msg=document.getElementById("authMsg");
  const submit=document.getElementById("authSubmit");
  const close=document.getElementById("authClose");
  const sw=document.getElementById("authSwitch");
  const forgot=document.getElementById("authForgot");
  const google=document.getElementById("authGoogle");
  const social=document.getElementById("authSocialOptions");
  const birthLabel=document.getElementById("authBirthLabel");
  const birthdate=document.getElementById("authBirthdate");
  const termsLabel=document.getElementById("authTermsLabel");
  const terms=document.getElementById("authTerms");
  if(!modal||!form||!emailLabel||!passwordLabel||!forgot||!passwordToggle)return;
  let mode="signup";
  let recoveryAuthorized=false;

  function setPasswordVisibility(visible){
    password.type=visible?"text":"password";
    const action=visible?"Ocultar contraseña":"Mostrar contraseña";
    passwordToggle.setAttribute("aria-label",action);
    passwordToggle.setAttribute("title",action);
    passwordToggle.setAttribute("aria-pressed",String(visible));
    passwordToggle.classList.toggle("is-visible",visible);
  }
  passwordToggle.onclick=()=>setPasswordVisibility(password.type==="password");

  function open(nextMode){
    mode=nextMode;
    const signingUp=mode==="signup";
    const loggingIn=mode==="login";
    const requesting=mode==="request-reset";
    const recovering=mode==="new-password";
    title.textContent=signingUp?"Crear cuenta":loggingIn?"Ingresar":requesting?"Recuperar contraseña":"Nueva contraseña";
    hint.textContent=signingUp?"Crea tu cuenta para continuar."
      :loggingIn?"Ingresa con tu cuenta de 5:30."
      :requesting?"Ingresa el correo con el que registraste tu cuenta. Te enviaremos un enlace para recuperar el acceso."
      :"Escribe una contraseña nueva para recuperar tu cuenta.";
    userLabel.style.display=signingUp?"block":"none";
    if(social)social.style.display=(signingUp||loggingIn)?"grid":"none";
    if(birthLabel)birthLabel.style.display=signingUp?"block":"none";
    if(termsLabel)termsLabel.style.display=signingUp?"flex":"none";
    if(birthdate)birthdate.required=signingUp;
    if(terms)terms.required=signingUp;
    emailLabel.style.display=recovering?"none":"block";
    passwordLabel.style.display=requesting?"none":"block";
    forgot.style.display=loggingIn?"block":"none";
    sw.style.display=recovering?"none":"block";
    username.required=signingUp;
    email.required=!recovering;
    password.required=!requesting;
    password.minLength=recovering?8:6;
    password.autocomplete=signingUp||recovering?"new-password":"current-password";
    submit.textContent=signingUp?"CREAR CUENTA":loggingIn?"INGRESAR":requesting?"ENVIAR ENLACE":"GUARDAR CONTRASEÑA";
    sw.textContent=signingUp?"Ya tengo una cuenta → Ingresar"
      :loggingIn?"No tengo cuenta → Crear cuenta"
      :"← Volver a ingresar";
    msg.textContent="";
    password.value="";
    setPasswordVisibility(false);
    modal.style.display="flex";
    if(recovering)password.focus();
    else email.focus();
  }

  function closeModal(){
    modal.style.display="none";
    form.reset();
    setPasswordVisibility(false);
    msg.textContent="";
  }
  // Puente de interfaz para botones visibles de la portada. Nunca concede permisos.
  window.Five30Auth={
    openLogin:()=>open("login"),
    openSignup:()=>open("signup"),
    openAccount:()=>document.getElementById("loginBtn").click(),
    signedIn:()=>document.getElementById("signupBtn")?.style.display==="none"
  };
  document.addEventListener("keydown",event=>{
    if(event.key==="Escape"&&modal.style.display!=="none"){closeModal();}
  });
  close.onclick=closeModal;
  sw.onclick=()=>open(mode==="signup"?"login":mode==="login"?"signup":"login");
  forgot.onclick=()=>open("request-reset");
  if(google)google.onclick=async()=>{
    google.disabled=true;msg.textContent="Conectando con Google...";
    try{
      const {error}=await supabaseClient.auth.signInWithOAuth({
        provider:"google",
        options:{redirectTo:window.location.origin+"/?google_login=1"}
      });
      if(error)throw error;
    }catch(error){
      msg.textContent="No se pudo iniciar con Google. Debemos habilitar Google en la configuración de Five30. Puedes continuar con correo.";
      console.error("Five30 Google OAuth:",error);
    }finally{google.disabled=false;}
  };
  modal.addEventListener("click",e=>{if(e.target===modal)closeModal();});
  document.getElementById("signupBtn").onclick=()=>open("signup");
  document.getElementById("loginBtn").onclick=async()=>{
    if(await currentUser()){
      showAccountPanel();
      loadAccount().catch(error=>{
        console.error("No se pudo actualizar Mi cuenta:",error);
        document.getElementById("accountRole").textContent="No se pudo actualizar la cuenta.";
      });
    }else open("login");
  };

  // A recovery link issued by Supabase is required before changing a password.
  // Do not trust the bare ?reset_password=1 query parameter as authorization.
  supabaseClient.auth.onAuthStateChange((event,session)=>{
    if(event==="PASSWORD_RECOVERY"&&session?.user){
      recoveryAuthorized=true;
      setTimeout(()=>open("new-password"),0);
    }
  });
  // Some sessions may have expired while the email link was opened.
  if(new URLSearchParams(window.location.search).has("reset_password")){
    const errorParams=new URLSearchParams(window.location.hash.replace(/^#/,""));
    if(errorParams.has("error")||new URLSearchParams(window.location.search).has("error")){
      setTimeout(()=>{
        open("request-reset");
        msg.textContent="El enlace de recuperación expiró o no es válido. Solicita uno nuevo.";
      },0);
    }
  }

  form.onsubmit=async e=>{
    e.preventDefault();
    if(submit.disabled)return;
    msg.textContent="Procesando...";
    submit.disabled=true;
    try{
      if(mode==="signup"){
        const clean=username.value.trim().replace(/\s+/g,"").replace(/^@/,"").toLowerCase();
        if(!/^[a-z0-9_.-]{3,24}$/.test(clean)){
          msg.textContent="El usuario debe tener 3 a 24 caracteres: letras, números, punto, guion o guion bajo.";
          return;
        }
        const birth=birthdate?.value;
        const today=new Date();
        const dob=birth?new Date(birth+"T12:00:00"):null;
        const cutoff=new Date(today.getFullYear()-18,today.getMonth(),today.getDate());
        if(!dob||Number.isNaN(dob.getTime())||dob>cutoff||dob.getFullYear()<1900){
          msg.textContent="Debes tener al menos 18 años para crear una cuenta.";return;
        }
        if(!terms?.checked){msg.textContent="Debes aceptar los términos y confirmar tu mayoría de edad.";return;}
        const{data,error}=await supabaseClient.auth.signUp({
          email:email.value.trim(),
          password:password.value,
          options:{data:{username:clean,display_name:username.value.trim(),birthdate:birth,adult_declared:true},emailRedirectTo:window.location.origin+"/?verified=1"}
        });
        if(error){msg.textContent="No se pudo crear la cuenta: "+error.message;return;}
        if(data.session&&data.user){
          closeModal();
          if(await five30CompleteMfaIfRequired())await finishLogin(data.user);
        }else{
          msg.textContent="Cuenta creada. Revisa tu correo para confirmar la cuenta y luego ingresa.";
        }
      }else if(mode==="login"){
        const{data,error}=await supabaseClient.auth.signInWithPassword({email:email.value.trim(),password:password.value});
        if(error){
          msg.textContent=error.message.toLowerCase().includes("email not confirmed")
            ?"Falta confirmar el correo. Revisa tu bandeja de entrada."
            :"El correo o la contraseña no son correctos. Compruébalos o usa «¿Olvidaste tu contraseña?»";
          return;
        }
        closeModal();
        if(await five30CompleteMfaIfRequired())await finishLogin(data.user);
      }else if(mode==="request-reset"){
        const target=email.value.trim();
        if(!target){msg.textContent="Escribe el correo de tu cuenta.";return;}
        const{error}=await supabaseClient.auth.resetPasswordForEmail(target,{
          redirectTo:window.location.origin+"/?reset_password=1"
        });
        if(error){
          console.error("No se pudo solicitar recuperación:",error.message);
          msg.textContent="No se pudo enviar el enlace. Inténtalo nuevamente en unos minutos.";
          return;
        }
        // Avoid revealing whether an email is registered.
        msg.textContent="Si ese correo está asociado a una cuenta, recibirás un enlace de recuperación. Revisa también la carpeta Spam.";
      }else if(mode==="new-password"){
        if(!recoveryAuthorized){msg.textContent="Primero abre el enlace de recuperación enviado a tu correo.";return;}
        if(password.value.length<8){msg.textContent="Tu nueva contraseña debe tener al menos 8 caracteres.";return;}
        const{data,error}=await supabaseClient.auth.updateUser({password:password.value});
        if(error){msg.textContent="No se pudo cambiar la contraseña. Solicita otro enlace si expiró.";return;}
        recoveryAuthorized=false;
        // Remove the recovery flag without navigating away from the current page.
        const url=new URL(window.location.href);
        url.searchParams.delete("reset_password");
        url.searchParams.delete("error");
        url.searchParams.delete("error_description");
        url.hash="";
        window.history.replaceState({},document.title,url.pathname+url.search);
        closeModal();
        if(await five30CompleteMfaIfRequired())await finishLogin(data.user);
      }
    }catch(err){
      console.error("Error de autenticación:",err);
      msg.textContent="Ocurrió un error. Comprueba tu conexión e inténtalo nuevamente.";
    }finally{
      submit.disabled=false;
    }
  };
})();
