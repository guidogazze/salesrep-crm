import { useState, useEffect, useMemo, useCallback } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, LineChart, Line, CartesianGrid } from "recharts";

// ============================================================
// SUPABASE CLIENT
// ============================================================
const SB = {
  url: "", key: "",
  headers() {
    return { apikey: this.key, Authorization: `Bearer ${this.key}`, "Content-Type": "application/json", Prefer: "return=representation" };
  },
  async query(table, params = "") {
    const r = await fetch(`${this.url}/rest/v1/${table}?${params}`, { headers: this.headers() });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  },
  async insert(table, data) {
    const r = await fetch(`${this.url}/rest/v1/${table}`, { method: "POST", headers: this.headers(), body: JSON.stringify(Array.isArray(data) ? data : [data]) });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  },
  async update(table, data, filter) {
    const r = await fetch(`${this.url}/rest/v1/${table}?${filter}`, { method: "PATCH", headers: this.headers(), body: JSON.stringify(data) });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  },
  async upsert(table, data) {
    const r = await fetch(`${this.url}/rest/v1/${table}`, { method: "POST", headers: { ...this.headers(), Prefer: "return=representation,resolution=merge-duplicates" }, body: JSON.stringify(Array.isArray(data) ? data : [data]) });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  },
  async del(table, filter) {
    await fetch(`${this.url}/rest/v1/${table}?${filter}`, { method: "DELETE", headers: this.headers() });
  },
  async test() {
    try { const r = await fetch(`${this.url}/rest/v1/brands?select=id&limit=1`, { headers: this.headers() }); return r.ok; } catch { return false; }
  },
  init(url, key) { this.url = url; this.key = key; }
};

// ============================================================
// HELPERS
// ============================================================
const IVA_RATE = 0.21;
const fmt = (n) => new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(n || 0);
const fmtK = (n) => n >= 1e6 ? `$${(n/1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n/1e3).toFixed(0)}K` : fmt(n);
const daysDiff = (d) => Math.floor((new Date() - new Date(d)) / 864e5);
const mainPrice = (p) => p.precio_estrategicos_plus_7d || p.precio_estrategicos_7d || p.precio_regular_7d || p.precio_lista || p.pvp_oferta || p.pvp_regular || 0;
const COLORS = ["#D97706","#2563EB","#059669","#DC2626","#7C3AED","#DB2777","#EA580C","#0891B2"];

// ============================================================
// CENTRALIZED ANALYTICS HELPERS
// Todos los cálculos de métricas pasan por acá para evitar inconsistencias
// entre pantallas (Dashboard, Reportes, Ranking).
// ============================================================
const AN = {
  // Revenue (facturación) de una lista de pedidos
  revenue: (orders) => (orders||[]).reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty*i.unitPrice,0),0),
  // Unidades totales de una lista de pedidos
  units: (orders) => (orders||[]).reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty,0),0),
  // Costo total de una lista de pedidos (para comisión sin IVA)
  cost: (orders, products) => (orders||[]).reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>{
    const p=products.find(x=>x.id===i.productId);
    const c=p?.costoNeto||p?.precioLista||0;
    return ss+i.qty*c;
  },0),0),
  // Filter orders by client within date range
  clientOrdersInPeriod: (orders, clientId, from, to) => (orders||[]).filter(o=>
    o.clientId===clientId && (!from||o.date>=from) && (!to||o.date<=to)
  ),
  // Filter orders by brand
  filterOrdersByBrand: (orders, brandId, products) => (orders||[]).map(o=>({
    ...o, items:(o.items||[]).filter(i=>{const p=products.find(x=>x.id===i.productId);return !brandId||p?.brandId===brandId;})
  })).filter(o=>(o.items||[]).length>0),
  // Get period date range from year/month/quarter
  getDateRange: (year, month, quarter) => {
    const qMap={Q1:["01","02","03"],Q2:["04","05","06"],Q3:["07","08","09"],Q4:["10","11","12"]};
    if(quarter&&qMap[quarter]){return{from:`${year}-${qMap[quarter][0]}-01`,to:`${year}-${qMap[quarter][2]}-31`};}
    if(month)return{from:`${year}-${month}-01`,to:`${year}-${month}-31`};
    return{from:`${year}-01-01`,to:`${year}-12-31`};
  },
  // Variation percentage between current and previous
  pctVar: (cur, prev) => {
    if(!prev)return cur>0?"+100%":"0%";
    const v=Math.round((cur-prev)/prev*100);
    return(v>=0?"+":"")+v+"%";
  },
};

// Map DB row to app format
const mapProduct = (r) => ({ id: r.id, name: r.name, sku: r.sku, ean: r.ean, brandId: r.brand_id, familyId: r.family_id, status: r.status,
  costoNeto: +r.cost_neto||+r.precio_lista||0,
  precioLista: +r.precio_lista||0, pvpRegular: +r.pvp_regular||0, pvpOferta: +r.pvp_oferta||0,
  precioRegular7d: +r.precio_regular_7d||0, precioRegular30d: +r.precio_regular_30d||0, precioRegular60d: +r.precio_regular_60d||0,
  precioEstrategicos7d: +r.precio_estrategicos_7d||0, precioEstrategicos30d: +r.precio_estrategicos_30d||0, precioEstrategicos60d: +r.precio_estrategicos_60d||0,
  precioEstrategicosPlus7d: +r.precio_estrategicos_plus_7d||0, precioEstrategicosPlus30d: +r.precio_estrategicos_plus_30d||0, precioEstrategicosPlus60d: +r.precio_estrategicos_plus_60d||0,
  price: mainPrice({precio_estrategicos_plus_7d:+r.precio_estrategicos_plus_7d||0,precio_estrategicos_7d:+r.precio_estrategicos_7d||0,precio_regular_7d:+r.precio_regular_7d||0,precio_lista:+r.precio_lista||0,pvp_oferta:+r.pvp_oferta||0,pvp_regular:+r.pvp_regular||0}),
});
const mapClient = (r) => ({ id: r.id, name: r.name, zone: r.zone, channel: r.channel, contact: r.contact_name, phone: r.contact_phone, condicion: r.condicion, lastPurchase: (r.updated_at||r.created_at||"").split("T")[0] });

// ============================================================
// SHARED UI COMPONENTS
// ============================================================
const Card = ({children, style, ...p}) => <div style={{background:"white",borderRadius:14,padding:20,boxShadow:"0 1px 3px rgba(0,0,0,.06)",border:"1px solid #E2E8F0",...style}} {...p}>{children}</div>;
const Badge = ({children, color="#D97706"}) => <span style={{display:"inline-block",background:`${color}18`,color,fontSize:11.5,fontWeight:600,padding:"3px 10px",borderRadius:6}}>{children}</span>;
const PageTitle = ({children, sub}) => <div style={{marginBottom:20}}><h1 style={{fontSize:22,fontWeight:700,color:"#0F172A"}}>{children}</h1>{sub && <p style={{fontSize:13.5,color:"#64748B",marginTop:2}}>{sub}</p>}</div>;
const KPI = ({label,value,sub,color,icon}) => <Card style={{display:"flex",alignItems:"center",gap:16,padding:"18px 20px"}}><div style={{width:44,height:44,borderRadius:12,background:`${color}15`,color,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>{icon}</div><div><div style={{fontSize:12,color:"#64748B",fontWeight:500,marginBottom:2}}>{label}</div><div style={{fontSize:22,fontWeight:700,color:"#0F172A",lineHeight:1.1}}>{value}</div>{sub&&<div style={{fontSize:11.5,color:"#94A3B8",marginTop:2}}>{sub}</div>}</div></Card>;
const Tbl = ({headers,rows}) => <div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:13.5}}><thead><tr>{headers.map((h,i)=><th key={i} style={{textAlign:"left",padding:"10px 12px",color:"#64748B",fontWeight:600,borderBottom:"2px solid #E2E8F0",fontSize:12,textTransform:"uppercase",letterSpacing:".5px"}}>{h}</th>)}</tr></thead><tbody>{rows.map((row,i)=><tr key={i} style={{borderBottom:"1px solid #F1F5F9"}}>{row.map((c,j)=><td key={j} style={{padding:"10px 12px",color:"#334155"}}>{c}</td>)}</tr>)}</tbody></table></div>;

const Icons = {
  dash:<svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>,
  order:<svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/></svg>,
  stock:<svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path d="M20 7l-8-4-8 4m16 0v10l-8 4M4 7v10l8 4m0-10l8-4M12 17l-8-4"/></svg>,
  users:<svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>,
  prod:<svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4M4 7l8 4M4 7v10l8 4m0-10v10"/></svg>,
  bell:<svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path d="M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 00-4-5.7V5a2 2 0 10-4 0v.3C7.7 6.2 6 8.4 6 11v3.2c0 .5-.2 1-.6 1.4L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/></svg>,
  bolt:<svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path d="M13 10V3L4 14h7v7l9-11h-7z"/></svg>,
  report:<svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.6a1 1 0 01.7.3l5.4 5.4a1 1 0 01.3.7V19a2 2 0 01-2 2z"/></svg>,
  gear:<svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4"/></svg>,
  warn:<svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path d="M12 9v2m0 4h.01M10.3 3.9l-8.3 14A2 2 0 004 21h16a2 2 0 001.7-3.1l-8.3-14a2 2 0 00-3.4 0z"/></svg>,
};

// SearchSelect - filterable dropdown
function SearchSelect({options,value,onChange,placeholder,style}){
  const [q,setQ]=useState("");const [open,setOpen]=useState(false);const ref=useCallback(node=>{if(!node)return;const handler=e=>{if(!node.contains(e.target))setOpen(false);};document.addEventListener("mousedown",handler);return()=>document.removeEventListener("mousedown",handler);},[]);
  const filtered=options.filter(o=>(o.label||"").toLowerCase().includes(q.toLowerCase()));
  const sel=options.find(o=>o.value===value);
  return <div ref={ref} style={{position:"relative",...style}}>
    <div onClick={()=>setOpen(!open)} style={{padding:"7px 12px",borderRadius:8,border:"1.5px solid "+(open?"#D97706":"#E2E8F0"),fontSize:13,cursor:"pointer",background:"white",display:"flex",justifyContent:"space-between",alignItems:"center",minHeight:36}}>
      <span style={{color:sel?"#1E293B":"#94A3B8",fontWeight:sel?600:400}}>{sel?.label||placeholder||"Seleccionar..."}</span>
      <span style={{fontSize:10,color:"#94A3B8"}}>{open?"▲":"▼"}</span>
    </div>
    {open&&<div style={{position:"absolute",top:"100%",left:0,right:0,zIndex:50,background:"white",border:"1.5px solid #E2E8F0",borderRadius:8,boxShadow:"0 8px 24px rgba(0,0,0,.12)",maxHeight:240,overflow:"hidden",marginTop:4}}>
      <div style={{padding:"6px 8px",borderBottom:"1px solid #F1F5F9"}}><input autoFocus value={q} onChange={e=>setQ(e.target.value)} placeholder="Buscar..." style={{width:"100%",padding:"6px 10px",border:"1px solid #E2E8F0",borderRadius:6,fontSize:12.5,outline:"none"}}/></div>
      <div style={{maxHeight:190,overflow:"auto"}}>{filtered.length===0?<div style={{padding:12,textAlign:"center",color:"#94A3B8",fontSize:12}}>Sin resultados</div>:
        filtered.map(o=><div key={o.value} onClick={()=>{onChange(o.value);setOpen(false);setQ("");}} style={{padding:"8px 12px",cursor:"pointer",background:o.value===value?"#EFF6FF":"white",fontSize:12.5,borderBottom:"1px solid #F8FAFC"}}
          onMouseEnter={e=>e.target.style.background="#F1F5F9"} onMouseLeave={e=>e.target.style.background=o.value===value?"#EFF6FF":"white"}>{o.label}</div>)}</div>
    </div>}
  </div>;
}

// JSON repair for truncated responses
function repairJSON(txt){
  let s=txt.replace(/```json|```/g,"").trim();
  try{return JSON.parse(s);}catch(e){}
  // Try to close unclosed arrays/objects
  let open=0,arr=0;
  for(const ch of s){if(ch==='{')open++;if(ch==='}')open--;if(ch==='[')arr++;if(ch===']')arr--;}
  // Remove trailing comma
  s=s.replace(/,\s*$/,'');
  while(arr>0){s+=']';arr--;}
  while(open>0){s+='}';open--;}
  try{return JSON.parse(s);}catch(e){}
  // Last resort: find last complete item and close
  const lastBrace=s.lastIndexOf('}');
  if(lastBrace>0){
    let sub=s.substring(0,lastBrace+1);
    let o2=0,a2=0;
    for(const ch of sub){if(ch==='{')o2++;if(ch==='}')o2--;if(ch==='[')a2++;if(ch===']')a2--;}
    while(a2>0){sub+=']';a2--;}
    while(o2>0){sub+='}';o2--;}
    try{return JSON.parse(sub);}catch(e){}
  }
  throw new Error("JSON Parse error: Unexpected EOF");
}

// ============================================================
// MAIN APP
// ============================================================
export default function App() {
  const [page, setPage] = useState("dashboard");
  const [brands, setBrands] = useState([]);
  const [families, setFamilies] = useState([]);
  const [products, setProducts] = useState([]);
  const [clients, setClients] = useState([]);
  const [orders, setOrders] = useState([]);
  const [stock, setStock] = useState([]);
  const [counterSales, setCounterSales] = useState([]);
  const [skuAliases, setSkuAliases] = useState({});
  const [quotes, setQuotes] = useState([]);
  const [visits, setVisits] = useState([]);
  const [commConfig, setCommConfig] = useState({});
  const [salesTargets, setSalesTargets] = useState([]);
  const [sidebar, setSidebar] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState(()=>{
    try{const s=localStorage.getItem("nav_collapsed");return s?JSON.parse(s):{};}catch(e){return{};}
  });
  const toggleGroup = (gid) => setCollapsedGroups(prev=>{
    const next={...prev,[gid]:!prev[gid]};
    try{localStorage.setItem("nav_collapsed",JSON.stringify(next));}catch(e){}
    return next;
  });
  const [toast, setToast] = useState(null);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [setupForm, setSetupForm] = useState({ url: "", key: "" });
  const [connecting, setConnecting] = useState(false);
  const [connectErr, setConnectErr] = useState("");

  const notify = (msg, type="success") => { setToast({msg,type}); setTimeout(()=>setToast(null),3000); };

  // Load Supabase config from localStorage
  useEffect(() => {
    const saved = localStorage.getItem("srcrm_config");
    if (saved) {
      try {
        const cfg = JSON.parse(saved);
        setSetupForm(cfg);
        SB.init(cfg.url, cfg.key);
        loadData();
      } catch { setLoading(false); }
    } else { setLoading(false); }
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const ok = await SB.test();
      if (!ok) { setLoading(false); setConnectErr("No se pudo conectar"); return; }
      const [b,f,p,c,o,oi,s,cs,csi] = await Promise.all([
        SB.query("brands","order=name"),
        SB.query("families","order=name"),
        SB.query("products","order=name"),
        SB.query("clients","order=name"),
        SB.query("orders","order=date.desc"),
        SB.query("order_items"),
        SB.query("client_stock"),
        SB.query("counter_sales","order=date.desc"),
        SB.query("counter_sale_items"),
      ]);
      setBrands(b.map(x=>({id:x.id,name:x.name,isCompetition:!!x.is_competition})));
      setFamilies(f.map(x=>({id:x.id,name:x.name,brandId:x.brand_id})));
      setProducts(p.map(mapProduct));
      setClients(c.map(mapClient));
      setOrders(o.map(ord=>({id:ord.id,clientId:ord.client_id,date:ord.date,paymentCondition:ord.payment_condition,
        items:oi.filter(i=>i.order_id===ord.id).map(i=>({productId:i.product_id,qty:i.qty,unitPrice:+i.unit_price||0}))
      })));
      setStock(s.map(x=>({clientId:x.client_id,productId:x.product_id,qty:x.qty,lastUpdated:x.last_updated})));
      setCounterSales(cs.map(sale=>({id:sale.id,clientId:sale.client_id,date:sale.date,dateFrom:sale.date_from,dateTo:sale.date_to,
        items:csi.filter(i=>i.counter_sale_id===sale.id).map(i=>({productId:i.product_id,qty:i.qty}))
      })));
      // Load visits & commissions
      try{const v=await SB.query("visits","order=date.desc");setVisits((v||[]).map(x=>({id:x.id,clientId:x.client_id,date:x.date,notes:x.notes,nextAction:x.next_action})));}catch(e){notify("No se pudieron cargar visitas","error");}
      try{const cc=await SB.query("commission_config");const map={};(cc||[]).forEach(x=>{map[x.brand_id]={pct:+x.commission_pct||0}});setCommConfig(map);}catch(e){notify("No se pudo cargar config de comisiones","error");}
      try{const st=await SB.query("sales_targets");setSalesTargets((st||[]).map(x=>({id:x.id,brandId:x.brand_id,year:x.year,month:x.month,targetRevenue:+x.target_revenue||0})));}catch(e){}
      // Load quotes
      try{const qt=await SB.query("quotes","order=created_at.desc");const qti=await SB.query("quote_items");
        setQuotes((qt||[]).map(q=>({id:q.id,clientId:q.client_id,brandId:q.brand_id,date:q.date,status:q.status||"cotizada",
          paymentCondition:q.payment_condition,includeIva:q.include_iva,notes:q.notes,
          items:(qti||[]).filter(i=>i.quote_id===q.id).map(i=>({productId:i.product_id,qty:i.qty,basePrice:+i.base_price||0,priceType:i.price_type||"manual",adjustment:+i.adjustment||0,finalPrice:+i.final_price||0}))})));
      }catch(e){console.log("No quotes table yet");}
      setConnected(true);
      notify("Conectado a Supabase");
    } catch (e) { console.error(e); setConnectErr(e.message?.substring(0,80) || "Error"); }
    // Load aliases separately (table may not exist yet)
    try{const r=await fetch(`${SB.url}/rest/v1/sku_aliases?select=detected_code,product_id`,{headers:SB.headers()});
      if(r.ok){const al=await r.json();const map={};(al||[]).forEach(a=>{if(a.detected_code&&a.product_id)map[a.detected_code.toLowerCase()]=a.product_id;});setSkuAliases(map);}}catch(e){}
    setLoading(false);
  };

  const handleConnect = async () => {
    if (!setupForm.url || !setupForm.key) { setConnectErr("URL y Key requeridos"); return; }
    setConnecting(true); setConnectErr("");
    const url = setupForm.url.replace(/\/$/,"");
    SB.init(url, setupForm.key);
    const ok = await SB.test();
    if (!ok) { setConnectErr("No se pudo conectar. Verificá URL y Key."); setConnecting(false); return; }
    localStorage.setItem("srcrm_config", JSON.stringify({url, key: setupForm.key}));
    setConnecting(false);
    await loadData();
  };

  // DB write helpers
  const db = {
    async addBrand(name, isCompetition=false) { const r = await SB.insert("brands",{name,is_competition:isCompetition}); return r[0]; },
    async addFamily(name, brandId) { const r = await SB.insert("families",{name,brand_id:brandId}); return r[0]; },
    async addProduct(p) { const r = await SB.insert("products",{name:p.name,sku:p.sku||null,ean:p.ean||null,brand_id:p.brandId,family_id:p.familyId||null,
      cost_neto:p.costoNeto||null,
      precio_lista:p.precioLista||null,pvp_regular:p.pvpRegular||null,pvp_oferta:p.pvpOferta||null,
      precio_regular_7d:p.precioRegular7d||null,precio_regular_30d:p.precioRegular30d||null,precio_regular_60d:p.precioRegular60d||null,
      precio_estrategicos_7d:p.precioEstrategicos7d||null,precio_estrategicos_30d:p.precioEstrategicos30d||null,precio_estrategicos_60d:p.precioEstrategicos60d||null,
      precio_estrategicos_plus_7d:p.precioEstrategicosPlus7d||null,precio_estrategicos_plus_30d:p.precioEstrategicosPlus30d||null,precio_estrategicos_plus_60d:p.precioEstrategicosPlus60d||null,
      status:p.status||"Disponible"}); return r[0]; },
    async updateProduct(id, p) { await SB.update("products",{name:p.name,sku:p.sku||null,ean:p.ean||null,brand_id:p.brandId,family_id:p.familyId||null,
      cost_neto:p.costoNeto||null,
      precio_lista:p.precioLista||null,pvp_regular:p.pvpRegular||null,pvp_oferta:p.pvpOferta||null,
      precio_regular_7d:p.precioRegular7d||null,precio_regular_30d:p.precioRegular30d||null,precio_regular_60d:p.precioRegular60d||null,
      precio_estrategicos_7d:p.precioEstrategicos7d||null,precio_estrategicos_30d:p.precioEstrategicos30d||null,precio_estrategicos_60d:p.precioEstrategicos60d||null,
      precio_estrategicos_plus_7d:p.precioEstrategicosPlus7d||null,precio_estrategicos_plus_30d:p.precioEstrategicosPlus30d||null,precio_estrategicos_plus_60d:p.precioEstrategicosPlus60d||null,
      status:p.status||"Disponible"},`id=eq.${id}`); },
    async addClient(c) { const r = await SB.insert("clients",{name:c.name,zone:c.zone,channel:c.channel,contact_name:c.contact,contact_phone:c.phone,condicion:c.condicion||"Regular"}); return r[0]; },
    async updateClient(id,c) { await SB.update("clients",{name:c.name,zone:c.zone,channel:c.channel,contact_name:c.contact,contact_phone:c.phone,condicion:c.condicion},`id=eq.${id}`); },
    async addOrder(o) {
      const r = await SB.insert("orders",{client_id:o.clientId,date:o.date,payment_condition:o.paymentCondition,source:o.source||"manual"});
      if (r[0]?.id && o.items?.length) await SB.insert("order_items",(o.items||[]).map(i=>({order_id:r[0].id,product_id:i.productId,qty:i.qty,unit_price:i.unitPrice})));
      return r[0];
    },
    async upsertStock(records) {
      for (const r of records) {
        const body={client_id:r.clientId,product_id:r.productId,qty:r.qty,last_updated:r.lastUpdated};
        await fetch(`${SB.url}/rest/v1/client_stock?on_conflict=client_id,product_id`,{method:"POST",
          headers:{...SB.headers(),Prefer:"return=representation,resolution=merge-duplicates"},
          body:JSON.stringify([body])});
      }
    },
    async saveAlias(code,productId) {
      if(!code||!productId)return;
      try{await fetch(`${SB.url}/rest/v1/sku_aliases`,{method:"POST",
        headers:{...SB.headers(),Prefer:"return=representation,resolution=merge-duplicates"},
        body:JSON.stringify([{detected_code:code.toLowerCase().trim(),product_id:productId}])});}catch(e){console.error("Alias save error:",e);}
    },
    async addVisit(v) {
      return (await SB.insert("visits",{client_id:v.clientId,date:v.date,notes:v.notes,next_action:v.nextAction}))[0];
    },
    async saveSalesTarget(brandId, year, month, target) {
      const filter = `brand_id=eq.${brandId}&year=eq.${year}&month=eq.${month}`;
      await fetch(`${SB.url}/rest/v1/sales_targets?${filter}`,{method:"DELETE",headers:SB.headers()});
      return SB.insert("sales_targets",{brand_id:brandId,year,month,target_revenue:target});
    },
    async saveCommConfig(brandId,pct) {
      await fetch(`${SB.url}/rest/v1/commission_config?brand_id=eq.${brandId}`,{method:"DELETE",headers:SB.headers()});
      await SB.insert("commission_config",{brand_id:brandId,commission_pct:pct});
    },
    async addQuote(q) {
      const r = await SB.insert("quotes",{client_id:q.clientId,brand_id:q.brandId,date:q.date,status:q.status||"cotizada",
        payment_condition:q.paymentCondition,include_iva:q.includeIva,notes:q.notes});
      if(r[0]?.id&&q.items?.length) await SB.insert("quote_items",(q.items||[]).map(i=>({quote_id:r[0].id,product_id:i.productId,
        qty:i.qty,base_price:i.basePrice,price_type:i.priceType,adjustment:i.adjustment,final_price:i.finalPrice})));
      return r[0];
    },
    async updateQuoteStatus(id,status) {
      await fetch(`${SB.url}/rest/v1/quotes?id=eq.${id}`,{method:"PATCH",headers:SB.headers(),body:JSON.stringify({status})});
    },
    async addCounterSale(s) {
      let r;
      try{
        r = await SB.insert("counter_sales",{client_id:s.clientId,date:s.date,date_from:s.dateFrom||s.date,date_to:s.dateTo||s.date});
      }catch(e){
          r = await SB.insert("counter_sales",{client_id:s.clientId,date:s.date});
      }
      if (r[0]?.id && s.items?.length) {
        await SB.insert("counter_sale_items",(s.items||[]).map(i=>({counter_sale_id:r[0].id,product_id:i.productId,qty:i.qty})));
      }
      return r[0];
    },
  };

  // Analytics
  const analytics = useMemo(() => {
    const totalRev = orders.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty*i.unitPrice,0),0);
    const totalUnits = orders.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty,0),0);
    const byBrand = {};
    orders.forEach(o=>(o.items||[]).forEach(item=>{
      const prod = products.find(p=>p.id===item.productId);
      if(prod){const b=brands.find(x=>x.id===prod.brandId); if(b) byBrand[b.name]=(byBrand[b.name]||0)+item.qty*item.unitPrice;}
    }));
    const brandData = Object.entries(byBrand).map(([name,value])=>({name,value})).sort((a,b)=>b.value-a.value);
    const byClient = {};
    orders.forEach(o=>{const c=clients.find(x=>x.id===o.clientId); if(c) byClient[c.name]=(byClient[c.name]||0)+(o.items||[]).reduce((s,i)=>s+i.qty*i.unitPrice,0);});
    const clientData = Object.entries(byClient).map(([name,value])=>({name,value})).sort((a,b)=>b.value-a.value);
    const byMonth = {};
    orders.forEach(o=>{const m=o.date?.substring(0,7); if(m) byMonth[m]=(byMonth[m]||0)+(o.items||[]).reduce((s,i)=>s+i.qty*i.unitPrice,0);});
    const monthlyData = Object.entries(byMonth).sort().map(([month,value])=>({month,value}));
    return {totalRev,totalUnits,brandData,clientData,monthlyData};
  }, [orders,products,brands,clients]);

  // Alerts
  const alerts = useMemo(()=>{
    const r=[];
    stock.forEach(s=>{if(s.qty<=1){const c=clients.find(x=>x.id===s.clientId),p=products.find(x=>x.id===s.productId);
      if(c&&p) r.push({type:"repo",severity:s.qty===0?"critical":"warning",client:c.name,message:`${p.name}: ${s.qty===0?"SIN STOCK":"Stock bajo ("+s.qty+")"}`});}});
    clients.forEach(c=>{const d=daysDiff(c.lastPurchase); if(d>30) r.push({type:"inactive",severity:d>60?"critical":"warning",client:c.name,message:`${d} días sin comprar`});});
    return r;
  },[stock,clients,products]);

  // Mix opportunities
  const mixOps = useMemo(()=>{
    const ops=[]; const famNames=[...new Set(families.map(f=>f.name))];
    clients.forEach(cl=>{
      const co=orders.filter(o=>o.clientId===cl.id); if(!co.length) return;
      const bought=new Set(); co.forEach(o=>(o.items||[]).forEach(i=>{const p=products.find(x=>x.id===i.productId); if(p){const f=families.find(x=>x.id===p.familyId); if(f) bought.add(f.name);}}));
      famNames.forEach(fn=>{if(!bought.has(fn)) ops.push({client:cl.name,family:fn,brands:families.filter(f=>f.name===fn).map(f=>brands.find(b=>b.id===f.brandId)?.name).filter(Boolean).join(", ")});});
    }); return ops;
  },[orders,products,families,brands,clients]);

  const navGroups = [
    {id:"daily",label:"Día a día",items:[
      {id:"dashboard",label:"Inicio",icon:Icons.dash},
      {id:"orders",label:"Pedidos",icon:Icons.order},
      {id:"stockSales",label:"Stock & Ventas",icon:Icons.stock},
      {id:"quotes",label:"Cotizador",icon:Icons.order},
      {id:"agenda",label:"Agenda",icon:Icons.users},
    ]},
    {id:"analysis",label:"Análisis",items:[
      {id:"report",label:"Reportes",icon:Icons.report},
      {id:"ranking",label:"Ranking",icon:Icons.bolt},
      {id:"clients",label:"Clientes",icon:Icons.users},
      {id:"alerts",label:"Alertas",icon:Icons.bell,badge:alerts.length},
      {id:"mix",label:"Oportunidades",icon:Icons.bolt},
    ]},
    {id:"management",label:"Gestión",items:[
      {id:"commissions",label:"Comisiones",icon:Icons.order},
      {id:"targets",label:"Objetivos",icon:Icons.bolt},
      {id:"historical",label:"Importar Histórico",icon:Icons.report},
    ]},
    {id:"admin",label:"Admin",items:[
      {id:"products",label:"Productos",icon:Icons.prod},
      {id:"maestros",label:"Datos Maestros",icon:Icons.gear},
    ]},
  ];

  // ---- SETUP SCREEN ----
  if (!connected && !loading) return (
    <div style={{minHeight:"100vh",display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"'DM Sans',sans-serif",background:"linear-gradient(135deg,#0F172A,#1E293B)"}}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&display=swap');`}</style>
      <div style={{width:460,background:"white",borderRadius:20,padding:"40px 36px",boxShadow:"0 20px 60px rgba(0,0,0,.3)"}}>
        <div style={{textAlign:"center",marginBottom:28}}>
          <div style={{width:56,height:56,borderRadius:16,background:"linear-gradient(135deg,#D97706,#F59E0B)",display:"inline-flex",alignItems:"center",justifyContent:"center",fontWeight:800,fontSize:22,color:"#0F172A",marginBottom:12}}>SR</div>
          <h1 style={{fontSize:24,fontWeight:700,color:"#0F172A",marginBottom:4}}>SalesRep CRM</h1>
          <p style={{fontSize:14,color:"#64748B"}}>Conectá tu base de datos Supabase</p>
        </div>
        <div style={{marginBottom:16}}>
          <label style={{fontSize:12,fontWeight:600,color:"#334155",display:"block",marginBottom:4}}>URL del Proyecto</label>
          <input value={setupForm.url} onChange={e=>setSetupForm({...setupForm,url:e.target.value})} placeholder="https://xxxx.supabase.co"
            style={{width:"100%",padding:"10px 14px",borderRadius:10,border:"1.5px solid #E2E8F0",fontSize:14,outline:"none"}} />
        </div>
        <div style={{marginBottom:16}}>
          <label style={{fontSize:12,fontWeight:600,color:"#334155",display:"block",marginBottom:4}}>Publishable Key</label>
          <input value={setupForm.key} onChange={e=>setSetupForm({...setupForm,key:e.target.value})} placeholder="sb_publishable_..."
            style={{width:"100%",padding:"10px 14px",borderRadius:10,border:"1.5px solid #E2E8F0",fontSize:13,outline:"none",fontFamily:"monospace"}} />
        </div>
        <div style={{background:"#F8FAFC",borderRadius:10,padding:"12px 16px",marginBottom:16,fontSize:12,color:"#64748B",lineHeight:1.6}}>
          <strong style={{color:"#334155"}}>¿Dónde encuentro estos datos?</strong><br/>
          Supabase → Integrations → Data API → API URL<br/>
          Supabase → Settings → API Keys → Publishable key
        </div>
        {connectErr && <div style={{background:"#FEF2F2",border:"1px solid #FECACA",borderRadius:10,padding:"10px 14px",marginBottom:12,fontSize:13,color:"#DC2626"}}>⚠️ {connectErr}</div>}
        <button onClick={handleConnect} disabled={connecting} style={{
          width:"100%",padding:"12px",background:connecting?"#94A3B8":"linear-gradient(135deg,#D97706,#F59E0B)",
          color:connecting?"white":"#0F172A",border:"none",borderRadius:10,fontWeight:700,fontSize:15,cursor:connecting?"wait":"pointer",marginBottom:8
        }}>{connecting?"⏳ Conectando...":"🔌 Conectar a Supabase"}</button>
      </div>
    </div>
  );

  // ---- LOADING ----
  if (loading) return (
    <div style={{minHeight:"100vh",display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"'DM Sans',sans-serif",background:"#0F172A",color:"white"}}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;600;700&display=swap');@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      <div style={{textAlign:"center"}}><div style={{width:40,height:40,border:"3px solid #334155",borderTopColor:"#F59E0B",borderRadius:"50%",animation:"spin 1s linear infinite",margin:"0 auto 16px"}}/>
        <div style={{fontSize:16,fontWeight:600}}>Cargando datos...</div></div>
    </div>
  );

  // ---- MAIN APP ----
  return (
    <div style={{display:"flex",height:"100vh",fontFamily:"'DM Sans','Segoe UI',sans-serif",background:"#F8FAFC",color:"#1E293B",overflow:"hidden"}}>
      {toast&&<div style={{position:"fixed",top:20,right:20,zIndex:1000,background:toast.type==="error"?"#DC2626":"#059669",color:"white",padding:"12px 20px",borderRadius:10,fontSize:14,fontWeight:500,boxShadow:"0 8px 24px rgba(0,0,0,.15)"}}>{toast.msg}</div>}

      {/* Sidebar */}
      <aside style={{width:sidebar?230:64,transition:"width .25s",background:"linear-gradient(180deg,#0F172A,#1E293B)",display:"flex",flexDirection:"column",flexShrink:0,boxShadow:"2px 0 12px rgba(0,0,0,.12)"}}>
        <div style={{padding:sidebar?"20px 18px":"20px 12px",borderBottom:"1px solid rgba(255,255,255,.08)",display:"flex",alignItems:"center",gap:10,cursor:"pointer"}} onClick={()=>setSidebar(!sidebar)}>
          <div style={{width:36,height:36,borderRadius:10,background:"linear-gradient(135deg,#D97706,#F59E0B)",display:"flex",alignItems:"center",justifyContent:"center",fontWeight:800,fontSize:16,color:"#0F172A",flexShrink:0}}>SR</div>
          {sidebar&&<div style={{color:"#F1F5F9",fontWeight:700,fontSize:15,lineHeight:1.2}}>SalesRep<br/><span style={{fontWeight:400,fontSize:11,color:"#94A3B8"}}>Panel de Control</span></div>}
        </div>
        <nav style={{flex:1,padding:"12px 8px",display:"flex",flexDirection:"column",gap:4,overflowY:"auto"}}>
          {navGroups.map(group=>{
            const isCollapsed=!!collapsedGroups[group.id];
            const hasActive=group.items.some(it=>it.id===page);
            const groupBadge=group.items.reduce((s,it)=>s+(it.badge||0),0);
            return <div key={group.id}>
              {sidebar&&<button onClick={()=>toggleGroup(group.id)} style={{
                width:"100%",display:"flex",alignItems:"center",justifyContent:"space-between",
                padding:"8px 12px",marginTop:group.id==="daily"?0:6,marginBottom:2,
                background:"transparent",border:"none",cursor:"pointer",
                color:hasActive?"#F59E0B":"#64748B",
                fontSize:10.5,fontWeight:700,textTransform:"uppercase",letterSpacing:1,
              }}>
                <span>{group.label}{groupBadge>0&&<span style={{background:"#DC2626",color:"white",borderRadius:10,fontSize:9,fontWeight:700,padding:"1px 6px",marginLeft:6}}>{groupBadge}</span>}</span>
                <span style={{fontSize:10,transition:"transform .15s",transform:isCollapsed?"rotate(-90deg)":"rotate(0deg)"}}>▼</span>
              </button>}
              {(!sidebar||!isCollapsed)&&group.items.map(item=>(
                <button key={item.id} onClick={()=>setPage(item.id)} style={{
                  display:"flex",alignItems:"center",gap:12,padding:sidebar?"9px 14px":"10px 12px",
                  marginBottom:1,width:"100%",
                  border:"none",borderRadius:8,cursor:"pointer",
                  background:page===item.id?"rgba(217,119,6,.15)":"transparent",
                  color:page===item.id?"#F59E0B":"#94A3B8",
                  fontSize:13,fontWeight:page===item.id?600:400,
                  justifyContent:sidebar?"flex-start":"center",position:"relative",transition:"all .15s",
                }}>
                  {item.icon}{sidebar&&item.label}
                  {item.badge>0&&<span style={{position:sidebar?"relative":"absolute",top:sidebar?0:-4,right:sidebar?0:-4,background:"#DC2626",color:"white",borderRadius:10,fontSize:10,fontWeight:700,padding:"1px 6px",marginLeft:sidebar?"auto":0}}>{item.badge}</span>}
                </button>
              ))}
            </div>;
          })}
        </nav>
        <div style={{padding:sidebar?"12px 16px":"12px 8px",borderTop:"1px solid rgba(255,255,255,.08)"}}>
          <div style={{display:"flex",alignItems:"center",gap:8}}>
            <div style={{width:8,height:8,borderRadius:"50%",background:"#22C55E",flexShrink:0}}/>
            {sidebar&&<div style={{fontSize:11,color:"#94A3B8"}}>Supabase <span style={{color:"#22C55E"}}>conectado</span></div>}
          </div>
        </div>
      </aside>

      {/* Content */}
      <main style={{flex:1,overflow:"auto",padding:"24px 28px"}}>
        {page==="dashboard"&&<DashboardPage orders={orders} products={products} brands={brands} clients={clients} alerts={alerts} salesTargets={salesTargets} fmt={fmt} fmtK={fmtK} COLORS={COLORS} setPage={setPage}/>}
        {page==="products"&&<ProductsPage products={products} brands={brands} families={families} orders={orders} fmt={fmt} COLORS={COLORS}/>}
        {page==="clients"&&<ClientsPage clients={clients} orders={orders} products={products} brands={brands} families={families} stock={stock} counterSales={counterSales} visits={visits} fmt={fmt} fmtK={fmtK} setPage={setPage} COLORS={COLORS}/>}
        {page==="alerts"&&<AlertsPage alerts={alerts}/>}
        {page==="mix"&&<MixPage clients={clients} orders={orders} products={products} brands={brands} families={families} counterSales={counterSales} stock={stock} fmt={fmt} fmtK={fmtK}/>}
        {page==="report"&&<ReportPage clients={clients} orders={orders} products={products} families={families} brands={brands} stock={stock} counterSales={counterSales} fmt={fmt} fmtK={fmtK} COLORS={COLORS}/>}
        {page==="sku"&&<SkuPage products={products} orders={orders} clients={clients} brands={brands} families={families} stock={stock} fmt={fmt} fmtK={fmtK} COLORS={COLORS}/>}
        {page==="orders"&&<OrdersPage orders={orders} setOrders={setOrders} skuAliases={skuAliases} setSkuAliases={setSkuAliases} clients={clients} products={products} setProducts={setProducts} brands={brands} setBrands={setBrands} families={families} setFamilies={setFamilies} db={db} notify={notify} fmt={fmt}/>}
        {page==="stockSales"&&<StockSalesPage stock={stock} setStock={setStock} counterSales={counterSales} setCounterSales={setCounterSales} clients={clients} products={products} setProducts={setProducts} brands={brands} families={families} orders={orders} db={db} notify={notify} fmt={fmt} skuAliases={skuAliases} setSkuAliases={setSkuAliases}/>}
        {page==="commissions"&&<CommissionsPage orders={orders} products={products} brands={brands} commConfig={commConfig} setCommConfig={setCommConfig} db={db} notify={notify} fmt={fmt} fmtK={fmtK} COLORS={COLORS}/>}
        {page==="targets"&&<TargetsPage brands={brands} orders={orders} products={products} salesTargets={salesTargets} setSalesTargets={setSalesTargets} db={db} notify={notify} fmt={fmt} fmtK={fmtK}/>}
        {page==="agenda"&&<AgendaPage clients={clients} orders={orders} visits={visits} setVisits={setVisits} db={db} notify={notify}/>}
        {page==="ranking"&&<RankingPage clients={clients} orders={orders} products={products} brands={brands} stock={stock} counterSales={counterSales} fmt={fmt} fmtK={fmtK} COLORS={COLORS}/>}
        {page==="historical"&&<HistoricalImportPage clients={clients} brands={brands} setBrands={setBrands} products={products} setProducts={setProducts} setOrders={setOrders} db={db} notify={notify}/>}
        {page==="quotes"&&<QuotePage quotes={quotes} setQuotes={setQuotes} clients={clients} products={products} setProducts={setProducts} brands={brands} families={families} db={db} notify={notify} fmt={fmt} fmtK={fmtK}/>}
        {page==="maestros"&&<MaestrosPage brands={brands} setBrands={setBrands} families={families} setFamilies={setFamilies} products={products} setProducts={setProducts} clients={clients} setClients={setClients} db={db} notify={notify} fmt={fmt} loadData={loadData}/>}
      </main>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,300;9..40,400;9..40,500;9..40,600;9..40,700;9..40,800&display=swap');
        *{box-sizing:border-box;margin:0;padding:0}::-webkit-scrollbar{width:6px}::-webkit-scrollbar-thumb{background:#CBD5E1;border-radius:3px} @media print{aside,nav,button{display:none!important}main{padding:10px!important}}`}</style>
    </div>
  );
}

// ============================================================
// DASHBOARD
// ============================================================
function DashboardPage({orders,products,brands,clients,alerts,salesTargets=[],fmt,fmtK,COLORS,setPage}) {
  const now=new Date();const [selMonth,setSelMonth]=useState(String(now.getMonth()+1).padStart(2,"0"));const [selYear,setSelYear]=useState(String(now.getFullYear()));
  const [showAll,setShowAll]=useState(false);
  const years=[...new Set(orders.map(o=>o.date?.substring(0,4)).filter(Boolean))].sort().reverse();if(!years.length)years.push(String(now.getFullYear()));
  const months=[{v:"",l:"Todo el año"},{v:"01",l:"Enero"},{v:"02",l:"Febrero"},{v:"03",l:"Marzo"},{v:"04",l:"Abril"},{v:"05",l:"Mayo"},{v:"06",l:"Junio"},{v:"07",l:"Julio"},{v:"08",l:"Agosto"},{v:"09",l:"Septiembre"},{v:"10",l:"Octubre"},{v:"11",l:"Noviembre"},{v:"12",l:"Diciembre"}];
  const prefix=showAll?"":selYear+(selMonth?`-${selMonth}`:"");
  const fo=showAll?orders:orders.filter(o=>!prefix||o.date?.startsWith(prefix));

  // Previous period for comparison
  const prevPrefix=useMemo(()=>{
    if(showAll)return null;
    if(selMonth){
      const y=+selYear,m=+selMonth;
      const pm=m===1?12:m-1;const py=m===1?y-1:y;
      return `${py}-${String(pm).padStart(2,"0")}`;
    }
    return String(+selYear-1);
  },[selYear,selMonth,showAll]);
  const foPrev=prevPrefix?orders.filter(o=>o.date?.startsWith(prevPrefix)):[];

  const totalRev=AN.revenue(fo);
  const totalUnits=AN.units(fo);
  const prevRev=AN.revenue(foPrev);
  const prevUnits=AN.units(foPrev);

  // Sales target for current period (only works at month level)
  const activeTarget=useMemo(()=>{
    if(showAll||!selMonth)return null;
    const y=+selYear,m=+selMonth;
    // Sum targets across brands for this month
    return (salesTargets||[]).filter(t=>t.year===y&&t.month===m).reduce((s,t)=>s+(t.targetRevenue||0),0);
  },[salesTargets,selYear,selMonth,showAll]);

  const byBrand={};fo.forEach(o=>(o.items||[]).forEach(item=>{const prod=products.find(p=>p.id===item.productId);if(prod){const b=brands.find(x=>x.id===prod.brandId);if(b)byBrand[b.name]=(byBrand[b.name]||0)+item.qty*item.unitPrice;}}));
  const brandData=Object.entries(byBrand).map(([name,value])=>({name,value})).sort((a,b)=>b.value-a.value);
  const byClient={};fo.forEach(o=>{const cl=clients.find(x=>x.id===o.clientId);if(cl)byClient[cl.name]=(byClient[cl.name]||0)+(o.items||[]).reduce((s,i)=>s+i.qty*i.unitPrice,0);});
  const clientData=Object.entries(byClient).map(([name,value])=>({name,value})).sort((a,b)=>b.value-a.value);
  const byMonth={};fo.forEach(o=>{const m=o.date?.substring(0,7);if(m)byMonth[m]=(byMonth[m]||0)+(o.items||[]).reduce((s,i)=>s+i.qty*i.unitPrice,0);});
  const monthlyData=Object.entries(byMonth).sort().map(([month,value])=>({month,value}));
  const is={padding:"6px 12px",borderRadius:8,border:"1px solid #E2E8F0",fontSize:13,outline:"none",fontWeight:600};

  const periodLabel=showAll?"Acumulado":selMonth?`${months.find(m=>m.v===selMonth)?.l} ${selYear}`:selYear;
  const prevLabel=showAll?"":selMonth?(()=>{
    const y=+selYear,m=+selMonth;const pm=m===1?12:m-1;const py=m===1?y-1:y;
    return `${months.find(mo=>mo.v===String(pm).padStart(2,"0"))?.l} ${py}`;
  })():`${+selYear-1}`;

  return <div>
    <PageTitle sub="Resumen y accesos rápidos">Inicio</PageTitle>

    {/* QUICK ACTIONS */}
    <Card style={{marginBottom:14,padding:"16px 20px",background:"linear-gradient(135deg,#0F172A,#1E293B)",border:"none"}}>
      <div style={{fontSize:11,textTransform:"uppercase",letterSpacing:1,color:"#94A3B8",marginBottom:10,fontWeight:600}}>⚡ Acciones rápidas</div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(160px,1fr))",gap:10}}>
        {[
          {id:"orders",label:"Cargar Pedido",icon:"📋"},
          {id:"stockSales",label:"Stock & Ventas",icon:"📦"},
          {id:"quotes",label:"Nueva Cotización",icon:"💰"},
          {id:"agenda",label:"Registrar Visita",icon:"🚗"},
          {id:"report",label:"Ver Reporte",icon:"📊"},
          {id:"historical",label:"Importar Histórico",icon:"📥"},
        ].map(a=>
          <button key={a.id} onClick={()=>setPage(a.id)} style={{padding:"14px 12px",background:"rgba(255,255,255,.08)",border:"1px solid rgba(255,255,255,.12)",borderRadius:10,cursor:"pointer",color:"white",fontSize:13,fontWeight:600,display:"flex",alignItems:"center",gap:10,transition:"all .15s"}}
            onMouseEnter={e=>{e.currentTarget.style.background="rgba(255,255,255,.18)";e.currentTarget.style.transform="translateY(-1px)";}}
            onMouseLeave={e=>{e.currentTarget.style.background="rgba(255,255,255,.08)";e.currentTarget.style.transform="translateY(0)";}}>
            <span style={{fontSize:18}}>{a.icon}</span>{a.label}
          </button>
        )}
      </div>
    </Card>

    <Card style={{marginBottom:14,padding:"12px 20px",display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
      <span style={{fontSize:13,fontWeight:600,color:"#334155"}}>Periodo:</span>
      <select value={selYear} onChange={e=>{setSelYear(e.target.value);setShowAll(false);}} style={is}>{years.map(y=><option key={y} value={y}>{y}</option>)}</select>
      <select value={selMonth} onChange={e=>{setSelMonth(e.target.value);setShowAll(false);}} style={is}>{months.map(m=><option key={m.v} value={m.v}>{m.l}</option>)}</select>
      <button onClick={()=>setShowAll(!showAll)} style={{padding:"6px 14px",borderRadius:8,border:"1px solid #E2E8F0",fontSize:12,cursor:"pointer",background:showAll?"#0F172A":"white",color:showAll?"white":"#64748B",fontWeight:600}}>Acumulado total</button>
      <span style={{fontSize:12,color:"#94A3B8",marginLeft:"auto"}}>{fo.length} pedidos en {periodLabel}</span>
    </Card>

    {/* OBJECTIVE PROGRESS (only when month is selected and target exists) */}
    {activeTarget>0&&<Card style={{marginBottom:14,borderLeft:"4px solid #D97706"}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10,flexWrap:"wrap",gap:10}}>
        <div>
          <div style={{fontSize:11,textTransform:"uppercase",color:"#94A3B8",fontWeight:600}}>Objetivo del mes</div>
          <div style={{fontSize:18,fontWeight:700,color:"#0F172A"}}>{fmtK(totalRev)} / {fmtK(activeTarget)}</div>
        </div>
        <div style={{textAlign:"right"}}>
          <div style={{fontSize:22,fontWeight:700,color:totalRev>=activeTarget?"#059669":totalRev/activeTarget>=0.7?"#D97706":"#DC2626"}}>
            {Math.round(totalRev/activeTarget*100)}%
          </div>
          <div style={{fontSize:11,color:"#64748B"}}>{totalRev>=activeTarget?"✓ Objetivo cumplido":`Faltan ${fmtK(activeTarget-totalRev)}`}</div>
        </div>
      </div>
      <div style={{background:"#F1F5F9",borderRadius:8,height:12,overflow:"hidden"}}>
        <div style={{height:"100%",width:`${Math.min(100,totalRev/activeTarget*100)}%`,background:totalRev>=activeTarget?"linear-gradient(90deg,#059669,#10B981)":"linear-gradient(90deg,#D97706,#F59E0B)",transition:"width .3s"}}/>
      </div>
    </Card>}

    {brandData.length>0&&<Card style={{marginBottom:14,padding:"16px 20px"}}>
      <h3 style={{fontSize:14,fontWeight:600,marginBottom:12,color:"#334155"}}>Facturación por Empresa</h3>
      <div style={{display:"grid",gridTemplateColumns:`repeat(${Math.min(brandData.length,5)},1fr)`,gap:12}}>
        {brandData.map((b,i)=>{const share=totalRev>0?((b.value/totalRev)*100).toFixed(0):0;
          return <div key={b.name} style={{padding:"14px 16px",borderRadius:10,background:`${COLORS[i%COLORS.length]}08`,borderLeft:`4px solid ${COLORS[i%COLORS.length]}`}}>
            <div style={{fontSize:12,fontWeight:600,color:COLORS[i%COLORS.length],marginBottom:4}}>{b.name}</div>
            <div style={{fontSize:20,fontWeight:700,color:"#0F172A"}}>{fmtK(b.value)}</div>
            <div style={{fontSize:11.5,color:"#64748B",marginTop:3}}>Share: {share}%</div></div>;})}
      </div>
    </Card>}

    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(200px,1fr))",gap:14,marginBottom:20}}>
      <KPI label="Facturación" value={fmtK(totalRev)} sub={!showAll&&prevRev>0?<span style={{color:totalRev>=prevRev?"#059669":"#DC2626"}}>{AN.pctVar(totalRev,prevRev)} vs {prevLabel}</span>:null} color="#D97706" icon={Icons.order}/>
      <KPI label="Unidades" value={totalUnits} sub={!showAll&&prevUnits>0?<span style={{color:totalUnits>=prevUnits?"#059669":"#DC2626"}}>{AN.pctVar(totalUnits,prevUnits)}</span>:null} color="#2563EB" icon={Icons.prod}/>
      <KPI label="Clientes Activos" value={clients.length} sub={`${alerts.filter(a=>a.type==="inactive").length} inactivos`} color="#059669" icon={Icons.users}/>
      <KPI label="Alertas" value={alerts.length} sub="Requieren atención" color="#DC2626" icon={Icons.bell}/>
    </div>

    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14,marginBottom:14}}>
      <Card><h3 style={{fontSize:14,fontWeight:600,marginBottom:14,color:"#334155"}}>Share por Marca</h3>
        {brandData.length>0?<ResponsiveContainer width="100%" height={220}><PieChart><Pie data={brandData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label={({name,percent})=>`${name} ${(percent*100).toFixed(0)}%`} labelLine={false} style={{fontSize:11}}>
          {brandData.map((_,i)=><Cell key={i} fill={COLORS[i%COLORS.length]}/>)}</Pie><Tooltip formatter={v=>fmtK(v)}/></PieChart></ResponsiveContainer>
        :<div style={{textAlign:"center",padding:40,color:"#94A3B8"}}>Sin datos en este período</div>}</Card>
      <Card><h3 style={{fontSize:14,fontWeight:600,marginBottom:14,color:"#334155"}}>Evolución Mensual</h3>
        {monthlyData.length>0?<ResponsiveContainer width="100%" height={220}><LineChart data={monthlyData}><CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0"/>
          <XAxis dataKey="month" tick={{fontSize:11}}/><YAxis tickFormatter={fmtK} tick={{fontSize:11}}/><Tooltip formatter={v=>fmt(v)}/>
          <Line type="monotone" dataKey="value" stroke="#D97706" strokeWidth={2.5} dot={{r:4}} name="Facturación"/></LineChart></ResponsiveContainer>
        :<div style={{textAlign:"center",padding:40,color:"#94A3B8"}}>Sin datos</div>}</Card>
    </div>

    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
      <Card><h3 style={{fontSize:14,fontWeight:600,marginBottom:14,color:"#334155"}}>Top Clientes</h3>
        {clientData.length>0?<ResponsiveContainer width="100%" height={220}><BarChart data={clientData.slice(0,6)} layout="vertical">
          <XAxis type="number" tickFormatter={fmtK} tick={{fontSize:11}}/><YAxis dataKey="name" type="category" width={120} tick={{fontSize:11}}/>
          <Tooltip formatter={v=>fmt(v)}/><Bar dataKey="value" fill="#2563EB" radius={[0,6,6,0]} name="Facturación"/></BarChart></ResponsiveContainer>
        :<div style={{textAlign:"center",padding:40,color:"#94A3B8"}}>Sin datos</div>}</Card>
      <Card><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
        <h3 style={{fontSize:14,fontWeight:600,color:"#334155"}}>Alertas Recientes</h3>
        <button onClick={()=>setPage("alerts")} style={{background:"none",border:"none",color:"#D97706",fontSize:12,fontWeight:600,cursor:"pointer"}}>Ver todas</button></div>
        <div style={{display:"flex",flexDirection:"column",gap:8,maxHeight:200,overflow:"auto"}}>
          {alerts.slice(0,5).map((a,i)=><div key={i} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 10px",background:a.severity==="critical"?"#FEF2F2":"#FFFBEB",borderRadius:8,borderLeft:`3px solid ${a.severity==="critical"?"#DC2626":"#D97706"}`}}>
            {Icons.warn}<div><div style={{fontSize:12.5,fontWeight:600,color:"#334155"}}>{a.client}</div><div style={{fontSize:11.5,color:"#64748B"}}>{a.message}</div></div></div>)}
          {alerts.length===0&&<div style={{textAlign:"center",padding:20,color:"#94A3B8",fontSize:13}}>Sin alertas activas</div>}
        </div></Card>
    </div>
  </div>;
}

// ============================================================
// PRODUCTS (filtered by brand)
// ============================================================
function ProductsPage({products,brands,families,orders,fmt,COLORS}) {
  const [selBrand,setSelBrand]=useState("");
  const [selFam,setSelFam]=useState("");
  const filtered=products.filter(p=>(!selBrand||p.brandId===selBrand)&&(!selFam||families.find(f=>f.id===p.familyId)?.name===selFam));
  const brandFams=selBrand?[...new Set(products.filter(p=>p.brandId===selBrand).map(p=>families.find(f=>f.id===p.familyId)?.name).filter(Boolean))].sort()
    :[...new Set(products.map(p=>families.find(f=>f.id===p.familyId)?.name).filter(Boolean))].sort();

  return <div>
    <PageTitle sub={`${products.length} productos en ${brands.length} marcas`}>Productos</PageTitle>
    <div style={{display:"flex",gap:6,marginBottom:14,flexWrap:"wrap"}}>
      <button onClick={()=>{setSelBrand("");setSelFam("");}} style={{padding:"8px 16px",border:"none",borderRadius:8,cursor:"pointer",background:!selBrand?"#0F172A":"#F1F5F9",color:!selBrand?"white":"#64748B",fontWeight:!selBrand?600:400,fontSize:13}}>Todas ({products.length})</button>
      {brands.filter(b=>products.some(p=>p.brandId===b.id)).map((b,i)=><button key={b.id} onClick={()=>{setSelBrand(b.id);setSelFam("");}} style={{padding:"8px 16px",border:"none",borderRadius:8,cursor:"pointer",background:selBrand===b.id?COLORS[i%COLORS.length]:"#F1F5F9",color:selBrand===b.id?"white":"#334155",fontWeight:selBrand===b.id?600:400,fontSize:13}}>{b.name} ({products.filter(p=>p.brandId===b.id).length})</button>)}
    </div>
    {brandFams.length>1&&<div style={{display:"flex",gap:4,marginBottom:14,flexWrap:"wrap"}}>
      <span style={{fontSize:12,color:"#94A3B8",alignSelf:"center",marginRight:4}}>Familia:</span>
      <button onClick={()=>setSelFam("")} style={{padding:"5px 12px",border:"1px solid #E2E8F0",borderRadius:6,cursor:"pointer",background:!selFam?"#D97706":"white",color:!selFam?"white":"#64748B",fontSize:12,fontWeight:!selFam?600:400}}>Todas</button>
      {brandFams.map(f=><button key={f} onClick={()=>setSelFam(f)} style={{padding:"5px 12px",border:"1px solid #E2E8F0",borderRadius:6,cursor:"pointer",background:selFam===f?"#D97706":"white",color:selFam===f?"white":"#64748B",fontSize:12,fontWeight:selFam===f?600:400}}>{f}</button>)}
    </div>}
    <Card>
      <h3 style={{fontSize:14,fontWeight:600,marginBottom:14,color:"#334155"}}>{selBrand?brands.find(b=>b.id===selBrand)?.name:"Catálogo Completo"}{selFam?` → ${selFam}`:""} <span style={{fontWeight:400,color:"#94A3B8"}}>({filtered.length})</span></h3>
      {filtered.length===0?<div style={{textAlign:"center",padding:30,color:"#94A3B8"}}>Sin productos</div>:
      <Tbl headers={selBrand?["Producto","SKU","Familia","Precio","Status"]:["Producto","SKU","Marca","Familia","Precio"]}
        rows={filtered.map(p=>{const b=brands.find(x=>x.id===p.brandId);const f=families.find(x=>x.id===p.familyId);
          return selBrand?[<b>{p.name}</b>,<span style={{fontFamily:"monospace",fontSize:12,color:"#D97706"}}>{p.sku||"—"}</span>,f?.name||"—",<span style={{fontWeight:600,color:"#059669"}}>{fmt(p.price)}</span>,
            <span style={{fontSize:11,padding:"2px 8px",borderRadius:4,background:p.status==="Disponible"?"#ECFDF5":"#FEF2F2",color:p.status==="Disponible"?"#059669":"#DC2626"}}>{p.status||"—"}</span>]
          :[<b>{p.name}</b>,<span style={{fontFamily:"monospace",fontSize:12,color:"#D97706"}}>{p.sku||"—"}</span>,<Badge>{b?.name||"—"}</Badge>,f?.name||"—",<span style={{fontWeight:600,color:"#059669"}}>{fmt(p.price)}</span>];
        })}/>}
    </Card>
  </div>;
}

// ============================================================
// CLIENTS (semaphore)
// ============================================================
function ClientsPage({clients,orders,products,brands,families,stock,counterSales,visits=[],fmt,fmtK,setPage,COLORS}) {
  const [sel,setSel]=useState(null);
  const [search,setSearch]=useState("");

  const stats=useMemo(()=>clients.map(cl=>{
    const co=orders.filter(o=>o.clientId===cl.id);
    const total=co.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty*i.unitPrice,0),0);
    const units=co.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty,0),0);
    const d=daysDiff(cl.lastPurchase);
    const status=d<=15?"green":d<=30?"yellow":d<=60?"orange":"red";
    const byBrand={};
    co.forEach(o=>(o.items||[]).forEach(i=>{
      const p=products.find(x=>x.id===i.productId);
      if(p){const b=brands.find(x=>x.id===p.brandId);if(b)byBrand[b.name]=(byBrand[b.name]||0)+i.qty*i.unitPrice;}
    }));
    const brandData=Object.entries(byBrand).map(([name,value])=>({name,value})).sort((a,b)=>b.value-a.value);
    const stk=stock.filter(s=>s.clientId===cl.id).reduce((s,x)=>s+x.qty,0);
    const cs=counterSales.filter(x=>x.clientId===cl.id).reduce((s,x)=>s+(x.items||[]).reduce((ss,i)=>ss+i.qty,0),0);
    return{...cl,total,units,orderCount:co.length,days:d,status,brandData,stockTotal:stk,soldTotal:cs};
  }).sort((a,b)=>b.total-a.total),[clients,orders,products,brands,stock,counterSales]);

  const sc={green:"#059669",yellow:"#D97706",orange:"#EA580C",red:"#DC2626"};
  const sl={green:"Activo",yellow:"Normal",orange:"Alerta",red:"Inactivo"};

  const filteredStats=search?stats.filter(c=>c.name.toLowerCase().includes(search.toLowerCase())||c.zone?.toLowerCase().includes(search.toLowerCase())):stats;

  // FICHA 360 data
  const detail=sel?stats.find(c=>c.id===sel):null;
  const detailData=useMemo(()=>{
    if(!detail)return null;

    // Current year data
    const now=new Date();
    const thisYear=String(now.getFullYear());
    const lastYear=String(now.getFullYear()-1);
    const thisYearOrders=orders.filter(o=>o.clientId===detail.id&&o.date?.startsWith(thisYear));
    const lastYearOrders=orders.filter(o=>o.clientId===detail.id&&o.date?.startsWith(lastYear));
    const thisYearRev=thisYearOrders.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty*i.unitPrice,0),0);
    const lastYearRev=lastYearOrders.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty*i.unitPrice,0),0);
    const variation=lastYearRev>0?Math.round((thisYearRev-lastYearRev)/lastYearRev*100):0;

    // Monthly evolution
    const byMonth={};
    thisYearOrders.forEach(o=>{
      const m=o.date?.substring(0,7);
      if(m){if(!byMonth[m])byMonth[m]={month:m.substring(5),total:0};byMonth[m].total+=(o.items||[]).reduce((s,i)=>s+i.qty*i.unitPrice,0);}
    });
    const monthlyData=Object.values(byMonth).sort((a,b)=>a.month.localeCompare(b.month));

    // Top products
    const byProduct={};
    thisYearOrders.forEach(o=>(o.items||[]).forEach(i=>{
      const p=products.find(x=>x.id===i.productId);if(!p)return;
      if(!byProduct[p.id])byProduct[p.id]={name:p.name,sku:p.sku,qty:0,revenue:0};
      byProduct[p.id].qty+=i.qty;byProduct[p.id].revenue+=i.qty*i.unitPrice;
    }));
    const topProducts=Object.values(byProduct).sort((a,b)=>b.revenue-a.revenue).slice(0,5);

    // Families not purchased (opportunities)
    const purchasedFamilies=new Set();
    thisYearOrders.forEach(o=>(o.items||[]).forEach(i=>{
      const p=products.find(x=>x.id===i.productId);
      if(p?.familyId)purchasedFamilies.add(p.familyId);
    }));
    const missing=families.filter(f=>!purchasedFamilies.has(f.id)&&!brands.find(b=>b.id===f.brandId)?.isCompetition);

    // Current stock detail
    const stockDetail=stock.filter(s=>s.clientId===detail.id).map(s=>{
      const p=products.find(x=>x.id===s.productId);
      return{name:p?.name||"?",sku:p?.sku||"",qty:s.qty};
    }).sort((a,b)=>b.qty-a.qty);

    // Last visit
    const clientVisits=(visits||[]).filter(v=>v.clientId===detail.id).sort((a,b)=>(b.date||"").localeCompare(a.date||""));
    const lastVisit=clientVisits[0]||null;

    return{thisYearRev,lastYearRev,variation,monthlyData,topProducts,missing,stockDetail,lastVisit};
  },[detail,orders,products,families,stock,visits,brands]);

  return <div>
    <PageTitle sub={`${clients.length} clientes - Ficha 360 al hacer click`}>Clientes</PageTitle>

    <Card style={{marginBottom:14,padding:"12px 16px"}}>
      <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar cliente por nombre o zona..." style={{width:"100%",padding:"8px 12px",borderRadius:8,border:"1px solid #E2E8F0",fontSize:13,outline:"none"}}/>
    </Card>

    <div style={{display:"grid",gridTemplateColumns:detail?"1fr 1.2fr":"repeat(auto-fill,minmax(320px,1fr))",gap:14}}>
      <div style={{display:"grid",gridTemplateColumns:detail?"1fr":"repeat(auto-fill,minmax(300px,1fr))",gap:12,alignContent:"start",maxHeight:detail?"calc(100vh - 220px)":"auto",overflowY:detail?"auto":"visible"}}>
        {filteredStats.map(cl=><Card key={cl.id} onClick={()=>setSel(sel===cl.id?null:cl.id)} style={{position:"relative",overflow:"hidden",cursor:"pointer",border:sel===cl.id?"2px solid #D97706":"1px solid #E2E8F0"}}>
          <div style={{position:"absolute",top:0,left:0,right:0,height:3,background:sc[cl.status]}}/>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"start",marginBottom:10}}>
            <div><div style={{fontSize:15,fontWeight:700,color:"#0F172A"}}>{cl.name}</div><div style={{fontSize:12,color:"#64748B"}}>{cl.zone} - {cl.channel} - {cl.condicion||"Regular"}</div></div>
            <Badge color={sc[cl.status]}>{sl[cl.status]}</Badge></div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
            <div><div style={{fontSize:10.5,color:"#94A3B8",textTransform:"uppercase"}}>Facturado</div><div style={{fontSize:14,fontWeight:700,color:"#059669"}}>{fmtK(cl.total)}</div></div>
            <div><div style={{fontSize:10.5,color:"#94A3B8",textTransform:"uppercase"}}>Pedidos</div><div style={{fontSize:14,fontWeight:700}}>{cl.orderCount}</div></div>
            <div><div style={{fontSize:10.5,color:"#94A3B8",textTransform:"uppercase"}}>Ult. compra</div><div style={{fontSize:14,fontWeight:700,color:sc[cl.status]}}>{cl.days}d</div></div></div>
        </Card>)}
        {filteredStats.length===0&&<div style={{padding:40,textAlign:"center",color:"#94A3B8",gridColumn:"1/-1"}}>Sin resultados</div>}
      </div>

      {detail&&detailData&&<div style={{maxHeight:"calc(100vh - 220px)",overflowY:"auto",paddingRight:4}}>
        {/* HEADER */}
        <Card style={{marginBottom:12,background:"linear-gradient(135deg,#0F172A,#1E293B)",color:"white",border:"none"}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"start"}}>
            <div>
              <div style={{fontSize:10,color:"#94A3B8",textTransform:"uppercase",letterSpacing:1}}>Ficha 360 — {new Date().getFullYear()}</div>
              <div style={{fontSize:20,fontWeight:700,marginTop:4}}>{detail.name}</div>
              <div style={{fontSize:12,color:"#94A3B8",marginTop:2}}>{detail.zone} • {detail.channel} • {detail.condicion||"Regular"}</div>
              <div style={{fontSize:12,color:"#94A3B8"}}>{detail.contact||"Sin contacto"} {detail.phone?`• ${detail.phone}`:""}</div>
            </div>
            <button onClick={()=>setSel(null)} style={{background:"rgba(255,255,255,.1)",border:"none",color:"white",borderRadius:6,padding:"4px 10px",cursor:"pointer",fontSize:12}}>✕</button>
          </div>
          <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10,marginTop:16}}>
            <div>
              <div style={{fontSize:10,color:"#94A3B8",textTransform:"uppercase"}}>Facturado {new Date().getFullYear()}</div>
              <div style={{fontSize:18,fontWeight:700,color:"#F59E0B"}}>{fmtK(detailData.thisYearRev)}</div>
              {detailData.lastYearRev>0&&<div style={{fontSize:11,color:detailData.variation>=0?"#10B981":"#EF4444",marginTop:2}}>
                {detailData.variation>=0?"▲":"▼"} {Math.abs(detailData.variation)}% vs {new Date().getFullYear()-1}
              </div>}
            </div>
            <div><div style={{fontSize:10,color:"#94A3B8",textTransform:"uppercase"}}>Unidades</div><div style={{fontSize:18,fontWeight:700}}>{detail.units}</div></div>
            <div><div style={{fontSize:10,color:"#94A3B8",textTransform:"uppercase"}}>Stock hoy</div><div style={{fontSize:18,fontWeight:700}}>{detail.stockTotal}</div></div>
            <div><div style={{fontSize:10,color:"#94A3B8",textTransform:"uppercase"}}>Vendió</div><div style={{fontSize:18,fontWeight:700}}>{detail.soldTotal}</div></div>
          </div>
          <div style={{display:"flex",gap:8,marginTop:14}}>
            <button onClick={()=>setPage("orders")} style={{padding:"6px 14px",background:"rgba(255,255,255,.15)",border:"none",color:"white",borderRadius:6,fontSize:12,cursor:"pointer"}}>Cargar pedido</button>
            <button onClick={()=>setPage("stockSales")} style={{padding:"6px 14px",background:"rgba(255,255,255,.15)",border:"none",color:"white",borderRadius:6,fontSize:12,cursor:"pointer"}}>Stock & Ventas</button>
            <button onClick={()=>setPage("report")} style={{padding:"6px 14px",background:"rgba(255,255,255,.15)",border:"none",color:"white",borderRadius:6,fontSize:12,cursor:"pointer"}}>Ver reporte</button>
            <button onClick={()=>setPage("quotes")} style={{padding:"6px 14px",background:"rgba(255,255,255,.15)",border:"none",color:"white",borderRadius:6,fontSize:12,cursor:"pointer"}}>Cotizar</button>
          </div>
        </Card>

        {/* LAST VISIT */}
        {detailData.lastVisit&&<Card style={{marginBottom:12,borderLeft:"4px solid #2563EB"}}>
          <div style={{fontSize:11,textTransform:"uppercase",color:"#64748B",marginBottom:4}}>Última visita — {detailData.lastVisit.date}</div>
          {detailData.lastVisit.notes&&<div style={{fontSize:13,color:"#334155",marginBottom:4}}>{detailData.lastVisit.notes}</div>}
          {detailData.lastVisit.nextAction&&<div style={{fontSize:12,color:"#D97706",fontWeight:600}}>→ Próxima acción: {detailData.lastVisit.nextAction}</div>}
        </Card>}

        {/* MONTHLY EVOLUTION */}
        {detailData.monthlyData.length>1&&<Card style={{marginBottom:12}}>
          <h3 style={{fontSize:13,fontWeight:700,marginBottom:10,color:"#334155"}}>Evolución mensual {new Date().getFullYear()}</h3>
          <ResponsiveContainer width="100%" height={140}>
            <BarChart data={detailData.monthlyData}><CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0"/>
              <XAxis dataKey="month" tick={{fontSize:10}}/>
              <YAxis tickFormatter={fmtK} tick={{fontSize:10}}/>
              <Tooltip formatter={v=>fmt(v)}/>
              <Bar dataKey="total" fill="#D97706" radius={[4,4,0,0]}/>
            </BarChart>
          </ResponsiveContainer>
        </Card>}

        {/* BRAND BREAKDOWN */}
        {detail.brandData.length>0&&<Card style={{marginBottom:12}}>
          <h3 style={{fontSize:13,fontWeight:700,marginBottom:10,color:"#334155"}}>Compras por marca</h3>
          {detail.brandData.map((b,i)=><div key={b.name} style={{display:"flex",alignItems:"center",gap:10,marginBottom:6}}>
            <div style={{width:90,fontSize:12,fontWeight:600}}>{b.name}</div>
            <div style={{flex:1,background:"#F1F5F9",borderRadius:4,height:18,overflow:"hidden"}}>
              <div style={{height:"100%",background:COLORS[i%COLORS.length],borderRadius:4,width:`${detail.total>0?(b.value/detail.total*100):0}%`}}/>
            </div>
            <div style={{width:80,textAlign:"right",fontSize:12,fontWeight:600,color:"#059669"}}>{fmtK(b.value)}</div>
          </div>)}
        </Card>}

        {/* TOP PRODUCTS */}
        {detailData.topProducts.length>0&&<Card style={{marginBottom:12}}>
          <h3 style={{fontSize:13,fontWeight:700,marginBottom:10,color:"#334155"}}>Top 5 productos {new Date().getFullYear()}</h3>
          <table style={{width:"100%",fontSize:11.5}}>
            <tbody>{detailData.topProducts.map((p,i)=><tr key={i} style={{borderBottom:"1px solid #F1F5F9"}}>
              <td style={{padding:"6px 4px",fontWeight:600}}>{p.name}</td>
              <td style={{padding:"6px 4px",textAlign:"center",color:"#64748B",width:50}}>{p.qty}u</td>
              <td style={{padding:"6px 4px",textAlign:"right",color:"#059669",fontWeight:600,width:80}}>{fmtK(p.revenue)}</td>
            </tr>)}</tbody>
          </table>
        </Card>}

        {/* STOCK DETAIL */}
        {detailData.stockDetail.length>0&&<Card style={{marginBottom:12}}>
          <h3 style={{fontSize:13,fontWeight:700,marginBottom:10,color:"#334155"}}>Stock actual</h3>
          <div style={{maxHeight:180,overflow:"auto"}}>
            <table style={{width:"100%",fontSize:11}}>
              <tbody>{detailData.stockDetail.slice(0,20).map((s,i)=><tr key={i} style={{borderBottom:"1px solid #F1F5F9"}}>
                <td style={{padding:"5px 4px"}}>{s.name}</td>
                <td style={{padding:"5px 4px",textAlign:"right",color:s.qty<=2?"#DC2626":"#7C3AED",fontWeight:600,width:60}}>{s.qty}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </Card>}

        {/* OPPORTUNITIES */}
        {detailData.missing.length>0&&<Card style={{borderLeft:"4px solid #D97706"}}>
          <h3 style={{fontSize:13,fontWeight:700,marginBottom:10,color:"#D97706"}}>💡 Oportunidades de mix ({detailData.missing.length})</h3>
          <div style={{fontSize:11,color:"#64748B",marginBottom:8}}>Familias de tus marcas que este cliente no compró este año:</div>
          <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
            {detailData.missing.slice(0,15).map((f,i)=><span key={i} style={{padding:"4px 10px",background:"#FEF3C7",borderRadius:4,fontSize:11,color:"#92400E",fontWeight:600}}>{f.name}</span>)}
          </div>
        </Card>}
      </div>}
    </div>
  </div>;
}

// ============================================================
// ALERTS
// ============================================================
function AlertsPage({alerts}) {
  const repo=alerts.filter(a=>a.type==="repo"),inact=alerts.filter(a=>a.type==="inactive");
  return <div>
    <PageTitle sub={`${alerts.length} alertas activas`}>Alertas</PageTitle>
    {repo.length>0&&<Card style={{marginBottom:14}}><h3 style={{fontSize:14,fontWeight:700,marginBottom:12,color:"#DC2626"}}>Alertas de Reposición ({repo.length})</h3>
      {repo.map((a,i)=><div key={i} style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"12px 16px",borderRadius:10,background:a.severity==="critical"?"#FEF2F2":"#FFFBEB",borderLeft:`4px solid ${a.severity==="critical"?"#DC2626":"#D97706"}`,marginBottom:6}}>
        <div><div style={{fontWeight:600,fontSize:13.5}}>{a.client}</div><div style={{fontSize:12,color:"#64748B"}}>{a.message}</div></div>
        <Badge color={a.severity==="critical"?"#DC2626":"#D97706"}>{a.severity==="critical"?"URGENTE":"ATENCIÓN"}</Badge></div>)}</Card>}
    {inact.length>0&&<Card><h3 style={{fontSize:14,fontWeight:700,marginBottom:12,color:"#D97706"}}>Clientes Inactivos ({inact.length})</h3>
      {inact.map((a,i)=><div key={i} style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"12px 16px",borderRadius:10,background:a.severity==="critical"?"#FEF2F2":"#FFFBEB",borderLeft:`4px solid ${a.severity==="critical"?"#DC2626":"#EA580C"}`,marginBottom:6}}>
        <div><div style={{fontWeight:600,fontSize:13.5}}>{a.client}</div><div style={{fontSize:12,color:"#64748B"}}>{a.message}</div></div></div>)}</Card>}
    {alerts.length===0&&<Card style={{textAlign:"center",padding:40}}><div style={{fontSize:40,marginBottom:10}}>✅</div><div style={{fontSize:16,fontWeight:600,color:"#059669"}}>Todo en orden</div></Card>}
  </div>;
}

// ============================================================
// MIX OPPORTUNITIES
// ============================================================
function MixPage({clients,orders,products,brands,families,counterSales,stock,fmt,fmtK}) {
  const [sel,setSel]=useState("");
  const analysis=useMemo(()=>{
    return clients.map(cl=>{
      const co=orders.filter(o=>o.clientId===cl.id);
      const totalRev=co.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty*i.unitPrice,0),0);
      const totalUnits=co.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty,0),0);
      const boughtFams=new Set();const boughtBrands=new Set();const prodQty={};
      co.forEach(o=>(o.items||[]).forEach(i=>{const p=products.find(x=>x.id===i.productId);if(p){
        const f=families.find(x=>x.id===p.familyId);const b=brands.find(x=>x.id===p.brandId);
        if(f)boughtFams.add(f.name);if(b)boughtBrands.add(b.name);
        prodQty[i.productId]=(prodQty[i.productId]||0)+i.qty;}}));
      const allFams=[...new Set(families.map(f=>f.name))];
      const missingFams=allFams.filter(f=>!boughtFams.has(f)).map(f=>{const fb=families.filter(x=>x.name===f).map(x=>brands.find(b=>b.id===x.brandId)?.name).filter(Boolean);return{name:f,brands:[...new Set(fb)]};});
      const sold=counterSales.filter(x=>x.clientId===cl.id);const soldQty={};
      sold.forEach(s=>(s.items||[]).forEach(i=>{soldQty[i.productId]=(soldQty[i.productId]||0)+i.qty;}));
      const topProds=Object.entries(prodQty).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([pid,qty])=>{
        const p=products.find(x=>x.id===pid);const b=p?brands.find(x=>x.id===p.brandId):null;
        const sv=soldQty[pid]||0;const st=stock.find(s=>s.clientId===cl.id&&s.productId===pid)?.qty||0;
        return{name:p?.name||"?",brand:b?.name||"?",bought:qty,sold:sv,stock:st,rotation:qty>0?Math.round(sv/qty*100):0};});
      const suggestions=[];
      topProds.forEach(p=>{if(p.rotation>80&&p.stock<=2)suggestions.push({type:"increase",text:`Aumentar ${p.name}: rota ${p.rotation}% y stock bajo (${p.stock})`,priority:"high"});
        if(p.rotation>60&&p.stock>5)suggestions.push({type:"ok",text:`${p.name}: buena rotacion (${p.rotation}%), stock OK (${p.stock})`,priority:"low"});});
      missingFams.slice(0,5).forEach(f=>suggestions.push({type:"new",text:`Incorporar ${f.name} (${f.brands.join(", ")})`,priority:"medium"}));
      const allBrands=[...new Set(brands.map(b=>b.name))];const missingBrands=allBrands.filter(b=>!boughtBrands.has(b));
      missingBrands.forEach(b=>suggestions.push({type:"brand",text:`No compra ${b} - oportunidad de marca`,priority:"medium"}));
      return{...cl,totalRev,totalUnits,missingFams,topProds,suggestions,missingBrands,orderCount:co.length};
    }).sort((a,b)=>b.totalRev-a.totalRev);
  },[clients,orders,products,brands,families,counterSales,stock]);
  const detail=sel?analysis.find(c=>c.id===sel):null;
  const pColors={high:"#DC2626",medium:"#D97706",low:"#059669"};
  const pIcons={increase:"↑",new:"+",brand:"★",ok:"✓"};

  return <div>
    <PageTitle sub="Analisis de oportunidades comerciales por cliente">Oportunidades</PageTitle>
    <Card style={{marginBottom:14}}><SearchSelect value={sel} onChange={v=>setSel(v)} placeholder="Selecciona un cliente para analizar..." style={{maxWidth:400}}
      options={analysis.map(c=>({value:c.id,label:`${c.name} (${fmtK(c.totalRev)})`}))}/></Card>
    {!detail?<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(320px,1fr))",gap:14}}>
      {analysis.map(cl=><Card key={cl.id} onClick={()=>setSel(cl.id)} style={{cursor:"pointer"}}>
        <div style={{display:"flex",justifyContent:"space-between",marginBottom:8}}>
          <div style={{fontSize:15,fontWeight:700}}>{cl.name}</div>
          <span style={{fontSize:12,fontWeight:600,color:"#059669"}}>{fmtK(cl.totalRev)}</span></div>
        <div style={{fontSize:12,color:"#64748B",marginBottom:8}}>{cl.orderCount} pedidos - {cl.totalUnits} uds</div>
        <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
          {cl.suggestions.filter(s=>s.priority==="high").slice(0,2).map((s,i)=><span key={i} style={{fontSize:11,padding:"3px 8px",background:"#FEF2F2",borderRadius:4,color:"#DC2626"}}>{pIcons[s.type]} {s.text.substring(0,40)}...</span>)}
          {cl.missingFams.length>0&&<span style={{fontSize:11,padding:"3px 8px",background:"#EFF6FF",borderRadius:4,color:"#2563EB"}}>{cl.missingFams.length} familias sin explotar</span>}
          {cl.missingBrands.length>0&&<span style={{fontSize:11,padding:"3px 8px",background:"#FFFBEB",borderRadius:4,color:"#92400E"}}>{cl.missingBrands.length} marcas sin vender</span>}
        </div></Card>)}</div>
    :<div>
      <Card style={{marginBottom:14,background:"linear-gradient(135deg,#0F172A,#1E293B)",color:"white",border:"none"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"start"}}>
          <div><div style={{fontSize:11,textTransform:"uppercase",color:"#94A3B8"}}>Analisis Comercial</div>
            <div style={{fontSize:22,fontWeight:700}}>{detail.name}</div></div>
          <button onClick={()=>setSel("")} style={{background:"rgba(255,255,255,.1)",border:"none",color:"white",borderRadius:6,padding:"6px 12px",cursor:"pointer"}}>Volver</button></div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:14,marginTop:14}}>
          <div><div style={{fontSize:10,color:"#94A3B8"}}>FACTURADO</div><div style={{fontSize:20,fontWeight:700,color:"#F59E0B"}}>{fmtK(detail.totalRev)}</div></div>
          <div><div style={{fontSize:10,color:"#94A3B8"}}>PEDIDOS</div><div style={{fontSize:20,fontWeight:700}}>{detail.orderCount}</div></div>
          <div><div style={{fontSize:10,color:"#94A3B8"}}>UNIDADES</div><div style={{fontSize:20,fontWeight:700}}>{detail.totalUnits}</div></div></div>
      </Card>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14,marginBottom:14}}>
        <Card><h3 style={{fontSize:14,fontWeight:700,marginBottom:12,color:"#DC2626"}}>Sugerencias Prioritarias</h3>
          {detail.suggestions.filter(s=>s.priority==="high").length===0&&<div style={{padding:12,color:"#94A3B8",fontSize:13}}>Sin sugerencias urgentes</div>}
          {detail.suggestions.filter(s=>s.priority==="high").map((s,i)=><div key={i} style={{padding:"10px 14px",background:"#FEF2F2",borderRadius:8,marginBottom:6,borderLeft:"3px solid #DC2626",fontSize:13}}>
            <span style={{fontWeight:700,marginRight:6}}>{pIcons[s.type]}</span>{s.text}</div>)}
          {detail.suggestions.filter(s=>s.priority==="medium").map((s,i)=><div key={i} style={{padding:"10px 14px",background:"#FFFBEB",borderRadius:8,marginBottom:6,borderLeft:"3px solid #D97706",fontSize:13}}>
            <span style={{fontWeight:700,marginRight:6}}>{pIcons[s.type]}</span>{s.text}</div>)}</Card>
        <Card><h3 style={{fontSize:14,fontWeight:700,marginBottom:12}}>Top Productos</h3>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:12.5}}><thead><tr>
            <th style={{textAlign:"left",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Producto</th>
            <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#059669",fontSize:11}}>Compras</th>
            <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#2563EB",fontSize:11}}>Ventas</th>
            <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#D97706",fontSize:11}}>Stock</th>
            <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Rotacion</th></tr></thead>
          <tbody>{detail.topProds.map((p,i)=><tr key={i} style={{borderBottom:"1px solid #F1F5F9"}}>
            <td style={{padding:"6px 8px"}}><b>{p.name}</b><br/><span style={{fontSize:11,color:"#64748B"}}>{p.brand}</span></td>
            <td style={{padding:"6px 8px",textAlign:"center",fontWeight:600,color:"#059669"}}>{p.bought}</td>
            <td style={{padding:"6px 8px",textAlign:"center",fontWeight:600,color:"#2563EB"}}>{p.sold}</td>
            <td style={{padding:"6px 8px",textAlign:"center",fontWeight:700,color:p.stock<=2?"#DC2626":"#334155"}}>{p.stock}</td>
            <td style={{padding:"6px 8px",textAlign:"center"}}><div style={{background:"#F1F5F9",borderRadius:4,height:8,overflow:"hidden"}}><div style={{height:"100%",width:`${Math.min(p.rotation,100)}%`,background:p.rotation>=80?"#059669":p.rotation>=50?"#2563EB":"#D97706",borderRadius:4}}/></div><span style={{fontSize:10,color:"#64748B"}}>{p.rotation}%</span></td>
          </tr>)}</tbody></table></Card>
      </div>
      <Card><h3 style={{fontSize:14,fontWeight:700,marginBottom:12}}>Familias No Exploradas ({detail.missingFams.length})</h3>
        <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
          {detail.missingFams.map((f,i)=><div key={i} style={{padding:"8px 14px",borderRadius:8,background:"#EFF6FF",border:"1px solid #BFDBFE"}}>
            <div style={{fontSize:13,fontWeight:600,color:"#1D4ED8"}}>{f.name}</div>
            <div style={{fontSize:11,color:"#64748B"}}>{f.brands.join(", ")}</div></div>)}</div></Card>
    </div>}
  </div>;
}

// ============================================================
// REPORTS (with date & brand filters)
// ============================================================
function ReportPage({clients,orders,products,families,brands,stock,counterSales,fmt,fmtK,COLORS}) {
  const [sel,setSel]=useState("");
  const [selBrand,setSelBrand]=useState("");
  const [brandView,setBrandView]=useState("propias"); // propias | competencia | todas
  const now=new Date();
  const [selYear,setSelYear]=useState(String(now.getFullYear()));
  const [selMonth,setSelMonth]=useState("");
  const [selQ,setSelQ]=useState("");
  const [compareMode,setCompareMode]=useState(false);
  const [compYear,setCompYear]=useState(String(now.getFullYear()-1));

  const cl=clients.find(c=>c.id===sel);
  // Years from BOTH orders and counter sales
  const years=useMemo(()=>{
    const s=new Set();
    orders.forEach(o=>o.date&&s.add(o.date.substring(0,4)));
    counterSales.forEach(c=>{const d=c.dateTo||c.date;if(d)s.add(d.substring(0,4));});
    if(s.size===0)s.add(String(now.getFullYear()));
    return [...s].sort().reverse();
  },[orders,counterSales]);

  const months=[{v:"",l:"Todo el año"},{v:"01",l:"Enero"},{v:"02",l:"Febrero"},{v:"03",l:"Marzo"},{v:"04",l:"Abril"},{v:"05",l:"Mayo"},{v:"06",l:"Junio"},{v:"07",l:"Julio"},{v:"08",l:"Agosto"},{v:"09",l:"Septiembre"},{v:"10",l:"Octubre"},{v:"11",l:"Noviembre"},{v:"12",l:"Diciembre"}];
  const quarters=[{v:"",l:"Sin filtro trimestral"},{v:"Q1",l:"Q1 (Ene-Mar)",m:["01","02","03"]},{v:"Q2",l:"Q2 (Abr-Jun)",m:["04","05","06"]},{v:"Q3",l:"Q3 (Jul-Sep)",m:["07","08","09"]},{v:"Q4",l:"Q4 (Oct-Dic)",m:["10","11","12"]}];

  const getDateRange=(year,month,quarter)=>{
    const q=quarters.find(x=>x.v===quarter);
    if(q&&q.m){return{from:`${year}-${q.m[0]}-01`,to:`${year}-${q.m[2]}-31`};}
    if(month)return{from:`${year}-${month}-01`,to:`${year}-${month}-31`};
    return{from:`${year}-01-01`,to:`${year}-12-31`};
  };
  const range=getDateRange(selYear,selMonth,selQ);
  const compRange=getDateRange(compYear,selMonth,selQ);

  // Helper: does this product pass brand view filter?
  const productPassesView=(productId)=>{
    const p=products.find(x=>x.id===productId);if(!p)return false;
    const b=brands.find(x=>x.id===p.brandId);
    if(brandView==="propias"&&b?.isCompetition)return false;
    if(brandView==="competencia"&&!b?.isCompetition)return false;
    if(selBrand&&p.brandId!==selBrand)return false;
    return true;
  };

  // Filter orders within period AND by brand view
  const filterOrders=(r)=>orders
    .filter(o=>o.clientId===sel&&o.date>=r.from&&o.date<=r.to)
    .map(o=>({...o,items:(o.items||[]).filter(i=>productPassesView(i.productId))}))
    .filter(o=>(o.items||[]).length>0);

  // Filter counter sales: a sale falls in range if its END date is within the period
  const filterSales=(r)=>counterSales
    .filter(x=>{
      if(x.clientId!==sel)return false;
      const csDate=x.dateTo||x.date||x.dateFrom;
      return csDate&&csDate>=r.from&&csDate<=r.to;
    })
    .map(cs=>({...cs,items:(cs.items||[]).filter(i=>productPassesView(i.productId))}))
    .filter(cs=>(cs.items||[]).length>0);

  const fco=useMemo(()=>filterOrders(range),[orders,sel,selBrand,brandView,selYear,selMonth,selQ,products,brands,range.from,range.to]);
  const fcs=useMemo(()=>filterSales(range),[counterSales,sel,selBrand,brandView,selYear,selMonth,selQ,products,brands,range.from,range.to]);
  const rev=fco.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty*i.unitPrice,0),0);
  const units=fco.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty,0),0);
  const soldUnits=fcs.reduce((s,x)=>s+(x.items||[]).reduce((ss,i)=>ss+i.qty,0),0);

  // Comparative period
  const cfco=compareMode?filterOrders(compRange):[];
  const cfcs=compareMode?filterSales(compRange):[];
  const crev=cfco.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty*i.unitPrice,0),0);
  const cunits=cfco.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty,0),0);
  const csoldUnits=cfcs.reduce((s,x)=>s+(x.items||[]).reduce((ss,i)=>ss+i.qty,0),0);

  // All products with movement in period - clean rebuild
  const allProds=useMemo(()=>{
    if(!sel)return[];
    const map={};
    fco.forEach(o=>(o.items||[]).forEach(i=>{if(!map[i.productId])map[i.productId]={pid:i.productId,ordered:0,rev:0,sold:0};map[i.productId].ordered+=i.qty;map[i.productId].rev+=i.qty*i.unitPrice;}));
    fcs.forEach(cs=>(cs.items||[]).forEach(i=>{if(!map[i.productId])map[i.productId]={pid:i.productId,ordered:0,rev:0,sold:0};map[i.productId].sold+=i.qty;}));
    stock.filter(s=>s.clientId===sel&&productPassesView(s.productId)).forEach(s=>{
      if(!map[s.productId])map[s.productId]={pid:s.productId,ordered:0,rev:0,sold:0};
      map[s.productId].stk=s.qty;
    });
    return Object.values(map).map(d=>{
      const p=products.find(x=>x.id===d.pid);
      const b=brands.find(x=>x.id===p?.brandId);
      const rot=d.ordered>0?Math.round(d.sold/d.ordered*100):0;
      return{...d,name:p?.name||"?",sku:p?.sku||"",brand:b?.name||"?",isComp:!!b?.isCompetition,rot};
    }).sort((a,b)=>b.rev-a.rev||b.sold-a.sold||b.ordered-a.ordered);
  },[fco,fcs,stock,sel,selBrand,brandView,products,brands]);

  const totalStock=allProds.reduce((s,p)=>s+(p.stk||0),0);

  // Monthly chart - includes both orders and counter sales
  const monthlyData=useMemo(()=>{
    if(!sel)return[];
    const byMonth={};
    fco.forEach(o=>{const m=o.date?.substring(0,7);if(m){if(!byMonth[m])byMonth[m]={month:m,pedidos:0,ventas:0};byMonth[m].pedidos+=(o.items||[]).reduce((s,i)=>s+i.qty*i.unitPrice,0);}});
    fcs.forEach(cs=>{const m=(cs.dateTo||cs.date)?.substring(0,7);if(m){if(!byMonth[m])byMonth[m]={month:m,pedidos:0,ventas:0};byMonth[m].ventas+=(cs.items||[]).reduce((s,i)=>s+i.qty,0);}});
    return Object.values(byMonth).sort((a,b)=>a.month.localeCompare(b.month));
  },[fco,fcs,sel]);

  const chartData=allProds.filter(p=>p.ordered>0||p.sold>0||(p.stk||0)>0).slice(0,8).map(p=>({name:p.name.length>20?p.name.substring(0,18)+"...":p.name,ordered:p.ordered,sold:p.sold,stock:p.stk||0}));
  const allFams=[...new Set(families.map(f=>f.name))];
  const clientFams=new Set(allProds.map(p=>{const pr=products.find(x=>x.id===p.pid);const f=families.find(x=>x.id===pr?.familyId);return f?.name;}).filter(Boolean));
  const missing=allFams.filter(f=>!clientFams.has(f));

  // Variation helper
  const pctVar=(cur,prev)=>{if(!prev)return cur>0?"+100%":"";const v=Math.round((cur-prev)/prev*100);return(v>=0?"+":"")+v+"%";};
  const varColor=(cur,prev)=>cur>=prev?"#059669":"#DC2626";

  const periodLabel=selQ?`${quarters.find(x=>x.v===selQ)?.l} ${selYear}`:selMonth?`${months.find(m=>m.v===selMonth)?.l} ${selYear}`:`${selYear}`;
  const compLabel=selQ?`${quarters.find(x=>x.v===selQ)?.l} ${compYear}`:selMonth?`${months.find(m=>m.v===selMonth)?.l} ${compYear}`:`${compYear}`;
  const is={padding:"6px 12px",borderRadius:8,border:"1px solid #E2E8F0",fontSize:12.5,outline:"none",fontWeight:600};

  return <div>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"start"}}><PageTitle sub="Informes por cliente con filtros de periodo">Reportes</PageTitle>{cl&&<button onClick={()=>{window.print();}} style={{padding:"8px 18px",background:"#0F172A",color:"white",border:"none",borderRadius:8,fontWeight:600,fontSize:13,cursor:"pointer"}}>Descargar PDF</button>}</div>

    <Card style={{marginBottom:16}}><div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
      <label style={{fontSize:13,fontWeight:600}}>Cliente:</label>
      <SearchSelect value={sel} onChange={v=>{setSel(v);setSelBrand("");}} placeholder="Buscar cliente..." style={{minWidth:240}} options={clients.map(c=>({value:c.id,label:c.name}))}/>
      {sel&&<>
        <select value={selYear} onChange={e=>setSelYear(e.target.value)} style={is}>{years.map(y=><option key={y} value={y}>{y}</option>)}</select>
        <select value={selMonth} onChange={e=>{setSelMonth(e.target.value);setSelQ("");}} style={is}>{months.map(m=><option key={m.v} value={m.v}>{m.l}</option>)}</select>
        <select value={selQ} onChange={e=>{setSelQ(e.target.value);setSelMonth("");}} style={is}>{quarters.map(q=><option key={q.v} value={q.v}>{q.l}</option>)}</select>
        <label style={{display:"flex",alignItems:"center",gap:4,fontSize:12,cursor:"pointer",marginLeft:8}}>
          <input type="checkbox" checked={compareMode} onChange={e=>setCompareMode(e.target.checked)} style={{cursor:"pointer"}}/>
          <span style={{fontWeight:600,color:compareMode?"#2563EB":"#64748B"}}>Comparar con</span></label>
        {compareMode&&<select value={compYear} onChange={e=>setCompYear(e.target.value)} style={{...is,borderColor:"#2563EB"}}>{years.map(y=><option key={y} value={y}>{y}</option>)}{!years.includes(String(now.getFullYear()-1))&&<option value={String(now.getFullYear()-1)}>{now.getFullYear()-1}</option>}</select>}
      </>}
    </div>
    {sel&&<div style={{display:"flex",gap:4,marginTop:10,flexWrap:"wrap",alignItems:"center"}}>
      <span style={{fontSize:12,color:"#94A3B8",marginRight:4}}>Vista:</span>
      <button onClick={()=>setBrandView("propias")} style={{padding:"5px 12px",border:"1px solid #E2E8F0",borderRadius:6,cursor:"pointer",background:brandView==="propias"?"#059669":"white",color:brandView==="propias"?"white":"#64748B",fontSize:12,fontWeight:600}}>Mis marcas</button>
      <button onClick={()=>setBrandView("competencia")} style={{padding:"5px 12px",border:"1px solid #E2E8F0",borderRadius:6,cursor:"pointer",background:brandView==="competencia"?"#DC2626":"white",color:brandView==="competencia"?"white":"#64748B",fontSize:12,fontWeight:600}}>Competencia</button>
      <button onClick={()=>setBrandView("todas")} style={{padding:"5px 12px",border:"1px solid #E2E8F0",borderRadius:6,cursor:"pointer",background:brandView==="todas"?"#0F172A":"white",color:brandView==="todas"?"white":"#64748B",fontSize:12,fontWeight:600}}>Todas</button>
      <span style={{fontSize:12,color:"#94A3B8",marginLeft:12,marginRight:4}}>Marca:</span>
      <button onClick={()=>setSelBrand("")} style={{padding:"5px 12px",border:"1px solid #E2E8F0",borderRadius:6,cursor:"pointer",background:!selBrand?"#0F172A":"white",color:!selBrand?"white":"#64748B",fontSize:12}}>Todas</button>
      {brands.filter(b=>brandView==="todas"||(brandView==="propias"&&!b.isCompetition)||(brandView==="competencia"&&b.isCompetition)).map((b,i)=><button key={b.id} onClick={()=>setSelBrand(b.id)} style={{padding:"5px 12px",border:"1px solid "+(b.isCompetition?"#DC2626":"#E2E8F0"),borderRadius:6,cursor:"pointer",background:selBrand===b.id?(b.isCompetition?"#DC2626":COLORS[i%COLORS.length]):"white",color:selBrand===b.id?"white":(b.isCompetition?"#DC2626":"#64748B"),fontSize:12}}>{b.name}{b.isCompetition?" 🔥":""}</button>)}
    </div>}</Card>

    {cl&&<div>
      <Card style={{marginBottom:14,background:"linear-gradient(135deg,#0F172A,#1E293B)",color:"white",border:"none"}}>
        <div style={{fontSize:11,textTransform:"uppercase",letterSpacing:1,color:"#94A3B8",marginBottom:4}}>Informe Comercial {String.fromCharCode(8226)} {periodLabel}</div>
        <div style={{fontSize:22,fontWeight:700}}>{cl.name}{selBrand?` ${String.fromCharCode(8212)} ${brands.find(b=>b.id===selBrand)?.name}`:""}</div>
        <div style={{fontSize:12.5,color:"#94A3B8"}}>{cl.zone} {String.fromCharCode(8226)} {cl.channel} {String.fromCharCode(8226)} {cl.condicion||"Regular"}</div></Card>

      <div style={{display:"grid",gridTemplateColumns:"repeat(5,1fr)",gap:14,marginBottom:14}}>
        <KPI label="Facturado" value={fmtK(rev)} sub={compareMode?<span style={{color:varColor(rev,crev)}}>{pctVar(rev,crev)} vs {compLabel}</span>:null} color="#D97706" icon={Icons.order}/>
        <KPI label="Uds Pedidas" value={units} sub={compareMode?<span style={{color:varColor(units,cunits)}}>{pctVar(units,cunits)}</span>:null} color="#2563EB" icon={Icons.prod}/>
        <KPI label="Pedidos" value={fco.length} sub={compareMode?<span style={{color:varColor(fco.length,cfco.length)}}>{pctVar(fco.length,cfco.length)}</span>:null} color="#059669" icon={Icons.order}/>
        <KPI label="Stock Actual" value={totalStock} color="#7C3AED" icon={Icons.prod}/>
        <KPI label="Uds Vendidas" value={soldUnits} sub={compareMode?<span style={{color:varColor(soldUnits,csoldUnits)}}>{pctVar(soldUnits,csoldUnits)}</span>:null} color="#DC2626" icon={Icons.bell}/>
      </div>

      {compareMode&&<Card style={{marginBottom:14,background:"#EFF6FF",border:"1px solid #BFDBFE"}}>
        <h3 style={{fontSize:14,fontWeight:700,color:"#1D4ED8",marginBottom:10}}>Comparativo: {periodLabel} vs {compLabel}</h3>
        <table style={{width:"100%",borderCollapse:"collapse",fontSize:13}}><thead><tr>
          <th style={{textAlign:"left",padding:"6px 10px",borderBottom:"2px solid #BFDBFE",color:"#64748B",fontSize:11}}>Metrica</th>
          <th style={{textAlign:"center",padding:"6px 10px",borderBottom:"2px solid #BFDBFE",color:"#1D4ED8",fontSize:11}}>{periodLabel}</th>
          <th style={{textAlign:"center",padding:"6px 10px",borderBottom:"2px solid #BFDBFE",color:"#64748B",fontSize:11}}>{compLabel}</th>
          <th style={{textAlign:"center",padding:"6px 10px",borderBottom:"2px solid #BFDBFE",color:"#64748B",fontSize:11}}>Variacion</th></tr></thead>
        <tbody>
          {[["Facturado",rev,crev,true],["Uds pedidas",units,cunits,false],["Pedidos",fco.length,cfco.length,false],["Uds vendidas",soldUnits,csoldUnits,false]].map(([label,cur,prev,isMoney],i)=>
            <tr key={i} style={{borderBottom:"1px solid #DBEAFE"}}><td style={{padding:"8px 10px",fontWeight:600}}>{label}</td>
              <td style={{padding:"8px 10px",textAlign:"center",fontWeight:700,fontSize:15}}>{isMoney?fmtK(cur):cur}</td>
              <td style={{padding:"8px 10px",textAlign:"center",color:"#64748B"}}>{isMoney?fmtK(prev):prev}</td>
              <td style={{padding:"8px 10px",textAlign:"center",fontWeight:700,color:varColor(cur,prev),fontSize:15}}>{pctVar(cur,prev)}</td></tr>)}
        </tbody></table></Card>}

      {chartData.length>0&&<Card style={{marginBottom:14}}><h3 style={{fontSize:14,fontWeight:600,marginBottom:14}}>Pedido vs Vendido vs Stock</h3>
        <ResponsiveContainer width="100%" height={220}><BarChart data={chartData} layout="vertical" margin={{left:10}}>
          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0"/><XAxis type="number" tick={{fontSize:10}}/><YAxis dataKey="name" type="category" width={140} tick={{fontSize:10}}/>
          <Tooltip/><Bar dataKey="ordered" fill="#059669" name="Pedido" radius={[0,3,3,0]}/><Bar dataKey="sold" fill="#2563EB" name="Vendido" radius={[0,3,3,0]}/><Bar dataKey="stock" fill="#7C3AED" name="Stock" radius={[0,3,3,0]}/>
        </BarChart></ResponsiveContainer></Card>}

      {monthlyData.length>0&&<Card style={{marginBottom:14}}><h3 style={{fontSize:14,fontWeight:600,marginBottom:14}}>Evolucion Mensual</h3>
        <ResponsiveContainer width="100%" height={180}><BarChart data={monthlyData}><CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0"/>
          <XAxis dataKey="month" tick={{fontSize:11}}/><YAxis tick={{fontSize:11}}/><Tooltip/>
          <Bar dataKey="pedidos" fill="#D97706" name="Facturado $" radius={[4,4,0,0]}/><Bar dataKey="ventas" fill="#2563EB" name="Ventas mostrador (uds)" radius={[4,4,0,0]}/>
        </BarChart></ResponsiveContainer></Card>}

      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
        <Card><h3 style={{fontSize:14,fontWeight:600,marginBottom:14}}>Desglose por Producto ({allProds.length})</h3>
          <div style={{maxHeight:400,overflow:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}><thead style={{position:"sticky",top:0,background:"white"}}><tr>
            <th style={{textAlign:"left",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:10.5}}>Producto</th>
            <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:10.5}}>Marca</th>
            <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#059669",fontSize:10.5}}>Pedido</th>
            <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#7C3AED",fontSize:10.5}}>Stock</th>
            <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#2563EB",fontSize:10.5}}>Vendido</th>
            <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:10.5}}>Rot%</th>
            <th style={{textAlign:"right",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:10.5}}>Total</th></tr></thead>
          <tbody>{allProds.map((p,i)=><tr key={i} style={{borderBottom:"1px solid #F1F5F9"}}>
            <td style={{padding:"5px 8px",fontWeight:600,fontSize:11.5}}>{p.name}</td>
            <td style={{padding:"5px 8px",textAlign:"center"}}><Badge>{p.brand}</Badge></td>
            <td style={{padding:"5px 8px",textAlign:"center",fontWeight:600,color:"#059669"}}>{p.ordered||"-"}</td>
            <td style={{padding:"5px 8px",textAlign:"center",fontWeight:600,color:p.stk!=null?(p.stk<=2?"#DC2626":"#7C3AED"):"#94A3B8"}}>{p.stk!=null?p.stk:"-"}</td>
            <td style={{padding:"5px 8px",textAlign:"center",fontWeight:600,color:p.sold>0?"#2563EB":"#94A3B8"}}>{p.sold||"-"}</td>
            <td style={{padding:"5px 8px",textAlign:"center"}}>{p.rot>0?<span style={{fontSize:11,color:p.rot>=80?"#059669":p.rot>=40?"#D97706":"#DC2626"}}>{p.rot}%</span>:"-"}</td>
            <td style={{padding:"5px 8px",textAlign:"right",fontWeight:600,color:"#059669",fontSize:11}}>{p.rev>0?fmt(p.rev):"-"}</td></tr>)}</tbody></table></div></Card>
        <div>
          <Card style={{marginBottom:14}}><h3 style={{fontSize:14,fontWeight:700,marginBottom:14,color:"#D97706"}}>Recomendaciones</h3>
            {allProds.filter(p=>p.rot>80&&(p.stk||0)<=2).length>0&&<div style={{marginBottom:12}}>
              <div style={{fontSize:12,fontWeight:600,color:"#DC2626",marginBottom:4}}>Alta rotacion + stock bajo:</div>
              {allProds.filter(p=>p.rot>80&&(p.stk||0)<=2).map((p,i)=><div key={i} style={{padding:"6px 10px",background:"#FEF2F2",borderRadius:6,marginBottom:4,fontSize:12,borderLeft:"3px solid #DC2626"}}>{p.name}: {p.rot}% rot, stock {p.stk||0}</div>)}</div>}
            {allProds.filter(p=>(p.stk||0)>20&&p.sold<=2).length>0&&<div style={{marginBottom:12}}>
              <div style={{fontSize:12,fontWeight:600,color:"#D97706",marginBottom:4}}>Stock alto + baja venta:</div>
              {allProds.filter(p=>(p.stk||0)>20&&p.sold<=2).slice(0,5).map((p,i)=><div key={i} style={{padding:"6px 10px",background:"#FFFBEB",borderRadius:6,marginBottom:4,fontSize:12,borderLeft:"3px solid #D97706"}}>{p.name}: stock {p.stk}, vendido {p.sold}</div>)}</div>}
            {missing.length>0&&<div><div style={{fontSize:12,fontWeight:600,marginBottom:6}}>Oportunidades de mix ({missing.length}):</div>
              <div style={{display:"flex",flexWrap:"wrap",gap:4}}>{missing.slice(0,20).map((f,i)=><span key={i} style={{padding:"3px 8px",background:"#FEF3C7",borderRadius:4,fontSize:11,color:"#92400E"}}>{f}</span>)}</div></div>}
          </Card>
        </div>
      </div>
    </div>}
  </div>;
}

// ============================================================
// SKU ANALYSIS
// ============================================================
function SkuPage({products,orders,clients,brands,families,stock,fmt,fmtK,COLORS}) {
  const [sel,setSel]=useState("");
  const [dateFrom,setDateFrom]=useState("");
  const [dateTo,setDateTo]=useState("");
  const prod=products.find(p=>p.id===sel);
  const b=brands.find(x=>x.id===prod?.brandId);
  const f=families.find(x=>x.id===prod?.familyId);
  const fo=orders.filter(o=>(!dateFrom||o.date>=dateFrom)&&(!dateTo||o.date<=dateTo));
  const sales=[];let totalQty=0,totalRev=0;
  fo.forEach(o=>{const cl=clients.find(c=>c.id===o.clientId);(o.items||[]).forEach(i=>{if(i.productId===sel){totalQty+=i.qty;totalRev+=i.qty*i.unitPrice;
    const ex=sales.find(s=>s.clientId===o.clientId);if(ex){ex.qty+=i.qty;ex.rev+=i.qty*i.unitPrice;ex.orders++;}
    else sales.push({clientId:o.clientId,client:cl?.name||"—",qty:i.qty,rev:i.qty*i.unitPrice,orders:1});}});});
  sales.sort((a,b)=>b.rev-a.rev);
  const byMonth={};fo.forEach(o=>{const m=o.date?.substring(0,7);(o.items||[]).forEach(i=>{if(i.productId===sel){byMonth[m]=(byMonth[m]||0)+i.qty;}});});
  const monthData=Object.entries(byMonth).sort().map(([month,qty])=>({month,qty}));
  const stockData=stock.filter(s=>s.productId===sel).map(s=>{const c=clients.find(x=>x.id===s.clientId);return{client:c?.name||"—",qty:s.qty};}).sort((a,b)=>b.qty-a.qty);
  const is={padding:"7px 12px",borderRadius:8,border:"1px solid #E2E8F0",fontSize:13,outline:"none"};

  return <div>
    <PageTitle sub="Análisis detallado por producto">Análisis por SKU</PageTitle>
    <Card style={{marginBottom:16}}><div style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
      <label style={{fontSize:13,fontWeight:600}}>Producto:</label>
      <select value={sel} onChange={e=>setSel(e.target.value)} style={{...is,minWidth:300}}>
        <option value="">— Elegir producto —</option>{products.map(p=>{const br=brands.find(x=>x.id===p.brandId);return<option key={p.id} value={p.id}>[{br?.name}] {p.name} ({p.sku||"sin SKU"})</option>;})}</select>
      {sel&&<><label style={{fontSize:12,color:"#64748B",marginLeft:8}}>Desde:</label>
        <input type="date" value={dateFrom} onChange={e=>setDateFrom(e.target.value)} style={is}/>
        <label style={{fontSize:12,color:"#64748B"}}>Hasta:</label>
        <input type="date" value={dateTo} onChange={e=>setDateTo(e.target.value)} style={is}/>
      </>}
    </div></Card>
    {prod&&<div>
      <Card style={{marginBottom:14,background:"linear-gradient(135deg,#0F172A,#1E293B)",color:"white",border:"none"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <div><div style={{fontSize:11,textTransform:"uppercase",letterSpacing:1,color:"#94A3B8",marginBottom:4}}>Análisis de Producto{dateFrom||dateTo?` • ${dateFrom||"..."} — ${dateTo||"hoy"}`:""}</div>
            <div style={{fontSize:20,fontWeight:700}}>{prod.name}</div>
            <div style={{fontSize:12.5,color:"#94A3B8"}}>{b?.name} • {f?.name||"—"} • SKU: {prod.sku||"—"}</div></div>
          <div style={{textAlign:"right"}}><div style={{fontSize:11,color:"#94A3B8"}}>Precio referencia</div><div style={{fontSize:20,fontWeight:700,color:"#F59E0B"}}>{fmt(prod.price)}</div></div>
        </div></Card>
      <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:14,marginBottom:14}}>
        <KPI label="Uds Vendidas" value={totalQty} color="#2563EB" icon={Icons.prod}/>
        <KPI label="Facturado" value={fmtK(totalRev)} color="#D97706" icon={Icons.order}/>
        <KPI label="Clientes" value={sales.length} sub={`de ${clients.length} totales`} color="#059669" icon={Icons.users}/>
      </div>
      {monthData.length>0&&<Card style={{marginBottom:14}}><h3 style={{fontSize:14,fontWeight:600,marginBottom:14}}>Unidades por Mes</h3>
        <ResponsiveContainer width="100%" height={180}><BarChart data={monthData}><CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0"/>
          <XAxis dataKey="month" tick={{fontSize:11}}/><YAxis tick={{fontSize:11}}/><Tooltip/>
          <Bar dataKey="qty" fill="#2563EB" radius={[4,4,0,0]} name="Unidades"/></BarChart></ResponsiveContainer></Card>}
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
        <Card><h3 style={{fontSize:14,fontWeight:600,marginBottom:14}}>Ventas por Cliente</h3>
          {sales.length===0?<div style={{textAlign:"center",padding:20,color:"#94A3B8"}}>Sin ventas</div>:
          <Tbl headers={["Cliente","Pedidos","Uds","Total"]} rows={sales.map(s=>[<b>{s.client}</b>,s.orders,s.qty,<span style={{fontWeight:600,color:"#059669"}}>{fmt(s.rev)}</span>])}/>}</Card>
        <Card><h3 style={{fontSize:14,fontWeight:600,marginBottom:14}}>Stock en Clientes</h3>
          {stockData.length===0?<div style={{textAlign:"center",padding:20,color:"#94A3B8"}}>Sin datos de stock</div>:
          <Tbl headers={["Cliente","Stock"]} rows={stockData.map(s=>[<b>{s.client}</b>,<span style={{fontWeight:700,color:s.qty===0?"#DC2626":s.qty<=2?"#D97706":"#059669"}}>{s.qty}</span>])}/>}
          <div style={{marginTop:14}}>
            <div style={{fontSize:12,fontWeight:600,color:"#334155",marginBottom:6}}>Clientes que NO tienen este producto:</div>
            <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
              {clients.filter(c=>!stock.some(s=>s.productId===sel&&s.clientId===c.id&&s.qty>0)).map(c=><span key={c.id} style={{padding:"3px 10px",background:"#FEF3C7",borderRadius:6,fontSize:11.5,color:"#92400E"}}>{c.name}</span>)}
            </div>
          </div></Card>
      </div>
    </div>}
  </div>;
}

// ============================================================
// ORDERS (OCR)
// ============================================================
function OrderHistory({orders,setOrders,clients,products,brands,db,notify,fmt}){
  const [exp,setExp]=useState(null);const [filtCl,setFiltCl]=useState("");const [editing,setEditing]=useState(null);
  const [filtFrom,setFiltFrom]=useState("");const [filtTo,setFiltTo]=useState("");const [filtBrand,setFiltBrand]=useState("");
  const [quickYear,setQuickYear]=useState("");const [quickMonth,setQuickMonth]=useState("");

  // When year/month change, update the date filters automatically
  useEffect(()=>{
    if(!quickYear){setFiltFrom("");setFiltTo("");return;}
    if(quickMonth){
      const lastDay=new Date(+quickYear,+quickMonth,0).getDate();
      setFiltFrom(`${quickYear}-${quickMonth}-01`);
      setFiltTo(`${quickYear}-${quickMonth}-${String(lastDay).padStart(2,"0")}`);
    } else {
      setFiltFrom(`${quickYear}-01-01`);
      setFiltTo(`${quickYear}-12-31`);
    }
  },[quickYear,quickMonth]);

  const years=[...new Set(orders.map(o=>o.date?.substring(0,4)).filter(Boolean))].sort().reverse();
  const monthList=[{v:"",l:"Todo el año"},{v:"01",l:"Ene"},{v:"02",l:"Feb"},{v:"03",l:"Mar"},{v:"04",l:"Abr"},{v:"05",l:"May"},{v:"06",l:"Jun"},{v:"07",l:"Jul"},{v:"08",l:"Ago"},{v:"09",l:"Sep"},{v:"10",l:"Oct"},{v:"11",l:"Nov"},{v:"12",l:"Dic"}];

  const fo=orders.filter(o=>{
    if(filtCl&&o.clientId!==filtCl)return false;
    if(filtFrom&&o.date<filtFrom)return false;
    if(filtTo&&o.date>filtTo)return false;
    if(filtBrand){const has=(o.items||[]).some(i=>{const p=products.find(x=>x.id===i.productId);return p?.brandId===filtBrand;});if(!has)return false;}
    return true;
  });

  const deleteOrder=async(idx)=>{
    const o=fo[idx];if(!window.confirm("Eliminar este pedido?"))return;
    try{if(o.id){await SB.del("order_items",`order_id=eq.${o.id}`);await SB.del("orders",`id=eq.${o.id}`);}}catch(e){notify("Error eliminando pedido","error");return;}
    setOrders(prev=>prev.filter(x=>x!==o));setExp(null);notify("Pedido eliminado");
  };

  const saveEdit=async(idx)=>{
    const o=fo[idx];const ed=editing;if(!ed)return;
    const updated={...o,date:ed.date||o.date,paymentCondition:ed.cond||o.paymentCondition,
      items:(o.items||[]).map((item,j)=>({...item,qty:ed.qtys?.[j]??item.qty,unitPrice:ed.prices?.[j]??item.unitPrice}))};
    try{if(o.id){
      await fetch(`${SB.url}/rest/v1/orders?id=eq.${o.id}`,{method:"PATCH",headers:SB.headers(),body:JSON.stringify({date:updated.date,payment_condition:updated.paymentCondition})});
      for(let j=0;j<(updated.items||[]).length;j++){const it=updated.items[j];const orig=o.items[j];
        if(it.qty!==orig.qty||it.unitPrice!==orig.unitPrice){
          await fetch(`${SB.url}/rest/v1/order_items?order_id=eq.${o.id}&product_id=eq.${it.productId}`,{method:"PATCH",headers:SB.headers(),body:JSON.stringify({quantity:it.qty,unit_price:it.unitPrice})});}}
    }}catch(e){notify("Error guardando cambios","error");return;}
    setOrders(prev=>prev.map(x=>x===o?updated:x));setEditing(null);notify("Pedido actualizado");
  };

  const fis={padding:"6px 10px",borderRadius:6,border:"1px solid #E2E8F0",fontSize:12,outline:"none"};
  return <Card><div style={{marginBottom:14}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,flexWrap:"wrap",marginBottom:10}}>
      <h3 style={{fontSize:14,fontWeight:600,color:"#334155"}}>Historial ({fo.length} de {orders.length})</h3>
      {(filtCl||filtFrom||filtTo||filtBrand||quickYear)&&<button onClick={()=>{setFiltCl("");setFiltFrom("");setFiltTo("");setFiltBrand("");setQuickYear("");setQuickMonth("");}} style={{padding:"5px 12px",fontSize:11,border:"1px solid #DC2626",borderRadius:6,background:"white",color:"#DC2626",cursor:"pointer",fontWeight:600}}>Limpiar filtros</button>}
    </div>
    <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
      <SearchSelect value={filtCl} onChange={v=>setFiltCl(v)} placeholder="Cliente..." style={{minWidth:200}}
        options={[{value:"",label:"Todos los clientes"},...clients.map(c=>({value:c.id,label:c.name}))]}/>
      <SearchSelect value={filtBrand} onChange={v=>setFiltBrand(v)} placeholder="Marca..." style={{minWidth:160}}
        options={[{value:"",label:"Todas las marcas"},...brands.map(b=>({value:b.id,label:b.name}))]}/>
      <select value={quickYear} onChange={e=>setQuickYear(e.target.value)} style={{...fis,fontWeight:600}}>
        <option value="">Todo el tiempo</option>
        {years.map(y=><option key={y} value={y}>{y}</option>)}
      </select>
      {quickYear&&<select value={quickMonth} onChange={e=>setQuickMonth(e.target.value)} style={{...fis,fontWeight:600}}>
        {monthList.map(m=><option key={m.v} value={m.v}>{m.l}</option>)}
      </select>}
    </div></div>
    <div style={{maxHeight:500,overflow:"auto"}}>{fo.map((o,idx)=>{
      const cl=clients.find(x=>x.id===o.clientId);const t=(o.items||[]).reduce((s,i)=>s+i.qty*i.unitPrice,0);const isExp=exp===idx;const isEd=editing&&exp===idx;
      return <div key={idx} style={{borderBottom:"1px solid #F1F5F9"}}>
        <div onClick={()=>{setExp(isExp?null:idx);setEditing(null);}} style={{display:"grid",gridTemplateColumns:"100px 1fr 120px 120px 140px",padding:"10px 12px",cursor:"pointer",alignItems:"center",background:isExp?"#F8FAFC":"white"}}>
          <span style={{fontSize:13,color:"#64748B"}}>{o.date}</span>
          <span style={{fontSize:13,fontWeight:600}}>{cl?.name||"--"}</span>
          <span style={{fontSize:12,color:"#64748B"}}>{(o.items||[]).length} prod ({(o.items||[]).reduce((s,i)=>s+i.qty,0)} uds)</span>
          <span style={{fontSize:13,fontWeight:600,color:"#059669"}}>{fmt(t)}</span>
          <span style={{fontSize:12}}><Badge>{o.paymentCondition}</Badge></span>
        </div>
        {isExp&&<div style={{padding:"8px 12px 14px 24px",background:"#F8FAFC"}}>
          {isEd&&<div style={{display:"flex",gap:10,marginBottom:10,alignItems:"center"}}>
            <label style={{fontSize:12,color:"#64748B"}}>Fecha:</label>
            <input type="date" value={editing.date||o.date} onChange={e=>setEditing({...editing,date:e.target.value})} style={{padding:"4px 8px",borderRadius:6,border:"1px solid #E2E8F0",fontSize:12}}/>
            <label style={{fontSize:12,color:"#64748B"}}>Condicion:</label>
            <input value={editing.cond||o.paymentCondition||""} onChange={e=>setEditing({...editing,cond:e.target.value})} style={{padding:"4px 8px",borderRadius:6,border:"1px solid #E2E8F0",fontSize:12,width:180}}/>
          </div>}
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:12.5}}>
            <thead><tr><th style={{textAlign:"left",padding:"4px 8px",color:"#64748B",fontSize:11}}>SKU</th><th style={{textAlign:"left",padding:"4px 8px",color:"#64748B",fontSize:11}}>Producto</th><th style={{textAlign:"left",padding:"4px 8px",color:"#64748B",fontSize:11}}>Marca</th><th style={{textAlign:"center",padding:"4px 8px",color:"#64748B",fontSize:11}}>Cant</th><th style={{textAlign:"right",padding:"4px 8px",color:"#64748B",fontSize:11}}>Precio</th><th style={{textAlign:"right",padding:"4px 8px",color:"#64748B",fontSize:11}}>Subtotal</th></tr></thead>
            <tbody>{(o.items||[]).map((item,j)=>{const p=products.find(x=>x.id===item.productId);const b=p?brands.find(x=>x.id===p.brandId):null;
              const q=isEd?(editing.qtys?.[j]??item.qty):item.qty;const pr=isEd?(editing.prices?.[j]??item.unitPrice):item.unitPrice;
              return <tr key={j} style={{borderTop:"1px solid #E2E8F0"}}>
                <td style={{padding:"6px 8px",fontFamily:"monospace",color:"#D97706",fontSize:11.5}}>{p?.sku||"?"}</td>
                <td style={{padding:"6px 8px",fontWeight:500}}>{p?.name||"?"}</td>
                <td style={{padding:"6px 8px"}}><Badge>{b?.name||"?"}</Badge></td>
                <td style={{padding:"6px 8px",textAlign:"center"}}>{isEd?<input type="number" value={q} onChange={e=>{const qs={...(editing.qtys||{})};qs[j]=parseInt(e.target.value)||0;setEditing({...editing,qtys:qs});}} style={{width:50,padding:"2px 4px",borderRadius:4,border:"1px solid #E2E8F0",textAlign:"center",fontSize:12}}/>:<span style={{fontWeight:600}}>{q}</span>}</td>
                <td style={{padding:"6px 8px",textAlign:"right"}}>{isEd?<input type="number" value={pr} onChange={e=>{const ps={...(editing.prices||{})};ps[j]=parseFloat(e.target.value)||0;setEditing({...editing,prices:ps});}} style={{width:90,padding:"2px 4px",borderRadius:4,border:"1px solid #E2E8F0",textAlign:"right",fontSize:12}}/>:fmt(pr)}</td>
                <td style={{padding:"6px 8px",textAlign:"right",fontWeight:600,color:"#059669"}}>{fmt(q*pr)}</td></tr>;})}</tbody>
          </table>
          <div style={{display:"flex",gap:8,marginTop:10}}>
            {!isEd?<>
              <button onClick={()=>setEditing({date:o.date,cond:o.paymentCondition||"",qtys:{},prices:{}})} style={{padding:"5px 14px",fontSize:12,border:"1px solid #2563EB",borderRadius:6,background:"white",color:"#2563EB",cursor:"pointer",fontWeight:600}}>Editar</button>
              <button onClick={()=>deleteOrder(idx)} style={{padding:"5px 14px",fontSize:12,border:"1px solid #DC2626",borderRadius:6,background:"white",color:"#DC2626",cursor:"pointer",fontWeight:600}}>Eliminar</button>
            </>:<>
              <button onClick={()=>saveEdit(idx)} style={{padding:"5px 14px",fontSize:12,border:"none",borderRadius:6,background:"#059669",color:"white",cursor:"pointer",fontWeight:600}}>Guardar</button>
              <button onClick={()=>setEditing(null)} style={{padding:"5px 14px",fontSize:12,border:"1px solid #E2E8F0",borderRadius:6,background:"white",color:"#64748B",cursor:"pointer"}}>Cancelar</button>
            </>}
          </div>
        </div>}
      </div>;})}{fo.length===0&&<div style={{textAlign:"center",padding:30,color:"#94A3B8"}}>{filtCl?"Sin pedidos para este cliente":"Sin pedidos cargados"}</div>}
    </div></Card>;
}

function OrdersPage({orders,setOrders,skuAliases={},setSkuAliases=()=>{},clients,products,setProducts,brands,setBrands,families,setFamilies,db,notify,fmt}) {
  const [drag,setDrag]=useState(false);
  const [loading,setLoading]=useState(false);
  const [preview,setPreview]=useState(null);
  const [fixes,setFixes]=useState({});
  const [selClient,setSelClient]=useState(()=>{try{return localStorage.getItem("last_client")||"";}catch(e){return "";}});
  const [selCondicion,setSelCondicion]=useState("");
  const [obs,setObs]=useState("");
  const [newClientMode,setNewClientMode]=useState(false);
  const [newClient,setNewClient]=useState({name:"",zone:"",channel:"",contact:"",phone:""});

  // Persistir cliente seleccionado
  useEffect(()=>{
    if(selClient){try{localStorage.setItem("last_client",selClient);}catch(e){}}
  },[selClient]);

  const prodList=products.slice(0,150).map(p=>{const b=brands.find(x=>x.id===p.brandId);return`[${p.sku||"?"}] ${p.name} (${b?.name||"?"})`;}).join("; ");

  const handleFile=async(file)=>{
    setLoading(true);setFixes({});setSelCondicion("");setObs("");setNewClientMode(false);
    try{
      const b64=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result.split(",")[1]);r.onerror=()=>rej();r.readAsDataURL(file);});
      const mt=file.type||"image/jpeg";const isImg=mt.startsWith("image/");
      const block=isImg?{type:"image",source:{type:"base64",media_type:mt,data:b64}}:{type:"document",source:{type:"base64",media_type:"application/pdf",data:b64}};
      const resp=await fetch("/api/claude",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({model:"claude-sonnet-4-20250514",max_tokens:8000,messages:[{role:"user",content:[block,
          {type:"text",text:`Analiza esta nota de pedido, proforma o cotizacion de electrodomesticos argentinos.

PRODUCTOS EN MI BASE: ${prodList}

JSON estricto (sin markdown, sin backticks):
{"cliente":"nombre","fecha":"YYYY-MM-DD","condicion_pago":"condicion exacta","empresa":"empresa emisora","items":[{"codigo":"SKU","producto":"descripcion","cantidad":0,"precio_unitario":0}]}

PRECIO: Siempre COSTO SIN IVA o PRECIO NETO (el mas bajo). NUNCA PVP. "$113.635,85"=113636.
FECHA: Formato argentino DD/MM/AAAA. "9/3/2026"=2026-03-09 (dia 9, mes 3). "10/3/2026"=2026-03-10. NUNCA confundir dia con mes.
CONDICION: "60/90"="60/90 dias", "CH/DIFERIDO 30 DIAS"="Cheque diferido 30 dias".
Matchea productos por codigo/SKU.`}]}]})});
      if(!resp.ok){const errData=await resp.json().catch(()=>({}));throw new Error(errData?.error?.message||errData?.error||`Error HTTP ${resp.status}`);}
      const data=await resp.json();
      const txt=data.content?.map(i=>i.text||"").join("")||"";
      if(!txt||txt.length<10)throw new Error("Respuesta vacia - intentá de nuevo");
      const parsed=repairJSON(txt);
      const matchedItems=(parsed.items||[]).map(item=>{
        // Check aliases first
        const codKey=(item.codigo||"").toLowerCase().trim();
        const descKey=(item.producto||"").toLowerCase().trim().substring(0,60);
        const aliasId=(skuAliases||{})[codKey]||(skuAliases||{})[descKey];
        const aliasMatch=aliasId?products.find(p=>p.id===aliasId):null;
        const match=aliasMatch||products.find(p=>(item.codigo&&p.sku&&(p.sku===item.codigo||p.sku.includes(item.codigo)||item.codigo.includes(p.sku)))||(item.producto&&p.name&&p.name.toLowerCase().substring(0,15)===item.producto.toLowerCase().substring(0,15)));
        const brand=match?brands.find(b=>b.id===match.brandId):null;
        return{...item,matchedId:match?.id||null,matchedSku:match?.sku||null,matchedBrand:brand?.name||null};
      });
      setPreview({...parsed,items:matchedItems});
      if(parsed.condicion_pago)setSelCondicion(parsed.condicion_pago);
      const autoClient=clients.find(c=>c.name.toLowerCase().includes((parsed.cliente||"").toLowerCase().substring(0,8)));
      if(autoClient)setSelClient(autoClient.id);
      notify("Pedido detectado - Verifica cliente y condicion");
    }catch(e){console.error(e);notify("Error: "+(typeof e==="string"?e:e?.message||"Error desconocido").substring(0,80),"error");}
    setLoading(false);
  };

  const getResolvedId=(item,idx)=>{
    if(item.matchedId)return item.matchedId;
    const fix=fixes[idx];
    if(fix?.mode==="select"&&fix.productId)return fix.productId;
    if(fix?.mode==="new"&&fix._created)return fix._created;
    return null;
  };

  const confirm=async()=>{
    if(!preview)return;
    if(!selClient&&!newClientMode){notify("Selecciona un cliente","error");return;}
    let clientId=selClient;
    if(newClientMode&&newClient.name){
      try{const r=await db.addClient(newClient);if(r){clientId=r.id;notify("Cliente creado");}}catch(e){notify("Error creando cliente","error");return;}
    }
    if(!clientId){notify("Selecciona o crea un cliente","error");return;}
    for(const[idx,fix] of Object.entries(fixes)){
      if(fix.mode==="new"&&fix.name&&fix.brandId&&!fix._created){
        try{const r=await db.addProduct({name:fix.name,sku:fix.sku||"",brandId:fix.brandId,precioLista:fix.cost||0,status:"Disponible"});
          if(r){fix._created=r.id;setProducts(prev=>[...prev,{id:r.id,name:fix.name,sku:fix.sku,brandId:fix.brandId,price:fix.cost||0,status:"Disponible"}]);}}
        catch(e){notify("Error creando producto","error");}
      }
    }
    const items=(preview.items||[]).map((item,i)=>{const pid=getResolvedId(item,i);return pid?{productId:pid,qty:item.cantidad||1,unitPrice:item.precio_unitario||0}:null;}).filter(Boolean);
    if(!items.length){notify("No hay productos resueltos","error");return;}
    const order={clientId,date:preview.fecha||new Date().toISOString().split("T")[0],paymentCondition:selCondicion||"Contado",source:"ocr",items};
    try{const r=await db.addOrder(order);if(r)order.id=r.id;}catch(e){notify("Error guardando pedido","error");return;}
    // Save aliases from matched items
    const na={...skuAliases};
    (preview.items||[]).forEach(item=>{if(item.matchedId&&item.codigo){na[item.codigo.toLowerCase().trim()]=item.matchedId;db.saveAlias(item.codigo,item.matchedId);}});
    setSkuAliases(na);
    setOrders(prev=>[order,...prev]);setPreview(null);setFixes({});notify("Pedido cargado");
  };

  const iss={padding:"6px 10px",borderRadius:6,border:"1px solid #E2E8F0",fontSize:12,outline:"none",width:"100%"};

  return <div>
    <PageTitle sub="Carga pedidos escaneando notas">Pedidos</PageTitle>
    <Card style={{marginBottom:16,border:drag?"2px dashed #D97706":"2px dashed #E2E8F0",background:drag?"#FFFBEB":"white",cursor:"pointer"}}
      onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)}
      onDrop={e=>{e.preventDefault();setDrag(false);e.dataTransfer.files[0]&&handleFile(e.dataTransfer.files[0]);}}
      onClick={()=>{if(!loading){const i=document.createElement("input");i.type="file";i.accept="image/*,.pdf";i.onchange=e=>e.target.files[0]&&handleFile(e.target.files[0]);i.click();}}}>
      <div style={{textAlign:"center",padding:"28px 20px"}}>
        {loading?<div style={{fontSize:14,fontWeight:600,color:"#D97706"}}>Procesando con IA...</div>
        :<div><div style={{fontSize:14,fontWeight:600,color:"#334155"}}>Arrastra una foto/PDF de nota de pedido</div>
          <div style={{fontSize:12,color:"#94A3B8",marginTop:4}}>O hace click para seleccionar</div></div>}
      </div>
    </Card>
    {preview&&<Card style={{marginBottom:16,borderLeft:"4px solid #D97706"}}>
      <h3 style={{fontSize:15,fontWeight:700,marginBottom:14,color:"#D97706"}}>Datos detectados</h3>

      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12,marginBottom:16,padding:"16px",background:"#F8FAFC",borderRadius:10}}>
        <div>
          <label style={{fontSize:11.5,fontWeight:600,color:"#64748B",display:"block",marginBottom:4}}>Cliente *</label>
          {!newClientMode?<div style={{display:"flex",gap:6}}>
            <SearchSelect value={selClient} onChange={v=>setSelClient(v)} placeholder="Buscar cliente..." style={{flex:1}}
              options={clients.map(c=>({value:c.id,label:c.name}))}/>
            <button onClick={()=>setNewClientMode(true)} style={{padding:"6px 12px",fontSize:11,border:"1px solid #D97706",borderRadius:6,background:"white",color:"#D97706",cursor:"pointer",whiteSpace:"nowrap"}}>+ Nuevo</button>
          </div>
          :<div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:4}}>
            <input placeholder="Nombre *" value={newClient.name} onChange={e=>setNewClient({...newClient,name:e.target.value})} style={{...iss,fontWeight:600}}/>
            <input placeholder="Zona" value={newClient.zone} onChange={e=>setNewClient({...newClient,zone:e.target.value})} style={iss}/>
            <input placeholder="Contacto" value={newClient.contact} onChange={e=>setNewClient({...newClient,contact:e.target.value})} style={iss}/>
            <input placeholder="Telefono" value={newClient.phone} onChange={e=>setNewClient({...newClient,phone:e.target.value})} style={iss}/>
            <button onClick={()=>setNewClientMode(false)} style={{padding:"4px 10px",fontSize:11,border:"1px solid #E2E8F0",borderRadius:4,background:"white",color:"#64748B",cursor:"pointer"}}>Cancelar</button>
          </div>}
          {preview.cliente&&<div style={{fontSize:11,color:"#94A3B8",marginTop:4}}>Detectado: {preview.cliente}</div>}
        </div>
        <div>
          <label style={{fontSize:11.5,fontWeight:600,color:"#64748B",display:"block",marginBottom:4}}>Condicion de Pago</label>
          <input value={selCondicion} onChange={e=>setSelCondicion(e.target.value)} placeholder="Ej: 60/90 dias, Contado" style={{...iss,fontWeight:600}}/>
        </div>
        <div>
          <label style={{fontSize:11.5,fontWeight:600,color:"#64748B",display:"block",marginBottom:4}}>Fecha</label>
          <input type="date" value={preview.fecha||""} onChange={e=>setPreview({...preview,fecha:e.target.value})} style={{...iss,fontWeight:600}}/>
        </div>
        <div>
          <label style={{fontSize:11.5,fontWeight:600,color:"#64748B",display:"block",marginBottom:4}}>Empresa</label>
          <div style={{fontSize:14,fontWeight:600,padding:"6px 0"}}>{preview.empresa||"--"}</div>
        </div>
        <div style={{gridColumn:"1/-1"}}>
          <label style={{fontSize:11.5,fontWeight:600,color:"#64748B",display:"block",marginBottom:4}}>Observaciones</label>
          <input value={obs} onChange={e=>setObs(e.target.value)} placeholder="Notas adicionales sobre este pedido..." style={iss}/>
        </div>
      </div>

      {preview.items?.length>0&&<div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:13}}>
        <thead><tr>
          <th style={{textAlign:"left",padding:"8px 10px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11.5}}>SKU</th>
          <th style={{textAlign:"left",padding:"8px 10px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11.5}}>Producto</th>
          <th style={{textAlign:"center",padding:"8px 10px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11.5,width:60}}>Cant</th>
          <th style={{textAlign:"right",padding:"8px 10px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11.5}}>Costo s/IVA</th>
          <th style={{textAlign:"left",padding:"8px 10px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11.5,minWidth:250}}>Match</th>
        </tr></thead>
        <tbody>{(preview.items||[]).map((item,i)=>{
          const resolved=getResolvedId(item,i);const fix=fixes[i];
          return <tr key={i} style={{borderBottom:"1px solid #F1F5F9",background:resolved?"white":"#FEF2F2",verticalAlign:"top"}}>
            <td style={{padding:"7px 10px",fontFamily:"monospace",fontSize:12,color:"#D97706",fontWeight:600}}>{item.codigo||"--"}</td>
            <td style={{padding:"7px 10px",fontWeight:500}}>{item.producto}</td>
            <td style={{padding:"7px 10px",textAlign:"center",fontWeight:600}}>{item.cantidad}</td>
            <td style={{padding:"7px 10px",textAlign:"right",fontWeight:600,color:"#059669"}}>{fmt(item.precio_unitario||0)}</td>
            <td style={{padding:"7px 10px"}}>{item.matchedId
              ?<span style={{fontSize:12,color:"#059669",fontWeight:600}}>{String.fromCharCode(10003)} {item.matchedSku} <Badge>{item.matchedBrand}</Badge></span>
              :<div style={{display:"flex",flexDirection:"column",gap:6}}>
                <div style={{display:"flex",gap:4}}>
                  <button onClick={()=>setFixes({...fixes,[i]:{mode:"select"}})} style={{padding:"3px 8px",fontSize:11,border:"1px solid #E2E8F0",borderRadius:4,cursor:"pointer",background:fix?.mode==="select"?"#2563EB":"white",color:fix?.mode==="select"?"white":"#64748B"}}>Seleccionar</button>
                  <button onClick={()=>setFixes({...fixes,[i]:{mode:"new",sku:item.codigo||"",name:item.producto||""}})} style={{padding:"3px 8px",fontSize:11,border:"1px solid #E2E8F0",borderRadius:4,cursor:"pointer",background:fix?.mode==="new"?"#D97706":"white",color:fix?.mode==="new"?"white":"#64748B"}}>Crear nuevo</button>
                </div>
                {fix?.mode==="select"&&<SearchSelect value={fix.productId||""} onChange={v=>setFixes({...fixes,[i]:{...fix,productId:v}})} placeholder="Buscar producto..." style={{maxWidth:260}}
                  options={products.map(p=>{const b=brands.find(x=>x.id===p.brandId);return{value:p.id,label:`[${b?.name}] ${p.name} (${p.sku||"?"})`};})}/>}
                {fix?.mode==="new"&&<div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:4}}>
                  <input placeholder="SKU" value={fix.sku||""} onChange={e=>setFixes({...fixes,[i]:{...fix,sku:e.target.value}})} style={iss}/>
                  <select value={fix.brandId||""} onChange={e=>setFixes({...fixes,[i]:{...fix,brandId:e.target.value}})} style={iss}>
                    <option value="">Marca...</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>
                  <input placeholder="Nombre" value={fix.name||""} onChange={e=>setFixes({...fixes,[i]:{...fix,name:e.target.value}})} style={{...iss,gridColumn:"1/-1"}}/>
                  <input placeholder="Costo" type="number" value={fix.cost||""} onChange={e=>setFixes({...fixes,[i]:{...fix,cost:+e.target.value}})} style={iss}/>
                </div>}
              </div>}</td>
          </tr>;})}</tbody></table></div>}

      <div style={{display:"flex",gap:10,marginTop:14,alignItems:"center"}}>
        <button onClick={confirm} disabled={!selClient&&!newClientMode} style={{padding:"10px 24px",background:selClient||newClientMode?"#059669":"#CBD5E1",color:"white",border:"none",borderRadius:8,fontWeight:600,fontSize:14,cursor:selClient||newClientMode?"pointer":"default"}}>Confirmar Pedido</button>
        <button onClick={()=>{setPreview(null);setFixes({});}} style={{padding:"10px 24px",background:"#F1F5F9",color:"#64748B",border:"none",borderRadius:8,fontWeight:600,fontSize:13,cursor:"pointer"}}>Descartar</button>
        {!selClient&&!newClientMode&&<span style={{fontSize:12,color:"#DC2626"}}>* Selecciona un cliente para confirmar</span>}
      </div>
    </Card>}
    <OrderHistory orders={orders} setOrders={setOrders} clients={clients} products={products} brands={brands} db={db} notify={notify} fmt={fmt}/>
  </div>;
}

// STOCK & VENTAS
// ============================================================
function StockSalesPage({stock,setStock,counterSales,setCounterSales,clients,products,setProducts,brands,families,orders,db,notify,fmt,skuAliases={},setSkuAliases=()=>{}}) {
  const [tab,setTab]=useState("stock");
  const [sel,setSel]=useState("");
  const [vals,setVals]=useState({});
  const [ocrLoading,setOcrLoading]=useState(false);
  const [ocrDrag,setOcrDrag]=useState(false);
  const [ocrPreview,setOcrPreview]=useState(null);
  const [selBrand,setSelBrand]=useState("");

  const handleOcrStock=async(file)=>{
    if(!sel){notify("Selecciona un cliente","error");return;}
    if(!selBrand){notify("Selecciona una marca","error");return;}
    setOcrLoading(true);setOcrPreview(null);
    try{
      const b64=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result.split(",")[1]);r.onerror=()=>rej();r.readAsDataURL(file);});
      const mt=file.type||"image/jpeg";const isImg=mt.startsWith("image/");
      const block=isImg?{type:"image",source:{type:"base64",media_type:mt,data:b64}}:{type:"document",source:{type:"base64",media_type:"application/pdf",data:b64}};
      const bp=products.filter(p=>p.brandId===selBrand);
      const bn=brands.find(b=>b.id===selBrand)?.name||"";
      // Send numbered list instead of UUIDs
      const catList=bp.map((p,i)=>`#${i+1} SKU:${p.sku||"?"} = ${p.name}`).join("\n");
      const resp=await fetch("/api/claude",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({model:"claude-sonnet-4-20250514",max_tokens:8000,messages:[{role:"user",content:[block,
          {type:"text",text:`Analiza esta captura de Excel con stock y/o ventas.
TODOS son productos ${bn}. Matchea cada uno con mi catalogo.

CATALOGO ${bn} (numerado):
${catList}

INSTRUCCIONES:
- Para cada producto de la imagen, busca el MODELO (ej: 43S5K, L55C655, 50P755).
- Los codigos de 5 digitos (45066, 41901) son codigos INTERNOS, no son SKU. IGNORALOS.
- Devuelve el NUMERO (#1, #2, etc) del producto de mi catalogo que matchea.
- Si no hay match, pon match_num como 0.

JSON estricto (sin markdown, sin backticks):
{"date_from":"YYYY-MM-DD o null","date_to":"YYYY-MM-DD o null","items":[{"codigo":"modelo","producto":"descripcion","stock":0,"ventas":0,"match_num":0}]}

date_from y date_to: si el encabezado dice "VENTAS 01-02-26 al 09-03-26", entonces date_from="2026-02-01" date_to="2026-03-09". Si no hay fechas, pon null.
match_num = numero del catalogo (1,2,3...) o 0 si no matchea. Enteros sin separadores.`}]}]})});
      if(!resp.ok){const ed=await resp.json().catch(()=>({}));throw new Error(ed?.error?.message||ed?.error||"Error "+resp.status);}
      const data=await resp.json();
      const txt=data.content?.map(i=>i.text||"").join("")||"";
      if(!txt||txt.length<10)throw new Error("Respuesta vacia");
      const parsed=repairJSON(txt);
      const items=(parsed.items||[]).map(item=>{
        // Check aliases first (learned from previous manual selections)
        const codKey=(item.codigo||"").toLowerCase().trim();
        const descKey=(item.producto||"").toLowerCase().trim().substring(0,60);
        const aliasId=(skuAliases||{})[codKey]||(skuAliases||{})[descKey];
        if(aliasId){const ap=bp.find(p=>p.id===aliasId);if(ap)return{...item,matchedId:ap.id,matchedSku:ap.sku,matchedName:ap.name,matchedBrand:bn,_fromAlias:true};}
        // Fall back to AI matching
        const num=parseInt(item.match_num)||0;
        const match=(num>0&&num<=bp.length)?bp[num-1]:null;
        return{...item,matchedId:match?.id||null,matchedSku:match?.sku||null,matchedName:match?.name||null,matchedBrand:match?bn:null};
      });
      setOcrPreview(items);
      if(parsed.date_from)setSalesFrom(parsed.date_from);
      if(parsed.date_to)setSalesTo(parsed.date_to);
      notify(`${items.length} productos, ${items.filter(i=>i.matchedId).length} matcheados con ${bn}`);
    }catch(e){console.error(e);notify("Error: "+(e?.message||"").substring(0,100),"error");}
    setOcrLoading(false);
  };

  const applyOcrPreview=async()=>{
    if(!ocrPreview)return;
    // Save aliases for manually matched items
    const newAliases={...skuAliases};
    for(const item of ocrPreview){
      if(item._discarded)continue;
      if(item.matchedId&&item.codigo){
        const key=item.codigo.toLowerCase().trim();
        if(!newAliases[key]||newAliases[key]!==item.matchedId){
          newAliases[key]=item.matchedId;
          await db.saveAlias(item.codigo,item.matchedId);
        }
        // Also save product description as alias
        if(item.producto){
          const descKey=item.producto.toLowerCase().trim().substring(0,60);
          if(!newAliases[descKey]){newAliases[descKey]=item.matchedId;await db.saveAlias(descKey,item.matchedId);}
        }
      }
    }
    setSkuAliases(newAliases);
    // First create new products
    const updatedPreview=[...ocrPreview];
    for(let i=0;i<updatedPreview.length;i++){
      const item=updatedPreview[i];
      if(item._discarded||item.matchedId)continue;
      if(item._mode==="new"&&item._newName){
        try{
          const brandId=selBrand||brands[0]?.id;
          const r=await db.addProduct({name:item._newName,sku:item._newSku||"",brandId,precioLista:0,status:"Disponible"});
          if(r){updatedPreview[i]={...item,matchedId:r.id,matchedSku:item._newSku,matchedName:item._newName,matchedBrand:brands.find(b=>b.id===brandId)?.name};
            setProducts(prev=>[...prev,{id:r.id,name:item._newName,sku:item._newSku,brandId,status:"Disponible"}]);}
        }catch(e){console.error(e);}
      }
    }
    // Apply values AND save to DB directly
    const newVals={};const stockSync=[];const salesItems=[];
    const today=new Date().toISOString().split("T")[0];
    updatedPreview.forEach(item=>{
      if(item._discarded||!item.matchedId)return;
      // Always collect stock if present
      if(item.stock>0) stockSync.push({clientId:sel,productId:item.matchedId,qty:item.stock,lastUpdated:today});
      // Always collect ventas if present
      if(item.ventas>0) salesItems.push({productId:item.matchedId,qty:item.ventas});
      // Fill form based on current tab
      if(tab==="stock") newVals[item.matchedId]=String(item.stock||0);
      else if(tab==="ventas") newVals[item.matchedId]=String(item.ventas||0);
    });
    // Save stock to DB
    if(stockSync.length>0){
      const ns=[...stock];
      stockSync.forEach(rec=>{const idx=ns.findIndex(s=>s.clientId===rec.clientId&&s.productId===rec.productId);
        if(idx>=0)ns[idx]=rec;else ns.push(rec);});
      setStock(ns);
      try{await db.upsertStock(stockSync);}catch(e){notify("Error guardando stock","error");}
    }
    // Save ventas to DB
    if(salesItems.length>0){
      const from=salesFrom||today;const to=salesTo||today;
      const sale={id:`cs${Date.now()}`,clientId:sel,date:to,dateFrom:from,dateTo:to,items:salesItems};
      setCounterSales(prev=>[sale,...prev]);
      try{await db.addCounterSale(sale);}catch(e){console.error("VENTAS SAVE ERROR:",e);notify("Error guardando ventas: "+(e.message||"").substring(0,60),"error");}
    }
    const savedParts=[];if(stockSync.length)savedParts.push(`${stockSync.length} stock`);if(salesItems.length)savedParts.push(`${salesItems.length} ventas`);
    notify(`Guardado: ${savedParts.join(" + ")}`);
    setVals(prev=>({...prev,...newVals}));
    setOcrPreview(null);
  };

  const cProds=useMemo(()=>{if(!sel)return[];const co=orders.filter(o=>o.clientId===sel);const ids=new Set();
    co.forEach(o=>(o.items||[]).forEach(i=>ids.add(i.productId)));stock.filter(s=>s.clientId===sel).forEach(s=>ids.add(s.productId));
    return products.filter(p=>!selBrand||p.brandId===selBrand).map(p=>{const b=brands.find(x=>x.id===p.brandId);const f=families.find(x=>x.id===p.familyId);const cs=stock.find(s=>s.clientId===sel&&s.productId===p.id);
      return{...p,brandName:b?.name,familyName:f?.name,curStock:cs?.qty??null,rel:ids.has(p.id)?1:0};}).sort((a,b)=>b.rel-a.rel);
  },[sel,selBrand,orders,stock,products,brands,families]);

  const saveStock=async()=>{const today=new Date().toISOString().split("T")[0];const ns=[...stock];const sync=[];
    Object.entries(vals).forEach(([pid,q])=>{if(q===""||q===undefined)return;const n=parseInt(q)||0;
      const idx=ns.findIndex(s=>s.clientId===sel&&s.productId===pid);const rec={clientId:sel,productId:pid,qty:n,lastUpdated:today};
      if(idx>=0)ns[idx]=rec;else ns.push(rec);sync.push(rec);});
    setStock(ns);setVals({});try{await db.upsertStock(sync);notify("Stock actualizado");}catch(e){notify("Error guardando stock","error");}};

  const [salesFrom,setSalesFrom]=useState("");const [salesTo,setSalesTo]=useState("");
  const saveSales=async()=>{
    const items=Object.entries(vals).filter(([_,q])=>q&&parseInt(q)>0).map(([pid,q])=>({productId:pid,qty:parseInt(q)||0}));
    if(!items.length){notify("Sin cantidades","error");return;}
    if(!salesFrom||!salesTo){notify("Indica el periodo de ventas (desde/hasta)","error");return;}
    const sale={id:`cs${Date.now()}`,clientId:sel,date:salesTo,dateFrom:salesFrom,dateTo:salesTo,items};
    setCounterSales(prev=>[sale,...prev]);setVals({});try{await db.addCounterSale(sale);notify("Ventas cargadas");}catch(e){notify("Error guardando ventas","error");}};

  const rotation=useMemo(()=>{if(!sel)return[];return products.filter(p=>!selBrand||p.brandId===selBrand).map(p=>{let bought=0,sold=0;
    orders.filter(o=>o.clientId===sel).forEach(o=>(o.items||[]).forEach(i=>{if(i.productId===p.id)bought+=i.qty;}));
    counterSales.filter(cs=>cs.clientId===sel).forEach(cs=>(cs.items||[]).forEach(i=>{if(i.productId===p.id)sold+=i.qty;}));
    const cs=stock.find(s=>s.clientId===sel&&s.productId===p.id)?.qty??null;
    if(!bought&&!sold&&cs===null)return null;const b=brands.find(x=>x.id===p.brandId);
    return{...p,brandName:b?.name,bought,sold,curStock:cs};}).filter(Boolean);
  },[sel,selBrand,orders,counterSales,stock,products,brands]);

  const tabs=[{id:"stock",l:"Stock"},{id:"ventas",l:"Ventas"},{id:"rotacion",l:"Rotacion"}];
  const inputS={width:65,padding:"5px 6px",borderRadius:6,border:"1.5px solid #E2E8F0",fontSize:13,textAlign:"center",outline:"none",fontWeight:600};

  const ocrDropZone=<div onDragOver={e=>{e.preventDefault();setOcrDrag(true);}} onDragLeave={()=>setOcrDrag(false)}
    onDrop={e=>{e.preventDefault();setOcrDrag(false);e.dataTransfer.files[0]&&handleOcrStock(e.dataTransfer.files[0]);}}
    onClick={!ocrLoading?()=>{const i=document.createElement("input");i.type="file";i.accept="image/*,.pdf";i.onchange=ev=>ev.target.files[0]&&handleOcrStock(ev.target.files[0]);i.click();}:undefined}
    style={{padding:"14px",marginBottom:14,borderRadius:10,border:ocrDrag?"2px dashed #2563EB":"2px dashed #E2E8F0",background:ocrDrag?"#EFF6FF":"#F8FAFC",cursor:ocrLoading?"wait":"pointer",textAlign:"center"}}>
    {ocrLoading?<span style={{fontSize:13,color:"#2563EB",fontWeight:600}}>Leyendo con IA... puede tardar 15-20 seg</span>
    :<span style={{fontSize:13,color:"#64748B"}}>Arrastra captura de Excel o hace click para seleccionar (JPG, PNG, PDF)</span>}
  </div>;

  // Re-match unmatched items locally
  const rematchPreview=()=>{
    if(!ocrPreview||!selBrand)return;
    const pool=products.filter(p=>p.brandId===selBrand);const bn=brands.find(b=>b.id===selBrand)?.name||"";
    const np=ocrPreview.map(item=>{
      if(item._discarded||item.matchedId)return item;
      const cod=(item.codigo||"").toLowerCase();const desc=(item.producto||"").toLowerCase();
      const m=pool.find(p=>{if(!p.sku)return false;const sk=p.sku.toLowerCase();const main=sk.split("-")[0];
        return sk===cod||main===cod||desc.includes(sk)||desc.includes(main)||(cod.length>=3&&(sk.includes(cod)||cod.includes(main)));});
      if(m)return{...item,matchedId:m.id,matchedSku:m.sku,matchedName:m.name,matchedBrand:bn};
      return item;
    });
    setOcrPreview(np);
    notify("Re-match: "+np.filter(i=>i.matchedId&&!i._discarded).length+" matcheados");
  };

  const ocrPreviewCard=ocrPreview&&<Card style={{marginBottom:14,borderLeft:"4px solid #2563EB"}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
      <div style={{display:"flex",alignItems:"center",gap:10}}>
        <h3 style={{fontSize:14,fontWeight:700,color:"#2563EB"}}>Datos detectados ({ocrPreview.filter(i=>!i._discarded).length} productos){salesFrom&&salesTo?<span style={{fontSize:12,fontWeight:400,color:"#64748B",marginLeft:8}}>Ventas: {salesFrom} al {salesTo}</span>:""}</h3>
        <button onClick={rematchPreview} style={{padding:"4px 12px",fontSize:11,border:"1px solid #2563EB",borderRadius:6,background:"white",color:"#2563EB",cursor:"pointer",fontWeight:600}}>Re-matchear</button>
      </div>
      <div style={{display:"flex",gap:8}}>
        <button onClick={applyOcrPreview} style={{padding:"8px 18px",background:"#059669",color:"white",border:"none",borderRadius:8,fontWeight:600,fontSize:13,cursor:"pointer"}}>Aplicar {ocrPreview.filter(i=>i.matchedId&&!i._discarded).length} matcheados</button>
        <button onClick={()=>setOcrPreview(null)} style={{padding:"8px 18px",background:"#F1F5F9",color:"#64748B",border:"none",borderRadius:8,fontWeight:600,fontSize:13,cursor:"pointer"}}>Descartar todo</button>
      </div></div>
    <table style={{width:"100%",borderCollapse:"collapse",fontSize:12.5}}>
      <thead><tr>
        <th style={{textAlign:"left",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Codigo</th>
        <th style={{textAlign:"left",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Producto detectado</th>
        <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11,width:60}}>Stock</th>
        <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11,width:60}}>Ventas</th>
        <th style={{textAlign:"left",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11,minWidth:220}}>Match</th>
        <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11,width:30}}></th>
      </tr></thead>
      <tbody>{ocrPreview.map((item,i)=>{
        if(item._discarded)return <tr key={i} style={{background:"#F8FAFC",opacity:.4}}><td colSpan={6} style={{padding:"6px 8px",fontSize:12,color:"#94A3B8",textDecoration:"line-through"}}>{item.producto} <button onClick={()=>{const np=[...ocrPreview];np[i]={...item,_discarded:false};setOcrPreview(np);}} style={{fontSize:10,border:"1px solid #E2E8F0",borderRadius:4,background:"white",cursor:"pointer",padding:"2px 6px",marginLeft:8}}>Restaurar</button></td></tr>;
        return <tr key={i} style={{borderBottom:"1px solid #F1F5F9",background:item.matchedId?"white":"#FEF2F2"}}>
        <td style={{padding:"6px 8px",fontFamily:"monospace",fontSize:12,color:"#D97706",fontWeight:600}}>{item.codigo||"--"}</td>
        <td style={{padding:"6px 8px",fontSize:12}}>{item.producto}</td>
        <td style={{padding:"6px 8px",textAlign:"center"}}><input type="number" value={item.stock||0} onChange={e=>{const np=[...ocrPreview];np[i]={...item,stock:parseInt(e.target.value)||0};setOcrPreview(np);}} style={{width:55,padding:"2px 4px",borderRadius:4,border:"1px solid #E2E8F0",textAlign:"center",fontSize:12,fontWeight:600}}/></td>
        <td style={{padding:"6px 8px",textAlign:"center"}}><input type="number" value={item.ventas||0} onChange={e=>{const np=[...ocrPreview];np[i]={...item,ventas:parseInt(e.target.value)||0};setOcrPreview(np);}} style={{width:55,padding:"2px 4px",borderRadius:4,border:"1px solid #E2E8F0",textAlign:"center",fontSize:12,fontWeight:600}}/></td>
        <td style={{padding:"6px 8px"}}>{item.matchedId&&!item._editing
          ?<div style={{display:"flex",alignItems:"center",gap:4,flexWrap:"wrap"}}>
            <span style={{fontSize:12,color:item._fromAlias?"#7C3AED":"#059669",fontWeight:600}}>{String.fromCharCode(10003)}{item._fromAlias?" ":"  "}{item.matchedSku}</span>
            <Badge>{item.matchedBrand}</Badge>
            <button onClick={()=>{const np=[...ocrPreview];np[i]={...item,_editing:true};setOcrPreview(np);}} style={{fontSize:10,border:"1px solid #D97706",borderRadius:4,background:"white",cursor:"pointer",padding:"1px 6px",color:"#D97706"}}>cambiar</button></div>
          :<div style={{display:"flex",flexDirection:"column",gap:4}}>
            <div style={{display:"flex",gap:4}}>
              <button onClick={()=>{const np=[...ocrPreview];np[i]={...item,_mode:"select",_editing:true,matchedId:null,matchedSku:null,matchedBrand:null};setOcrPreview(np);}} style={{padding:"2px 8px",fontSize:11,border:"1px solid #E2E8F0",borderRadius:4,cursor:"pointer",background:item._mode==="select"?"#2563EB":"white",color:item._mode==="select"?"white":"#64748B"}}>Seleccionar</button>
              <button onClick={()=>{const np=[...ocrPreview];np[i]={...item,_mode:"new",_editing:true,matchedId:null,matchedSku:null,matchedBrand:null,_newSku:item.codigo||"",_newName:item.producto||""};setOcrPreview(np);}} style={{padding:"2px 8px",fontSize:11,border:"1px solid #E2E8F0",borderRadius:4,cursor:"pointer",background:item._mode==="new"?"#D97706":"white",color:item._mode==="new"?"white":"#64748B"}}>Crear nuevo</button>
            </div>
            {item._mode==="select"&&<SearchSelect value="" onChange={v=>{const np=[...ocrPreview];const p=products.find(x=>x.id===v);const b=p?brands.find(x=>x.id===p.brandId):null;np[i]={...item,matchedId:v,matchedSku:p?.sku,matchedName:p?.name,matchedBrand:b?.name,_mode:null,_editing:false};setOcrPreview(np);}} placeholder="Buscar..." style={{minWidth:170}}
              options={(selBrand?products.filter(p=>p.brandId===selBrand):products).map(p=>{const b=brands.find(x=>x.id===p.brandId);return{value:p.id,label:`[${p.sku||"?"}] ${p.name}`};})}/>}
            {item._mode==="new"&&<div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:4}}>
              <input placeholder="SKU" value={item._newSku||""} onChange={e=>{const np=[...ocrPreview];np[i]={...item,_newSku:e.target.value};setOcrPreview(np);}} style={{padding:"3px 6px",borderRadius:4,border:"1px solid #E2E8F0",fontSize:11}}/>
              <input placeholder="Nombre" value={item._newName||""} onChange={e=>{const np=[...ocrPreview];np[i]={...item,_newName:e.target.value};setOcrPreview(np);}} style={{padding:"3px 6px",borderRadius:4,border:"1px solid #E2E8F0",fontSize:11}}/>
            </div>}
          </div>}</td>
        <td style={{padding:"6px 8px",textAlign:"center"}}><button onClick={()=>{const np=[...ocrPreview];np[i]={...item,_discarded:true};setOcrPreview(np);}} style={{fontSize:12,border:"none",background:"none",cursor:"pointer",color:"#DC2626"}} title="Descartar">{String.fromCharCode(10005)}</button></td>
      </tr>;})}</tbody></table>
  </Card>;

  return <div>
    <PageTitle sub="Stock y ventas de mostrador de tus clientes">Stock & Ventas</PageTitle>
    <Card style={{marginBottom:16}}><div style={{display:"flex",alignItems:"center",gap:14,flexWrap:"wrap"}}>
      <label style={{fontSize:13,fontWeight:600,whiteSpace:"nowrap"}}>Cliente:</label>
      <SearchSelect value={sel} onChange={v=>{setSel(v);setVals({});setOcrPreview(null);}} placeholder="Buscar cliente..." style={{minWidth:260}}
        options={clients.map(c=>({value:c.id,label:c.name}))}/>
      <label style={{fontSize:13,fontWeight:600,whiteSpace:"nowrap"}}>Marca:</label>
      <SearchSelect value={selBrand} onChange={v=>{setSelBrand(v);setVals({});setOcrPreview(null);}} placeholder="Todas las marcas" style={{minWidth:200}}
        options={[{value:"",label:"Todas las marcas"},...brands.map(b=>({value:b.id,label:b.name}))]}/></div></Card>
    {!sel?<Card style={{textAlign:"center",padding:50}}><div style={{fontSize:16,fontWeight:600,color:"#64748B"}}>Selecciona un cliente</div></Card>
    :<>
      <div style={{display:"flex",gap:4,marginBottom:16,background:"#F1F5F9",padding:4,borderRadius:10,width:"fit-content"}}>
        {tabs.map(t=><button key={t.id} onClick={()=>{setTab(t.id);setVals({});setOcrPreview(null);}} style={{padding:"8px 18px",border:"none",borderRadius:8,cursor:"pointer",background:tab===t.id?"white":"transparent",color:tab===t.id?"#0F172A":"#64748B",fontWeight:tab===t.id?600:400,fontSize:13,boxShadow:tab===t.id?"0 1px 3px rgba(0,0,0,.08)":"none"}}>{t.l}</button>)}</div>

      {tab==="stock"&&<Card>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
          <h3 style={{fontSize:14,fontWeight:600}}>Stock {String.fromCharCode(8212)} {clients.find(c=>c.id===sel)?.name}</h3>
          <button onClick={saveStock} disabled={!Object.keys(vals).length} style={{padding:"8px 18px",background:Object.keys(vals).length?"#059669":"#E2E8F0",color:Object.keys(vals).length?"white":"#94A3B8",border:"none",borderRadius:8,fontWeight:600,fontSize:13,cursor:Object.keys(vals).length?"pointer":"default"}}>Guardar</button></div>
        {ocrDropZone}{ocrPreviewCard}
        <div style={{maxHeight:420,overflow:"auto"}}>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:13}}><thead style={{position:"sticky",top:0,background:"white"}}>
            <tr><th style={{textAlign:"left",padding:"8px 10px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11.5}}>Producto</th>
            <th style={{textAlign:"left",padding:"8px 10px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11.5,width:90}}>Marca</th>
            <th style={{textAlign:"center",padding:"8px 10px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11.5,width:80}}>Actual</th>
            <th style={{textAlign:"center",padding:"8px 10px",borderBottom:"2px solid #E2E8F0",color:"#D97706",fontSize:11.5,fontWeight:700,width:90}}>Nuevo</th></tr></thead>
          <tbody>{cProds.map(p=><tr key={p.id} style={{borderBottom:"1px solid #F1F5F9",background:p.rel?"transparent":"#FAFAFA"}}>
            <td style={{padding:"7px 10px",fontWeight:p.rel?600:400,color:p.rel?"#1E293B":"#94A3B8"}}>{p.name}<br/><span style={{fontSize:10,color:"#94A3B8",fontFamily:"monospace"}}>{p.sku}</span></td>
            <td style={{padding:"7px 10px",fontSize:12}}><Badge>{p.brandName}</Badge></td>
            <td style={{padding:"7px 10px",textAlign:"center"}}>{p.curStock!==null?<span style={{fontWeight:600,color:p.curStock===0?"#DC2626":p.curStock<=2?"#D97706":"#059669"}}>{p.curStock}</span>:<span style={{color:"#CBD5E1"}}>{String.fromCharCode(8212)}</span>}</td>
            <td style={{padding:"5px 10px",textAlign:"center"}}><input type="number" min="0" placeholder={String.fromCharCode(8212)} value={vals[p.id]??""} onChange={e=>setVals({...vals,[p.id]:e.target.value})} style={inputS}/></td>
          </tr>)}</tbody></table></div></Card>}

      {tab==="ventas"&&<Card>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
          <div><h3 style={{fontSize:14,fontWeight:600,marginBottom:8}}>Ventas {String.fromCharCode(8212)} {clients.find(c=>c.id===sel)?.name}</h3>
            <div style={{display:"flex",gap:8,alignItems:"center",fontSize:12}}>
              <span style={{color:"#64748B",fontWeight:500}}>Periodo:</span>
              <input type="date" value={salesFrom} onChange={e=>setSalesFrom(e.target.value)} style={{padding:"5px 8px",borderRadius:6,border:"1px solid #E2E8F0",fontSize:12}}/>
              <span style={{color:"#94A3B8"}}>al</span>
              <input type="date" value={salesTo} onChange={e=>setSalesTo(e.target.value)} style={{padding:"5px 8px",borderRadius:6,border:"1px solid #E2E8F0",fontSize:12}}/>
            </div></div>
          <button onClick={saveSales} disabled={!Object.keys(vals).length} style={{padding:"8px 18px",background:Object.keys(vals).length?"#2563EB":"#E2E8F0",color:Object.keys(vals).length?"white":"#94A3B8",border:"none",borderRadius:8,fontWeight:600,fontSize:13,cursor:Object.keys(vals).length?"pointer":"default"}}>Guardar</button></div>
        {ocrDropZone}{ocrPreviewCard}
        <div style={{maxHeight:420,overflow:"auto"}}>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:13}}><thead style={{position:"sticky",top:0,background:"white"}}>
            <tr><th style={{textAlign:"left",padding:"8px 10px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11.5}}>Producto</th>
            <th style={{textAlign:"left",padding:"8px 10px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11.5,width:90}}>Marca</th>
            <th style={{textAlign:"center",padding:"8px 10px",borderBottom:"2px solid #E2E8F0",color:"#2563EB",fontSize:11.5,fontWeight:700,width:110}}>Uds Vendidas</th></tr></thead>
          <tbody>{cProds.filter(p=>p.rel).map(p=><tr key={p.id} style={{borderBottom:"1px solid #F1F5F9"}}>
            <td style={{padding:"7px 10px",fontWeight:600}}>{p.name}<br/><span style={{fontSize:10,color:"#94A3B8",fontFamily:"monospace"}}>{p.sku}</span></td>
            <td style={{padding:"7px 10px",fontSize:12}}><Badge>{p.brandName}</Badge></td>
            <td style={{padding:"5px 10px",textAlign:"center"}}><input type="number" min="0" placeholder={String.fromCharCode(8212)} value={vals[p.id]??""} onChange={e=>setVals({...vals,[p.id]:e.target.value})} style={inputS}/></td>
          </tr>)}</tbody></table></div>
        {(()=>{const cs=counterSales.filter(x=>x.clientId===sel);
          if(!cs.length)return <div style={{marginTop:16,borderTop:"2px solid #E2E8F0",paddingTop:14,textAlign:"center",color:"#94A3B8",fontSize:13}}>No hay ventas registradas para este cliente. Subi una captura de Excel con ventas.</div>;
          return <div style={{marginTop:16,borderTop:"2px solid #E2E8F0",paddingTop:14}}>
            <h4 style={{fontSize:13,fontWeight:700,color:"#334155",marginBottom:10}}>Ventas registradas ({cs.length})</h4>
            {cs.map((s,idx)=><div key={idx} style={{padding:"10px 12px",marginBottom:8,borderRadius:8,background:"#F8FAFC",borderLeft:"3px solid #2563EB"}}>
              <div style={{display:"flex",justifyContent:"space-between",marginBottom:6}}>
                <span style={{fontSize:12,fontWeight:600,color:"#2563EB"}}>{s.dateFrom||s.date} al {s.dateTo||s.date}</span>
                <span style={{fontSize:12,color:"#64748B"}}>{(s.items||[]).length} productos, {(s.items||[]).reduce((sum,i)=>sum+i.qty,0)} uds</span></div>
              <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                {(s.items||[]).map((item,j)=>{const p=products.find(x=>x.id===item.productId);
                  return <span key={j} style={{fontSize:11,padding:"2px 8px",background:"white",borderRadius:4,border:"1px solid #E2E8F0"}}>{p?.name||"?"}: <b>{item.qty}</b></span>;})}</div>
            </div>)}
          </div>;})()}
        </Card>}

      {tab==="rotacion"&&<Card>
        <h3 style={{fontSize:14,fontWeight:600,marginBottom:14}}>Rotacion {String.fromCharCode(8212)} {clients.find(c=>c.id===sel)?.name}</h3>
        {rotation.length>0?<table style={{width:"100%",borderCollapse:"collapse",fontSize:13}}><thead>
          <tr><th style={{textAlign:"left",padding:"8px 10px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11.5}}>Producto</th>
            <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11.5,width:60}}>Marca</th>
            <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#059669",fontSize:11.5,width:70}}>Compras</th>
            <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#2563EB",fontSize:11.5,width:70}}>Ventas</th>
            <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#D97706",fontSize:11.5,width:60}}>Stock</th>
            <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11.5,width:90}}>Rotacion</th></tr></thead>
          <tbody>{rotation.map((p,i)=>{const rot=p.bought>0?Math.round(p.sold/p.bought*100):0;
            return<tr key={i} style={{borderBottom:"1px solid #F1F5F9"}}>
              <td style={{padding:"7px 10px",fontWeight:600}}>{p.name}</td>
              <td style={{textAlign:"center"}}><Badge>{p.brandName}</Badge></td>
              <td style={{textAlign:"center",fontWeight:600,color:"#059669"}}>{p.bought}</td>
              <td style={{textAlign:"center",fontWeight:600,color:"#2563EB"}}>{p.sold}</td>
              <td style={{textAlign:"center",fontWeight:700,color:p.curStock!==null&&p.curStock<=2?"#DC2626":"#334155"}}>{p.curStock??String.fromCharCode(8212)}</td>
              <td style={{textAlign:"center"}}><div style={{background:"#F1F5F9",borderRadius:4,height:8,overflow:"hidden"}}><div style={{height:"100%",width:`${Math.min(rot,100)}%`,background:rot>=80?"#059669":rot>=50?"#2563EB":"#D97706",borderRadius:4}}/></div><span style={{fontSize:10,color:"#64748B"}}>{rot}%</span></td>
            </tr>;})}</tbody></table>
        :<div style={{textAlign:"center",padding:30,color:"#94A3B8"}}>Sin datos de rotacion aun</div>}</Card>}
    </>}
  </div>;
}

// ============================================================
// COMISIONES
// ============================================================
function CommissionsPage({orders,products,brands,commConfig,setCommConfig,db,notify,fmt,fmtK,COLORS}) {
  const [selMonth,setSelMonth]=useState(String(new Date().getMonth()+1).padStart(2,"0"));
  const [selYear,setSelYear]=useState(String(new Date().getFullYear()));
  const years=[...new Set(orders.map(o=>o.date?.substring(0,4)).filter(Boolean))].sort().reverse();
  if(!years.length)years.push(String(new Date().getFullYear()));
  const prefix=selYear+(selMonth?`-${selMonth}`:"");
  const fo=orders.filter(o=>o.date?.startsWith(prefix));

  // CRÍTICO: Comisión se calcula sobre COSTO NETO (sin IVA), no sobre facturación
  const byBrand={};
  fo.forEach(o=>(o.items||[]).forEach(i=>{
    const p=products.find(x=>x.id===i.productId);if(!p)return;
    const b=brands.find(x=>x.id===p.brandId);if(!b||b.isCompetition)return; // excluir competencia
    const costoNeto=p.costoNeto||p.precioLista||0;
    const baseComision=i.qty*costoNeto; // <-- base de comisión
    const facturacion=i.qty*i.unitPrice; // lo facturado al cliente
    if(!byBrand[b.id])byBrand[b.id]={brand:b.name,brandId:b.id,baseComm:0,revenue:0,units:0};
    byBrand[b.id].baseComm+=baseComision;
    byBrand[b.id].revenue+=facturacion;
    byBrand[b.id].units+=i.qty;
  }));

  const data=Object.values(byBrand).map(d=>{
    const pct=commConfig[d.brandId]?.pct||0;
    return{...d,pct,comm:Math.round(d.baseComm*pct/100)};
  }).sort((a,b)=>b.comm-a.comm);

  const totalComm=data.reduce((s,d)=>s+d.comm,0);
  const totalBase=data.reduce((s,d)=>s+d.baseComm,0);
  const totalRev=data.reduce((s,d)=>s+d.revenue,0);

  const savePct=async(brandId,pct)=>{
    setCommConfig(prev=>({...prev,[brandId]:{pct}}));
    try{await db.saveCommConfig(brandId,pct);}catch(e){notify("Error guardando %","error");}
  };
  const months=[{v:"01",l:"Ene"},{v:"02",l:"Feb"},{v:"03",l:"Mar"},{v:"04",l:"Abr"},{v:"05",l:"May"},{v:"06",l:"Jun"},{v:"07",l:"Jul"},{v:"08",l:"Ago"},{v:"09",l:"Sep"},{v:"10",l:"Oct"},{v:"11",l:"Nov"},{v:"12",l:"Dic"}];
  const is={padding:"6px 10px",borderRadius:6,border:"1px solid #E2E8F0",fontSize:12.5,outline:"none",fontWeight:600};

  // Brands que no son competencia
  const propias=brands.filter(b=>!b.isCompetition);

  return <div>
    <PageTitle sub="Comisiones sobre costo neto sin IVA (excluye marcas de competencia)">Comisiones</PageTitle>
    <Card style={{marginBottom:14,display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
      <span style={{fontSize:13,fontWeight:600}}>Periodo:</span>
      <select value={selYear} onChange={e=>setSelYear(e.target.value)} style={is}>{years.map(y=><option key={y} value={y}>{y}</option>)}</select>
      <div style={{display:"flex",gap:2}}>{months.map(m=><button key={m.v} onClick={()=>setSelMonth(m.v)} style={{padding:"5px 10px",border:"1px solid #E2E8F0",borderRadius:4,fontSize:11,cursor:"pointer",background:selMonth===m.v?"#0F172A":"white",color:selMonth===m.v?"white":"#64748B",fontWeight:600}}>{m.l}</button>)}</div>
    </Card>

    {totalBase===0&&fo.length>0&&<Card style={{marginBottom:14,background:"#FEF3C7",borderLeft:"4px solid #D97706"}}>
      <div style={{fontSize:13,color:"#92400E",fontWeight:600}}>⚠ Costos no cargados</div>
      <div style={{fontSize:12,color:"#92400E",marginTop:4}}>Para calcular comisiones correctamente, cargá el costo neto sin IVA en cada producto (Datos Maestros → Productos → Editar → Costo neto).</div>
    </Card>}

    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr",gap:14,marginBottom:14}}>
      <KPI label="Comisión Total" value={fmtK(totalComm)} color="#059669" icon={Icons.order}/>
      <KPI label="Base de Comisión" value={fmtK(totalBase)} sub="Costo neto sin IVA" color="#D97706" icon={Icons.order}/>
      <KPI label="Facturado" value={fmtK(totalRev)} sub="Con IVA incluido" color="#2563EB" icon={Icons.order}/>
      <KPI label="% Promedio" value={totalBase>0?(totalComm/totalBase*100).toFixed(1)+"%":"0%"} color="#7C3AED" icon={Icons.prod}/>
    </div>

    <Card><h3 style={{fontSize:14,fontWeight:600,marginBottom:14}}>Configuración y Resultado por Empresa</h3>
      <table style={{width:"100%",borderCollapse:"collapse",fontSize:13}}><thead><tr>
        <th style={{textAlign:"left",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Empresa</th>
        <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11,width:100}}>% Comisión</th>
        <th style={{textAlign:"right",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Base (costo)</th>
        <th style={{textAlign:"right",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#94A3B8",fontSize:11}}>Facturado</th>
        <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Uds</th>
        <th style={{textAlign:"right",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#059669",fontSize:11}}>Comisión</th></tr></thead>
      <tbody>{propias.map((b,idx)=>{const d=data.find(x=>x.brandId===b.id)||{baseComm:0,revenue:0,units:0,comm:0};const pct=commConfig[b.id]?.pct||0;
        return <tr key={b.id} style={{borderBottom:"1px solid #F1F5F9"}}>
          <td style={{padding:"8px",fontWeight:600}}><Badge color={COLORS[idx%COLORS.length]}>{b.name}</Badge></td>
          <td style={{padding:"4px",textAlign:"center"}}><input type="number" min="0" max="100" step="0.5" value={pct} onChange={e=>savePct(b.id,parseFloat(e.target.value)||0)} style={{width:60,padding:"4px",borderRadius:4,border:"1px solid #E2E8F0",textAlign:"center",fontSize:13,fontWeight:600}}/><span style={{fontSize:11,color:"#94A3B8"}}>%</span></td>
          <td style={{padding:"8px",textAlign:"right",fontWeight:600,color:"#D97706"}}>{fmt(d.baseComm)}</td>
          <td style={{padding:"8px",textAlign:"right",color:"#94A3B8",fontSize:12}}>{fmt(d.revenue)}</td>
          <td style={{padding:"8px",textAlign:"center"}}>{d.units}</td>
          <td style={{padding:"8px",textAlign:"right",fontWeight:700,color:"#059669",fontSize:15}}>{fmt(d.comm)}</td></tr>;})}
        <tr style={{borderTop:"2px solid #0F172A"}}><td colSpan={2} style={{padding:"10px 8px",fontWeight:700,fontSize:14}}>TOTAL</td>
          <td style={{padding:"10px 8px",textAlign:"right",fontWeight:700,color:"#D97706"}}>{fmt(totalBase)}</td>
          <td style={{padding:"10px 8px",textAlign:"right",color:"#94A3B8"}}>{fmt(totalRev)}</td>
          <td></td>
          <td style={{padding:"10px 8px",textAlign:"right",fontWeight:800,color:"#059669",fontSize:18}}>{fmt(totalComm)}</td></tr>
      </tbody></table></Card>
  </div>;
}

// ============================================================
// AGENDA DE VISITAS
// ============================================================
function AgendaPage({clients,orders,visits,setVisits,db,notify}) {
  const [selProv,setSelProv]=useState("");const [showForm,setShowForm]=useState(false);
  const [form,setForm]=useState({clientId:"",date:new Date().toISOString().split("T")[0],notes:"",nextAction:""});
  const provinces=["Corrientes","Chaco","Formosa","Misiones"];
  const clientsByProv=clients.reduce((acc,c)=>{const z=c.zone||"Sin zona";if(!acc[z])acc[z]=[];acc[z].push(c);return acc;},{});
  const daysSince=(cid)=>{const cv=visits.filter(v=>v.clientId===cid).sort((a,b)=>(b.date||"").localeCompare(a.date||""));return cv.length?daysDiff(cv[0].date):999;};
  const saveVisit=async()=>{if(!form.clientId){notify("Selecciona un cliente","error");return;}
    try{const r=await db.addVisit(form);setVisits(prev=>[{...form,id:r?.id},...prev]);setShowForm(false);setForm({clientId:"",date:new Date().toISOString().split("T")[0],notes:"",nextAction:""});notify("Visita registrada");}catch(e){notify("Error","error");}};
  const is={padding:"6px 10px",borderRadius:6,border:"1px solid #E2E8F0",fontSize:12.5,outline:"none",width:"100%"};
  return <div>
    <PageTitle sub="Organiza tus visitas por provincia">Agenda</PageTitle>
    <Card style={{marginBottom:14,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
      <div style={{display:"flex",gap:4}}>
        <button onClick={()=>setSelProv("")} style={{padding:"6px 14px",border:"1px solid #E2E8F0",borderRadius:6,fontSize:12,cursor:"pointer",background:!selProv?"#0F172A":"white",color:!selProv?"white":"#64748B",fontWeight:600}}>Todas</button>
        {provinces.map(p=><button key={p} onClick={()=>setSelProv(p)} style={{padding:"6px 14px",border:"1px solid #E2E8F0",borderRadius:6,fontSize:12,cursor:"pointer",background:selProv===p?"#D97706":"white",color:selProv===p?"white":"#64748B",fontWeight:600}}>{p}</button>)}</div>
      <button onClick={()=>setShowForm(!showForm)} style={{padding:"8px 18px",background:"#059669",color:"white",border:"none",borderRadius:8,fontWeight:600,fontSize:13,cursor:"pointer"}}>+ Registrar Visita</button></Card>
    {showForm&&<Card style={{marginBottom:14,borderLeft:"4px solid #059669"}}>
      <h3 style={{fontSize:14,fontWeight:600,marginBottom:12}}>Registrar Visita</h3>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Cliente</label><SearchSelect value={form.clientId} onChange={v=>setForm({...form,clientId:v})} placeholder="Seleccionar..." options={clients.map(c=>({value:c.id,label:`${c.name} (${c.zone||"?"})`}))}/></div>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Fecha</label><input type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})} style={is}/></div>
        <div style={{gridColumn:"1/-1"}}><label style={{fontSize:11.5,color:"#64748B"}}>Notas</label><textarea value={form.notes} onChange={e=>setForm({...form,notes:e.target.value})} rows={2} style={{...is,resize:"vertical"}} placeholder="Que hablaste, que ofreciste..."/></div>
        <div style={{gridColumn:"1/-1"}}><label style={{fontSize:11.5,color:"#64748B"}}>Proxima accion</label><input value={form.nextAction} onChange={e=>setForm({...form,nextAction:e.target.value})} style={is} placeholder="Ej: Confirma pedido el jueves"/></div></div>
      <div style={{display:"flex",gap:8,marginTop:12}}>
        <button onClick={saveVisit} style={{padding:"8px 18px",background:"#059669",color:"white",border:"none",borderRadius:8,fontWeight:600,fontSize:13,cursor:"pointer"}}>Guardar</button>
        <button onClick={()=>setShowForm(false)} style={{padding:"8px 18px",background:"#F1F5F9",color:"#64748B",border:"none",borderRadius:8,fontSize:13,cursor:"pointer"}}>Cancelar</button></div></Card>}
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(340px,1fr))",gap:14}}>
      {Object.entries(clientsByProv).filter(([z])=>!selProv||z===selProv).sort().map(([zona,cls])=>
        <Card key={zona}><h3 style={{fontSize:14,fontWeight:700,marginBottom:12}}>{zona} ({cls.length})</h3>
          {cls.sort((a,b)=>daysSince(b.id)-daysSince(a.id)).map(cl=>{const ds=daysSince(cl.id);const lv=visits.filter(v=>v.clientId===cl.id)[0];
            const col=ds<=7?"#059669":ds<=15?"#D97706":ds<=30?"#EA580C":"#DC2626";
            return <div key={cl.id} style={{padding:"10px 12px",marginBottom:6,borderRadius:8,background:"#F8FAFC",borderLeft:`3px solid ${col}`}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <div><div style={{fontSize:13,fontWeight:700}}>{cl.name}</div><div style={{fontSize:11.5,color:"#64748B"}}>{cl.channel} | {cl.contact}</div></div>
                <div style={{textAlign:"right"}}><div style={{fontSize:12,fontWeight:700,color:col}}>{ds===999?"Sin visitas":`${ds}d`}</div>
                  {lv?.nextAction&&<div style={{fontSize:10.5,color:"#D97706",maxWidth:140,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{lv.nextAction}</div>}</div></div>
              {lv?.notes&&<div style={{fontSize:11,color:"#64748B",marginTop:4,fontStyle:"italic"}}>"{lv.notes.substring(0,80)}{lv.notes.length>80?"...":""}"</div>}</div>;})}
        </Card>)}</div>
    {visits.length>0&&<Card style={{marginTop:14}}><h3 style={{fontSize:14,fontWeight:600,marginBottom:12}}>Historial</h3>
      <div style={{maxHeight:300,overflow:"auto"}}>{visits.slice(0,20).map((v,i)=>{const cl=clients.find(c=>c.id===v.clientId);
        return <div key={i} style={{padding:"8px 12px",borderBottom:"1px solid #F1F5F9",display:"flex",gap:12,alignItems:"center"}}>
          <span style={{fontSize:12,color:"#64748B",minWidth:80}}>{v.date}</span><span style={{fontSize:13,fontWeight:600,minWidth:160}}>{cl?.name||"?"}</span>
          <span style={{fontSize:12,color:"#334155",flex:1}}>{v.notes||"-"}</span>
          {v.nextAction&&<span style={{fontSize:11,color:"#D97706",maxWidth:200}}>{v.nextAction}</span>}</div>;})}</div></Card>}</div>;
}

// ============================================================
// RANKING DE CLIENTES
// ============================================================
function RankingPage({clients,orders,products,brands,stock,counterSales,fmt,fmtK,COLORS}) {
  const [sortBy,setSortBy]=useState("revenue");
  const dDiff=(d)=>{if(!d)return 999;return Math.floor((new Date()-new Date(d))/(1000*60*60*24));};
  const data=clients.map(cl=>{
    const co=orders.filter(o=>o.clientId===cl.id);const revenue=co.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty*i.unitPrice,0),0);
    const units=co.reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty,0),0);const orderCount=co.length;
    const stk=stock.filter(s=>s.clientId===cl.id).reduce((s,x)=>s+x.qty,0);
    const sold=counterSales.filter(x=>x.clientId===cl.id).reduce((s,x)=>s+(x.items||[]).reduce((ss,i)=>ss+i.qty,0),0);
    const d=daysDiff(cl.lastPurchase);const brandMix=new Set();co.forEach(o=>(o.items||[]).forEach(i=>{const p=products.find(x=>x.id===i.productId);if(p)brandMix.add(p.brandId);}));
    const now=new Date();const d30=new Date(now-30*86400000).toISOString().split("T")[0];const d60=new Date(now-60*86400000).toISOString().split("T")[0];
    const rev30=co.filter(o=>o.date>=d30).reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty*i.unitPrice,0),0);
    const rev60=co.filter(o=>o.date>=d60&&o.date<d30).reduce((s,o)=>s+(o.items||[]).reduce((ss,i)=>ss+i.qty*i.unitPrice,0),0);
    const trend=rev60>0?Math.round((rev30-rev60)/rev60*100):rev30>0?100:0;
    return{...cl,revenue,units,orderCount,stk,sold,daysSince:d,brandMix:brandMix.size,trend};
  });
  const sorted=[...data].sort((a,b)=>{if(sortBy==="revenue")return b.revenue-a.revenue;if(sortBy==="units")return b.units-a.units;
    if(sortBy==="trend")return b.trend-a.trend;if(sortBy==="potential")return(a.brandMix-b.brandMix)||b.revenue-a.revenue;
    if(sortBy==="inactive")return b.daysSince-a.daysSince;return b.revenue-a.revenue;});
  const maxRev=Math.max(...data.map(d=>d.revenue),1);
  return <div>
    <PageTitle sub="Analisis comparativo de clientes">Ranking</PageTitle>
    <Card style={{marginBottom:14,display:"flex",gap:6,alignItems:"center",flexWrap:"wrap"}}>
      <span style={{fontSize:13,fontWeight:600}}>Ordenar por:</span>
      {[["revenue","Facturacion"],["units","Unidades"],["trend","Tendencia"],["potential","Potencial"],["inactive","Inactividad"]].map(([k,l])=>
        <button key={k} onClick={()=>setSortBy(k)} style={{padding:"6px 14px",border:"1px solid #E2E8F0",borderRadius:6,fontSize:12,cursor:"pointer",background:sortBy===k?"#0F172A":"white",color:sortBy===k?"white":"#64748B",fontWeight:600}}>{l}</button>)}</Card>
    <Card>{sorted.length>0?<table style={{width:"100%",borderCollapse:"collapse",fontSize:12.5}}><thead><tr>
        <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11,width:30}}>#</th>
        <th style={{textAlign:"left",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Cliente</th>
        <th style={{textAlign:"right",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Facturado</th>
        <th style={{padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11,width:100}}>Share</th>
        <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Uds</th>
        <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Stock</th>
        <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Vendido</th>
        <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Marcas</th>
        <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Tendencia</th>
        <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Ult.</th></tr></thead>
      <tbody>{sorted.map((cl,i)=><tr key={cl.id} style={{borderBottom:"1px solid #F1F5F9",background:i<3?"#FEFCE8":"white"}}>
        <td style={{padding:"8px",textAlign:"center",fontWeight:700,color:i<3?"#D97706":"#94A3B8"}}>{i+1}</td>
        <td style={{padding:"8px"}}><div style={{fontWeight:700}}>{cl.name}</div><div style={{fontSize:11,color:"#64748B"}}>{cl.zone} - {cl.channel}</div></td>
        <td style={{padding:"8px",textAlign:"right",fontWeight:700,color:"#059669"}}>{fmtK(cl.revenue)}</td>
        <td style={{padding:"8px"}}><div style={{background:"#F1F5F9",borderRadius:4,height:8,overflow:"hidden"}}><div style={{height:"100%",width:`${cl.revenue/maxRev*100}%`,background:COLORS[i%COLORS.length],borderRadius:4}}/></div></td>
        <td style={{padding:"8px",textAlign:"center",fontWeight:600}}>{cl.units}</td>
        <td style={{padding:"8px",textAlign:"center",fontWeight:600,color:"#7C3AED"}}>{cl.stk||"-"}</td>
        <td style={{padding:"8px",textAlign:"center",fontWeight:600,color:"#2563EB"}}>{cl.sold||"-"}</td>
        <td style={{padding:"8px",textAlign:"center"}}><span style={{fontSize:11,color:cl.brandMix>=brands.length?"#059669":"#D97706"}}>{cl.brandMix}/{brands.length}</span></td>
        <td style={{padding:"8px",textAlign:"center",fontWeight:700,color:cl.trend>0?"#059669":cl.trend<0?"#DC2626":"#94A3B8"}}>{cl.trend>0?"+":""}{cl.trend}%</td>
        <td style={{padding:"8px",textAlign:"center",fontSize:12,color:cl.daysSince<=15?"#059669":cl.daysSince<=30?"#D97706":"#DC2626"}}>{cl.daysSince===999?"-":`${cl.daysSince}d`}</td>
      </tr>)}</tbody></table>
    :<div style={{textAlign:"center",padding:40,color:"#94A3B8"}}>Carga pedidos para ver el ranking</div>}</Card></div>;
}

// ============================================================
// IMPORTAR HISTÓRICO (compras del cliente, años anteriores)
// ============================================================
function HistoricalImportPage({clients,brands,setBrands,products,setProducts,setOrders,db,notify}) {
  const [selClient,setSelClient]=useState("");
  const now=new Date();
  const [year,setYear]=useState(String(now.getFullYear()-1));
  const [loading,setLoading]=useState(false);
  const [drag,setDrag]=useState(false);
  const [preview,setPreview]=useState(null);
  const [savingState,setSavingState]=useState(false);

  const handleFile=async(file)=>{
    if(!selClient){notify("Seleccioná un cliente primero","error");return;}
    setLoading(true);setPreview(null);
    try{
      const b64=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result.split(",")[1]);r.onerror=()=>rej();r.readAsDataURL(file);});
      const mt=file.type||"image/jpeg";const isImg=mt.startsWith("image/");
      const block=isImg?{type:"image",source:{type:"base64",media_type:mt,data:b64}}:{type:"document",source:{type:"base64",media_type:"application/pdf",data:b64}};

      const brandList=brands.map(b=>b.name).join(", ");

      const resp=await fetch("/api/claude",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({model:"claude-sonnet-4-20250514",max_tokens:16000,messages:[{role:"user",content:[block,
          {type:"text",text:`Analizá ESTE reporte histórico de ventas. Es CRÍTICO que NO te saltees NINGUNA celda con número.

PASO 1 - DETECTAR ESTRUCTURA:
Mirá los encabezados de columna. Listame TODOS los períodos que ves (ej: "2025-01", "2025-02", "2025-03"...).

PASO 2 - EXTRAER FILA POR FILA:
Para CADA fila del reporte:
- categoria, descripcion, sku, marca (TCL/RCA/SAMSUNG/LG/etc detectado del nombre)
- breakdown: UN ITEM POR CADA COLUMNA DE PERÍODO QUE TENGA NÚMERO. Si la celda está vacía, NO la incluyas. Si tiene número (incluso 1 o 2), INCLUILA.

EJEMPLO DE EXTRACCIÓN CORRECTA:
Si la fila "TCL QLED 65C655A" tiene:
2025-03=10, 2025-04=10, 2025-05=40, 2025-09=30, total=90
Devolvé:
breakdown: [{"period":"2025-03","cantidad":10},{"period":"2025-04","cantidad":10},{"period":"2025-05","cantidad":40},{"period":"2025-09","cantidad":30}]

VERIFICACIÓN FINAL:
Antes de devolver el JSON, sumá los breakdown de cada fila y verificá que coincida con la columna "Total" del reporte. Si no coincide, REVISÁ qué celdas te perdiste.

REGLAS:
- NO te saltees filas (RCA, TCL, todas)
- NO te saltees celdas con valores (incluso valores chicos como 1, 2, 5)
- IGNORA solo la fila final de "Total"
- Marca: detectala del nombre del producto. "RCA" en el nombre = marca RCA. "TCL" = marca TCL.
- Cantidades argentinas: "1.025" = 1025 (punto = miles)
- Si una fila tiene CERO datos en todas las columnas de período, ignorala

Marcas conocidas: ${brandList}, RCA, SAMSUNG, LG, PHILIPS, NOBLEX, BGH

JSON estricto (sin markdown, sin backticks):
{"detected_structure":"yearly|monthly|total","periods_detected":["2025-01","2025-02","..."],"items":[{"categoria":"","descripcion":"","sku":"","marca":"","precio":0,"breakdown":[{"period":"","cantidad":0}],"total_verificado":0}]}

total_verificado debe ser la suma del breakdown — si no coincide con la columna Total del reporte, REVISÁ.`}]}]})});

      if(!resp.ok){const ed=await resp.json().catch(()=>({}));throw new Error(ed?.error?.message||"Error "+resp.status);}
      const data=await resp.json();
      const txt=data.content?.map(i=>i.text||"").join("")||"";
      if(!txt)throw new Error("Respuesta vacía");
      let parsed;
      try{parsed=JSON.parse(txt.replace(/```json|```/g,"").trim());}
      catch{parsed=repairJSON(txt);}

      const detectedStructure=parsed.detected_structure||"total";
      const items=(parsed.items||[]).map(it=>{
        // Try to find existing product by SKU or name
        const skuLower=(it.sku||"").toLowerCase().trim();
        const descLower=(it.descripcion||"").toLowerCase().trim();
        let matched=null;
        if(skuLower){
          matched=products.find(p=>p.sku&&p.sku.toLowerCase()===skuLower);
        }
        if(!matched&&descLower){
          matched=products.find(p=>p.name&&p.name.toLowerCase()===descLower);
        }
        // Try to find brand
        const brandName=(it.marca||"").toUpperCase().trim();
        const brand=brands.find(b=>b.name.toUpperCase()===brandName);
        // Compute total from breakdown
        const breakdown=Array.isArray(it.breakdown)?it.breakdown:[{period:"total",cantidad:it.cantidad||0}];
        const totalCantidad=breakdown.reduce((s,b)=>s+(+b.cantidad||0),0);
        return{
          ...it,
          breakdown,
          cantidad:totalCantidad,
          matchedProductId:matched?.id||null,
          matchedBrandId:matched?.brandId||brand?.id||null,
          brandName:brand?.name||brandName||"DESCONOCIDA",
          brandIsNew:!brand&&brandName&&brandName!=="DESCONOCIDA",
          productIsNew:!matched,
          isCompetition:brand?.isCompetition||false,
        };
      });

      setPreview({items,fileName:file.name,detectedStructure});
      const structLabel=detectedStructure==="yearly"?"por año":detectedStructure==="monthly"?"por mes":"total";
      notify(`${items.length} productos detectados (${structLabel})`);
    }catch(e){console.error(e);notify("Error: "+(e.message||"").substring(0,80),"error");}
    setLoading(false);
  };

  const updateItem=(idx,field,val)=>{
    const np=[...preview.items];
    np[idx]={...np[idx],[field]:val};
    setPreview({...preview,items:np});
  };

  const toggleDiscard=(idx)=>{
    const np=[...preview.items];
    np[idx]={...np[idx],_discarded:!np[idx]._discarded};
    setPreview({...preview,items:np});
  };

  const applyImport=async()=>{
    if(!preview||!selClient){notify("Faltan datos","error");return;}
    const valid=preview.items.filter(i=>!i._discarded&&i.cantidad>0);
    if(!valid.length){notify("No hay items para importar","error");return;}
    setSavingState(true);

    try{
      // 1. Create missing brands
      const brandMap={};
      for(const item of valid){
        const bn=item.brandName||"DESCONOCIDA";
        if(brandMap[bn])continue;
        let bid=brands.find(b=>b.name.toUpperCase()===bn.toUpperCase())?.id;
        if(!bid){
          try{
            const r=await db.addBrand(bn,!!item.isCompetition);
            bid=r.id;
            setBrands(prev=>[...prev,{id:r.id,name:r.name,isCompetition:!!r.is_competition}]);
          }catch(e){console.error("Error creating brand",bn,e);continue;}
        }
        brandMap[bn]=bid;
      }

      // 2. Create missing products
      const productMap={};
      for(const item of valid){
        if(item.matchedProductId){productMap[`${item.descripcion}|${item.sku}`]=item.matchedProductId;continue;}
        const key=`${item.descripcion}|${item.sku}`;
        if(productMap[key])continue;
        const bid=brandMap[item.brandName];
        if(!bid){console.warn("No brand for",item);continue;}
        try{
          const r=await db.addProduct({name:item.descripcion||item.sku||"Producto",sku:item.sku||"",brandId:bid,precioLista:+item.precio||0,status:"Disponible"});
          if(r){
            productMap[key]=r.id;
            setProducts(prev=>[...prev,{id:r.id,name:r.name,sku:r.sku,brandId:bid,price:+r.precio_lista||0,status:"Disponible",precioLista:+r.precio_lista||0}]);
          }
        }catch(e){console.error("Error creating product",item,e);}
      }

      // 3. Group by brand AND period from breakdown
      // Helper: convert period to a date
      const periodToDate=(period)=>{
        if(period==="total"||!period)return `${year}-12-31`;
        // Format YYYY-MM
        if(/^\d{4}-\d{2}$/.test(period)){
          const [y,m]=period.split("-");
          const lastDay=new Date(+y,+m,0).getDate();
          return `${y}-${m}-${String(lastDay).padStart(2,"0")}`;
        }
        // Format YYYY
        if(/^\d{4}$/.test(period))return `${period}-12-31`;
        return `${year}-12-31`;
      };
      const periodToCondition=(period)=>{
        if(period==="total"||!period)return `Histórico ${year}`;
        if(/^\d{4}-\d{2}$/.test(period)){
          const [y,m]=period.split("-");
          const months=["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];
          return `Histórico ${months[+m-1]} ${y}`;
        }
        if(/^\d{4}$/.test(period))return `Histórico ${period}`;
        return `Histórico ${year}`;
      };

      // Group: brandId|period -> items[]
      const byBrandPeriod={};
      valid.forEach(item=>{
        const bid=brandMap[item.brandName];if(!bid)return;
        const pid=item.matchedProductId||productMap[`${item.descripcion}|${item.sku}`];
        if(!pid)return;
        // Iterate breakdown
        const breakdown=Array.isArray(item.breakdown)&&item.breakdown.length?item.breakdown:[{period:"total",cantidad:item.cantidad}];
        breakdown.forEach(b=>{
          const qty=+b.cantidad||0;if(qty<=0)return;
          const key=`${bid}|${b.period||"total"}`;
          if(!byBrandPeriod[key])byBrandPeriod[key]={brandId:bid,period:b.period||"total",items:[]};
          // Merge same product in same key
          const ex=byBrandPeriod[key].items.find(x=>x.productId===pid);
          if(ex)ex.qty+=qty;
          else byBrandPeriod[key].items.push({productId:pid,qty,unitPrice:+item.precio||0});
        });
      });

      let createdOrders=0,createdItems=0;
      for(const [key,grp] of Object.entries(byBrandPeriod)){
        const orderDate=periodToDate(grp.period);
        const condition=periodToCondition(grp.period);
        try{
          const order={clientId:selClient,date:orderDate,paymentCondition:condition,items:grp.items};
          const r=await db.addOrder(order);
          if(r){
            setOrders(prev=>[{id:r.id,clientId:selClient,date:orderDate,paymentCondition:condition,items:grp.items},...prev]);
            createdOrders++;
            createdItems+=grp.items.length;
          }
        }catch(e){console.error("Error creating order",e);}
      }

      notify(`Importado: ${createdOrders} pedidos históricos, ${createdItems} líneas`);
      setPreview(null);
    }catch(e){console.error(e);notify("Error: "+e.message,"error");}
    setSavingState(false);
  };

  const validCount=preview?preview.items.filter(i=>!i._discarded&&i.cantidad>0).length:0;
  const newBrandsCount=preview?[...new Set(preview.items.filter(i=>i.brandIsNew&&!i._discarded).map(i=>i.brandName))].length:0;
  const newProdsCount=preview?preview.items.filter(i=>i.productIsNew&&!i._discarded).length:0;
  const is={padding:"6px 10px",borderRadius:6,border:"1px solid #E2E8F0",fontSize:12.5,outline:"none"};

  return <div>
    <PageTitle sub="Cargá compras históricas (años anteriores) por cliente. Detecta marca propia o competencia automáticamente">Importar Histórico</PageTitle>

    <Card style={{marginBottom:14}}>
      <div style={{display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
        <label style={{fontSize:13,fontWeight:600}}>Cliente:</label>
        <SearchSelect value={selClient} onChange={v=>setSelClient(v)} placeholder="Buscar cliente..." style={{minWidth:280}} options={clients.map(c=>({value:c.id,label:c.name}))}/>
        <label style={{fontSize:13,fontWeight:600,marginLeft:8}}>Año:</label>
        <select value={year} onChange={e=>setYear(e.target.value)} style={{...is,fontWeight:600}}>
          {[...Array(10)].map((_,i)=>{const y=String(now.getFullYear()-i);return<option key={y} value={y}>{y}</option>;})}
        </select>
      </div>
      <div style={{fontSize:11.5,color:"#64748B",marginTop:8}}>El año es el default — si el archivo tiene columnas por mes o año, las detecta automáticamente y crea un pedido por cada período</div>
    </Card>

    {selClient&&<Card style={{marginBottom:14}}>
      <div onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)}
        onDrop={e=>{e.preventDefault();setDrag(false);e.dataTransfer.files[0]&&handleFile(e.dataTransfer.files[0]);}}
        onClick={!loading?()=>{const i=document.createElement("input");i.type="file";i.accept="image/*,.pdf";i.onchange=ev=>ev.target.files[0]&&handleFile(ev.target.files[0]);i.click();}:undefined}
        style={{padding:"30px 20px",borderRadius:12,border:drag?"2px dashed #2563EB":"2px dashed #CBD5E1",background:drag?"#EFF6FF":"#F8FAFC",cursor:loading?"wait":"pointer",textAlign:"center"}}>
        {loading?<div style={{fontSize:14,color:"#2563EB",fontWeight:600}}>📊 Analizando con IA... puede tardar 20-30 seg</div>
        :<div>
          <div style={{fontSize:36,marginBottom:8}}>📁</div>
          <div style={{fontSize:14,color:"#334155",fontWeight:600}}>Arrastrá la captura/PDF del histórico</div>
          <div style={{fontSize:12,color:"#94A3B8",marginTop:4}}>O hacé click para seleccionar (JPG, PNG, PDF)</div>
        </div>}
      </div>
    </Card>}

    {preview&&<Card style={{borderLeft:"4px solid #2563EB"}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14,flexWrap:"wrap",gap:10}}>
        <div>
          <h3 style={{fontSize:14,fontWeight:700,color:"#2563EB"}}>Vista previa ({validCount} para importar)</h3>
          <div style={{fontSize:11.5,color:"#64748B",marginTop:2}}>
            Estructura detectada: <b>{preview.detectedStructure==="yearly"?"Por año":preview.detectedStructure==="monthly"?"Por mes":"Total único"}</b>
            {newBrandsCount>0&&<span> {String.fromCharCode(8226)} {newBrandsCount} marcas nuevas se crearán.</span>}
            {newProdsCount>0&&<span> {String.fromCharCode(8226)} {newProdsCount} productos nuevos se crearán.</span>}
          </div>
        </div>
        <div style={{display:"flex",gap:8}}>
          <button onClick={()=>{
            const newItem={categoria:"TV LED",descripcion:"",sku:"",marca:brands[0]?.name||"DESCONOCIDA",brandName:brands[0]?.name||"DESCONOCIDA",matchedBrandId:brands[0]?.id||null,brandIsNew:false,productIsNew:true,isCompetition:brands[0]?.isCompetition||false,cantidad:0,precio:0,breakdown:[{period:`${year}-12`,cantidad:0}],_isManual:true};
            setPreview({...preview,items:[...preview.items,newItem]});
          }} style={{padding:"10px 16px",background:"white",color:"#2563EB",border:"1.5px solid #2563EB",borderRadius:8,fontWeight:600,fontSize:13,cursor:"pointer"}}>+ Agregar línea</button>
          <button onClick={applyImport} disabled={savingState||validCount===0} style={{padding:"10px 22px",background:validCount?"#059669":"#E2E8F0",color:validCount?"white":"#94A3B8",border:"none",borderRadius:8,fontWeight:700,fontSize:13,cursor:validCount?"pointer":"not-allowed"}}>
            {savingState?"Importando...":`Importar ${validCount} líneas`}
          </button>
          <button onClick={()=>setPreview(null)} style={{padding:"10px 18px",background:"#F1F5F9",color:"#64748B",border:"none",borderRadius:8,fontWeight:600,fontSize:13,cursor:"pointer"}}>Cancelar</button>
        </div>
      </div>

      <div style={{maxHeight:500,overflow:"auto"}}>
        <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
          <thead style={{position:"sticky",top:0,background:"white",zIndex:1}}><tr>
            <th style={{textAlign:"left",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:10.5}}>Cat</th>
            <th style={{textAlign:"left",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:10.5}}>Producto</th>
            <th style={{textAlign:"left",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:10.5,width:90}}>SKU</th>
            <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:10.5,width:120}}>Marca</th>
            <th style={{textAlign:"left",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:10.5,width:200}}>Detalle por período</th>
            <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#059669",fontSize:10.5,width:60}}>Total</th>
            <th style={{textAlign:"right",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#D97706",fontSize:10.5,width:80}}>Precio</th>
            <th style={{width:30}}></th>
          </tr></thead>
          <tbody>{preview.items.map((it,i)=>
            <tr key={i} style={{borderBottom:"1px solid #F1F5F9",background:it._discarded?"#F8FAFC":(it.brandIsNew||it.productIsNew?"#FFFBEB":"white"),opacity:it._discarded?0.4:1}}>
              <td style={{padding:"5px 8px",fontSize:11,color:"#64748B"}}>{it._isManual?<input value={it.categoria||""} onChange={e=>updateItem(i,"categoria",e.target.value)} placeholder="Cat" style={{width:60,padding:"3px",borderRadius:4,border:"1px solid #E2E8F0",fontSize:11}}/>:(it.categoria||"-")}</td>
              <td style={{padding:"5px 8px",fontSize:11,fontWeight:600}}>
                {it._isManual?<input value={it.descripcion||""} onChange={e=>updateItem(i,"descripcion",e.target.value)} placeholder="Descripción producto" style={{width:"100%",padding:"4px 6px",borderRadius:4,border:"1px solid #2563EB",fontSize:11}}/>:<>
                  {it.descripcion}
                  {it.productIsNew&&!it._discarded&&<span style={{fontSize:10,color:"#D97706",marginLeft:6}}>NUEVO</span>}
                </>}
              </td>
              <td style={{padding:"5px 8px",fontFamily:"monospace",fontSize:10.5,color:"#D97706"}}>{it._isManual?<input value={it.sku||""} onChange={e=>updateItem(i,"sku",e.target.value)} placeholder="SKU" style={{width:80,padding:"3px",borderRadius:4,border:"1px solid #2563EB",fontSize:11,fontFamily:"monospace"}}/>:(it.sku||"-")}</td>
              <td style={{padding:"5px 8px"}}>
                <select value={it.brandName} onChange={e=>{
                  const b=brands.find(br=>br.name===e.target.value);
                  updateItem(i,"brandName",e.target.value);
                  updateItem(i,"matchedBrandId",b?.id||null);
                  updateItem(i,"brandIsNew",!b);
                  updateItem(i,"isCompetition",b?.isCompetition||false);
                }} style={{width:"100%",padding:"3px 6px",borderRadius:4,border:"1px solid "+(it.brandIsNew?"#D97706":"#E2E8F0"),fontSize:11}}>
                  {!brands.find(b=>b.name===it.brandName)&&<option value={it.brandName}>{it.brandName} (nueva)</option>}
                  {brands.map(b=><option key={b.id} value={b.name}>{b.name}{b.isCompetition?" 🔥":""}</option>)}
                </select>
                {it.brandIsNew&&<label style={{display:"flex",alignItems:"center",gap:4,marginTop:3,fontSize:10}}>
                  <input type="checkbox" checked={!!it.isCompetition} onChange={e=>updateItem(i,"isCompetition",e.target.checked)}/>
                  <span style={{color:"#DC2626"}}>Es competencia</span>
                </label>}
              </td>
              <td style={{padding:"5px 8px",fontSize:10}}>
                {Array.isArray(it.breakdown)&&it.breakdown.length>0?
                  <div style={{display:"flex",flexWrap:"wrap",gap:3}}>
                    {it.breakdown.map((b,bi)=><span key={bi} style={{padding:"2px 6px",background:"#EFF6FF",borderRadius:3,fontSize:10,color:"#1D4ED8",fontWeight:600}}>{b.period==="total"?"Total":b.period}: {b.cantidad}</span>)}
                  </div>
                :<span style={{color:"#94A3B8"}}>—</span>}
              </td>
              <td style={{padding:"4px",textAlign:"center"}}><input type="number" value={it.cantidad||0} onChange={e=>updateItem(i,"cantidad",parseInt(e.target.value)||0)} style={{width:55,padding:"3px",borderRadius:4,border:"1px solid #E2E8F0",textAlign:"center",fontSize:12,fontWeight:700}}/></td>
              <td style={{padding:"4px"}}><input type="number" value={it.precio||0} onChange={e=>updateItem(i,"precio",parseFloat(e.target.value)||0)} style={{width:75,padding:"3px",borderRadius:4,border:"1px solid #E2E8F0",textAlign:"right",fontSize:12}}/></td>
              <td style={{padding:"4px",textAlign:"center"}}><button onClick={()=>toggleDiscard(i)} style={{border:"none",background:"none",color:it._discarded?"#059669":"#DC2626",cursor:"pointer",fontSize:14}}>{it._discarded?"↶":"✕"}</button></td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </Card>}
  </div>;
}


// ============================================================
// OBJETIVOS DE VENTAS (Sales Targets)
// ============================================================
function TargetsPage({brands,orders,products,salesTargets,setSalesTargets,db,notify,fmt,fmtK}) {
  const now=new Date();
  const [selYear,setSelYear]=useState(now.getFullYear());
  const [edits,setEdits]=useState({});

  const months=[{v:1,l:"Enero"},{v:2,l:"Febrero"},{v:3,l:"Marzo"},{v:4,l:"Abril"},{v:5,l:"Mayo"},{v:6,l:"Junio"},{v:7,l:"Julio"},{v:8,l:"Agosto"},{v:9,l:"Septiembre"},{v:10,l:"Octubre"},{v:11,l:"Noviembre"},{v:12,l:"Diciembre"}];
  const propias=brands.filter(b=>!b.isCompetition);

  const getTarget=(brandId,month)=>{
    const key=`${brandId}_${month}`;
    if(edits[key]!==undefined)return edits[key];
    const t=salesTargets.find(x=>x.brandId===brandId&&x.year===selYear&&x.month===month);
    return t?t.targetRevenue:0;
  };

  const getActual=(brandId,month)=>{
    const monthStr=`${selYear}-${String(month).padStart(2,"0")}`;
    const fo=orders.filter(o=>o.date?.startsWith(monthStr));
    let rev=0;
    fo.forEach(o=>(o.items||[]).forEach(i=>{
      const p=products.find(x=>x.id===i.productId);
      if(p&&p.brandId===brandId)rev+=i.qty*i.unitPrice;
    }));
    return rev;
  };

  const updateEdit=(brandId,month,val)=>{
    setEdits(prev=>({...prev,[`${brandId}_${month}`]:val}));
  };

  const saveAll=async()=>{
    const promises=[];
    for(const key of Object.keys(edits)){
      const [brandId,month]=key.split("_");
      const target=+edits[key]||0;
      promises.push(db.saveSalesTarget(brandId,selYear,+month,target).catch(e=>notify("Error guardando "+key,"error")));
    }
    await Promise.all(promises);
    // Update local state
    const updated=[...salesTargets];
    for(const key of Object.keys(edits)){
      const [brandId,month]=key.split("_");
      const m=+month;
      const target=+edits[key]||0;
      const idx=updated.findIndex(x=>x.brandId===brandId&&x.year===selYear&&x.month===m);
      if(idx>=0)updated[idx]={...updated[idx],targetRevenue:target};
      else updated.push({brandId,year:selYear,month:m,targetRevenue:target});
    }
    setSalesTargets(updated);
    setEdits({});
    notify("Objetivos guardados");
  };

  const copyFromLastYear=()=>{
    if(!window.confirm(`Copiar objetivos de ${selYear-1} a ${selYear}?`))return;
    const newEdits={};
    (salesTargets||[]).filter(t=>t.year===selYear-1).forEach(t=>{
      newEdits[`${t.brandId}_${t.month}`]=t.targetRevenue;
    });
    setEdits(newEdits);
    notify(`${Object.keys(newEdits).length} objetivos cargados — recordá guardar`);
  };

  const is={padding:"6px 10px",borderRadius:6,border:"1px solid #E2E8F0",fontSize:12.5,outline:"none",fontWeight:600};
  const hasChanges=Object.keys(edits).length>0;

  // Totals by month
  const totals=months.map(m=>{
    let target=0,actual=0;
    propias.forEach(b=>{target+=getTarget(b.id,m.v);actual+=getActual(b.id,m.v);});
    return{month:m.v,label:m.l,target,actual,pct:target>0?Math.round(actual/target*100):0};
  });
  const yearTarget=totals.reduce((s,t)=>s+t.target,0);
  const yearActual=totals.reduce((s,t)=>s+t.actual,0);

  return <div>
    <PageTitle sub="Objetivos de facturación por marca y mes (solo marcas propias)">Objetivos</PageTitle>

    <Card style={{marginBottom:14,padding:"12px 20px",display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
      <span style={{fontSize:13,fontWeight:600}}>Año:</span>
      <select value={selYear} onChange={e=>{setSelYear(+e.target.value);setEdits({});}} style={is}>
        {[now.getFullYear()+1,now.getFullYear(),now.getFullYear()-1,now.getFullYear()-2].map(y=><option key={y} value={y}>{y}</option>)}
      </select>
      <button onClick={copyFromLastYear} style={{padding:"6px 14px",borderRadius:8,border:"1px solid #2563EB",background:"white",color:"#2563EB",fontSize:12,cursor:"pointer",fontWeight:600}}>Copiar de {selYear-1}</button>
      <div style={{marginLeft:"auto",display:"flex",gap:8,alignItems:"center"}}>
        {hasChanges&&<span style={{fontSize:11,color:"#D97706",fontWeight:600}}>⚠ Cambios sin guardar</span>}
        <button onClick={saveAll} disabled={!hasChanges} style={{padding:"8px 22px",background:hasChanges?"#059669":"#E2E8F0",color:hasChanges?"white":"#94A3B8",border:"none",borderRadius:8,fontWeight:700,fontSize:13,cursor:hasChanges?"pointer":"not-allowed"}}>Guardar todo</button>
      </div>
    </Card>

    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:14,marginBottom:14}}>
      <KPI label={`Objetivo ${selYear}`} value={fmtK(yearTarget)} color="#D97706" icon={Icons.order}/>
      <KPI label="Facturado" value={fmtK(yearActual)} color="#2563EB" icon={Icons.order}/>
      <KPI label="Cumplimiento" value={yearTarget>0?Math.round(yearActual/yearTarget*100)+"%":"—"} sub={yearTarget>0?(yearActual>=yearTarget?"Objetivo cumplido":`Faltan ${fmtK(yearTarget-yearActual)}`):"Cargá objetivos"} color={yearActual>=yearTarget?"#059669":"#DC2626"} icon={Icons.bolt}/>
    </div>

    <Card>
      <h3 style={{fontSize:14,fontWeight:600,marginBottom:14}}>Objetivos por marca y mes ($)</h3>
      <div style={{overflowX:"auto"}}>
        <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
          <thead><tr style={{background:"#F8FAFC"}}>
            <th style={{textAlign:"left",padding:"8px",borderBottom:"2px solid #E2E8F0",fontSize:11,color:"#64748B",minWidth:130,position:"sticky",left:0,background:"#F8FAFC"}}>Marca</th>
            {months.map(m=><th key={m.v} style={{textAlign:"center",padding:"8px 4px",borderBottom:"2px solid #E2E8F0",fontSize:10,color:"#64748B",minWidth:90}}>{m.l.substring(0,3)}</th>)}
            <th style={{textAlign:"right",padding:"8px",borderBottom:"2px solid #E2E8F0",fontSize:11,color:"#D97706",minWidth:100}}>Total año</th>
          </tr></thead>
          <tbody>
            {propias.map(b=>{
              const rowTotal=months.reduce((s,m)=>s+getTarget(b.id,m.v),0);
              return <tr key={b.id} style={{borderBottom:"1px solid #F1F5F9"}}>
                <td style={{padding:"6px 8px",fontWeight:700,fontSize:12,position:"sticky",left:0,background:"white"}}>{b.name}</td>
                {months.map(m=>{
                  const target=getTarget(b.id,m.v);
                  const actual=getActual(b.id,m.v);
                  const pct=target>0?Math.round(actual/target*100):0;
                  const key=`${b.id}_${m.v}`;
                  const isEdited=edits[key]!==undefined;
                  return <td key={m.v} style={{padding:"2px"}}>
                    <div style={{display:"flex",flexDirection:"column",gap:1}}>
                      <input type="number" value={target||""} onChange={e=>updateEdit(b.id,m.v,parseFloat(e.target.value)||0)} placeholder="0" style={{width:"100%",padding:"4px 6px",borderRadius:4,border:"1px solid "+(isEdited?"#D97706":"#E2E8F0"),fontSize:11,textAlign:"right",background:isEdited?"#FFFBEB":"white",fontWeight:600}}/>
                      {target>0&&actual>0&&<div style={{fontSize:9,textAlign:"right",color:pct>=100?"#059669":pct>=70?"#D97706":"#94A3B8",fontWeight:600}}>{pct}%</div>}
                    </div>
                  </td>;
                })}
                <td style={{padding:"6px 8px",textAlign:"right",fontWeight:700,color:"#D97706"}}>{fmtK(rowTotal)}</td>
              </tr>;
            })}
            <tr style={{borderTop:"2px solid #0F172A",background:"#F8FAFC"}}>
              <td style={{padding:"8px",fontWeight:700,fontSize:12,position:"sticky",left:0,background:"#F8FAFC"}}>TOTAL</td>
              {totals.map(t=><td key={t.month} style={{padding:"6px 4px",textAlign:"right",fontWeight:700,fontSize:11}}>{fmtK(t.target)}</td>)}
              <td style={{padding:"8px",textAlign:"right",fontWeight:800,color:"#D97706",fontSize:13}}>{fmtK(yearTarget)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {propias.length===0&&<div style={{padding:40,textAlign:"center",color:"#94A3B8"}}>No hay marcas propias definidas. Creá marcas en Datos Maestros (sin marcar "Competencia").</div>}
    </Card>
  </div>;
}


// ============================================================
// COTIZADOR
// ============================================================
function QuotePage({quotes,setQuotes,clients,products,setProducts,brands,families,db,notify,fmt,fmtK}) {
  const [tab,setTab]=useState("new");
  const [selClient,setSelClient]=useState("");
  const [selBrand,setSelBrand]=useState("");
  const [lines,setLines]=useState([]);
  const [payCond,setPayCond]=useState("");
  const [includeIva,setIncludeIva]=useState(false);
  const [notes,setNotes]=useState("");
  const [newProdMode,setNewProdMode]=useState(false);
  const [newProd,setNewProd]=useState({name:"",sku:""});
  const [hasDraft,setHasDraft]=useState(false);

  // AUTO-SAVE: guarda borrador en localStorage cada vez que cambia algo
  useEffect(()=>{
    if(tab!=="new")return;
    if(lines.length===0&&!selClient&&!notes)return; // nada que guardar
    const draft={selClient,selBrand,lines,payCond,includeIva,notes,ts:Date.now()};
    try{localStorage.setItem("quote_draft",JSON.stringify(draft));}catch(e){}
  },[selClient,selBrand,lines,payCond,includeIva,notes,tab]);

  // Cargar draft al montar
  useEffect(()=>{
    try{
      const raw=localStorage.getItem("quote_draft");
      if(raw){
        const d=JSON.parse(raw);
        if(d&&d.lines&&d.lines.length>0)setHasDraft(true);
      }
    }catch(e){}
  },[]);

  const restoreDraft=()=>{
    try{
      const d=JSON.parse(localStorage.getItem("quote_draft")||"{}");
      setSelClient(d.selClient||"");setSelBrand(d.selBrand||"");setLines(d.lines||[]);
      setPayCond(d.payCond||"");setIncludeIva(!!d.includeIva);setNotes(d.notes||"");
      setHasDraft(false);notify("Borrador restaurado");
    }catch(e){notify("Error al restaurar","error");}
  };

  const discardDraft=()=>{
    try{localStorage.removeItem("quote_draft");}catch(e){}
    setHasDraft(false);
  };

  const brandProds=selBrand?products.filter(p=>p.brandId===selBrand):products;
  const cl=clients.find(c=>c.id===selClient);
  const br=brands.find(b=>b.id===selBrand);

  const addLine=(productId)=>{
    const p=products.find(x=>x.id===productId);if(!p)return;
    if(lines.find(l=>l.productId===productId)){notify("Producto ya agregado","error");return;}
    setLines([...lines,{productId,name:p.name,sku:p.sku||"",qty:1,basePrice:p.price||p.precioLista||0,priceType:"manual",adjustment:0,finalPrice:p.price||p.precioLista||0}]);
  };

  const updateLine=(idx,field,value)=>{
    const nl=[...lines];const l={...nl[idx]};l[field]=value;
    // Recalculate final price
    if(field==="priceType"||field==="adjustment"||field==="basePrice"){
      if(l.priceType==="markup") l.finalPrice=Math.round(l.basePrice*(1+l.adjustment/100));
      else if(l.priceType==="descuento") l.finalPrice=Math.round(l.basePrice*(1-l.adjustment/100));
      else l.finalPrice=l.basePrice;
    }
    if(field==="finalPrice") l.priceType="manual";
    nl[idx]=l;setLines(nl);
  };

  const removeLine=(idx)=>setLines(lines.filter((_,i)=>i!==idx));

  const subtotal=lines.reduce((s,l)=>s+l.qty*l.finalPrice,0);
  const iva=includeIva?Math.round(subtotal*0.21):0;
  const total=subtotal+iva;

  const createNewProd=async()=>{
    if(!newProd.name||!selBrand){notify("Nombre y marca requeridos","error");return;}
    try{const r=await db.addProduct({name:newProd.name,sku:newProd.sku||"",brandId:selBrand,precioLista:0,status:"Disponible"});
      if(r){setProducts(prev=>[...prev,{id:r.id,name:newProd.name,sku:newProd.sku,brandId:selBrand,price:0,status:"Disponible"}]);
        addLine(r.id);setNewProdMode(false);setNewProd({name:"",sku:""});notify("Producto creado y agregado");}}
    catch(e){notify("Error creando producto","error");}
  };

  const saveQuote=async()=>{
    if(!selClient){notify("Selecciona un cliente","error");return;}
    if(!lines.length){notify("Agrega al menos un producto","error");return;}
    const q={clientId:selClient,brandId:selBrand,date:new Date().toISOString().split("T")[0],status:"cotizada",
      paymentCondition:payCond,includeIva,notes,items:lines.map(l=>({productId:l.productId,qty:l.qty,basePrice:l.basePrice,priceType:l.priceType,adjustment:l.adjustment,finalPrice:l.finalPrice}))};
    try{const r=await db.addQuote(q);if(r)q.id=r.id;setQuotes(prev=>[q,...prev]);notify("Cotizacion guardada");
      setLines([]);setSelClient("");setSelBrand("");setPayCond("");setNotes("");
      try{localStorage.removeItem("quote_draft");}catch(e){}}
    catch(e){notify("Error guardando","error");}
  };

  const generatePDF=(quote)=>{
    const qcl=clients.find(c=>c.id===(quote?.clientId||selClient));
    const qbr=brands.find(b=>b.id===(quote?.brandId||selBrand));
    const qlines=quote?.items?(quote.items||[]).map(i=>{const p=products.find(x=>x.id===i.productId);return{...i,name:p?.name||"?",sku:p?.sku||""};})
      :lines;
    const qsub=qlines.reduce((s,l)=>s+l.qty*l.finalPrice,0);
    const qiva=(quote?.includeIva||includeIva)?Math.round(qsub*0.21):0;
    const qtot=qsub+qiva;
    const qpay=quote?.paymentCondition||payCond;
    const qnotes=quote?.notes||notes;
    const qdate=quote?.date||new Date().toISOString().split("T")[0];
    const fmtP=n=>"$ "+n.toLocaleString("es-AR");

    const w=window.open("","_blank");
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Cotizacion - ${qcl?.name||""}</title>
    <style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:'Helvetica Neue',Arial,sans-serif;color:#1a1a2e;padding:40px;max-width:800px;margin:0 auto}
    .header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:30px;padding-bottom:20px;border-bottom:3px solid #D97706}
    .logo{width:70px;height:70px;background:linear-gradient(135deg,#0F172A,#1E293B);border-radius:14px;display:flex;align-items:center;justify-content:center;color:white;font-size:28px;font-weight:800;letter-spacing:-1px;font-family:'Helvetica Neue',Arial,sans-serif}
    .myinfo{text-align:right}.myname{font-size:22px;font-weight:800;color:#0F172A;letter-spacing:0.5px}.myrole{font-size:13px;color:#D97706;font-weight:600;margin:2px 0 6px}.mycontact{font-size:12px;color:#64748B;line-height:1.6}
    .brand-banner{background:linear-gradient(135deg,#0F172A,#1E293B);color:white;padding:18px 24px;border-radius:10px;margin-bottom:20px}
    .brand-banner h2{font-size:18px;font-weight:700}.brand-banner .sub{font-size:12px;color:#94A3B8;margin-top:4px}
    .meta{display:flex;gap:30px;margin-bottom:20px;font-size:13px;color:#475569}.meta b{color:#0F172A}
    table{width:100%;border-collapse:collapse;margin-bottom:20px;font-size:13px}
    th{text-align:left;padding:10px 12px;border-bottom:2px solid #E2E8F0;color:#64748B;font-size:11px;text-transform:uppercase;letter-spacing:0.5px}
    td{padding:9px 12px;border-bottom:1px solid #F1F5F9}
    .sku{font-family:monospace;color:#D97706;font-size:11px}.prodname{font-weight:600}
    .totals{margin-top:10px;text-align:right;font-size:14px;line-height:2}
    .totals .grand{font-size:20px;font-weight:800;color:#0F172A;border-top:2px solid #0F172A;padding-top:6px;margin-top:4px}
    .notes{background:#F8FAFC;padding:14px 18px;border-radius:8px;font-size:12.5px;color:#475569;margin-top:16px;border-left:3px solid #D97706}
    .footer{margin-top:30px;text-align:center;font-size:11px;color:#94A3B8;border-top:1px solid #E2E8F0;padding-top:14px}
    @media print{body{padding:20px}}</style></head><body>
    <div class="header">
      <div style="display:flex;align-items:center;gap:16px">
        <div class="logo">GG</div>
        <div><div class="myname">GUIDO A. GAZZE</div><div class="myrole">Representaciones</div></div>
      </div>
      <div class="myinfo"><div class="mycontact">${String.fromCharCode(128241)} 3794 270163<br>${String.fromCharCode(9993)} guidogazze@ggazze.com</div></div>
    </div>
    <div class="brand-banner"><h2>Cotizacion ${qbr?.name||""}</h2><div class="sub">${qcl?.name||""} ${String.fromCharCode(8212)} ${qdate}</div></div>
    <div class="meta"><div><b>Cliente:</b> ${qcl?.name||""}</div><div><b>Condicion:</b> ${qpay||"A convenir"}</div><div><b>Fecha:</b> ${qdate}</div></div>
    <table><thead><tr><th>SKU</th><th>Producto</th><th style="text-align:center">Cant</th><th style="text-align:right">Precio Unit.</th>${qlines.some(l=>l.adjustment)?'<th style="text-align:center">Ajuste</th>':''}<th style="text-align:right">Subtotal</th></tr></thead>
    <tbody>${qlines.map(l=>`<tr><td class="sku">${l.sku||"-"}</td><td class="prodname">${l.name}</td><td style="text-align:center">${l.qty}</td><td style="text-align:right">${fmtP(l.finalPrice)}</td>${qlines.some(x=>x.adjustment)?`<td style="text-align:center;color:${l.priceType==="descuento"?"#DC2626":"#059669"}">${l.adjustment?((l.priceType==="descuento"?"-":"+")+l.adjustment+"%"):"-"}</td>`:""}<td style="text-align:right;font-weight:600">${fmtP(l.qty*l.finalPrice)}</td></tr>`).join("")}</tbody></table>
    <div class="totals">
      <div>Subtotal: <b>${fmtP(qsub)}</b></div>
      ${qiva?`<div>IVA 21%: <b>${fmtP(qiva)}</b></div>`:""}
      <div class="grand">TOTAL: ${fmtP(qtot)}</div>
    </div>
    ${qnotes?`<div class="notes"><b>Observaciones:</b> ${qnotes}</div>`:""}
    <div class="footer">GUIDO A. GAZZE - Representaciones | Tel: 3794 270163 | guidogazze@ggazze.com</div>
    </body></html>`);
    w.document.close();
    setTimeout(()=>w.print(),500);
  };

  const updateStatus=async(quote,newStatus)=>{
    try{await db.updateQuoteStatus(quote.id,newStatus);
      setQuotes(prev=>prev.map(q=>q.id===quote.id?{...q,status:newStatus}:q));notify(`Estado: ${newStatus}`);}
    catch(e){notify("Error actualizando","error");}
  };

  const statusColors={cotizada:"#D97706",confirmada:"#2563EB",pedido:"#059669",entregada:"#7C3AED",cancelada:"#DC2626"};
  const statusFlow=["cotizada","confirmada","pedido","entregada"];
  const is={padding:"6px 10px",borderRadius:6,border:"1px solid #E2E8F0",fontSize:12.5,outline:"none"};

  return <div>
    <PageTitle sub="Genera cotizaciones profesionales en PDF">Cotizador</PageTitle>
    <div style={{display:"flex",gap:4,marginBottom:16,background:"#F1F5F9",padding:4,borderRadius:10,width:"fit-content"}}>
      <button onClick={()=>setTab("new")} style={{padding:"8px 18px",border:"none",borderRadius:8,cursor:"pointer",background:tab==="new"?"white":"transparent",color:tab==="new"?"#0F172A":"#64748B",fontWeight:tab==="new"?600:400,fontSize:13}}>Nueva Cotizacion</button>
      <button onClick={()=>setTab("pipeline")} style={{padding:"8px 18px",border:"none",borderRadius:8,cursor:"pointer",background:tab==="pipeline"?"white":"transparent",color:tab==="pipeline"?"#0F172A":"#64748B",fontWeight:tab==="pipeline"?600:400,fontSize:13}}>Pipeline ({quotes.length})</button>
    </div>

    {tab==="new"&&<div>
      {hasDraft&&<Card style={{marginBottom:14,background:"#FEF3C7",borderLeft:"4px solid #D97706"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,flexWrap:"wrap"}}>
          <div>
            <div style={{fontSize:13,fontWeight:700,color:"#92400E"}}>📝 Tenés un borrador sin terminar</div>
            <div style={{fontSize:11.5,color:"#92400E",marginTop:2}}>Se guardó automáticamente de una sesión anterior</div>
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={restoreDraft} style={{padding:"8px 16px",background:"#D97706",color:"white",border:"none",borderRadius:6,fontWeight:600,fontSize:12,cursor:"pointer"}}>Restaurar</button>
            <button onClick={discardDraft} style={{padding:"8px 16px",background:"white",color:"#64748B",border:"1px solid #E2E8F0",borderRadius:6,fontWeight:600,fontSize:12,cursor:"pointer"}}>Descartar</button>
          </div>
        </div>
      </Card>}
      <Card style={{marginBottom:14}}><div style={{display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
        <SearchSelect value={selClient} onChange={v=>setSelClient(v)} placeholder="Cliente..." style={{minWidth:240}} options={clients.map(c=>({value:c.id,label:c.name}))}/>
        <SearchSelect value={selBrand} onChange={v=>setSelBrand(v)} placeholder="Marca..." style={{minWidth:180}} options={brands.map(b=>({value:b.id,label:b.name}))}/>
        <input value={payCond} onChange={e=>setPayCond(e.target.value)} placeholder="Condicion de pago (ej: 60/90 dias)" style={{...is,minWidth:220}}/>
        <label style={{display:"flex",alignItems:"center",gap:4,fontSize:12,cursor:"pointer"}}><input type="checkbox" checked={includeIva} onChange={e=>setIncludeIva(e.target.checked)}/> Incluir IVA 21%</label>
      </div></Card>

      <Card style={{marginBottom:14}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
          <h3 style={{fontSize:14,fontWeight:600}}>Productos</h3>
          <div style={{display:"flex",gap:8}}>
            <SearchSelect value="" onChange={v=>{addLine(v);}} placeholder="Agregar producto..." style={{minWidth:280}}
              options={brandProds.map(p=>({value:p.id,label:`[${p.sku||"?"}] ${p.name}`}))}/>
            <button onClick={()=>setNewProdMode(!newProdMode)} style={{padding:"6px 14px",fontSize:12,border:"1px solid #D97706",borderRadius:6,background:newProdMode?"#D97706":"white",color:newProdMode?"white":"#D97706",cursor:"pointer",fontWeight:600,whiteSpace:"nowrap"}}>+ Nuevo</button>
          </div></div>
        {newProdMode&&<div style={{display:"flex",gap:8,marginBottom:12,padding:"10px 12px",background:"#FFFBEB",borderRadius:8}}>
          <input placeholder="Nombre producto" value={newProd.name} onChange={e=>setNewProd({...newProd,name:e.target.value})} style={{...is,flex:1}}/>
          <input placeholder="SKU" value={newProd.sku} onChange={e=>setNewProd({...newProd,sku:e.target.value})} style={{...is,width:120}}/>
          <button onClick={createNewProd} style={{padding:"6px 14px",background:"#059669",color:"white",border:"none",borderRadius:6,fontSize:12,fontWeight:600,cursor:"pointer"}}>Crear</button>
        </div>}
        {lines.length>0?<div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:12.5}}>
          <thead><tr>
            <th style={{textAlign:"left",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>SKU</th>
            <th style={{textAlign:"left",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11}}>Producto</th>
            <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11,width:60}}>Cant</th>
            <th style={{textAlign:"right",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11,width:110}}>Precio Base</th>
            <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11,width:150}}>Tipo Ajuste</th>
            <th style={{textAlign:"center",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11,width:70}}>%</th>
            <th style={{textAlign:"right",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#D97706",fontSize:11,width:110}}>Precio Final</th>
            <th style={{textAlign:"right",padding:"8px",borderBottom:"2px solid #E2E8F0",color:"#64748B",fontSize:11,width:110}}>Subtotal</th>
            <th style={{width:30}}></th></tr></thead>
          <tbody>{lines.map((l,i)=><tr key={i} style={{borderBottom:"1px solid #F1F5F9"}}>
            <td style={{padding:"6px 8px",fontFamily:"monospace",color:"#D97706",fontSize:11}}>{l.sku||"-"}</td>
            <td style={{padding:"6px 8px",fontWeight:600}}>{l.name}</td>
            <td style={{padding:"4px"}}><input type="number" min="1" value={l.qty} onChange={e=>updateLine(i,"qty",parseInt(e.target.value)||1)} style={{width:50,padding:"3px",borderRadius:4,border:"1px solid #E2E8F0",textAlign:"center",fontSize:12}}/></td>
            <td style={{padding:"4px"}}><input type="number" value={l.basePrice} onChange={e=>updateLine(i,"basePrice",parseFloat(e.target.value)||0)} style={{width:95,padding:"3px",borderRadius:4,border:"1px solid #E2E8F0",textAlign:"right",fontSize:12}}/></td>
            <td style={{padding:"4px",textAlign:"center"}}><select value={l.priceType} onChange={e=>updateLine(i,"priceType",e.target.value)} style={{padding:"3px 6px",borderRadius:4,border:"1px solid #E2E8F0",fontSize:11.5}}>
              <option value="manual">Precio manual</option><option value="markup">Markup +%</option><option value="descuento">Descuento -%</option></select></td>
            <td style={{padding:"4px"}}>{l.priceType!=="manual"&&<input type="number" value={l.adjustment} onChange={e=>updateLine(i,"adjustment",parseFloat(e.target.value)||0)} style={{width:55,padding:"3px",borderRadius:4,border:"1px solid #E2E8F0",textAlign:"center",fontSize:12}}/>}</td>
            <td style={{padding:"4px"}}><input type="number" value={l.finalPrice} onChange={e=>updateLine(i,"finalPrice",parseFloat(e.target.value)||0)} style={{width:95,padding:"3px",borderRadius:4,border:"1px solid #E2E8F0",textAlign:"right",fontSize:12,fontWeight:600,color:"#D97706"}}/></td>
            <td style={{padding:"6px 8px",textAlign:"right",fontWeight:600,color:"#059669"}}>{fmt(l.qty*l.finalPrice)}</td>
            <td style={{padding:"4px"}}><button onClick={()=>removeLine(i)} style={{border:"none",background:"none",color:"#DC2626",cursor:"pointer",fontSize:14}}>{String.fromCharCode(10005)}</button></td>
          </tr>)}</tbody></table></div>
        :<div style={{textAlign:"center",padding:30,color:"#94A3B8"}}>Selecciona marca y agrega productos</div>}
      </Card>

      {lines.length>0&&<Card style={{marginBottom:14}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"start"}}>
          <div><input value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Observaciones..." style={{...is,width:400,marginBottom:8}}/></div>
          <div style={{textAlign:"right",fontSize:14}}>
            <div style={{marginBottom:4}}>Subtotal: <b>{fmt(subtotal)}</b></div>
            {includeIva&&<div style={{marginBottom:4}}>IVA 21%: <b>{fmt(iva)}</b></div>}
            <div style={{fontSize:20,fontWeight:800,color:"#0F172A",borderTop:"2px solid #0F172A",paddingTop:6}}>TOTAL: {fmt(total)}</div>
          </div></div>
        <div style={{display:"flex",gap:10,marginTop:14}}>
          <button onClick={()=>generatePDF(null)} style={{padding:"10px 24px",background:"#0F172A",color:"white",border:"none",borderRadius:8,fontWeight:600,fontSize:14,cursor:"pointer"}}>Descargar PDF</button>
          <button onClick={saveQuote} style={{padding:"10px 24px",background:"#059669",color:"white",border:"none",borderRadius:8,fontWeight:600,fontSize:14,cursor:"pointer"}}>Guardar Cotizacion</button>
        </div>
      </Card>}
    </div>}

    {tab==="pipeline"&&<div>
      {quotes.length===0?<Card style={{textAlign:"center",padding:40}}><div style={{fontSize:16,fontWeight:600,color:"#94A3B8"}}>Sin cotizaciones guardadas</div></Card>
      :quotes.map((q,idx)=>{const qcl=clients.find(c=>c.id===q.clientId);const qbr=brands.find(b=>b.id===q.brandId);
        const qtot=(q.items||[]).reduce((s,i)=>s+i.qty*i.finalPrice,0);const sidx=statusFlow.indexOf(q.status);
        return <Card key={idx} style={{marginBottom:10,borderLeft:`4px solid ${statusColors[q.status]||"#94A3B8"}`}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <div><div style={{fontSize:15,fontWeight:700}}>{qcl?.name||"?"} {qbr?`- ${qbr.name}`:""}</div>
              <div style={{fontSize:12,color:"#64748B"}}>{q.date} | {(q.items||[]).length} productos | {q.paymentCondition||"Sin condicion"}</div></div>
            <div style={{display:"flex",alignItems:"center",gap:10}}>
              <span style={{fontSize:18,fontWeight:700,color:"#059669"}}>{fmt(qtot)}</span>
              <Badge color={statusColors[q.status]}>{q.status?.toUpperCase()}</Badge></div></div>
          <div style={{display:"flex",gap:6,marginTop:10}}>
            {sidx<statusFlow.length-1&&<button onClick={()=>updateStatus(q,statusFlow[sidx+1])} style={{padding:"5px 12px",fontSize:12,background:statusColors[statusFlow[sidx+1]],color:"white",border:"none",borderRadius:6,cursor:"pointer",fontWeight:600}}>Pasar a {statusFlow[sidx+1]}</button>}
            {q.status!=="cancelada"&&<button onClick={()=>updateStatus(q,"cancelada")} style={{padding:"5px 12px",fontSize:12,border:"1px solid #DC2626",borderRadius:6,background:"white",color:"#DC2626",cursor:"pointer"}}>Cancelar</button>}
            <button onClick={()=>generatePDF(q)} style={{padding:"5px 12px",fontSize:12,border:"1px solid #0F172A",borderRadius:6,background:"white",color:"#0F172A",cursor:"pointer",fontWeight:600}}>PDF</button>
          </div>
        </Card>;})}</div>}
  </div>;
}


// ============================================================
// DATOS MAESTROS (ABM + Price List Importer)
// ============================================================
function MaestrosPage({brands,setBrands,families,setFamilies,products,setProducts,clients,setClients,db,notify,fmt,loadData}) {
  const [tab,setTab]=useState("products");
  const [form,setForm]=useState({});
  const [edit,setEdit]=useState(null);
  const [showForm,setShowForm]=useState(false);
  const [plLoading,setPlLoading]=useState(false);
  const [plPreview,setPlPreview]=useState(null);
  const [drag,setDrag]=useState(false);
  const [confirmClear,setConfirmClear]=useState(false);

  const reset=()=>{setForm({});setEdit(null);setShowForm(false);};
  const is={padding:"8px 12px",borderRadius:8,border:"1px solid #E2E8F0",fontSize:13,color:"#1E293B",background:"white",width:"100%",outline:"none"};
  const bp={padding:"8px 20px",background:"#059669",color:"white",border:"none",borderRadius:8,fontWeight:600,fontSize:13,cursor:"pointer"};

  // Save handlers
  const saveBrand=async()=>{if(!form.name?.trim()){notify("Nombre requerido","error");return;}
    if(edit){setBrands(brands.map(b=>b.id===edit.id?{...b,name:form.name,isCompetition:!!form.isCompetition}:b));try{await SB.update("brands",{name:form.name,is_competition:!!form.isCompetition},`id=eq.${edit.id}`);}catch(e){notify("Error actualizando marca","error");}}
    else{try{const r=await db.addBrand(form.name,!!form.isCompetition);setBrands(prev=>[...prev,{id:r.id,name:r.name,isCompetition:!!r.is_competition}]);}catch(e){notify("Error: "+e.message,"error");return;}}
    notify(edit?"Marca actualizada":"Marca agregada");reset();};

  const saveFamily=async()=>{if(!form.name?.trim()||!form.brandId){notify("Nombre y marca requeridos","error");return;}
    if(edit){setFamilies(families.map(f=>f.id===edit.id?{...f,...form}:f));try{await SB.update("families",{name:form.name,brand_id:form.brandId},`id=eq.${edit.id}`);}catch(e){notify("Error actualizando familia","error");}}
    else{try{const r=await db.addFamily(form.name,form.brandId);setFamilies(prev=>[...prev,{id:r.id,name:r.name,brandId:form.brandId}]);}catch(e){notify("Error: "+e.message,"error");return;}}
    notify(edit?"Familia actualizada":"Familia agregada");reset();};

  const saveProduct=async()=>{if(!form.name?.trim()||!form.brandId){notify("Nombre y marca requeridos","error");return;}
    const p={...form,price:mainPrice(form)};
    if(edit){setProducts(products.map(x=>x.id===edit.id?{...x,...p}:x));try{await db.updateProduct(edit.id,p);}catch(e){notify("Error actualizando producto","error");}}
    else{try{const r=await db.addProduct(p);setProducts(prev=>[...prev,{...mapProduct(r)}]);}catch(e){notify("Error: "+e.message,"error");return;}}
    notify(edit?"Producto actualizado":"Producto agregado");reset();};

  const saveClient=async()=>{if(!form.name?.trim()){notify("Nombre requerido","error");return;}
    if(edit){setClients(clients.map(c=>c.id===edit.id?{...c,...form}:c));try{await db.updateClient(edit.id,form);}catch(e){notify("Error actualizando cliente","error");}}
    else{try{const r=await db.addClient(form);setClients(prev=>[...prev,mapClient(r)]);}catch(e){notify("Error: "+e.message,"error");return;}}
    notify(edit?"Cliente actualizado":"Cliente agregado");reset();};

  // PRICE LIST IMPORTER (PDF/Image only)
  const handlePriceList=async(file)=>{
    setPlLoading(true);setPlPreview(null);
    try{
      const b64=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result.split(",")[1]);r.onerror=()=>rej();r.readAsDataURL(file);});
      const mt=file.type||"image/jpeg";const isImg=mt.startsWith("image/");
      const block=isImg?{type:"image",source:{type:"base64",media_type:mt,data:b64}}:{type:"document",source:{type:"base64",media_type:"application/pdf",data:b64}};
      const existing=products.length>0?`\nProductos existentes: ${products.slice(0,80).map(p=>`[${p.sku||"?"}] ${p.name}`).join("; ")}`:"";

      const resp=await fetch("/api/claude",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({model:"claude-sonnet-4-20250514",max_tokens:16000,messages:[{role:"user",content:[block,
          {type:"text",text:`Sos un experto extrayendo datos de listas de precios de empresas argentinas de electrodomésticos.

TAREA: Extraé TODOS los productos con TODOS sus precios.

MAPEO DE COLUMNAS (CRÍTICO - LEER TODO):
- "COSTO SIN IVA" / "COSTO" / "COSTO NETO" / "PRECIO NETO" → precio_lista (es el precio que paga el vendedor, SIN IVA)
- "COSTO SIN IVA X PROD" / "COSTO CON DESC" → precio_lista (si ya tiene descuento aplicado, usá este)
- "PVP" / "PVP Regular" / "PVP MÍNIMO SUGERIDO" → pvp_regular (precio al público)
- "PVP Oferta" → pvp_oferta
- Bajo "REGULAR" o "CONDICION REGULAR" con "7/30/60 dias" → precio_regular_7d/30d/60d
- Bajo "ESTRATEGICOS" con "7/30/60 dias" → precio_estrategicos_7d/30d/60d
- Bajo "ESTRATEGICOS PLUS" con "7/30/60 dias" → precio_estrategicos_plus_7d/30d/60d

REGLA CLAVE: 
- Si hay MÚLTIPLES columnas de costo (ej: "COSTO SIN IVA" y "COSTO SIN IVA X PROD"), usá la que tenga el valor MÁS BAJO — esa es la que ya tiene descuentos aplicados.
- El precio_lista SIEMPRE es el COSTO más bajo disponible, NUNCA el PVP.
- Si la lista no tiene encabezados visibles (es continuación de otra página), las columnas siguen el mismo orden: código, descripción, unidades, código corto, costo base, PVP, stock, descuento, bonificación, COSTO FINAL. Usá el COSTO FINAL (último número antes del subtotal).

Precios argentinos: PUNTO=miles. "$516.128" = 516128. "$91.425,00" = 91425. SIEMPRE entero sin decimales.
Los costos son SIEMPRE más bajos que el PVP.
${existing}

JSON estricto (sin markdown, sin backticks):
{"empresa":"distribuidor","marca":"marca","productos":[{"codigo":"SKU","descripcion":"nombre","familia":"categoría","precio_lista":null,"pvp_regular":null,"pvp_oferta":null,"precio_regular_7d":null,"precio_regular_30d":null,"precio_regular_60d":null,"precio_estrategicos_7d":null,"precio_estrategicos_30d":null,"precio_estrategicos_60d":null,"precio_estrategicos_plus_7d":null,"precio_estrategicos_plus_30d":null,"precio_estrategicos_plus_60d":null,"ean":null,"status":"Disponible"}]}`}]}]})});

      const data=await resp.json();if(data.error){const em=data.error?.message||data.error?.type||(typeof data.error==="string"?data.error:JSON.stringify(data.error));throw new Error(em);}let txt=data.content?.map(i=>i.text||"").join("")||"";
      txt=txt.replace(/```json|```/g,"").trim();
      let parsed;
      try{parsed=JSON.parse(txt);}catch{
        const lb=txt.lastIndexOf("}");if(lb>0){let fix=txt.substring(0,lb+1);
          const ob=(fix.match(/\[/g)||[]).length-(fix.match(/\]/g)||[]).length;
          const oc=(fix.match(/\{/g)||[]).length-(fix.match(/\}/g)||[]).length;
          for(let i=0;i<ob;i++)fix+="]";for(let i=0;i<oc;i++)fix+="}";
          parsed=JSON.parse(fix);}else throw new Error("Respuesta vacía");}

      const newP=[],updP=[];let unch=0;
      const matchBrandId=brands.find(b=>b.name.toLowerCase()===((parsed.marca||"").toLowerCase()))?.id;
      const brandProds=matchBrandId?products.filter(ep=>ep.brandId===matchBrandId):products;
      (parsed.productos||[]).forEach(p=>{
        const np=p.precio_estrategicos_plus_7d||p.precio_estrategicos_7d||p.precio_regular_7d||p.precio_lista||p.pvp_oferta||p.pvp_regular||0;
        const ex=brandProds.find(ep=>(p.codigo&&ep.sku&&(ep.sku===p.codigo||ep.sku.includes(p.codigo)))||(p.ean&&ep.ean&&ep.ean===p.ean)||(p.descripcion&&ep.name&&ep.name.toLowerCase().substring(0,20)===p.descripcion.toLowerCase().substring(0,20)));
        if(ex){if(Math.abs((ex.price||0)-np)>1){updP.push({...p,existingId:ex.id,oldPrice:ex.price,newPrice:np});}else unch++;}
        else newP.push({...p,newPrice:np});});

      setPlPreview({brand:parsed.marca||"?",enterprise:parsed.empresa||"",newProducts:newP,updatedProducts:updP,unchangedCount:unch,raw:parsed.productos||[]});
      notify(`${newP.length} nuevos, ${updP.length} actualizados`);
    }catch(e){console.error(e);notify("Error: "+(e.message||"").substring(0,80),"error");}
    setPlLoading(false);
  };

  const confirmPL=async()=>{
    if(!plPreview)return;const{brand,newProducts,updatedProducts,raw}=plPreview;
    // Ensure brand
    let brandId=brands.find(b=>b.name.toLowerCase()===brand.toLowerCase())?.id;
    if(!brandId){try{const r=await db.addBrand(brand);brandId=r.id;setBrands(prev=>[...prev,{id:r.id,name:r.name}]);}catch{brandId=`b${Date.now()}`;}}
    // Ensure families
    const famIds={};
    for(const p of raw){if(p.familia&&!famIds[p.familia]){
      const ex=families.find(f=>f.name.toLowerCase()===p.familia.toLowerCase()&&f.brandId===brandId);
      if(ex){famIds[p.familia]=ex.id;}else{try{const r=await db.addFamily(p.familia,brandId);famIds[p.familia]=r.id;setFamilies(prev=>[...prev,{id:r.id,name:p.familia,brandId}]);}catch{famIds[p.familia]=`f${Date.now()}`;}}}}
    // Update existing
    for(const u of updatedProducts){
      const upd={precioLista:u.precio_lista,pvpRegular:u.pvp_regular,pvpOferta:u.pvp_oferta,
        precioRegular7d:u.precio_regular_7d,precioRegular30d:u.precio_regular_30d,precioRegular60d:u.precio_regular_60d,
        precioEstrategicos7d:u.precio_estrategicos_7d,precioEstrategicos30d:u.precio_estrategicos_30d,precioEstrategicos60d:u.precio_estrategicos_60d,
        precioEstrategicosPlus7d:u.precio_estrategicos_plus_7d,precioEstrategicosPlus30d:u.precio_estrategicos_plus_30d,precioEstrategicosPlus60d:u.precio_estrategicos_plus_60d,
        status:u.status};
      setProducts(prev=>prev.map(ep=>ep.id===u.existingId?{...ep,...upd,price:u.newPrice}:ep));
      try{await db.updateProduct(u.existingId,{...upd,name:u.descripcion,sku:u.codigo,brandId,familyId:famIds[u.familia]});}catch(e){notify("Error actualizando "+u.descripcion,"error");}}
    // Add new
    for(const p of newProducts){
      const np={name:p.descripcion||"",sku:p.codigo||"",ean:p.ean,brandId,familyId:famIds[p.familia]||null,
        precioLista:p.precio_lista,pvpRegular:p.pvp_regular,pvpOferta:p.pvp_oferta,
        precioRegular7d:p.precio_regular_7d,precioRegular30d:p.precio_regular_30d,precioRegular60d:p.precio_regular_60d,
        precioEstrategicos7d:p.precio_estrategicos_7d,precioEstrategicos30d:p.precio_estrategicos_30d,precioEstrategicos60d:p.precio_estrategicos_60d,
        precioEstrategicosPlus7d:p.precio_estrategicos_plus_7d,precioEstrategicosPlus30d:p.precio_estrategicos_plus_30d,precioEstrategicosPlus60d:p.precio_estrategicos_plus_60d,
        status:p.status||"Disponible"};
      try{const r=await db.addProduct(np);setProducts(prev=>[...prev,mapProduct(r)]);}catch(e){notify("Error con "+np.name,"error");}}
    notify(`✓ ${updatedProducts.length} actualizados, ${newProducts.length} nuevos`);setPlPreview(null);
  };

  const exportBackup=()=>{const d={brands,families,products,clients};const blob=new Blob([JSON.stringify(d,null,2)],{type:"application/json"});
    const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=`salesrep-backup-${new Date().toISOString().split("T")[0]}.json`;a.click();notify("Backup descargado");};

  const tabItems=[{id:"products",l:`📦 Productos (${products.length})`},{id:"brands",l:`🏢 Marcas (${brands.length})`},{id:"families",l:`📂 Familias (${families.length})`},{id:"clients",l:`👥 Clientes (${clients.length})`},{id:"data",l:"⚙️ Datos"}];

  return <div>
    <PageTitle sub="Marcas, productos, clientes y listas de precios">Datos Maestros</PageTitle>
    <div style={{display:"flex",gap:4,marginBottom:16,background:"#F1F5F9",padding:4,borderRadius:10,width:"fit-content",flexWrap:"wrap"}}>
      {tabItems.map(t=><button key={t.id} onClick={()=>{setTab(t.id);reset();setPlPreview(null);}} style={{padding:"8px 18px",border:"none",borderRadius:8,cursor:"pointer",background:tab===t.id?"white":"transparent",color:tab===t.id?"#0F172A":"#64748B",fontWeight:tab===t.id?600:400,fontSize:13,boxShadow:tab===t.id?"0 1px 3px rgba(0,0,0,.08)":"none"}}>{t.l}</button>)}</div>

    {/* PRODUCTS TAB with drag&drop importer */}
    {tab==="products"&&<>
      {!plPreview&&<Card style={{marginBottom:14,padding:0,overflow:"hidden"}}>
        <div onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)}
          onDrop={e=>{e.preventDefault();setDrag(false);e.dataTransfer.files[0]&&handlePriceList(e.dataTransfer.files[0]);}}
          onClick={!plLoading?()=>{const i=document.createElement("input");i.type="file";i.accept="image/*,.pdf";i.onchange=e=>e.target.files[0]&&handlePriceList(e.target.files[0]);i.click();}:undefined}
          style={{padding:"20px 24px",background:drag?"#EFF6FF":plLoading?"#F8FAFC":"white",border:drag?"2px dashed #2563EB":"2px dashed transparent",cursor:plLoading?"wait":"pointer",textAlign:"center"}}>
          {plLoading?<div><div style={{fontSize:24,marginBottom:6}}>⏳</div><div style={{fontSize:15,fontWeight:600,color:"#2563EB"}}>Procesando lista...</div></div>
          :<div><div style={{fontSize:24,marginBottom:6}}>📋</div><div style={{fontSize:15,fontWeight:600,color:"#334155"}}>Arrastrá un PDF o captura de lista de precios</div>
            <div style={{fontSize:12,color:"#94A3B8",marginTop:4}}>PDF, JPG, PNG • Detecta marca, códigos y TODOS los precios</div>
            <div style={{fontSize:11,color:"#92400E",background:"#FFFBEB",display:"inline-block",padding:"4px 10px",borderRadius:6,marginTop:8}}>Para Excel: guardalo como PDF o hacele captura</div></div>}
        </div>
        <div style={{padding:"8px 24px 12px",borderTop:"1px solid #F1F5F9"}}>
          <button onClick={()=>{reset();setShowForm(true);}} style={{fontSize:12,padding:"6px 14px",background:"#F1F5F9",color:"#64748B",border:"none",borderRadius:6,cursor:"pointer"}}>+ Agregar producto manual</button></div>
      </Card>}

      {/* Price list preview */}
      {plPreview&&<Card style={{marginBottom:14,borderLeft:"4px solid #2563EB"}}>
        <h3 style={{fontSize:15,fontWeight:700,marginBottom:4,color:"#2563EB"}}>📋 {plPreview.brand} {plPreview.enterprise?`(${plPreview.enterprise})`:""}</h3>
        <div style={{display:"flex",gap:12,marginBottom:14}}>
          <div style={{padding:"8px 14px",background:"#ECFDF5",borderRadius:8,fontSize:13}}><b style={{color:"#059669"}}>{plPreview.newProducts.length}</b> nuevos</div>
          <div style={{padding:"8px 14px",background:"#EFF6FF",borderRadius:8,fontSize:13}}><b style={{color:"#2563EB"}}>{plPreview.updatedProducts.length}</b> actualizados</div>
          <div style={{padding:"8px 14px",background:"#F8FAFC",borderRadius:8,fontSize:13}}><b style={{color:"#94A3B8"}}>{plPreview.unchangedCount}</b> sin cambios</div></div>

        {plPreview.updatedProducts.length>0&&<div style={{marginBottom:14}}><div style={{fontSize:13,fontWeight:600,color:"#2563EB",marginBottom:6}}>Actualizados:</div>
          <div style={{maxHeight:200,overflow:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}><thead><tr>
            <th style={{textAlign:"left",padding:"6px 8px",borderBottom:"1px solid #E2E8F0",color:"#64748B",fontSize:11}}>Producto</th>
            <th style={{textAlign:"right",padding:"6px 8px",borderBottom:"1px solid #E2E8F0",color:"#64748B",fontSize:11}}>Anterior</th>
            <th style={{textAlign:"right",padding:"6px 8px",borderBottom:"1px solid #E2E8F0",color:"#64748B",fontSize:11}}>Nuevo</th>
            <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"1px solid #E2E8F0",color:"#64748B",fontSize:11}}>Cambio</th></tr></thead>
          <tbody>{plPreview.updatedProducts.map((p,i)=>{const d=p.newPrice-p.oldPrice;const pct=p.oldPrice>0?((d/p.oldPrice)*100).toFixed(1):0;
            return<tr key={i} style={{borderBottom:"1px solid #F1F5F9"}}><td style={{padding:"6px 8px",fontWeight:500}}>{(p.descripcion||"").substring(0,50)}</td>
              <td style={{padding:"6px 8px",textAlign:"right",color:"#94A3B8",textDecoration:"line-through"}}>{fmt(p.oldPrice)}</td>
              <td style={{padding:"6px 8px",textAlign:"right",fontWeight:600,color:"#059669"}}>{fmt(p.newPrice)}</td>
              <td style={{padding:"6px 8px",textAlign:"center",fontSize:11.5,fontWeight:600,color:d>0?"#DC2626":"#059669"}}>{d>0?"↑":"↓"}{Math.abs(pct)}%</td></tr>;})}</tbody></table></div></div>}

        {plPreview.newProducts.length>0&&<div style={{marginBottom:14}}><div style={{fontSize:13,fontWeight:600,color:"#059669",marginBottom:6}}>Nuevos:</div>
          <div style={{maxHeight:300,overflow:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}><thead><tr>
            <th style={{textAlign:"left",padding:"6px 8px",borderBottom:"1px solid #E2E8F0",color:"#64748B",fontSize:11,width:70}}>Código</th>
            <th style={{textAlign:"left",padding:"6px 8px",borderBottom:"1px solid #E2E8F0",color:"#64748B",fontSize:11}}>Producto</th>
            <th style={{textAlign:"left",padding:"6px 8px",borderBottom:"1px solid #E2E8F0",color:"#64748B",fontSize:11}}>Familia</th>
            {(plPreview.newProducts[0]?.precio_estrategicos_7d||plPreview.newProducts[0]?.precio_regular_7d||plPreview.newProducts[0]?.precio_estrategicos_plus_7d)?<>
              <th style={{textAlign:"right",padding:"6px 8px",borderBottom:"1px solid #E2E8F0",color:"#94A3B8",fontSize:10}}>PVP</th>
              <th style={{textAlign:"right",padding:"6px 8px",borderBottom:"1px solid #E2E8F0",color:"#D97706",fontSize:10}}>7d</th>
              <th style={{textAlign:"right",padding:"6px 8px",borderBottom:"1px solid #E2E8F0",color:"#2563EB",fontSize:10}}>30d</th>
              <th style={{textAlign:"right",padding:"6px 8px",borderBottom:"1px solid #E2E8F0",color:"#059669",fontSize:10}}>60d</th></>
            :<th style={{textAlign:"right",padding:"6px 8px",borderBottom:"1px solid #E2E8F0",color:"#64748B",fontSize:11}}>Precio</th>}
            <th style={{textAlign:"center",padding:"6px 8px",borderBottom:"1px solid #E2E8F0",color:"#64748B",fontSize:11}}>Status</th></tr></thead>
          <tbody>{plPreview.newProducts.map((p,i)=>{const multi=p.precio_estrategicos_7d||p.precio_regular_7d||p.precio_estrategicos_plus_7d;
            const p7=p.precio_estrategicos_plus_7d||p.precio_estrategicos_7d||p.precio_regular_7d;
            const p30=p.precio_estrategicos_plus_30d||p.precio_estrategicos_30d||p.precio_regular_30d;
            const p60=p.precio_estrategicos_plus_60d||p.precio_estrategicos_60d||p.precio_regular_60d;
            return<tr key={i} style={{borderBottom:"1px solid #F1F5F9"}}>
              <td style={{padding:"5px 8px",fontFamily:"monospace",fontSize:11,color:"#D97706",fontWeight:600}}>{p.codigo||"—"}</td>
              <td style={{padding:"5px 8px",fontWeight:500,fontSize:11.5}}>{(p.descripcion||"").substring(0,45)}</td>
              <td style={{padding:"5px 8px",color:"#64748B",fontSize:11}}>{p.familia||"—"}</td>
              {multi?<><td style={{padding:"5px 8px",textAlign:"right",fontSize:11,color:"#94A3B8"}}>{p.pvp_oferta?fmt(p.pvp_oferta):p.pvp_regular?fmt(p.pvp_regular):"—"}</td>
                <td style={{padding:"5px 8px",textAlign:"right",fontSize:11,fontWeight:600,color:"#D97706"}}>{p7?fmt(p7):"—"}</td>
                <td style={{padding:"5px 8px",textAlign:"right",fontSize:11,fontWeight:600,color:"#2563EB"}}>{p30?fmt(p30):"—"}</td>
                <td style={{padding:"5px 8px",textAlign:"right",fontSize:11,fontWeight:600,color:"#059669"}}>{p60?fmt(p60):"—"}</td></>
              :<td style={{padding:"5px 8px",textAlign:"right",fontWeight:600,color:"#059669"}}>{fmt(p.newPrice)}</td>}
              <td style={{padding:"5px 8px",textAlign:"center"}}><span style={{fontSize:10,padding:"2px 6px",borderRadius:4,background:(p.status||"").includes("Disponible")?"#ECFDF5":"#FEF2F2",color:(p.status||"").includes("Disponible")?"#059669":"#DC2626"}}>{p.status||"—"}</span></td>
            </tr>;})}</tbody></table></div></div>}

        <div style={{display:"flex",gap:10}}>
          <button onClick={confirmPL} style={{padding:"10px 24px",background:"#059669",color:"white",border:"none",borderRadius:8,fontWeight:600,fontSize:14,cursor:"pointer"}}>✓ Confirmar</button>
          <button onClick={()=>setPlPreview(null)} style={{padding:"10px 24px",background:"#F1F5F9",color:"#64748B",border:"none",borderRadius:8,fontWeight:600,fontSize:13,cursor:"pointer"}}>✕ Descartar</button></div>
      </Card>}

      {/* Product filter & table */}
      <Card>
        <div style={{display:"flex",gap:4,marginBottom:14,flexWrap:"wrap",alignItems:"center"}}>
          <span style={{fontSize:12,color:"#94A3B8",marginRight:4}}>Marca:</span>
          <button onClick={()=>setForm({...form,fb:""})} style={{padding:"5px 12px",border:"1px solid #E2E8F0",borderRadius:6,cursor:"pointer",background:!form.fb?"#0F172A":"white",color:!form.fb?"white":"#64748B",fontSize:12}}>Todas ({products.length})</button>
          {brands.filter(b=>products.some(p=>p.brandId===b.id)).map(b=><button key={b.id} onClick={()=>setForm({...form,fb:b.id})} style={{padding:"5px 12px",border:"1px solid #E2E8F0",borderRadius:6,cursor:"pointer",background:form.fb===b.id?"#D97706":"white",color:form.fb===b.id?"white":"#64748B",fontSize:12}}>{b.name} ({products.filter(p=>p.brandId===b.id).length})</button>)}</div>
        <Tbl headers={["Producto","SKU","Marca","Familia","Precio","✏️"]}
          rows={products.filter(p=>!form.fb||p.brandId===form.fb).map(p=>[<b>{p.name}</b>,<span style={{fontFamily:"monospace",fontSize:12,color:"#D97706"}}>{p.sku||"—"}</span>,
            <Badge>{brands.find(b=>b.id===p.brandId)?.name||"—"}</Badge>,families.find(f=>f.id===p.familyId)?.name||"—",
            <span style={{fontWeight:600,color:"#059669"}}>{fmt(p.price)}</span>,
            <button onClick={()=>{setEdit(p);setForm(p);setShowForm(true);}} style={{background:"none",border:"none",color:"#D97706",fontSize:12,fontWeight:600,cursor:"pointer"}}>Editar</button>])}/>
      </Card>
    </>}

    {/* BRANDS TAB */}
    {tab==="brands"&&<><Card style={{marginBottom:14,display:"flex",gap:10,padding:"12px 20px"}}>
      <button onClick={()=>{reset();setShowForm(true);}} style={{...bp,background:"#D97706"}}>+ Agregar Marca</button></Card>
      <Card><Tbl headers={["Nombre","Tipo","Familias","Productos","✏️"]} rows={brands.map(b=>[<b>{b.name}</b>,b.isCompetition?<Badge color="#DC2626">Competencia</Badge>:<Badge color="#059669">Mi marca</Badge>,families.filter(f=>f.brandId===b.id).length,products.filter(p=>p.brandId===b.id).length,
        <button onClick={()=>{setEdit(b);setForm(b);setShowForm(true);}} style={{background:"none",border:"none",color:"#D97706",fontSize:12,fontWeight:600,cursor:"pointer"}}>Editar</button>])}/></Card></>}

    {/* FAMILIES TAB */}
    {tab==="families"&&<><Card style={{marginBottom:14,display:"flex",gap:10,padding:"12px 20px"}}>
      <button onClick={()=>{reset();setShowForm(true);}} style={{...bp,background:"#D97706"}}>+ Agregar Familia</button></Card>
      <Card><Tbl headers={["Nombre","Marca","Productos","✏️"]} rows={families.map(f=>[<b>{f.name}</b>,<Badge>{brands.find(b=>b.id===f.brandId)?.name||"—"}</Badge>,products.filter(p=>p.familyId===f.id).length,
        <button onClick={()=>{setEdit(f);setForm(f);setShowForm(true);}} style={{background:"none",border:"none",color:"#D97706",fontSize:12,fontWeight:600,cursor:"pointer"}}>Editar</button>])}/></Card></>}

    {/* CLIENTS TAB */}
    {tab==="clients"&&<><Card style={{marginBottom:14,display:"flex",gap:10,padding:"12px 20px"}}>
      <button onClick={()=>{reset();setShowForm(true);}} style={{...bp,background:"#D97706"}}>+ Agregar Cliente</button></Card>
      <Card><Tbl headers={["Cliente","Zona","Canal","Contacto","Condición","✏️"]} rows={clients.map(c=>[<b>{c.name}</b>,c.zone||"—",c.channel?<Badge>{c.channel}</Badge>:"—",c.contact||"—",
        <Badge color="#2563EB">{c.condicion||"Regular"}</Badge>,
        <button onClick={()=>{setEdit(c);setForm(c);setShowForm(true);}} style={{background:"none",border:"none",color:"#D97706",fontSize:12,fontWeight:600,cursor:"pointer"}}>Editar</button>])}/></Card></>}

    {/* DATA MANAGEMENT TAB */}
    {tab==="data"&&<div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
      <Card><h3 style={{fontSize:15,fontWeight:700,marginBottom:12}}>📥 Backup</h3>
        <button onClick={exportBackup} style={{padding:"12px 20px",background:"#059669",color:"white",border:"none",borderRadius:10,fontWeight:600,fontSize:14,cursor:"pointer",width:"100%",textAlign:"left"}}>💾 Descargar Backup JSON</button></Card>
      <Card><h3 style={{fontSize:15,fontWeight:700,marginBottom:12}}>🔄 Recargar</h3>
        <button onClick={loadData} style={{padding:"12px 20px",background:"#2563EB",color:"white",border:"none",borderRadius:10,fontWeight:600,fontSize:14,cursor:"pointer",width:"100%",textAlign:"left"}}>🔄 Recargar datos desde Supabase</button></Card>
      <Card style={{gridColumn:"1/-1"}}><h3 style={{fontSize:15,fontWeight:700,marginBottom:12}}>📊 Resumen</h3>
        <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:12}}>
          {[{l:"Marcas",c:brands.length,cl:"#D97706"},{l:"Familias",c:families.length,cl:"#2563EB"},{l:"Productos",c:products.length,cl:"#059669"},{l:"Clientes",c:clients.length,cl:"#7C3AED"}].map(x=>
            <div key={x.l} style={{padding:"12px 16px",background:`${x.cl}08`,borderRadius:10,borderLeft:`3px solid ${x.cl}`}}><div style={{fontSize:24,fontWeight:700,color:x.cl}}>{x.c}</div><div style={{fontSize:12,color:"#64748B"}}>{x.l}</div></div>)}</div></Card>
    </div>}

    {/* FORM MODAL */}
    {showForm&&<Card style={{position:"fixed",top:"50%",left:"50%",transform:"translate(-50%,-50%)",zIndex:100,width:500,maxHeight:"80vh",overflow:"auto",borderLeft:"4px solid #D97706",boxShadow:"0 20px 60px rgba(0,0,0,.2)"}}>
      <h3 style={{fontSize:14,fontWeight:700,marginBottom:12,color:"#D97706"}}>{edit?"✏️ Editar":"➕ Nuevo"} {tab==="brands"?"Marca":tab==="families"?"Familia":tab==="products"?"Producto":"Cliente"}</h3>
      {tab==="brands"&&<div>
        <label style={{fontSize:11.5,color:"#64748B"}}>Nombre</label><input style={is} value={form.name||""} onChange={e=>setForm({...form,name:e.target.value})}/>
        <label style={{display:"flex",alignItems:"center",gap:8,marginTop:12,cursor:"pointer",padding:"10px 12px",background:form.isCompetition?"#FEF2F2":"#F8FAFC",borderRadius:8,border:"1px solid "+(form.isCompetition?"#FCA5A5":"#E2E8F0")}}>
          <input type="checkbox" checked={!!form.isCompetition} onChange={e=>setForm({...form,isCompetition:e.target.checked})} style={{cursor:"pointer"}}/>
          <span style={{fontSize:13,fontWeight:600,color:form.isCompetition?"#DC2626":"#64748B"}}>Es marca de la competencia</span>
        </label>
        <div style={{fontSize:11,color:"#94A3B8",marginTop:6}}>Marcalo si esta marca es de la competencia (RCA, Samsung, etc) para distinguirla de las que vos representás</div>
      </div>}
      {tab==="families"&&<div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Nombre</label><input style={is} value={form.name||""} onChange={e=>setForm({...form,name:e.target.value})}/></div>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Marca</label><select style={is} value={form.brandId||""} onChange={e=>setForm({...form,brandId:e.target.value})}><option value="">—</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></div></div>}
      {tab==="products"&&<div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Nombre</label><input style={is} value={form.name||""} onChange={e=>setForm({...form,name:e.target.value})}/></div>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>SKU</label><input style={is} value={form.sku||""} onChange={e=>setForm({...form,sku:e.target.value})}/></div>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Marca</label><select style={is} value={form.brandId||""} onChange={e=>setForm({...form,brandId:e.target.value})}><option value="">—</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Familia</label><select style={is} value={form.familyId||""} onChange={e=>setForm({...form,familyId:e.target.value})}><option value="">—</option>{families.filter(f=>!form.brandId||f.brandId===form.brandId).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></div>
        <div style={{gridColumn:"1/-1",borderTop:"1px solid #E2E8F0",paddingTop:10,marginTop:4}}><div style={{fontSize:11,fontWeight:700,color:"#D97706",marginBottom:6}}>💰 Costo para comisiones</div></div>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Costo neto sin IVA <span style={{color:"#DC2626"}}>*</span></label><input type="number" style={is} value={form.costoNeto||""} onChange={e=>setForm({...form,costoNeto:parseFloat(e.target.value)||0})} placeholder="Costo real que pagás"/></div>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Precio lista (PVP sugerido)</label><input type="number" style={is} value={form.precioLista||""} onChange={e=>setForm({...form,precioLista:parseFloat(e.target.value)||0})}/></div>
      </div>}
      {tab==="clients"&&<div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Nombre</label><input style={is} value={form.name||""} onChange={e=>setForm({...form,name:e.target.value})}/></div>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Zona</label><input style={is} value={form.zone||""} onChange={e=>setForm({...form,zone:e.target.value})}/></div>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Canal</label><select style={is} value={form.channel||""} onChange={e=>setForm({...form,channel:e.target.value})}><option value="">—</option><option>Mayorista</option><option>Minorista</option><option>Online</option></select></div>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Contacto</label><input style={is} value={form.contact||""} onChange={e=>setForm({...form,contact:e.target.value})}/></div>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Teléfono</label><input style={is} value={form.phone||""} onChange={e=>setForm({...form,phone:e.target.value})}/></div>
        <div><label style={{fontSize:11.5,color:"#64748B"}}>Condición</label><select style={is} value={form.condicion||"Regular"} onChange={e=>setForm({...form,condicion:e.target.value})}><option>Regular</option><option>Estratégicos</option><option>Estratégicos Plus</option></select></div></div>}
      <div style={{display:"flex",gap:10,marginTop:14}}>
        <button onClick={tab==="brands"?saveBrand:tab==="families"?saveFamily:tab==="products"?saveProduct:saveClient} style={bp}>{edit?"💾 Guardar":"✓ Agregar"}</button>
        <button onClick={reset} style={{...bp,background:"#F1F5F9",color:"#64748B"}}>Cancelar</button></div>
    </Card>}
    {showForm&&<div onClick={reset} style={{position:"fixed",top:0,left:0,right:0,bottom:0,background:"rgba(0,0,0,.3)",zIndex:99}}/>}
  </div>;
}
