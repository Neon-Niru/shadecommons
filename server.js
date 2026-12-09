import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {URL} from 'node:url';

let pgPool=null;
async function getPgPool(){
  if(pgPool)return pgPool;
  const connStr=process.env.DATABASE_URL||'';
  if(!connStr)return null;
  const {Pool}=await import('pg');
  pgPool=new Pool({
    connectionString:connStr,
    ssl:{rejectUnauthorized:false}
  });
  return pgPool;
}

const PORT=Number(process.env.PORT||3000);
const ROOT=path.resolve('public');
const APP_NAME=process.env.APP_NAME||'Shade Commons India/1.0 (+local)';
const OVERPASS=[process.env.OVERPASS_URL,'https://ovp.dresel.systems/api-as/interpreter','https://overpass.private.coffee/api/interpreter','https://overpass-api.de/api/interpreter','https://maps.mail.ru/osm/tools/overpass/api/interpreter'].filter(Boolean);
const cache=new Map(), recent=new Map(), CACHE_TTL=300000;

const VALHALLA=[process.env.VALHALLA_URL,'https://valhalla1.openstreetmap.de/route','https://valhalla.openstreetmap.de/route'].filter(Boolean);
const SUPABASE_URL=(process.env.SUPABASE_URL||'').replace(/\/$/,'');
const SUPABASE_KEY=process.env.SUPABASE_ANON_KEY||process.env.SUPABASE_SECRET_KEY||'';

const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8'};
function send(res,status,body,type='application/json'){res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin','Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type'});if(Buffer.isBuffer(body))return res.end(body);res.end(typeof body==='string'?body:JSON.stringify(body))}
function rate(key,ms){const n=Date.now(),l=recent.get(key)||0;if(n-l<ms)return false;recent.set(key,n);return true}
function getText(url,opts={},timeout=12000){return new Promise((resolve,reject)=>{const u=new URL(url);const lib=u.protocol==='https:'?https:http;const req=lib.request(u,{method:opts.method||'GET',headers:opts.headers||{},timeout},r=>{let d='';r.setEncoding('utf8');r.on('data',c=>d+=c);r.on('end',()=>r.statusCode>=200&&r.statusCode<300?resolve(d):reject(new Error(`${r.statusCode} ${r.statusMessage||''}`)))});req.on('timeout',()=>req.destroy(new Error('timeout')));req.on('error',reject);if(opts.body)req.write(opts.body);req.end()})}
function cleanBbox(q){const a=['south','west','north','east'].map(k=>Number(q.get(k)));if(a.some(Number.isNaN)||a[0]>=a[2]||a[1]>=a[3]||a[0]<-90||a[2]>90||a[1]<-180||a[3]>180)return null;if((a[2]-a[0])*(a[3]-a[1])>0.35)return null;return a}

function hasSupabase(){return Boolean(process.env.DATABASE_URL||(SUPABASE_URL&&SUPABASE_KEY))}

function supabaseHeaders(extra={}){
  return {apikey:SUPABASE_KEY,...extra};
}

function formatCommunityRow(row){
  return {
    id:String(row.id),
    name:String(row.name||'Local shade spot'),
    category:'community',
    lat:Number(row.lat),
    lon:Number(row.lon),
    hasCover:true,
    coverReason:String(row.cover_reason||'Community / local shade'),
    source:'Community',
    status:'cover_noted',
    createdAt:row.created_at||null
  };
}

async function fetchCommunitySpots(bbox=null){
  const pool=await getPgPool();
  if(pool){
    if(Array.isArray(bbox)&&bbox.length===4){
      const [south,west,north,east]=bbox;
      const {rows}=await pool.query(
        'select id,name,cover_reason,lat,lon,created_at from public.community_spots where lat >= $1 and lat <= $2 and lon >= $3 and lon <= $4 order by created_at desc limit 500',
        [south,north,west,east]
      );
      return rows.map(formatCommunityRow).filter(x=>Number.isFinite(x.lat)&&Number.isFinite(x.lon));
    }
    const {rows}=await pool.query(
      'select id,name,cover_reason,lat,lon,created_at from public.community_spots order by created_at desc limit 500'
    );
    return rows.map(formatCommunityRow).filter(x=>Number.isFinite(x.lat)&&Number.isFinite(x.lon));
  }
  if(!SUPABASE_URL||!SUPABASE_KEY)return [];
  const u=new URL(`${SUPABASE_URL}/rest/v1/community_spots`);
  u.searchParams.set('select','id,name,cover_reason,lat,lon,created_at');
  u.searchParams.set('order','created_at.desc');
  u.searchParams.set('limit','500');
  if(Array.isArray(bbox)&&bbox.length===4){
    const [south,west,north,east]=bbox;
    u.searchParams.set('and',`(lat.gte.${south},lat.lte.${north},lon.gte.${west},lon.lte.${east})`);
  }
  const txt=await getText(u.toString(),{
    method:'GET',
    headers:supabaseHeaders({
      Accept:'application/json'
    })
  },10000);
  const rows=JSON.parse(txt||'[]');
  if(!Array.isArray(rows))return [];
  return rows.map(formatCommunityRow).filter(x=>Number.isFinite(x.lat)&&Number.isFinite(x.lon));
}

async function insertCommunitySpot({name,coverReason,lat,lon}){
  if(!hasSupabase())throw new Error('Supabase is not configured on the server.');
  const id=`comm-${crypto.randomUUID()}`;
  const pool=await getPgPool();
  if(pool){
    const {rows}=await pool.query(
      'insert into public.community_spots (id,name,cover_reason,lat,lon) values ($1,$2,$3,$4,$5) returning id,name,cover_reason,lat,lon,created_at',
      [id,name,coverReason,lat,lon]
    );
    return formatCommunityRow(rows[0]||{id,name,cover_reason:coverReason,lat,lon});
  }
  const payload=[{
    id,
    name,
    cover_reason:coverReason,
    lat,
    lon
  }];
  const txt=await getText(`${SUPABASE_URL}/rest/v1/community_spots`,{
    method:'POST',
    headers:supabaseHeaders({
      'Content-Type':'application/json',
      Prefer:'return=representation'
    }),
    body:JSON.stringify(payload)
  },10000);
  const rows=JSON.parse(txt||'[]');
  return formatCommunityRow(Array.isArray(rows)&&rows[0]?rows[0]:{id,name,cover_reason:coverReason,lat,lon});
}

function overpassQuery(b){
  const box=b.join(',');
  return `[out:json][timeout:24];(
    nwr["natural"="tree"](${box});
    nwr["natural"~"^(wood|scrub)$"](${box});
    nwr["landuse"~"^(forest|recreation_ground|meadow)$"](${box});
    nwr["leisure"~"^(park|garden|nature_reserve)$"](${box});
    nwr["amenity"="shelter"](${box});
    nwr["building"="roof"](${box});
    nwr["highway"="bus_stop"](${box});
    nwr["public_transport"="platform"]["bus"="yes"](${box});
    nwr["amenity"="bus_station"](${box});
    nwr["tunnel"="building_passage"](${box});
    nwr["covered"]["covered"!~"^(no|false|0)$"](${box});
  );out center tags 500;`;
}

function classifyTags(t={}){
  if(t.natural==='tree'){
    return {category:'tree',hasCover:true,coverReason:'Tree canopy'};
  }
  if(t.natural==='wood'||t.natural==='scrub'||t.landuse==='forest'||t.landuse==='recreation_ground'||t.landuse==='meadow'||t.leisure==='nature_reserve'){
    return {category:'green_area',hasCover:true,coverReason:'Green / wooded cover'};
  }
  if(t.leisure==='park'){
    const cov=t.shelter==='yes'||(t.covered&&t.covered!=='no');
    return {category:'park',hasCover:cov,coverReason:cov?'Shelter/cover noted in park':'Park polygon (cover not tagged)'};
  }
  if(t.leisure==='garden'){
    const cov=t.shelter==='yes'||(t.covered&&t.covered!=='no');
    return {category:'garden',hasCover:cov,coverReason:cov?'Shelter/cover noted in garden':'Garden polygon (cover not tagged)'};
  }
  if(t.amenity==='shelter'||t.building==='roof'){
    return {category:'shelter',hasCover:true,coverReason:'Roof / shelter tagged'};
  }
  if(t.highway==='bus_stop'||t.public_transport==='platform'||t.amenity==='bus_station'){
    const cov=t.shelter==='yes'||(t.covered&&t.covered!=='no');
    return {category:'bus_shelter',hasCover:cov,coverReason:cov?'Shelter/cover tagged at stop':'Stop mapped (cover not tagged)'};
  }
  return {category:'covered_walkway',hasCover:true,coverReason:'Covered path / passage'};
}

async function overpass(q){let last;for(const endpoint of OVERPASS){try{const body='data='+encodeURIComponent(q);const txt=await getText(endpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','User-Agent':APP_NAME,'Referer':'http://localhost:'+PORT+'/'},body},26000);return {data:JSON.parse(txt),endpoint}}catch(e){last=e}}throw last||new Error('No Overpass endpoint available')}
async function route(req,res){const u=new URL(req.url,'http://localhost');if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type'});return res.end()}
if(u.pathname==='/api/health')return send(res,200,{ok:true,project:'Shade Commons India',overpassCount:OVERPASS.length,supabaseConfigured:hasSupabase(),time:new Date().toISOString()});

function distanceKm(a,b,c,d){const R=6371,p=Math.PI/180,x=(c-a)*p,y=(d-b)*p,q=Math.sin(x/2)**2+Math.cos(a*p)*Math.cos(c*p)*Math.sin(y/2)**2;return R*2*Math.atan2(Math.sqrt(q),Math.sqrt(1-q))}

if(u.pathname==='/api/community' && req.method==='GET'){
  try{
    const b=cleanBbox(u.searchParams);
    const items=await fetchCommunitySpots(b);
    return send(res,200,{ok:true,items});
  }catch(e){
    return send(res,503,{ok:false,error:'Could not load community shade spots.',detail:e.message});
  }
}

if(u.pathname==='/api/community' && req.method==='POST'){
  let raw='';req.on('data',c=>raw+=c);await new Promise(resolve=>req.on('end',resolve));
  try{
    if(!rate('community_post',1500))return send(res,429,{ok:false,error:'Please wait a moment before adding another spot.'});
    const body=JSON.parse(raw||'{}');
    const name=String(body.name||'').trim().slice(0,120);
    const coverReason=String(body.coverReason||body.cover_reason||'Cover noted').trim().slice(0,140)||'Cover noted';
    const lat=Number(body.lat),lon=Number(body.lon);
    if(!name||!Number.isFinite(lat)||!Number.isFinite(lon)||lat<-90||lat>90||lon<-180||lon>180){
      return send(res,400,{ok:false,error:'Please provide a valid spot name and coordinates.'});
    }
    const item=await insertCommunitySpot({name,coverReason,lat,lon});
    cache.clear();
    return send(res,201,{ok:true,item});
  }catch(e){
    return send(res,503,{ok:false,error:'Could not save community shade spot.',detail:e.message});
  }
}

if(u.pathname==='/api/route' && req.method==='POST'){
 let raw='';req.on('data',c=>raw+=c);await new Promise(resolve=>req.on('end',resolve));
 try{
  const body=JSON.parse(raw||'{}');const from=body.from,to=body.to;
  if(!from||!to||![from.lat,from.lon,to.lat,to.lon].every(Number.isFinite))return send(res,400,{ok:false,error:'Invalid route coordinates.'});
  if(distanceKm(from.lat,from.lon,to.lat,to.lon)>20)return send(res,400,{ok:false,error:'Walking route is limited to 20 km for reliable pedestrian guidance.'});
  if(!rate('route',700))return send(res,429,{ok:false,error:'Route service is rate-limited. Please wait a moment.'});
  const payload={locations:[{lat:Number(from.lat),lon:Number(from.lon),type:'break'},{lat:Number(to.lat),lon:Number(to.lon),type:'break'}],costing:'pedestrian',costing_options:{pedestrian:{walking_speed:4.8}},units:'kilometers',language:'en-US',directions_type:'maneuvers'};
  let last;
  for(const endpoint of VALHALLA){try{const txt=await getText(endpoint,{method:'POST',headers:{'Content-Type':'application/json','User-Agent':APP_NAME},body:JSON.stringify(payload)},18000);const d=JSON.parse(txt);const trip=d.trip||d;const shape=trip.legs?.map(x=>x.shape).find(Boolean);if(!shape)throw new Error('Routing service returned no route shape.');const summary=trip.summary||{};const steps=[];(trip.legs||[]).forEach(leg=>(leg.maneuvers||[]).forEach(m=>m.instruction&&steps.push(m.instruction)));return send(res,200,{ok:true,distanceKm:Number(summary.length||0),durationSec:Number(summary.time||0),shape,steps,endpoint})}catch(e){last=e}}
  return send(res,503,{ok:false,error:'Walking route service is temporarily unavailable. The shade candidate is still available, but turn-by-turn routing could not be calculated.',detail:last?.message});
 }catch(e){return send(res,400,{ok:false,error:'Invalid route request.'})}
}

if(u.pathname==='/api/shade'){
 const b=cleanBbox(u.searchParams);if(!b)return send(res,400,{ok:false,error:'Invalid or oversized map area. Zoom in slightly and retry.'});const key=b.map(x=>x.toFixed(4)).join(',');const c=cache.get(key);if(c&&c.expires>Date.now())return send(res,200,{...c.value,cached:true});if(!rate('shade:'+key,1200))return send(res,429,{ok:false,error:'Please wait a moment before scanning this same area again.'});
 try{
  const {data,endpoint}=await overpass(overpassQuery(b));
  const communityItems=await fetchCommunitySpots(b).catch(()=>[]);
  const seen=new Set();
  const osmItems=(data.elements||[]).map(el=>{const lat=el.lat??el.center?.lat,lon=el.lon??el.center?.lon;if(lat==null||lon==null)return null;const t=el.tags||{};const {category,hasCover,coverReason}=classifyTags(t);const id=`${el.type}/${el.id}`;if(seen.has(id))return null;seen.add(id);return{id,lat,lon,category,hasCover,coverReason,name:t.name||t['name:en']||null,source:'OpenStreetMap / Overpass',status:hasCover?'cover_noted':'mapped_candidate',tags:t}}).filter(Boolean);
  const items=[...communityItems,...osmItems];
  const value={ok:true,items,meta:{count:items.length,communityCount:communityItems.length,endpoint,osmBase:data.osm3s?.timestamp_osm_base||null,bbox:b}};
  cache.set(key,{expires:Date.now()+CACHE_TTL,value});
  return send(res,200,value);
 }catch(e){
  const communityItems=await fetchCommunitySpots(b).catch(()=>[]);
  if(communityItems.length)return send(res,200,{ok:true,items:communityItems,degraded:true,meta:{count:communityItems.length,communityCount:communityItems.length,bbox:b}});
  return send(res,503,{ok:false,error:'Shade discovery service is temporarily unavailable. No conclusion about shade availability was made.',detail:e.message});
 }
}
if(u.pathname==='/api/search'){
 const q=(u.searchParams.get('q')||'').trim();if(q.length<2)return send(res,200,{ok:true,items:[]});if(!rate('search',1000))return send(res,429,{ok:false,error:'Search is rate-limited. Please wait a moment.'});
 try{const p=new URL('https://photon.komoot.io/api/');p.searchParams.set('q',q+' India');p.searchParams.set('limit','7');p.searchParams.set('lang','en');const d=JSON.parse(await getText(p,{headers:{'User-Agent':APP_NAME}},10000));const items=(d.features||[]).map(f=>({lat:f.geometry.coordinates[1],lon:f.geometry.coordinates[0],name:f.properties.name||q,label:[f.properties.name,f.properties.city,f.properties.state,f.properties.country].filter(Boolean).join(', '),type:f.properties.osm_value||f.properties.type||'place'}));return send(res,200,{ok:true,items})}catch(e){try{const p=new URL('https://nominatim.openstreetmap.org/search');p.searchParams.set('q',q+', India');p.searchParams.set('format','jsonv2');p.searchParams.set('limit','5');p.searchParams.set('addressdetails','1');const d=JSON.parse(await getText(p,{headers:{'User-Agent':APP_NAME,'Accept':'application/json'}},10000));return send(res,200,{ok:true,items:d.map(x=>({lat:+x.lat,lon:+x.lon,name:x.name||q,label:x.display_name,type:x.type}))})}catch{return send(res,503,{ok:false,error:'Place search is temporarily unavailable. Try again in a few seconds.'})}}
}
if(u.pathname==='/api/reverse'){
 const lat=Number(u.searchParams.get('lat')),lon=Number(u.searchParams.get('lon'));if(!Number.isFinite(lat)||!Number.isFinite(lon))return send(res,400,{ok:false,error:'Invalid coordinates'});try{const p=new URL('https://nominatim.openstreetmap.org/reverse');p.searchParams.set('lat',lat);p.searchParams.set('lon',lon);p.searchParams.set('format','jsonv2');const d=JSON.parse(await getText(p,{headers:{'User-Agent':APP_NAME}},10000));return send(res,200,{ok:true,label:d.display_name||'Current location'})}catch{return send(res,200,{ok:true,label:'Current location'})}
}
let fp=path.join(ROOT,u.pathname==='/'?'index.html':u.pathname);if(!fp.startsWith(ROOT))return send(res,403,{error:'Forbidden'});try{const st=fs.statSync(fp);if(!st.isFile())throw 0;send(res,200,fs.readFileSync(fp),mime[path.extname(fp)]||'application/octet-stream')}catch{send(res,404,'Not found','text/plain; charset=utf-8')}}
http.createServer((req,res)=>route(req,res).catch(e=>send(res,500,{ok:false,error:'Internal server error'}))).listen(PORT,()=>console.log(`Shade Commons India running at http://localhost:${PORT}`));
