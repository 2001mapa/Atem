"use client";
import {useEffect,useMemo,useState} from "react";
import {ArrowLeft,ArrowRight,ArrowUpRight,Bell,Boxes,CalendarDays,ChartNoAxesCombined,Check,ChevronDown,ChevronRight,CircleDollarSign,Clock3,CreditCard,Download,Eye,FileSpreadsheet,Filter,Gem,HandCoins,Handshake,ImageIcon,Menu,Minus,MoreHorizontal,Plus,RotateCcw,Search,ShieldCheck,ShoppingBag,Trash2,TrendingUp,Truck,UploadCloud,Users,X} from "lucide-react";
import Clients from "./components/Clients";
type View="catalog"|"dashboard"|"clients"|"inventory"|"suppliers"; type Role="retail"|"wholesale";
type Product={id:number;name:string;subtitle:string;category:string;retail:number;wholesale:number;cost:number;stock:number;image:string;sku:string;description:string;details:readonly string[];featured?:boolean;beads?:boolean};
const VIEW_TITLES:Record<View,string>={catalog:"Catálogo",dashboard:"Inteligencia",clients:"Clientes",inventory:"Inventario",suppliers:"Proveedores"};
const money=(v:number)=>new Intl.NumberFormat("es-CO",{style:"currency",currency:"COP",maximumFractionDigits:0}).format(v);
const products:Product[]=[
{id:1,name:"Aretes Aura",subtitle:"Argollas clásicas",category:"Aretes",retail:89000,wholesale:59000,cost:38000,stock:2,image:"/products/aretes-aura.png",sku:"ARR-0241",description:"Argollas livianas con cierre italiano y acabado espejo. Una pieza versátil para usar todos los días.",details:["Oro laminado 18k","Diámetro 22 mm","Hipoalergénicos","Garantía de 6 meses"],featured:true},
{id:2,name:"Balín Liso 4 mm",subtitle:"Insumo por unidad",category:"Insumos",retail:1200,wholesale:850,cost:410,stock:1840,image:"/products/balines-4mm.png",sku:"BAL-0400",description:"Balín liso perforado para ensamble de pulseras, cadenas y accesorios. Acabado uniforme de alto brillo.",details:["Oro laminado 18k","Diámetro 4 mm","Perforación 1,2 mm","Pedido mínimo de 50 unidades"],beads:true},
{id:3,name:"Cadena Veneciana",subtitle:"45 centímetros",category:"Cadenas",retail:128000,wholesale:84000,cost:56000,stock:8,image:"/products/cadena-veneciana.png",sku:"CAD-0148",description:"Cadena de eslabón veneciano con estructura firme, brillo delicado y cierre tipo langosta.",details:["Oro laminado 18k","Largo 45 cm","Grosor 1,2 mm","Garantía de 6 meses"]},
{id:4,name:"Tops Corazón",subtitle:"Broche mariposa",category:"Tops",retail:68000,wholesale:45000,cost:30000,stock:10,image:"/products/tops-corazon.png",sku:"TOP-0184",description:"Tops de corazón pulido con volumen suave y broche mariposa. Livianos y cómodos para uso diario.",details:["Oro laminado 18k","Ancho 8 mm","Broche mariposa","Hipoalergénicos"]}];

function useLockBodyScroll(locked:boolean){
 useEffect(()=>{
  if(!locked)return;
  const html=document.documentElement,body=document.body;
  const prevHtml=html.style.overflow,prevBody=body.style.overflow;
  html.style.overflow="hidden";
  body.style.overflow="hidden";
  return()=>{html.style.overflow=prevHtml;body.style.overflow=prevBody};
 },[locked]);
}

export default function Home(){
 const[view,setView]=useState<View>("catalog"),[role,setRole]=useState<Role>("retail"),[cart,setCart]=useState<Record<number,number>>({}),[selected,setSelected]=useState<Product|null>(null),[cartOpen,setCartOpen]=useState(false),[mobileNav,setMobileNav]=useState(false);
 const unitPrice=(p:Product,q=cart[p.id]||1)=>p.beads?(q>=1000?600:q>=200?700:q>=50?780:role==="wholesale"?850:1200):role==="wholesale"?p.wholesale:p.retail;
 const total=useMemo(()=>products.reduce((s,p)=>s+(cart[p.id]||0)*unitPrice(p,cart[p.id]),0),[cart,role]); const items=Object.values(cart).reduce((a,b)=>a+b,0);
 const setQty=(p:Product,q:number)=>{const safe=p.beads&&q>0?Math.max(50,q):q;setCart(x=>({...x,[p.id]:Math.max(0,Math.min(p.stock,safe))}))}; const navigate=(v:View)=>{setView(v);setMobileNav(false);window.scrollTo({top:0,behavior:"smooth"})};
 useLockBodyScroll(Boolean(selected||cartOpen));
 return <main><Header view={view} navigate={navigate} mobileNav={mobileNav} setMobileNav={setMobileNav}/>
 <div className="view-stage" key={view}>
  {view==="catalog"&&<Catalog role={role} setRole={setRole} cart={cart} total={total} setQty={setQty} unitPrice={unitPrice} setSelected={setSelected}/>}
  {view==="dashboard"&&<Dashboard/>}{view==="clients"&&<Clients/>}{view==="inventory"&&<Inventory/>}{view==="suppliers"&&<SuppliersV2/>}
 </div>
 {view==="catalog"&&<button type="button" className={`cart-dock ${items?"visible":""}`} onClick={()=>setCartOpen(true)}><span><ShoppingBag/><i>{items}</i></span><div><small>Pedido en curso</small><b>{money(total)}</b></div><span>Ver carrito <ArrowRight/></span></button>}
 {selected&&<ProductDetail product={selected} role={role} qty={cart[selected.id]||0} onClose={()=>setSelected(null)} onQty={q=>setQty(selected,q)} onCart={()=>{setSelected(null);setCartOpen(true)}}/>}
 {cartOpen&&<CartDrawer cart={cart} role={role} total={total} unitPrice={unitPrice} onClose={()=>setCartOpen(false)} onQty={setQty}/>}
 </main>
}

function Header({view,navigate,mobileNav,setMobileNav}:{view:View,navigate:(v:View)=>void,mobileNav:boolean,setMobileNav:(v:boolean)=>void}){
 return <header className="topbar">
  <button type="button" className="mobile-menu" aria-label="Abrir menú de navegación" onClick={()=>setMobileNav(!mobileNav)}><Menu/></button>
  <button type="button" className="brand" aria-label="ATEM inicio" onClick={()=>navigate("catalog")}><span className="brand-mark"><Gem/></span><span className="brand-text"><b>ATEM</b><small>Oro laminado</small></span></button>
  <span className="mobile-view-title">{VIEW_TITLES[view]}</span>
  <nav className={mobileNav?"open":""} aria-label="Navegación principal">
   <button type="button" className={view==="catalog"?"active":""} onClick={()=>navigate("catalog")}><Gem strokeWidth={1.7}/><span>Catálogo</span></button>
   <button type="button" className={view==="dashboard"?"active":""} onClick={()=>navigate("dashboard")}><ChartNoAxesCombined strokeWidth={1.7}/><span>Inteligencia</span></button>
   <button type="button" className={view==="clients"?"active":""} onClick={()=>navigate("clients")}><Users strokeWidth={1.7}/><span>Clientes</span></button>
   <button type="button" className={view==="inventory"?"active":""} onClick={()=>navigate("inventory")}><Boxes strokeWidth={1.7}/><span>Inventario</span></button>
   <button type="button" className={view==="suppliers"?"active":""} onClick={()=>navigate("suppliers")}><Handshake strokeWidth={1.7}/><span>Proveedores</span></button>
  </nav>
  <div className="header-actions"><button type="button" className="header-search"><Search/> Buscar</button><button type="button" className="icon-button" aria-label="Notificaciones"><Bell/><i/></button><div className="avatar" aria-label="Perfil AM">AM</div></div>
 </header>
}

function Catalog({role,setRole,cart,total,setQty,unitPrice,setSelected}:{role:Role;setRole:(r:Role)=>void;cart:Record<number,number>;total:number;setQty:(p:Product,q:number)=>void;unitPrice:(p:Product,q?:number)=>number;setSelected:(p:Product)=>void}){
 const[category,setCategory]=useState("Todos");
 const categories=["Todos","Aretes","Cadenas","Tops","Insumos"];
 const visibleProducts=category==="Todos"?products:products.filter(p=>p.category===category);
 return <>
  <section className="catalog-hero">
   <div className="hero-banner">
    <div className="hero-copy"><span className="kicker">Colección esencial 2026</span><h1>Joyas que viven<br/>contigo</h1><p>Oro laminado de 18k seleccionado para conservar su brillo y acompañarte todos los días</p><button type="button" onClick={()=>document.getElementById("coleccion")?.scrollIntoView({behavior:"smooth"})}>Ver colección <ArrowRight/></button></div>
    <div className="hero-product"><img src="/products/aretes-aura.png" alt="Argollas doradas sobre piedra clara"/><span>Aretes Aura · Oro laminado 18k</span></div>
   </div>
   <div className="role-panel"><span>Vista de la demo</span><div><button type="button" className={role==="retail"?"on":""} onClick={()=>setRole("retail")}>Cliente detal</button><button type="button" className={role==="wholesale"?"on":""} onClick={()=>setRole("wholesale")}>Mayorista</button></div><small>{role==="retail"?"Catálogo público · precios al detal":"Acceso privado · precios por volumen"}</small></div>
  </section>
  {role==="retail"&&<div className="shipping-line"><Truck/><span>{total>=250000?"Tu pedido ya tiene envío gratis":<>Agrega <b>{money(250000-total)}</b> para obtener envío gratis</>}</span><div className="thin-progress"><i style={{width:`${Math.min(100,total/250000*100)}%`}}/></div><small>{Math.min(100,Math.round(total/250000*100))}%</small></div>}
  <section className="catalog-shell" id="coleccion"><div className="catalog-title"><div><span className="kicker">Catálogo</span><h2>{category==="Todos"?"Piezas disponibles":category}</h2><p>{visibleProducts.length} {visibleProducts.length===1?"referencia disponible":"referencias disponibles"}</p></div><div className="catalog-tools"><button type="button"><ArrowUpRight/> Más recientes</button></div></div>
   <div className="category-tabs" role="tablist" aria-label="Filtrar por categoría">{categories.map(item=><button type="button" role="tab" aria-selected={category===item} className={category===item?"active":""} onClick={()=>setCategory(item)} key={item}>{item}{item!=="Todos"&&<small>{products.filter(p=>p.category===item).length}</small>}</button>)}</div>
   <div className="product-grid compact-cards">{visibleProducts.map(p=>{const q=cart[p.id]||0,a=p.stock-q;return <article className="product-card" key={p.id}><button type="button" className="product-photo" onClick={()=>setSelected(p)} aria-label={`Ver detalle de ${p.name}`}><img src={p.image} alt={p.name}/>{p.featured&&<span className="editor-pick">Selección ATEM</span>}{a<=2&&<span className="scarcity">Solo quedan {a}</span>}<span className="quick-view"><Eye/> Ver detalle</span></button><div className="product-copy"><div className="product-meta"><span>{p.category}</span><span>{p.sku}</span></div><button type="button" className="product-name" onClick={()=>setSelected(p)}><h3>{p.name}</h3><p>{p.subtitle}</p></button><div className="price"><b>{money(unitPrice(p,q))}</b>{role==="wholesale"&&<small>precio mayorista</small>}</div>{p.beads?<><div className="tier-pricing"><span>Precio por volumen</span><div>{[50,200,300,1000].map(x=><button type="button" className={q===x?"on":""} onClick={()=>setQty(p,x)} key={x}>{x}</button>)}</div><small>Desde {money(600)} por unidad</small></div><div className="bead-cart-actions">{q>0&&<Qty qty={q} minus={()=>setQty(p,Math.max(50,q-1))} plus={()=>setQty(p,q+1)}/>}<button type="button" className="add" onClick={()=>setQty(p,q||50)}><ShoppingBag/>{q?`${q} en el carrito`:"Agregar 50 unidades"}</button></div></>:<div className="card-actions">{q>0&&<Qty qty={q} minus={()=>setQty(p,q-1)} plus={()=>setQty(p,q+1)}/>}<button type="button" className="add" onClick={()=>setQty(p,q+1)} disabled={!a}><ShoppingBag/> {q?"Agregar otra":"Agregar"}</button></div>}</div></article>})}</div>
  </section>
 </>
}

function Qty({qty,minus,plus}:{qty:number,minus:()=>void,plus:()=>void}){return <div className="qty"><button type="button" aria-label="Disminuir cantidad" onClick={minus}><Minus/></button><b>{qty}</b><button type="button" aria-label="Aumentar cantidad" onClick={plus}><Plus/></button></div>}

function ProductDetail({product,role,qty,onClose,onQty,onCart}:{product:Product;role:Role;qty:number;onClose:()=>void;onQty:(q:number)=>void;onCart:()=>void}){
 const minimum=product.beads?50:1;
 const[localQty,setLocalQty]=useState(Math.max(minimum,qty||minimum));
 const price=product.beads?(localQty>=1000?600:localQty>=200?700:780):role==="wholesale"?product.wholesale:product.retail;
 const setSafeQty=(value:number)=>setLocalQty(Math.max(minimum,Math.min(product.stock,value)));
 return <div className="overlay detail-overlay" onMouseDown={onClose}><section className="product-modal" role="dialog" aria-modal="true" aria-label={product.name} onMouseDown={e=>e.stopPropagation()}>
  <div className="sheet-handle" aria-hidden="true"><span/></div>
  <button type="button" className="close" aria-label="Cerrar detalle" onClick={onClose}><X/></button>
  <div className="detail-scroll">
   <div className="detail-image"><img src={product.image} alt={product.name}/><span>{product.stock-localQty} disponibles después de agregar</span></div>
   <div className="detail-copy"><span className="kicker">{product.category} · {product.sku}</span><h2>{product.name}</h2><p className="detail-subtitle">{product.subtitle}</p><div className="detail-price"><b>{money(price)}</b><span>por unidad</span></div><p className="description">{product.description}</p><ul>{product.details.map(d=><li key={d}><Check/>{d}</li>)}</ul>
    {product.beads&&<><div className="scale-table">{[["50–199",780],["200–999",700],["1.000+",600]].map(x=><div key={x[0]}><span>{x[0]}</span><b>{money(Number(x[1]))}</b></div>)}</div><div className="quick-amounts"><span>Cantidades rápidas</span><div>{[50,200,300,1000].map(value=><button type="button" className={localQty===value?"active":""} onClick={()=>setSafeQty(value)} key={value}>{value.toLocaleString("es-CO")}</button>)}</div></div></>}
    <label className="quantity-label">Cantidad {product.beads&&<small>Pedido mínimo: 50 unidades</small>}</label><Qty qty={localQty} minus={()=>setSafeQty(localQty-1)} plus={()=>setSafeQty(localQty+1)}/>
    <div className="detail-cta-bar"><button type="button" className="detail-add" onClick={()=>{onQty(localQty);onCart()}}><ShoppingBag/> Agregar {localQty.toLocaleString("es-CO")} · {money(price*localQty)}</button></div>
    <div className="detail-policies"><span><ShieldCheck/> Garantía ATEM</span><span><RotateCcw/> Cambios en 15 días</span></div>
   </div>
  </div>
 </section></div>
}

function CartDrawer({cart,role,total,unitPrice,onClose,onQty}:{cart:Record<number,number>,role:Role,total:number,unitPrice:(p:Product,q?:number)=>number,onClose:()=>void,onQty:(p:Product,q:number)=>void}){
 const active=products.filter(p=>(cart[p.id]||0)>0),shipping=role==="retail"&&total<250000?12000:0;
 return <div className="drawer-overlay" onMouseDown={onClose}><aside className="cart-drawer" role="dialog" aria-modal="true" aria-label="Carrito de pedido" onMouseDown={e=>e.stopPropagation()}>
  <div className="sheet-handle" aria-hidden="true"><span/></div>
  <header><div><span>Tu pedido</span><small>{active.length} referencias</small></div><button type="button" aria-label="Cerrar carrito" onClick={onClose}><X/></button></header>
  <div className="cart-items">{active.length?active.map(p=><div className="cart-item" key={p.id}><img src={p.image} alt={p.name}/><div><b>{p.name}</b><small>{p.subtitle}</small><strong>{money(unitPrice(p,cart[p.id]))}</strong><div className="cart-item-actions"><Qty qty={cart[p.id]} minus={()=>onQty(p,cart[p.id]-1)} plus={()=>onQty(p,cart[p.id]+1)}/><button type="button" className="remove-item" onClick={()=>onQty(p,0)} aria-label={`Eliminar ${p.name}`}><Trash2/> Eliminar</button></div></div></div>):<div className="empty-cart"><ShoppingBag/><h3>Tu carrito está vacío</h3><p>Agrega una pieza para empezar tu pedido</p><button type="button" onClick={onClose}>Volver al catálogo</button></div>}</div>
  {active.length>0&&<footer><div className="cart-shipping"><Truck/><span>{shipping?`Envío nacional estimado: ${money(shipping)}`:"Envío nacional incluido"}</span></div><div className="totals"><span>Subtotal <b>{money(total)}</b></span><span>Envío <b>{shipping?money(shipping):"Gratis"}</b></span><strong>Total <b>{money(total+shipping)}</b></strong></div><button type="button" className="checkout">Continuar por WhatsApp <ArrowRight/></button><small>El inventario queda reservado durante 15 minutos</small></footer>}
 </aside></div>
}

type PeriodKey="this-month"|"prev-month"|"last-3"|"last-6"|"this-year"|"custom";
type BiTab="resumen"|"canales"|"inventario";
type WholesaleClient={name:string;amount:number;orders:number};
type StaleItem={name:string;days:number;units:number;value:number;risk:"Alto"|"Medio"};
type PeriodData={
 key:PeriodKey;optionLabel:string;periodTitle:string;compareLabel:string;
 sales:number;salesDelta:string;freeProfit:number;profitDelta:string;
 marginPct:string;marginDelta:string;orders:number;ordersNote:string;
 wholesaleSales:number;retailSales:number;wholesaleMargin:number;retailMargin:number;
 marginDiffText:string;merchandise:number;expenses:number;
 trendTitle:string;trendSubtitle:string;trendMaxLabel:string;trendMidLabel:string;
 trendInsightBold:string;trendInsightRest:string;
 fullBars:number[];shortBars:{label:string;value:number;pct:number}[];
 topClients:WholesaleClient[];staleItems:StaleItem[];
};

const formatM=(v:number)=>{
 const m=v/1_000_000;
 const decimals=m<10?2:1;
 return `$${m.toLocaleString("es-CO",{minimumFractionDigits:decimals,maximumFractionDigits:decimals})}M`;
};

const PERIODS:PeriodData[]=[
 {
  key:"this-month",optionLabel:"Este mes",periodTitle:"Noviembre 2026",compareLabel:"frente a octubre",
  sales:30000000,salesDelta:"+12,8% vs octubre",freeProfit:4850000,profitDelta:"+6,4% frente al periodo anterior",
  marginPct:"16,2%",marginDelta:"+1,1 puntos",orders:184,ordersNote:"22 por entregar",
  wholesaleSales:15000000,retailSales:15000000,wholesaleMargin:32,retailMargin:48,
  marginDiffText:"Detal deja $2,4M más de margen con el mismo nivel de venta",
  merchandise:21200000,expenses:3950000,
  trendTitle:"Tendencia de ventas",trendSubtitle:"Últimas 6 semanas · millones COP",trendMaxLabel:"$50M",trendMidLabel:"$25M",
  trendInsightBold:"La venta creció 26%",trendInsightRest:"en cuatro semanas; el margen mayorista se mantuvo estable",
  fullBars:[18,22,19,26,24,31,29,35,38,36,43,48],
  shortBars:[{label:"S7",value:29,pct:58},{label:"S8",value:35,pct:70},{label:"S9",value:38,pct:76},{label:"S10",value:36,pct:72},{label:"S11",value:43,pct:86},{label:"S12",value:48,pct:96}],
  topClients:[
   {name:"Joyería Valentina",amount:4200000,orders:9},
   {name:"Accesorios Luna",amount:3150000,orders:7},
   {name:"Distribuciones Mía",amount:2480000,orders:6},
   {name:"Brillos del Caribe",amount:1920000,orders:5},
   {name:"Boutique Aurora",amount:1350000,orders:4}
  ],
  staleItems:[
   {name:"Tops Corazón",days:28,units:10,value:450000,risk:"Alto"},
   {name:"Tobillera Veneciana",days:21,units:6,value:378000,risk:"Medio"},
   {name:"Dije Estrella Mini",days:16,units:8,value:296000,risk:"Medio"}
  ]
 },
 {
  key:"prev-month",optionLabel:"Mes anterior",periodTitle:"Octubre 2026",compareLabel:"frente a septiembre",
  sales:26600000,salesDelta:"+5,2% vs septiembre",freeProfit:4560000,profitDelta:"+4,1% frente al periodo anterior",
  marginPct:"17,1%",marginDelta:"+0,4 puntos",orders:168,ordersNote:"Todos entregados",
  wholesaleSales:13800000,retailSales:12800000,wholesaleMargin:31,retailMargin:47,
  marginDiffText:"Detal dejó $1,7M más de margen aunque vendió menos volumen",
  merchandise:18440000,expenses:3600000,
  trendTitle:"Tendencia de ventas",trendSubtitle:"Últimas 6 semanas · millones COP",trendMaxLabel:"$45M",trendMidLabel:"$22M",
  trendInsightBold:"Octubre cerró estable",trendInsightRest:"con repunte en la última quincena por reposición mayorista",
  fullBars:[16,19,18,21,22,24,23,26,28,27,31,34],
  shortBars:[{label:"S1",value:23,pct:54},{label:"S2",value:26,pct:62},{label:"S3",value:28,pct:67},{label:"S4",value:27,pct:64},{label:"S5",value:31,pct:74},{label:"S6",value:34,pct:82}],
  topClients:[
   {name:"Joyería Valentina",amount:3850000,orders:8},
   {name:"Accesorios Luna",amount:2900000,orders:6},
   {name:"Distribuciones Mía",amount:2250000,orders:5},
   {name:"Brillos del Caribe",amount:1740000,orders:4},
   {name:"Boutique Aurora",amount:1210000,orders:4}
  ],
  staleItems:[
   {name:"Tops Corazón",days:24,units:11,value:495000,risk:"Alto"},
   {name:"Tobillera Veneciana",days:19,units:7,value:441000,risk:"Medio"},
   {name:"Dije Estrella Mini",days:14,units:8,value:296000,risk:"Medio"}
  ]
 },
 {
  key:"last-3",optionLabel:"Últimos 3 meses",periodTitle:"Sep – Nov 2026",compareLabel:"frente al trimestre anterior",
  sales:84200000,salesDelta:"+14,6% trimestral",freeProfit:13840000,profitDelta:"+9,2% frente al periodo anterior",
  marginPct:"16,4%",marginDelta:"+0,8 puntos",orders:518,ordersNote:"Promedio 173/mes",
  wholesaleSales:43800000,retailSales:40400000,wholesaleMargin:32,retailMargin:48,
  marginDiffText:"Detal dejó $5,4M más de margen en el trimestre",
  merchandise:58960000,expenses:11400000,
  trendTitle:"Tendencia de ventas",trendSubtitle:"Últimas 6 quincenas · millones COP",trendMaxLabel:"$18M",trendMidLabel:"$9M",
  trendInsightBold:"Crecimiento sostenido de 14,6%",trendInsightRest:"impulsado por pedidos recurrentes de 3 mayoristas",
  fullBars:[20,22,25,24,27,29,28,31,34,36,41,45],
  shortBars:[{label:"Sep 1",value:12,pct:62},{label:"Sep 2",value:13,pct:68},{label:"Oct 1",value:13,pct:70},{label:"Oct 2",value:14,pct:76},{label:"Nov 1",value:15,pct:84},{label:"Nov 2",value:17,pct:94}],
  topClients:[
   {name:"Joyería Valentina",amount:11900000,orders:25},
   {name:"Accesorios Luna",amount:9100000,orders:20},
   {name:"Distribuciones Mía",amount:7200000,orders:17},
   {name:"Brillos del Caribe",amount:5400000,orders:14},
   {name:"Boutique Aurora",amount:3950000,orders:11}
  ],
  staleItems:[
   {name:"Tops Corazón",days:28,units:10,value:450000,risk:"Alto"},
   {name:"Tobillera Veneciana",days:21,units:6,value:378000,risk:"Medio"},
   {name:"Dije Estrella Mini",days:16,units:8,value:296000,risk:"Medio"}
  ]
 },
 {
  key:"last-6",optionLabel:"Últimos 6 meses",periodTitle:"Jun – Nov 2026",compareLabel:"frente al semestre anterior",
  sales:161500000,salesDelta:"+18,4% semestral",freeProfit:26480000,profitDelta:"+11,5% frente al periodo anterior",
  marginPct:"16,4%",marginDelta:"+1,2 puntos",orders:992,ordersNote:"Promedio 165/mes",
  wholesaleSales:82400000,retailSales:79100000,wholesaleMargin:32,retailMargin:48,
  marginDiffText:"Detal dejó $11,6M más de margen en 6 meses",
  merchandise:112920000,expenses:22100000,
  trendTitle:"Tendencia de ventas",trendSubtitle:"Últimos 6 meses · millones COP",trendMaxLabel:"$35M",trendMidLabel:"$18M",
  trendInsightBold:"Tendencia semestral al alza",trendInsightRest:"con noviembre marcando el pico del semestre",
  fullBars:[22,23,24,25,26,27,25,28,27,26,29,30],
  shortBars:[{label:"Jun",value:24,pct:68},{label:"Jul",value:25,pct:72},{label:"Ago",value:27,pct:77},{label:"Sep",value:28,pct:80},{label:"Oct",value:27,pct:76},{label:"Nov",value:30,pct:92}],
  topClients:[
   {name:"Joyería Valentina",amount:22400000,orders:46},
   {name:"Accesorios Luna",amount:17200000,orders:38},
   {name:"Distribuciones Mía",amount:13600000,orders:31},
   {name:"Brillos del Caribe",amount:10300000,orders:26},
   {name:"Boutique Aurora",amount:7600000,orders:21}
  ],
  staleItems:[
   {name:"Tops Corazón",days:28,units:10,value:450000,risk:"Alto"},
   {name:"Tobillera Veneciana",days:21,units:6,value:378000,risk:"Medio"},
   {name:"Dije Estrella Mini",days:16,units:8,value:296000,risk:"Medio"}
  ]
 },
 {
  key:"this-year",optionLabel:"Este año",periodTitle:"Ene – Nov 2026",compareLabel:"frente a 2025",
  sales:289400000,salesDelta:"+21,3% anual",freeProfit:47850000,profitDelta:"+15,2% frente al periodo anterior",
  marginPct:"16,5%",marginDelta:"+1,4 puntos",orders:1780,ordersNote:"11 meses acumulados",
  wholesaleSales:147600000,retailSales:141800000,wholesaleMargin:32,retailMargin:48,
  marginDiffText:"Detal dejó $20,8M más de margen en lo corrido del año",
  merchandise:201850000,expenses:39700000,
  trendTitle:"Tendencia de ventas",trendSubtitle:"Últimos 6 meses · millones COP",trendMaxLabel:"$35M",trendMidLabel:"$18M",
  trendInsightBold:"Año récord en rentabilidad",trendInsightRest:"con margen neto estable por encima de 16%",
  fullBars:[19,21,22,24,25,24,25,27,28,27,29,30],
  shortBars:[{label:"Jun",value:24,pct:68},{label:"Jul",value:25,pct:72},{label:"Ago",value:27,pct:77},{label:"Sep",value:28,pct:80},{label:"Oct",value:27,pct:76},{label:"Nov",value:30,pct:92}],
  topClients:[
   {name:"Joyería Valentina",amount:39800000,orders:82},
   {name:"Accesorios Luna",amount:30600000,orders:67},
   {name:"Distribuciones Mía",amount:24200000,orders:54},
   {name:"Brillos del Caribe",amount:18500000,orders:45},
   {name:"Boutique Aurora",amount:13400000,orders:36}
  ],
  staleItems:[
   {name:"Tops Corazón",days:28,units:10,value:450000,risk:"Alto"},
   {name:"Tobillera Veneciana",days:21,units:6,value:378000,risk:"Medio"},
   {name:"Dije Estrella Mini",days:16,units:8,value:296000,risk:"Medio"}
  ]
 },
 {
  key:"custom",optionLabel:"Rango personalizado",periodTitle:"15 oct – 15 nov 2026",compareLabel:"frente a 30 días previos",
  sales:28400000,salesDelta:"+9,1% vs rango previo",freeProfit:4620000,profitDelta:"+5,8% frente al periodo anterior",
  marginPct:"16,3%",marginDelta:"+0,6 puntos",orders:175,ordersNote:"Corte personalizado",
  wholesaleSales:14500000,retailSales:13900000,wholesaleMargin:32,retailMargin:48,
  marginDiffText:"Detal deja $2,0M más de margen en este corte",
  merchandise:19980000,expenses:3800000,
  trendTitle:"Tendencia de ventas",trendSubtitle:"6 cortes del rango · millones COP",trendMaxLabel:"$6M",trendMidLabel:"$3M",
  trendInsightBold:"El cierre del rango aceleró 19%",trendInsightRest:"con mejor ticket promedio en canal detal",
  fullBars:[20,22,23,25,26,29,28,31,34,35,39,42],
  shortBars:[{label:"C1",value:4,pct:60},{label:"C2",value:4,pct:66},{label:"C3",value:5,pct:72},{label:"C4",value:5,pct:75},{label:"C5",value:5,pct:84},{label:"C6",value:6,pct:92}],
  topClients:[
   {name:"Joyería Valentina",amount:4020000,orders:8},
   {name:"Accesorios Luna",amount:3010000,orders:7},
   {name:"Distribuciones Mía",amount:2360000,orders:5},
   {name:"Brillos del Caribe",amount:1840000,orders:5},
   {name:"Boutique Aurora",amount:1290000,orders:4}
  ],
  staleItems:[
   {name:"Tops Corazón",days:28,units:10,value:450000,risk:"Alto"},
   {name:"Tobillera Veneciana",days:21,units:6,value:378000,risk:"Medio"},
   {name:"Dije Estrella Mini",days:16,units:8,value:296000,risk:"Medio"}
  ]
 }
];

function Dashboard(){
 const[periodKey,setPeriodKey]=useState<PeriodKey>("this-month");
 const[periodOpen,setPeriodOpen]=useState(false);
 const[tab,setTab]=useState<BiTab>("resumen");
 const[promoNotice,setPromoNotice]=useState("");
 useLockBodyScroll(periodOpen);

 const data=PERIODS.find(p=>p.key===periodKey)??PERIODS[0];
 const avgTicket=Math.round(data.sales/data.orders/1000)*1000;
 const wholesaleShare=Math.round((data.wholesaleSales/data.sales)*100);
 const retailShare=100-wholesaleShare;
 const wholesaleGross=Math.round(data.wholesaleSales*(data.wholesaleMargin/100));
 const retailGross=Math.round(data.retailSales*(data.retailMargin/100));
 const grossDiff=Math.abs(retailGross-wholesaleGross);
 const merchPct=((data.merchandise/data.sales)*100).toFixed(1).replace(".",",");
 const expPct=((data.expenses/data.sales)*100).toFixed(1).replace(".",",");
 const top3Total=data.topClients.slice(0,3).reduce((s,c)=>s+c.amount,0);
 const top3Pct=Math.round((top3Total/data.wholesaleSales)*100);
 const sortedStale=[...data.staleItems].sort((a,b)=>b.days-a.days);
 const staleTotal=sortedStale.reduce((s,x)=>s+x.value,0);
 const staleAvgDays=Math.round(sortedStale.reduce((s,x)=>s+x.days,0)/sortedStale.length);

 const triggerPromo=(name:string)=>{
  setPromoNotice(`Promoción rápida creada para ${name}`);
  setTimeout(()=>setPromoNotice(""),3000);
 };

 return <div className="app-page dashboard-page">
  {promoNotice&&<div className="success-toast"><Check/>{promoNotice}</div>}

  {/* Desktop dashboard (>= 981px): preserved as-is */}
  <div className="bi-desktop-view">
   <div className="page-heading"><div><span className="kicker">Inteligencia de negocio</span><h1>{data.periodTitle}</h1><p>Una lectura clara de ventas, margen e inventario</p></div><div className="page-actions"><button type="button"><Download/> Exportar</button><button type="button" onClick={()=>setPeriodOpen(true)}><CalendarDays/> {data.optionLabel} <ChevronDown/></button></div></div>
   <div className="stats"><Stat label="Ventas netas" value={money(data.sales)} delta={data.salesDelta}/><Stat label="Ganancia libre" value={money(data.freeProfit)} delta={data.profitDelta} accent/><Stat label="Margen neto" value={data.marginPct} delta={data.marginDelta}/><Stat label="Pedidos" value={String(data.orders)} delta={data.ordersNote} neutral/></div>
   <div className="bi-grid"><section className="bi-panel sales-chart"><PanelTitle title="Ventas y margen" text="Últimas 12 semanas · millones COP"/><div className="chart"><div className="y-axis"><span>{data.trendMaxLabel}</span><span>{data.trendMidLabel}</span><span>$0</span></div><div className="bars">{data.fullBars.map((v,i)=><div className="bar-group" key={i}><div className="bar" style={{height:`${v*2}%`}}><i style={{height:`${Math.max(16,v*.38)}%`}}/></div><span>{["S1","S2","S3","S4"][i%4]}</span></div>)}</div></div><div className="chart-insight"><TrendingUp/><span><b>{data.trendInsightBold}</b> {data.trendInsightRest}</span></div></section><section className="bi-panel channel"><PanelTitle title="Canales" text="Venta y rentabilidad"/><div className="channel-total"><small>Venta total</small><b>{formatM(data.sales)}</b></div><div className="split-bar"><i style={{width:`${wholesaleShare}%`}}/><span style={{width:`${retailShare}%`}}/></div><div className="channel-rows"><div><span><i className="gold-dot"/>Mayorista</span><b>{formatM(data.wholesaleSales)}</b><small>{data.wholesaleMargin}% margen bruto</small></div><div><span><i className="dark-dot"/>Detal</span><b>{formatM(data.retailSales)}</b><small>{data.retailMargin}% margen bruto</small></div></div><div className="insight-note"><CircleDollarSign/><p><b>{data.marginDiffText}</b></p></div></section></div>
   <div className="bi-lower"><section className="bi-panel profit"><PanelTitle title="De ventas a plata libre" text="Qué pasó con cada peso vendido"/><div className="waterfall">{[["Ventas",formatM(data.sales),"100%"],["Mercancía",`−${formatM(data.merchandise)}`,`${(data.merchandise/data.sales*100).toFixed(1)}%`],["Gastos",`−${formatM(data.expenses)}`,`${(data.expenses/data.sales*100).toFixed(1)}%`],["Plata libre",formatM(data.freeProfit),`${(data.freeProfit/data.sales*100).toFixed(1)}%`]].map((x,i)=><div className={i===3?"free":""} key={x[0]}><span>{x[0]}</span><b>{x[1]}</b><i style={{width:x[2]}}/></div>)}</div></section><section className="bi-panel rotation"><PanelTitle title="Capital inmovilizado" text="Referencias con baja rotación"/>{sortedStale.map((x,i)=><div className="rotation-row" key={x.name}><span className={i===0?"risk bad":"risk"}>{x.days}d</span><div><b>{x.name}</b><small>{x.units} unidades sin rotar</small></div><strong>{money(x.value)}</strong><button type="button" onClick={()=>triggerPromo(x.name)}>Crear promo</button></div>)}</section></div>
  </div>

  {/* Mobile & Tablet Intelligence view (<= 980px) */}
  <div className="bi-mobile-view">
   <div className="bi-period-bar">
    <button type="button" className="bi-period-trigger" aria-label={`Periodo seleccionado: ${data.periodTitle}. Cambiar periodo`} aria-haspopup="dialog" aria-expanded={periodOpen} onClick={()=>setPeriodOpen(true)}>
     <CalendarDays strokeWidth={1.7}/>
     <span><b>{data.periodTitle}</b><small>{data.optionLabel}</small></span>
     <ChevronDown/>
    </button>
   </div>

   <div className="bi-tabs-sticky">
    <div className="bi-tabs" role="group" aria-label="Secciones de inteligencia">
     <button type="button" aria-pressed={tab==="resumen"} className={tab==="resumen"?"active":""} onClick={()=>setTab("resumen")}>Resumen</button>
     <button type="button" aria-pressed={tab==="canales"} className={tab==="canales"?"active":""} onClick={()=>setTab("canales")}>Canales</button>
     <button type="button" aria-pressed={tab==="inventario"} className={tab==="inventario"?"active":""} onClick={()=>setTab("inventario")}>Inventario</button>
    </div>
   </div>

   <div className="bi-tab-panel" key={`${tab}-${periodKey}`}>
    {tab==="resumen"&&<>
     <section className="bi-hero-card">
      <span className="bi-hero-label">Ganancia libre</span>
      <strong className="bi-hero-value">{money(data.freeProfit)}</strong>
      <span className="bi-hero-delta">{data.profitDelta}</span>
      <small className="bi-hero-note">Disponible después de mercancía y gastos</small>
     </section>

     <div className="bi-kpi-grid">
      <div className="bi-kpi"><span>Ventas netas</span><b>{money(data.sales)}</b></div>
      <div className="bi-kpi"><span>Margen neto</span><b>{data.marginPct}</b></div>
      <div className="bi-kpi"><span>Pedidos</span><b>{data.orders}</b></div>
      <div className="bi-kpi"><span>Ticket promedio</span><b>{money(avgTicket)}</b></div>
     </div>

     <section className="bi-card bi-channel-compare">
      <div className="bi-card-head"><h2>Mayor vs. detal</h2><span>{wholesaleShare}% / {retailShare}%</span></div>
      <div className="split-bar"><i style={{width:`${wholesaleShare}%`}}/><span style={{width:`${retailShare}%`}}/></div>
      <div className="bi-channel-pair">
       <div><span><i className="gold-dot"/>Mayorista</span><b>{formatM(data.wholesaleSales)}</b><small>Margen {data.wholesaleMargin}%</small></div>
       <div><span><i className="dark-dot"/>Detal</span><b>{formatM(data.retailSales)}</b><small>Margen {data.retailMargin}%</small></div>
      </div>
      <div className="bi-inline-insight"><CircleDollarSign/><span>{data.marginDiffText}</span></div>
     </section>

     <section className="bi-card bi-trend-card">
      <div className="bi-card-head"><h2>{data.trendTitle}</h2><span>{data.trendSubtitle}</span></div>
      <div className="bi-compact-chart">
       <div className="bi-compact-bars">
        {data.shortBars.map(bar=><div className="bi-compact-col" key={bar.label}><div className="bi-compact-bar-wrap"><div className="bi-compact-bar" style={{height:`${bar.pct}%`}}><i style={{height:`${Math.max(24,Math.round(bar.pct*0.42))}%`}}/></div></div><span>{bar.label}</span></div>)}
       </div>
      </div>
      <div className="bi-inline-insight"><TrendingUp/><span><b>{data.trendInsightBold}</b> {data.trendInsightRest}</span></div>
     </section>

     <section className="bi-card bi-ledger-card">
      <div className="bi-card-head"><h2>De ventas a plata libre</h2><span>{data.periodTitle}</span></div>
      <div className="bi-ledger">
       <div className="bi-ledger-row"><span>Ventas</span><b>{formatM(data.sales)}</b></div>
       <div className="bi-ledger-row"><span>− Mercancía <small>{merchPct}%</small></span><b>{formatM(data.merchandise)}</b></div>
       <div className="bi-ledger-row"><span>− Gastos <small>{expPct}%</small></span><b>{formatM(data.expenses)}</b></div>
       <div className="bi-ledger-row total"><span>= Plata libre <small>{data.marginPct}</small></span><b>{formatM(data.freeProfit)}</b></div>
      </div>
     </section>
    </>}

    {tab==="canales"&&<>
     <section className="bi-card bi-channels-main">
      <div className="bi-channels-total"><span>Venta total del periodo</span><b>{money(data.sales)}</b></div>
      <div className="split-bar"><i style={{width:`${wholesaleShare}%`}}/><span style={{width:`${retailShare}%`}}/></div>
      <div className="bi-channels-duo">
       <div>
        <span className="bi-ch-tag"><i className="gold-dot"/>Mayorista</span>
        <strong>{formatM(data.wholesaleSales)}</strong>
        <small>{wholesaleShare}% participación · {data.wholesaleMargin}% margen</small>
       </div>
       <div>
        <span className="bi-ch-tag"><i className="dark-dot"/>Detal</span>
        <strong>{formatM(data.retailSales)}</strong>
        <small>{retailShare}% participación · {data.retailMargin}% margen</small>
       </div>
      </div>
      <div className="bi-margin-diff"><span>Diferencia real de margen</span><b>+{formatM(grossDiff)} a favor de Detal</b></div>
     </section>

     <section className="bi-card bi-wholesale-clients">
      <div className="bi-card-head"><h2>Principales clientes mayoristas</h2><span>Top 5</span></div>
      <p className="bi-top3-note">Los primeros 3 representan <b>{top3Pct}%</b> de la venta mayorista</p>
      <div className="bi-client-list">
       {data.topClients.map((client,idx)=>{
        const share=Math.round((client.amount/data.wholesaleSales)*100);
        return <div className="bi-client-row" key={client.name}>
         <span className={`bi-client-rank ${idx<3?"top":""}`}>{idx+1}</span>
         <div className="bi-client-info">
          <div className="bi-client-line"><b>{client.name}</b><strong>{money(client.amount)}</strong></div>
          <div className="bi-client-sub"><small>{client.orders} pedidos</small><small>{share}%</small></div>
          <span className="bi-client-bar"><i style={{width:`${Math.min(100,share*2.4)}%`}}/></span>
         </div>
        </div>;
       })}
      </div>
     </section>

     <div className="bi-conclusion">
      <CircleDollarSign/>
      <p>Detal genera más margen, mientras los 3 principales mayoristas concentran gran parte del volumen.</p>
     </div>
    </>}

    {tab==="inventario"&&<>
     <section className="bi-stale-summary">
      <div><span>Dinero quieto</span><b>{money(staleTotal)}</b></div>
      <div><span>Referencias</span><b>{sortedStale.length}</b></div>
      <div><span>Promedio sin rotar</span><b>{staleAvgDays} días</b></div>
     </section>

     <section className="bi-card bi-stale-card">
      <div className="bi-card-head"><h2>Capital inmovilizado</h2><span>Mayor a menor riesgo</span></div>
      <div className="bi-stale-list">
       {sortedStale.map(item=><div className="bi-stale-row" key={item.name}>
        <div className="bi-stale-main">
         <div className="bi-stale-top">
          <b>{item.name}</b>
          <span className={`bi-risk-pill ${item.risk==="Alto"?"high":"mid"}`}>Riesgo {item.risk.toLowerCase()}</span>
         </div>
         <div className="bi-stale-meta">
          <span>{item.days} días sin rotar</span>
          <span>·</span>
          <span>{item.units} und.</span>
         </div>
         <strong className="bi-stale-value">{money(item.value)}</strong>
        </div>
        <button type="button" className="bi-promo-btn" onClick={()=>triggerPromo(item.name)}>Crear promo</button>
       </div>)}
      </div>
     </section>
    </>}
   </div>
  </div>

  {periodOpen&&<div className="overlay period-overlay" onMouseDown={()=>setPeriodOpen(false)}>
   <section className="period-sheet" role="dialog" aria-modal="true" aria-label="Seleccionar periodo" onMouseDown={e=>e.stopPropagation()}>
    <div className="sheet-handle" aria-hidden="true"><span/></div>
    <header className="period-sheet-head">
     <div><h3>Periodo de análisis</h3><small>Actualiza las cifras de Inteligencia</small></div>
     <button type="button" className="close" aria-label="Cerrar selector de periodo" onClick={()=>setPeriodOpen(false)}><X/></button>
    </header>
    <div className="period-options">
     {PERIODS.map(opt=><button type="button" key={opt.key} className={opt.key===periodKey?"active":""} onClick={()=>{setPeriodKey(opt.key);setPeriodOpen(false)}}>
      <div><b>{opt.optionLabel}</b><small>{opt.periodTitle}</small></div>
      {opt.key===periodKey&&<Check/>}
     </button>)}
    </div>
   </section>
  </div>}
 </div>;
}

function PageHead({kicker,title,text,newButton}:{kicker:string,title:string,text:string,newButton?:boolean}){return <div className="page-heading"><div><span className="kicker">{kicker}</span><h1>{title}</h1><p>{text}</p></div><div className="page-actions"><button type="button"><Download/> Exportar</button>{newButton?<button type="button" className="dark"><Plus/> Nuevo proveedor</button>:<button type="button"><CalendarDays/> Este mes <ChevronDown/></button>}</div></div>}
function PanelTitle({title,text}:{title:string,text:string}){return <div className="panel-title"><div><h2>{title}</h2><p>{text}</p></div></div>}
function Stat({label,value,delta,accent,neutral}:{label:string,value:string,delta:string,accent?:boolean,neutral?:boolean}){return <div className={`stat ${accent?"accent":""}`}><span>{label}</span><b>{value}</b><small className={neutral?"neutral":""}>{delta}</small></div>}

function Inventory(){
 const[mode,setMode]=useState<"single"|"bulk"|null>(null),[file,setFile]=useState(""),[notice,setNotice]=useState(""),[cost,setCost]=useState("45000"),[margin,setMargin]=useState("45");
 const retail=Math.round(Number(cost||0)/(1-Number(margin||0)/100)/1000)*1000;
 const done=(message:string)=>{setMode(null);setNotice(message);setTimeout(()=>setNotice(""),3500)};
 useLockBodyScroll(Boolean(mode));
 return <div className="app-page inventory-page"><div className="page-heading"><div><span className="kicker">Productos e inventario</span><h1>Inventario</h1><p>Crea referencias y actualiza existencias sin repetir trabajo</p></div><div className="page-actions inventory-actions"><button type="button" onClick={()=>setMode("bulk")}><UploadCloud/> Carga masiva</button><button type="button" className="dark" onClick={()=>setMode("single")}><Plus/> Nuevo producto</button></div></div>
  {notice&&<div className="success-toast"><Check/>{notice}</div>}
  <div className="inventory-stats"><Stat label="Referencias activas" value="128" delta="4 agregadas este mes"/><Stat label="Unidades disponibles" value="2.486" delta="Valor costo $18,7M" neutral/><Stat label="Stock bajo" value="7" delta="Requieren reposición" neutral/><Stat label="Sin movimiento" value="12" delta="Más de 20 días" neutral/></div>
  <section className="inventory-tools"><button type="button" onClick={()=>setMode("single")}><span><Plus/></span><div><b>Agregar un producto</b><small>Foto, costo, precios y stock inicial</small></div><ArrowRight/></button><button type="button" onClick={()=>setMode("bulk")}><span><FileSpreadsheet/></span><div><b>Importar productos por lote</b><small>Desde Excel o archivo CSV</small></div><ArrowRight/></button><button type="button" onClick={()=>setMode("bulk")}><span><UploadCloud/></span><div><b>Actualizar existencias</b><small>Modifica el stock de muchas referencias</small></div><ArrowRight/></button></section>
  <section className="inventory-list bi-panel"><div className="inventory-list-head"><div><h2>Productos</h2><p>128 referencias · actualizado hace 4 minutos</p></div><div><button type="button"><Search/> Buscar referencia</button><button type="button"><Filter/> Filtros</button></div></div><div className="inventory-columns"><span>Producto</span><span>Canal</span><span>Precio detal</span><span>Precio mayorista</span><span>Existencias</span><span>Estado</span><span/></div>{products.map(p=><div className="inventory-row" key={p.id}><div className="inventory-product"><img src={p.image} alt={p.name}/><span><b>{p.name}</b><small>{p.sku} · {p.category}</small></span></div><span>Ambos</span><b>{money(p.retail)}</b><b>{money(p.wholesale)}</b><span className={p.stock<=2?"stock-low":""}>{p.stock} und.</span><span className={p.stock<=2?"status low":"status"}>{p.stock<=2?"Stock bajo":"Disponible"}</span><button type="button" aria-label={`Acciones para ${p.name}`}><MoreHorizontal/></button></div>)}</section>
  {mode&&<div className="overlay" onMouseDown={()=>setMode(null)}><section className={`upload-modal ${mode}`} role="dialog" aria-modal="true" aria-label={mode==="single"?"Agregar producto":"Carga masiva"} onMouseDown={e=>e.stopPropagation()}>
   <div className="modal-sheet-head">
    <button type="button" className="close" aria-label="Cerrar" onClick={()=>setMode(null)}><X/></button>
    <span className="modal-kicker">{mode==="single"?"Nueva referencia":"Importación"}</span>
    <h2>{mode==="single"?"Agregar producto":"Carga masiva"}</h2>
    <p>{mode==="single"?"Carga la información una vez; ATEM calcula y publica ambos precios":"Agrega productos nuevos o actualiza existencias con una plantilla"}</p>
   </div>
   <div className="modal-sheet-body">
    {mode==="single"?<>
     <div className="single-form"><label className="photo-field"><input type="file" accept="image/*"/><ImageIcon/><b>Agregar fotografía</b><small>PNG o JPG · máximo 8 MB</small></label><div className="form-fields"><label>Nombre del producto<input defaultValue="Argollas Siena"/></label><div><label>Referencia<input defaultValue="ARR-0242"/></label><label>Categoría<select defaultValue="Aretes"><option>Aretes</option><option>Cadenas</option><option>Tops</option><option>Insumos</option></select></label></div><div><label>Costo unitario<input value={Number(cost).toLocaleString("es-CO")} onChange={e=>setCost(e.target.value.replace(/\D/g,""))}/></label><label>Margen detal<input value={`${margin}%`} onChange={e=>setMargin(e.target.value.replace(/\D/g,""))}/></label></div><div><label>Stock inicial<input type="number" defaultValue="12"/></label><label>Stock mínimo<input type="number" defaultValue="3"/></label></div></div></div>
     <div className="price-preview"><span>Precio detal sugerido <b>{money(retail)}</b></span><span>Precio mayorista sugerido <b>{money(Math.round(retail*.7/1000)*1000)}</b></span></div>
    </>:<>
     <div className="bulk-tabs"><button type="button" className="active">Productos y precios</button><button type="button">Solo existencias</button></div>
     <label className={`drop-zone ${file?"has-file":""}`}><input type="file" accept=".xlsx,.xls,.csv" onChange={e=>setFile(e.target.files?.[0]?.name||"")}/>{file?<><Check/><b>{file}</b><small>Archivo listo para validar</small></>:<><UploadCloud/><b>Arrastra tu archivo o selecciónalo</b><small>Excel o CSV · hasta 5.000 filas</small></>}</label>
     <button type="button" className="template-link"><Download/> Descargar plantilla de ejemplo</button>
     <div className="import-rules"><b>La plantilla debe incluir</b><div><span><Check/>Referencia</span><span><Check/>Nombre</span><span><Check/>Costo</span><span><Check/>Stock</span></div></div>
     {file&&<div className="file-summary"><span><b>24</b> filas detectadas</span><span><b>21</b> listas para importar</span><span className="issue"><b>3</b> requieren revisión</span></div>}
    </>}
   </div>
   <footer><button type="button" onClick={()=>setMode(null)}>Cancelar</button>{mode==="single"?<button type="button" className="primary-action" onClick={()=>done("Producto creado y publicado en ambos catálogos")}>Crear producto</button>:<button type="button" className="primary-action" disabled={!file} onClick={()=>done("24 filas procesadas; el inventario quedó actualizado")}>Validar e importar</button>}</footer>
  </section></div>}
 </div>
}

type SupplierAccount={id:number;initials:string;name:string;contact:string;phone:string;total:number;paid:number;due:string;dueLabel:string;limit:number;terms:number;movements:{type:"payment"|"purchase";date:string;value:number;note:string}[]};
const initialSuppliers:SupplierAccount[]=[
 {id:1,initials:"OM",name:"Oro Laminado Medellín",contact:"Andrés M.",phone:"300 456 7890",total:4200000,paid:2700000,due:"08 dic 2026",dueLabel:"Vence en 7 días",limit:8000000,terms:30,movements:[{type:"payment",date:"25 nov",value:700000,note:"Transferencia"},{type:"payment",date:"12 nov",value:2000000,note:"Transferencia"},{type:"purchase",date:"02 nov",value:4200000,note:"Pedido #AM-184"}]},
 {id:2,initials:"IC",name:"Insumos del Caribe",contact:"Laura P.",phone:"315 220 1842",total:2850000,paid:1000000,due:"18 dic 2026",dueLabel:"Vence en 17 días",limit:5000000,terms:30,movements:[{type:"payment",date:"20 nov",value:1000000,note:"Transferencia"},{type:"purchase",date:"18 nov",value:2850000,note:"Pedido #IC-092"}]},
 {id:3,initials:"EB",name:"Empaques Bonitos",contact:"Camila R.",phone:"302 118 4490",total:960000,paid:960000,due:"05 dic 2026",dueLabel:"Pagado",limit:2000000,terms:15,movements:[{type:"payment",date:"28 nov",value:960000,note:"Pago completo"},{type:"purchase",date:"20 nov",value:960000,note:"Pedido #EB-031"}]}
];

function SuppliersV2(){
 const[suppliers,setSuppliers]=useState(initialSuppliers),[selectedId,setSelectedId]=useState(1),[mobileDetailOpen,setMobileDetailOpen]=useState(false),[payOpen,setPayOpen]=useState(false),[addOpen,setAddOpen]=useState(false),[payment,setPayment]=useState("500000"),[notice,setNotice]=useState("");
 const selected=suppliers.find(s=>s.id===selectedId)??suppliers[0]; const pending=(s:SupplierAccount)=>Math.max(0,s.total-s.paid); const totalPending=suppliers.reduce((sum,s)=>sum+pending(s),0); const active=suppliers.filter(s=>pending(s)>0).length; const next=suppliers.filter(s=>pending(s)>0)[0];
 const registerPayment=()=>{const amount=Math.min(Number(payment||0),pending(selected));setSuppliers(list=>list.map(s=>s.id===selected.id?{...s,paid:s.paid+amount,movements:[{type:"payment",date:"01 dic",value:amount,note:"Abono registrado"},...s.movements]}:s));setPayOpen(false);setNotice(`Abono aplicado a ${selected.name}`);setTimeout(()=>setNotice(""),3500)};
 const addSupplier=(name:string,contact:string,phone:string,limit:number,terms:number)=>{const id=Math.max(...suppliers.map(s=>s.id))+1;const initials=name.split(" ").slice(0,2).map(x=>x[0]).join("").toUpperCase();setSuppliers([...suppliers,{id,initials,name,contact,phone,total:0,paid:0,due:"Sin vencimiento",dueLabel:"Sin deuda",limit,terms,movements:[]}]);setSelectedId(id);setAddOpen(false);setNotice("Proveedor creado; ya puedes registrar compras y pagos");setTimeout(()=>setNotice(""),3500)};
 useLockBodyScroll(payOpen||addOpen);
 return <div className={`app-page suppliers-v2 ${mobileDetailOpen?"mobile-detail-open":""}`}><div className="page-heading"><div><span className="kicker">Cuentas por pagar</span><h1>Control de proveedores</h1><p>Selecciona un proveedor para consultar su saldo o registrar un abono</p></div><div className="page-actions"><button type="button"><Download/> Exportar</button><button type="button" className="dark" onClick={()=>setAddOpen(true)}><Plus/> Nuevo proveedor</button></div></div>{notice&&<div className="success-toast"><Check/>{notice}</div>}
  <div className="portfolio-summary"><div><span>Deuda total pendiente</span><b>{money(totalPending)}</b><small>Distribuida entre {active} proveedores</small></div><div><span>Próximo pago</span><b>{next?.due}</b><small>{next?.name} · {money(next?pending(next):0)}</small></div><div><span>Cupo disponible total</span><b>{money(suppliers.reduce((sum,s)=>sum+s.limit-pending(s),0))}</b><small>Capacidad estimada de compra</small></div></div>
  <section className="mobile-supplier-summary" aria-label="Resumen de cuentas por pagar">
   <span className="mobile-summary-kicker">Cuentas por pagar</span>
   <strong className="mobile-summary-total">{money(totalPending)}</strong>
   <div className="mobile-summary-meta">
    <div><span>Próximo vencimiento</span><b>{next?next.due:"Sin pendientes"}</b></div>
    <div><span>Proveedores con saldo</span><b>{active} {active===1?"proveedor":"proveedores"}</b></div>
   </div>
  </section>
  <div className="supplier-workspace"><aside className="supplier-master"><header><div><h2>Proveedores</h2><small>{suppliers.length} registrados</small></div><button type="button" aria-label="Buscar proveedor"><Search/></button></header><div className="supplier-master-list">{suppliers.map(s=>{const balance=pending(s),pct=s.total?Math.round(s.paid/s.total*100):0,tone=balance===0?"paid":s.dueLabel.includes("7")?"urgent":"soon";return <button type="button" key={s.id} className={selected.id===s.id?"selected":""} onClick={()=>{setSelectedId(s.id);setMobileDetailOpen(true);window.scrollTo({top:0,behavior:"smooth"})}}><span className="supplier-initials">{s.initials}</span><div className="supplier-card-body"><div className="supplier-card-top"><b>{s.name}</b><ChevronRight className="supplier-chevron" aria-hidden="true"/></div><div className="supplier-card-balance"><span className="supplier-balance-label">Saldo pendiente</span><strong className="supplier-balance-amount">{money(balance)}</strong></div><small className="desktop-balance-copy">{balance?`Saldo ${money(balance)}`:"Sin saldo pendiente"}</small>{s.total>0&&<span className={`supplier-progress-track ${balance===0?"is-paid":""}`}><i style={{width:`${pct}%`}}/></span>}</div>{balance>0?<em className={tone}>{s.dueLabel}</em>:<em className="paid">{s.dueLabel==="Sin deuda"?"Sin deuda":"Pagado"}</em>}</button>})}</div><button type="button" className="add-supplier-inline" onClick={()=>setAddOpen(true)}><Plus/> Agregar proveedor</button></aside>
   <section className="supplier-focus">
    <button type="button" className="mobile-back-btn" onClick={()=>{setMobileDetailOpen(false);window.scrollTo({top:0,behavior:"smooth"})}}><ArrowLeft/> Todos los proveedores</button>
    <div className="focus-header"><div className="focus-identity"><span>{selected.initials}</span><div><small>Proveedor seleccionado</small><h2>{selected.name}</h2><p>{selected.contact} · {selected.phone}</p></div></div><button type="button" className="pay-selected" onClick={()=>setPayOpen(true)} disabled={!pending(selected)}><HandCoins/> {pending(selected)?"Registrar abono":"Cuenta pagada"}</button></div>
    <div className="focus-balance"><div className="main-balance"><span className="desktop-only-copy">Le debes actualmente</span><span className="mobile-only-copy">Saldo pendiente</span><b>{money(pending(selected))}</b><small>De una deuda original de {money(selected.total)}</small></div><div><span>Ya pagaste</span><b>{money(selected.paid)}</b><small>{selected.total?Math.round(selected.paid/selected.total*100):0}% completado</small></div><div><span>Fecha límite</span><b>{selected.due}</b><small className={pending(selected)?(selected.dueLabel.includes("7")?"due-warning":"due-soon"):"due-paid"}>{selected.dueLabel}</small></div></div>
    <div className="focus-progress"><div><span>Progreso de pago</span><b>{selected.total?Math.round(selected.paid/selected.total*100):0}%</b></div><span><i style={{width:`${selected.total?Math.round(selected.paid/selected.total*100):0}%`}}/></span></div>
    <div className="focus-lower"><div className="account-control"><h3>Control de la cuenta</h3><div><span>Cupo autorizado <b>{money(selected.limit)}</b></span><span>Cupo disponible <b>{money(selected.limit-pending(selected))}</b></span><span>Plazo acordado <b>{selected.terms} días</b></span></div></div><div className="supplier-movements"><div><h3>Últimos movimientos</h3><button type="button">Ver todos</button></div>{selected.movements.length?selected.movements.slice(0,4).map((m,i)=><div className="supplier-movement" key={`${m.date}-${i}`}><span className={m.type==="payment"?"payment":"purchase"}>{m.type==="payment"?<ArrowUpRight/>:<CreditCard/>}</span><div><b>{m.type==="payment"?"Abono registrado":"Compra a crédito"}</b><small>{m.date} · {m.note}</small></div><strong className={m.type==="payment"?"payment-text":""}>{m.type==="payment"?"−":"+"}{money(m.value)}</strong></div>):<div className="empty-movements"><CreditCard/><span>Aún no hay movimientos</span></div>}</div></div>
   </section>
  </div>
  {payOpen&&<SupplierPaymentModal supplier={selected} payment={payment} setPayment={setPayment} balance={pending(selected)} onClose={()=>setPayOpen(false)} onConfirm={registerPayment}/>} {addOpen&&<AddSupplierModal onClose={()=>setAddOpen(false)} onAdd={addSupplier}/>}
 </div>
}

function SupplierPaymentModal({supplier,payment,setPayment,balance,onClose,onConfirm}:{supplier:SupplierAccount;payment:string;setPayment:(v:string)=>void;balance:number;onClose:()=>void;onConfirm:()=>void}){return <div className="overlay" onMouseDown={onClose}><div className="payment-modal supplier-payment-modal" role="dialog" aria-modal="true" aria-label={`Registrar abono a ${supplier.name}`} onMouseDown={e=>e.stopPropagation()}><div className="sheet-handle" aria-hidden="true"><span/></div><button type="button" className="close" aria-label="Cerrar" onClick={onClose}><X/></button><div className="paying-to"><span>{supplier.initials}</span><div><small>Abono para</small><b>{supplier.name}</b><em>Saldo actual {money(balance)}</em></div></div><label>Valor a abonar</label><div className="money-input"><span>$</span><input autoFocus inputMode="numeric" value={Number(payment).toLocaleString("es-CO")} onChange={e=>setPayment(e.target.value.replace(/\D/g,""))}/><b>COP</b></div><div className="after-balance"><span>Saldo resultante</span><b>{money(Math.max(0,balance-Number(payment||0)))}</b></div><div className="payment-warning"><Check/> Verifica el proveedor antes de confirmar</div><button type="button" className="confirm" disabled={!Number(payment)||Number(payment)>balance} onClick={onConfirm}>Confirmar abono a {supplier.name}</button></div></div>}

function AddSupplierModal({onClose,onAdd}:{onClose:()=>void;onAdd:(name:string,contact:string,phone:string,limit:number,terms:number)=>void}){const[name,setName]=useState(""),[contact,setContact]=useState(""),[phone,setPhone]=useState(""),[limit,setLimit]=useState("5000000"),[terms,setTerms]=useState("30");return <div className="overlay" onMouseDown={onClose}><div className="add-supplier-modal" role="dialog" aria-modal="true" aria-label="Registrar proveedor" onMouseDown={e=>e.stopPropagation()}><div className="modal-sheet-head"><button type="button" className="close" aria-label="Cerrar" onClick={onClose}><X/></button><span className="modal-kicker">Nuevo proveedor</span><h2>Registrar proveedor</h2><p>Guarda sus condiciones comerciales antes de registrar compras</p></div><div className="modal-sheet-body"><div className="supplier-form"><label>Nombre comercial<input autoFocus placeholder="Ej. Importaciones del Valle" value={name} onChange={e=>setName(e.target.value)}/></label><div><label>Persona de contacto<input placeholder="Nombre completo" value={contact} onChange={e=>setContact(e.target.value)}/></label><label>Teléfono<input inputMode="tel" placeholder="300 000 0000" value={phone} onChange={e=>setPhone(e.target.value)}/></label></div><div><label>Cupo acordado<input inputMode="numeric" value={Number(limit).toLocaleString("es-CO")} onChange={e=>setLimit(e.target.value.replace(/\D/g,""))}/></label><label>Plazo de pago<select value={terms} onChange={e=>setTerms(e.target.value)}><option value="8">8 días</option><option value="15">15 días</option><option value="30">30 días</option><option value="45">45 días</option></select></label></div></div></div><footer><button type="button" onClick={onClose}>Cancelar</button><button type="button" className="primary-action" disabled={!name||!contact} onClick={()=>onAdd(name,contact,phone,Number(limit),Number(terms))}>Crear proveedor</button></footer></div></div>}
