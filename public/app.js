const API_BASE=(window.SHADE_API_BASE||'').replace(/\/$/,'');
const LOCAL_SHADE_KEY='shade_commons_community_spots_v1';
const INDIA={center:[22.5937,78.9629],zoom:5};
const map=L.map('map',{zoomControl:false,minZoom:3,maxZoom:19,preferCanvas:true}).setView(INDIA.center,INDIA.zoom);
L.control.zoom({position:'bottomright'}).addTo(map);

const esriSatellite=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:19,maxNativeZoom:17,attribution:'Tiles &copy; Esri &bull; &copy; OpenStreetMap contributors'}).addTo(map);
const esriLabels=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',{maxZoom:17,opacity:0.9,interactive:false}).addTo(map);
const osmStreet=L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{minZoom:18,maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);

const els={
  sidebar:document.getElementById('sidebar'),
  search:document.getElementById('search'),
  suggestions:document.getElementById('suggestions'),
  communityList:document.getElementById('communityList'),
  loading:document.getElementById('loading'),
  loadingText:document.getElementById('loadingText'),
  toast:document.getElementById('toast'),
  modal:document.getElementById('modal'),
  routePanel:document.getElementById('routePanel'),
  routeTitle:document.getElementById('routeTitle'),
  routeMeta:document.getElementById('routeMeta'),
  routeSteps:document.getElementById('routeSteps'),
  trackBtn:document.getElementById('trackBtn')
};

const catNames={
  community:'Community shade',
  tree:'Individual tree',
  park:'Park / garden',
  garden:'Garden',
  green_area:'Forest / green area',
  shelter:'Shelter',
  bus_shelter:'Bus stop / shelter',
  covered_walkway:'Covered walkway'
};

const catColors={
  community:'#2CC48A',
  tree:'#3F9B62',
  park:'#38A169',
  garden:'#48BB78',
  green_area:'#1F6B4A',
  shelter:'#D9A62E',
  bus_shelter:'#D87542',
  covered_walkway:'#8177D8'
};

const markerLayer=L.layerGroup().addTo(map);
const tintLayer=L.layerGroup();
let markersById=new Map(), allItems=[], communitySpots=[], userLocation=null, searchTimer=null, scanTimer=null, scanController=null, watchId=null, userMarker=null, accuracyCircle=null, routeLayer=null, routeBusy=false;

function esc(s){return String(s).replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]))}
function toast(msg){els.toast.textContent=msg;els.toast.classList.remove('hidden');clearTimeout(toast.t);toast.t=setTimeout(()=>els.toast.classList.add('hidden'),3800)}
function setLoading(v,text='Scanning shade spots…'){els.loading.classList.toggle('hidden',!v);els.loadingText.textContent=text}
function distanceKm(a,b,c,d){const R=6371,p=Math.PI/180,x=(c-a)*p,y=(d-b)*p,q=Math.sin(x/2)**2+Math.cos(a*p)*Math.cos(c*p)*Math.sin(y/2)**2;return R*2*Math.atan2(Math.sqrt(q),Math.sqrt(1-q))}
function fmt(km){return km<1?`${Math.round(km*1000)} m`:`${km.toFixed(1)} km`}
function fmtTime(sec){const m=Math.max(1,Math.round(sec/60));return m<60?`${m} min`:`${Math.floor(m/60)}h ${m%60}m`}

function updateTintVisibility(){
  if(map.getZoom()>=14){
    if(!map.hasLayer(tintLayer))tintLayer.addTo(map);
  }else if(map.hasLayer(tintLayer)){
    map.removeLayer(tintLayer);
  }
}

function readCachedCommunitySpots(){
  try{
    const raw=JSON.parse(localStorage.getItem(LOCAL_SHADE_KEY)||'[]');
    if(!Array.isArray(raw))return[];
    return raw.map(x=>({...x,category:'community',hasCover:true,coverReason:x.coverReason||'Community / local shade',source:'Community'}));
  }catch{return[]}
}

function writeCachedCommunitySpots(list){
  try{localStorage.setItem(LOCAL_SHADE_KEY,JSON.stringify(list))}catch{}
}

function renderCommunityList(){
  const spots=communitySpots;
  if(!els.communityList)return;
  if(!spots.length){
    els.communityList.innerHTML='<div class="community-item"><div><strong>No community spots yet</strong><small>Tap "+ Add spot" to share real trees or shade with everyone.</small></div></div>';
    return;
  }
  els.communityList.innerHTML=spots.map(s=>`
    <div class="community-item">
      <div>
        <strong>${esc(s.name)}</strong>
        <small>${esc(s.coverReason||'Cover noted')} • ${Number(s.lat).toFixed(4)}, ${Number(s.lon).toFixed(4)}</small>
      </div>
      <div class="community-actions">
        <button class="route-small" onclick="window.focusSpot('${esc(s.id)}')">Go</button>
      </div>
    </div>
  `).join('');
}

window.focusSpot=function(id){
  const item=allItems.find(x=>x.id===id)||communitySpots.find(x=>x.id===id);
  if(!item)return;
  map.setView([item.lat,item.lon],17);
  markersById.get(id)?.openPopup();
};

async function fetchJSON(url,options={}){
  const r=await fetch(API_BASE+url,options);
  let d={};
  try{d=await r.json()}catch{}
  if(!r.ok)throw new Error(d.error||`Request failed (${r.status})`);
  return d;
}

async function refreshSharedCommunity(){
  const cached=readCachedCommunitySpots();
  if(!communitySpots.length&&cached.length){
    communitySpots=cached;
    renderCommunityList();
  }
  try{
    const d=await fetchJSON('/api/community');
    if(Array.isArray(d.items)){
      communitySpots=d.items;
      writeCachedCommunitySpots(d.items);
      renderCommunityList();
      mergeItems(d.items);
    }
  }catch{
    communitySpots=cached;
    renderCommunityList();
  }
}

async function addCommunitySpot(){
  const target=userLocation||map.getCenter();
  const lat=Number(target.lat);
  const lon=Number(target.lng??target.lon);
  const name=(prompt('Name this shade spot (e.g., 17-year-old roadside tree):','Local shade spot')||'Local shade spot').trim();
  const coverReason=(prompt('Cover type (e.g., Tree canopy, Covered walkway, Shelter):','Cover noted')||'Cover noted').trim();
  if(!name)return;
  setLoading(true,'Saving shared spot…');
  try{
    const d=await fetchJSON('/api/community',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name,coverReason,lat,lon})
    });
    const saved=d.item||{id:`comm-${Date.now()}`,name,category:'community',lat,lon,hasCover:true,coverReason,source:'Community'};
    communitySpots=[saved,...communitySpots.filter(x=>x.id!==saved.id)];
    writeCachedCommunitySpots(communitySpots);
    renderCommunityList();
    mergeItems([saved]);
    map.setView([lat,lon],Math.max(map.getZoom(),16));
    toast(`Shared "${saved.name}" with everyone.`);
  }catch(e){
    toast(e.message||'Could not save shared spot.');
  }finally{
    setLoading(false);
  }
}

document.getElementById('addLocalBtn')?.addEventListener('click',addCommunitySpot);

function popupHtml(item){
  const status=item.hasCover?'Cover noted':'Mapped candidate (no cover tag)';
  return `<div style="min-width:200px"><b style="font-size:12px">${esc(item.name||catNames[item.category]||'Shade spot')}</b><div style="font-size:10px;opacity:.82;margin:4px 0">${esc(catNames[item.category]||item.category)} • <strong>${esc(status)}</strong></div><div style="font-size:10px;opacity:.8">${esc(item.coverReason||(item.hasCover?'Cover tagged':'Mapped in OSM'))}</div><button class="route-small" style="margin-top:6px" onclick="window.routeToItem('${esc(item.id)}')">↗ Walk here</button></div>`;
}

function compactTintRadius(item){
  if(item.category==='green_area')return 28;
  if(item.category==='park'||item.category==='garden')return 22;
  if(item.category==='community'||item.category==='tree')return 9;
  return 7;
}

function renderMarkers(items){
  markerLayer.clearLayers();
  tintLayer.clearLayers();
  markersById.clear();

  for(const item of items){
    const color=catColors[item.category]||'#3F9B62';
    const isGreenTint=item.category==='community'||item.category==='tree'||item.category==='park'||item.category==='garden'||item.category==='green_area';
    const tintColor=isGreenTint?'#2F9E5B':color;

    const tint=L.circle([item.lat,item.lon],{
      radius:compactTintRadius(item),
      color:tintColor,
      weight:1,
      opacity:item.hasCover?0.42:0.22,
      fillColor:tintColor,
      fillOpacity:item.hasCover?0.16:0.08,
      interactive:false
    });
    tintLayer.addLayer(tint);

    const core=L.circleMarker([item.lat,item.lon],{
      radius:6,
      color:'#FFFFFF',
      weight:1.8,
      dashArray:item.hasCover?null:'3 2',
      fillColor:color,
      fillOpacity:0.95
    });
    core.bindPopup(popupHtml(item));
    markerLayer.addLayer(core);
    markersById.set(item.id,core);
  }
  updateTintVisibility();
}

function mergeItems(items){
  const byId=new Map(allItems.map(x=>[x.id,x]));
  for(const x of items)byId.set(x.id,x);
  allItems=[...byId.values()];
  renderMarkers(allItems);
}

async function scan(){
  mergeItems(communitySpots);
  if(!navigator.onLine){toast('Offline: showing cached shade spots.');return}
  if(scanController)scanController.abort();
  scanController=new AbortController();
  const b=map.getBounds();
  const span=(b.getNorth()-b.getSouth())*(b.getEast()-b.getWest());
  if(span>0.35){toast('Zoom in a little more to scan shade spots.');return}
  setLoading(true);
  try{
    const p=new URLSearchParams({south:b.getSouth(),west:b.getWest(),north:b.getNorth(),east:b.getEast()});
    const d=await fetchJSON('/api/shade?'+p,{signal:scanController.signal});
    mergeItems(d.items||[]);
    toast(`Loaded ${(d.items?.length||0)} shade spots.`);
  }catch(e){if(e.name!=='AbortError')toast(e.message)}
  finally{setLoading(false)}
}

function scheduleScan(){clearTimeout(scanTimer);scanTimer=setTimeout(scan,700)}
map.on('zoomend',updateTintVisibility);
map.on('moveend zoomend',scheduleScan);
document.getElementById('scanBtn').onclick=scan;

async function search(q){
  q=q.trim();
  if(q.length<2)return;
  els.suggestions.classList.add('hidden');
  setLoading(true,'Searching…');
  try{
    const d=await fetchJSON('/api/search?q='+encodeURIComponent(q));
    if(!d.items?.length){toast('No place found.');return}
    const x=d.items[0];
    map.setView([x.lat,x.lon],Math.max(map.getZoom(),14));
    els.search.value=x.label||x.name;
    setTimeout(scan,350);
  }catch(e){toast(e.message)}
  finally{setLoading(false)}
}

els.search.addEventListener('input',()=>{
  clearTimeout(searchTimer);
  const q=els.search.value.trim();
  if(q.length<3){els.suggestions.classList.add('hidden');return}
  searchTimer=setTimeout(async()=>{
    try{
      const d=await fetchJSON('/api/search?q='+encodeURIComponent(q));
      els.suggestions.innerHTML=(d.items||[]).map((x,i)=>`<div class="suggestion" data-i="${i}"><b>${esc(x.name)}</b><small>${esc(x.label)}</small></div>`).join('');
      els.suggestions.classList.toggle('hidden',!(d.items||[]).length);
      els.suggestions.querySelectorAll('.suggestion').forEach(el=>el.onclick=()=>{
        const x=d.items[+el.dataset.i];
        els.suggestions.classList.add('hidden');
        els.search.value=x.label||x.name;
        map.setView([x.lat,x.lon],Math.max(map.getZoom(),14));
        setTimeout(scan,350);
      });
    }catch{els.suggestions.classList.add('hidden')}
  },500);
});
els.search.addEventListener('keydown',e=>{if(e.key==='Enter')search(els.search.value)});
document.getElementById('searchBtn').onclick=()=>search(els.search.value);
document.addEventListener('click',e=>{if(!e.target.closest('.search-wrap'))els.suggestions.classList.add('hidden')});

function drawUser(){
  if(!userLocation)return;
  const fill=document.documentElement.dataset.theme==='light'?'#1F3A47':'#8AB2C4';
  if(!userMarker)userMarker=L.circleMarker([userLocation.lat,userLocation.lon],{radius:8,color:'#FFFFFF',fillColor:fill,fillOpacity:.95,weight:2.5}).addTo(map);
  else{userMarker.setLatLng([userLocation.lat,userLocation.lon]);userMarker.setStyle({fillColor:fill})}
  if(!accuracyCircle)accuracyCircle=L.circle([userLocation.lat,userLocation.lon],{radius:60,color:fill,fillColor:fill,fillOpacity:.1,weight:1}).addTo(map);
  else{accuracyCircle.setLatLng([userLocation.lat,userLocation.lon]);accuracyCircle.setStyle({color:fill,fillColor:fill})}
}

function locateOnce(){
  return new Promise((resolve,reject)=>{
    if(!navigator.geolocation){toast('Location not supported.');reject(new Error('No geolocation'));return}
    setLoading(true,'Getting your location…');
    navigator.geolocation.getCurrentPosition(p=>{
      userLocation={lat:p.coords.latitude,lon:p.coords.longitude};
      drawUser();
      map.setView([userLocation.lat,userLocation.lon],16);
      setLoading(false);
      setTimeout(scan,300);
      resolve(userLocation);
    },e=>{setLoading(false);toast('Location permission denied.');reject(e)},{enableHighAccuracy:true,timeout:12000});
  });
}

function toggleTracking(){
  if(watchId!==null){
    navigator.geolocation.clearWatch(watchId);
    watchId=null;
    els.trackBtn.textContent='◎ Track my movement';
    els.trackBtn.classList.remove('active');
    return;
  }
  if(!navigator.geolocation){toast('Location not supported.');return}
  els.trackBtn.textContent='◉ Tracking movement';
  els.trackBtn.classList.add('active');
  watchId=navigator.geolocation.watchPosition(p=>{
    userLocation={lat:p.coords.latitude,lon:p.coords.longitude};
    drawUser();
    map.panTo([userLocation.lat,userLocation.lon],{animate:true});
    scheduleScan();
  },()=>{toast('Tracking failed.');},{enableHighAccuracy:true,maximumAge:5000,timeout:15000});
}

document.getElementById('locateBtn').onclick=locateOnce;
els.trackBtn.onclick=toggleTracking;

function decodePolyline(str,precision=6){let index=0,lat=0,lng=0,out=[];while(index<str.length){let b,shift=0,result=0;do{b=str.charCodeAt(index++)-63;result|=(b&31)<<shift;shift+=5}while(b>=32);lat+=result&1?~(result>>1):result>>1;shift=0;result=0;do{b=str.charCodeAt(index++)-63;result|=(b&31)<<shift;shift+=5}while(b>=32);lng+=result&1?~(result>>1):result>>1;out.push([lat/10**precision,lng/10**precision])}return out}
function clearRoute(){if(routeLayer){map.removeLayer(routeLayer);routeLayer=null}els.routePanel.classList.add('hidden');els.routeSteps.innerHTML=''}

async function routeToItem(id){
  const item=allItems.find(x=>x.id===id)||communitySpots.find(x=>x.id===id);
  if(!item)return;
  if(!userLocation){await locateOnce();if(!userLocation)return}
  if(routeBusy)return;
  routeBusy=true;
  setLoading(true,'Calculating walking route…');
  els.routePanel.classList.remove('hidden');
  els.routeTitle.textContent=`Walking to ${item.name||catNames[item.category]||'shade spot'}`;
  els.routeMeta.textContent='Calculating…';
  els.routeSteps.innerHTML='';
  try{
    const d=await fetchJSON('/api/route',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({from:userLocation,to:{lat:item.lat,lon:item.lon}})});
    if(routeLayer)map.removeLayer(routeLayer);
    routeLayer=L.polyline(decodePolyline(d.shape,6),{color:'#2B5948',weight:5,opacity:.92}).addTo(map);
    map.fitBounds(routeLayer.getBounds(),{padding:[50,50]});
    els.routeMeta.textContent=`${fmt(d.distanceKm)} • ~${fmtTime(d.durationSec)}`;
    els.routeSteps.innerHTML=(d.steps||[]).map(s=>`<div class="route-step">${esc(s)}</div>`).join('');
  }catch(e){els.routeMeta.textContent='Route unavailable';toast(e.message)}
  finally{setLoading(false);routeBusy=false}
}
window.routeToItem=routeToItem;

document.getElementById('bestBtn').onclick=async()=>{
  if(!userLocation){await locateOnce();if(!userLocation)return}
  const ranked=allItems.map(x=>({...x,d:distanceKm(userLocation.lat,userLocation.lon,x.lat,x.lon)})).sort((a,b)=>(a.d-(a.hasCover?0.06:0))-(b.d-(b.hasCover?0.06:0)));
  if(!ranked.length){toast('Scan an area or add a community spot first.');return}
  routeToItem(ranked[0].id);
};

document.getElementById('closeRoute').onclick=clearRoute;
document.getElementById('aboutBtn').onclick=()=>els.modal.classList.remove('hidden');
document.getElementById('closeModal').onclick=()=>els.modal.classList.add('hidden');
els.modal.addEventListener('click',e=>{if(e.target===els.modal)els.modal.classList.add('hidden')});

(function initTheme(){
  const KEY='shade_commons_theme';
  const root=document.documentElement;
  const btn=document.getElementById('themeToggleBtn');
  const meta=document.querySelector('meta[name="theme-color"]');
  function apply(mode){
    const next=mode==='light'?'light':'dark';
    root.dataset.theme=next;
    localStorage.setItem(KEY,next);
    if(meta)meta.setAttribute('content',next==='light'?'#DCE3E7':'#10181E');
    if(btn){btn.textContent=next==='light'?'☾':'☀';btn.title=next==='light'?'Switch to Dark theme':'Switch to Light theme'}
    drawUser();
  }
  apply(localStorage.getItem(KEY)||'dark');
  btn?.addEventListener('click',()=>apply(root.dataset.theme==='dark'?'light':'dark'));
})();

refreshSharedCommunity();
if('serviceWorker' in navigator && location.protocol.startsWith('http')){navigator.serviceWorker.register('/sw.js').catch(()=>{})}
