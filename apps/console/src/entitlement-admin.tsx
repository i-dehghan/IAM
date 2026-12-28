import { useEffect, useRef, useState, type FormEvent } from "react";
import { ShieldCheck, Layers, CalendarClock } from "lucide-react";
type App={id:string;name:string;enabled:boolean;auth_type?:string};
type Mapping={permission:string;module:string};
type Offer={id:string;code:string;application_id:string;organization_name:string;application_name:string;name:string;version:number;modules:{code:string;name:string}[];price_minor:string;currency:string;billing_interval:string};
type Subscription={id:string;plan_id:string;plan_version:number;name:string;starts_at:string;ends_at:string;status:"active"|"scheduled"|"expired"|"revoked";contract_reference:string;modules:{code:string;name:string}[]};
type BillingBinding={id:string;billing_organization_id:string;billing_resource:string;billing_client_id:string;billing_plan_id:string;customer_ref:string;plan_id:string;plan_version:number;currency:string;period_days:number;disabled_at:string|null;fulfilled_count:number};
type Details={billingBindings:BillingBinding[];policy:null|{catalog_application_id:string;version:number;permission_modules:Mapping[]};permissions:{code:string}[];subscriptions:Subscription[]};
const label={active:"فعال",scheduled:"آینده",expired:"منقضی",revoked:"لغو شده"};
const date=(v:string)=>new Date(v).toLocaleString("fa-IR");
const localDate=(d:Date)=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
export function EntitlementAdminPanel({token,org,apps}:{token:string;org:string;apps:App[]}){
  const targets=apps.filter(a=>a.enabled&&a.auth_type!=="machine");
  const [target,setTarget]=useState(targets[0]?.id??"");
  useEffect(()=>{if(!targets.some(x=>x.id===target))setTarget(targets[0]?.id??"");},[apps,target]);
  return <section className="panel entitlement-panel">
    <h2><ShieldCheck size={20}/> اشتراک و سیاست پلن</h2>
    <p>مجوز تجاری سازمان، مستقل از رول کاربر. فقط مدیر پلتفرم می‌تواند سیاست و قرارداد دسترسی را ثبت کند.</p>
    {!org||!targets.length?<p>ابتدا سازمان و محصول فعال را انتخاب کنید.</p>:<>
      <label>محصول سازمان مشترک<select aria-label="محصول سازمان مشترک" value={target} onChange={e=>setTarget(e.target.value)}>
        {targets.map(x=><option key={x.id} value={x.id}>{x.name} ({x.id})</option>)}
      </select></label>
      {target&&<PolicyEditor key={org+":"+target} token={token} org={org} target={target}/>}
    </>}
  </section>;
}
function PolicyEditor({token,org,target}:{token:string;org:string;target:string}){
  const root="/api/v1/entitlement-admin/organizations/"+encodeURIComponent(org)+"/applications/"+encodeURIComponent(target);
  const [data,setData]=useState<Details>(),[offers,setOffers]=useState<Offer[]>([]),[catalog,setCatalog]=useState("");
  const [mapping,setMapping]=useState<Record<string,string>>({}),[offerId,setOfferId]=useState("");
  const [start,setStart]=useState(()=>localDate(new Date())),[end,setEnd]=useState(()=>localDate(new Date(Date.now()+30*86400000))),[reference,setReference]=useState("");
  const [error,setError]=useState(""),[notice,setNotice]=useState(""),[revoke,setRevoke]=useState(""),[busy,setBusy]=useState(false);
  const active=useRef(true);
  async function api(url:string,body?:unknown){
    const res=await fetch(url,{method:body===undefined?"GET":"POST",headers:{authorization:"Bearer "+token,...(body===undefined?{}:{"content-type":"application/json"})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    if(!res.ok)throw Error(res.status===409?"تغییر هم‌زمان یا تداخل اشتراک؛ وضعیت را دوباره بررسی کنید.":res.status===403?"اجازه این عملیات را ندارید.": "دریافت یا ثبت سیاست ناموفق بود.");
    return res.json();
  }
  async function refresh(){
    const [d,c]=await Promise.all([api(root),api("/api/v1/entitlement-admin/catalog")]) as [Details,Offer[]];
    if(!active.current)return;
    setData(d);setOffers(c);setCatalog(d.policy?.catalog_application_id??"");
    setMapping(Object.fromEntries(d.policy?.permission_modules.map(m=>[m.permission,m.module])??[]));
    setOfferId("");setRevoke("");
  }
  useEffect(()=>{active.current=true;refresh().catch(e=>{if(active.current)setError(e.message)});return()=>{active.current=false;};},[]);
  const catalogs=[...new Map(offers.map(x=>[x.application_id,x])).values()];
  const signedOffers=offers.filter(x=>x.application_id===catalog);
  const modules=[...new Map([...signedOffers.flatMap(x=>x.modules),...(data?.policy?.permission_modules.map(x=>({code:x.module,name:x.module}))??[])].map(m=>[m.code,m])).values()];
  const validOffer=signedOffers.find(x=>x.id===offerId);
  async function mutate(url:string,body:unknown,message:string){
    if(busy)return;
    setBusy(true);setError("");setNotice("");
    try{await api(url,body);if(active.current){await refresh();setNotice(message);setReference("");}}
    catch(e){if(active.current)setError((e as Error).message);}
    finally{if(active.current)setBusy(false);}
  }
  function save(e:FormEvent){
    e.preventDefault();if(!catalog||!data)return;
    void mutate(root+"/policy",{catalogApplicationId:catalog,expectedVersion:data.policy?.version??0,mappings:Object.entries(mapping).filter(([permission,module])=>!!module&&data.permissions.some(p=>p.code===permission)).map(([permission,module])=>({permission,module}))},"سیاست پلن ذخیره شد؛ روی توکن‌های فعلی نیز اعمال می‌شود.");
  }
  function grant(e:FormEvent){
    e.preventDefault();if(!validOffer)return;
    const a=new Date(start),b=new Date(end);
    if(!Number.isFinite(a.getTime())||!Number.isFinite(b.getTime())||b<=a){setError("پایان قرارداد باید بعد از آغاز باشد.");return;}
    void mutate(root+"/subscriptions",{planId:validOffer.id,planVersion:validOffer.version,startsAt:a.toISOString(),endsAt:b.toISOString(),contractReference:reference},"مجوز قراردادی ثبت شد.");
  }
  if(!data)return <p role={error?"alert":"status"}>{error||"در حال دریافت سیاست..."}</p>;
  return <div className="entitlement-body">
    {error&&<p role="alert" className="entitlement-error">{error}</p>}
    {notice&&<p role="status" className="entitlement-notice">{notice}</p>}
    <div className="entitlement-status">
      <strong>{data.policy?"اعمال پلن الزامی است":"فعلاً خارج از سیاست پلن"}</strong>
      <span>{data.policy?"نسخه سیاست "+data.policy.version:"با ثبت سیاست، همه مجوزهای بدون نگاشت یا اشتراک فعال رد می‌شوند."}</span>
    </div>
    <h3><Layers size={18}/> نگاشت مجوزها به ماژول‌ها</h3>
    <form onSubmit={save} className="entitlement-form">
      <label>کاتالوگ محصول فروشنده
        <select aria-label="کاتالوگ محصول فروشنده" disabled={busy||!!data.policy} required value={catalog} onChange={e=>{setCatalog(e.target.value);setMapping({});setOfferId("");}}>
          <option value="">انتخاب کاتالوگ</option>
          {catalogs.map(x=><option key={x.application_id} value={x.application_id}>{x.organization_name} / {x.application_name}</option>)}
          {data.policy&&!catalogs.some(x=>x.application_id===catalog)&&<option value={catalog}>{catalog}</option>}
        </select>
      </label>
      <p className="entitlement-note">ACL کاربر دست‌نخورده می‌ماند؛ ماژول مجاز در قرارداد شرط دوم است. کاتالوگ متصل پس از فعال‌سازی ثابت می‌ماند.</p>
      {data.permissions.length===0&&<p>هنوز مجوزی برای این محصول ثبت نشده است. در حالت ACL محلی، سرویس محصول ماژول را جداگانه بررسی می‌کند.</p>}
      <div className="entitlement-mappings">{data.permissions.map(p=><label key={p.code}><bdi>{p.code}</bdi>
        <select aria-label={"ماژول "+p.code} value={mapping[p.code]??""} disabled={busy||!catalog} onChange={e=>setMapping({...mapping,[p.code]:e.target.value})}>
          <option value="">بدون نگاشت (رد شود)</option>
          {modules.map(m=><option key={m.code} value={m.code}>{m.name} ({m.code})</option>)}
        </select>
      </label>)}</div>
      <button disabled={busy||!catalog}>ثبت سیاست پلن</button>
    </form>
    {data.policy&&<>
      <h3><CalendarClock size={18}/> ثبت مجوز قرارداد</h3>
      <p>این عملیات فقط مجوز قراردادی ثبت می‌کند؛ پرداخت یا صورتحساب ایجاد نمی‌شود.</p>
      <form className="form-grid" onSubmit={grant}>
        <label>پلن و نسخه<select aria-label="پلن و نسخه" value={offerId} onChange={e=>setOfferId(e.target.value)} required>
          <option value="">انتخاب پلن</option>
          {signedOffers.map(o=><option key={o.id} value={o.id}>{o.name} · نسخه {o.version} · {o.price_minor} {o.currency}</option>)}
        </select></label>
        <label>آغاز قرارداد<input type="datetime-local" value={start} onChange={e=>setStart(e.target.value)} required/></label>
        <label>پایان قرارداد<input type="datetime-local" value={end} onChange={e=>setEnd(e.target.value)} required/></label>
        <label>مرجع قرارداد<input value={reference} onChange={e=>setReference(e.target.value)} required minLength={3} maxLength={120}/></label>
        <button disabled={busy||!validOffer}>ثبت مجوز قراردادی</button>
      </form>
      <BillingBindings key={target} root={root} org={org} target={target} offers={signedOffers.filter(o=>o.price_minor==="0")} bindings={data.billingBindings??[]} busy={busy} mutate={mutate}/>
      <h3>اشتراک‌های سازمان</h3>
      {data.subscriptions.length===0&&<p>هنوز اشتراکی برای این محصول وجود ندارد.</p>}
      <div className="entitlement-subscriptions">{data.subscriptions.map(s=><article key={s.id}>
        <div className="entitlement-status"><strong>{s.name} · نسخه {s.plan_version}</strong><span>{label[s.status]}</span></div>
        <p>از {date(s.starts_at)} تا {date(s.ends_at)}</p><p><bdi>{s.contract_reference}</bdi></p>
        <div className="chips">{s.modules.map(m=><span key={m.code}>{m.name}</span>)}</div>
        {s.status!=="revoked"&&s.status!=="expired"&&(revoke===s.id?<div className="entitlement-actions">
          <span>دسترسی تمام کاربران این قرارداد لغو شود؟</span><button disabled={busy} onClick={()=>void mutate(root+"/subscriptions/"+s.id+"/revoke",{},"مجوز قرارداد لغو شد.")}>تأیید لغو</button><button className="secondary" onClick={()=>setRevoke("")}>انصراف</button>
        </div>:<button className="secondary small" disabled={busy} onClick={()=>setRevoke(s.id)}>لغو قرارداد</button>)}
      </article>)}</div>
    </>}
  </div>;
}

function BillingBindings({root,org,target,offers,bindings,busy,mutate}:{root:string;org:string;target:string;offers:Offer[];bindings:BillingBinding[];busy:boolean;mutate:(url:string,body:unknown,message:string)=>Promise<void>}){
  const [seller,setSeller]=useState(""),[resource,setResource]=useState(""),[client,setClient]=useState(""),[billingPlan,setBillingPlan]=useState(""),[plan,setPlan]=useState(""),[days,setDays]=useState("30"),[confirm,setConfirm]=useState("");
  const chosen=offers.find(x=>x.id===plan);
  function bind(e:FormEvent){e.preventDefault();if(!chosen)return;void mutate(root+"/billing-bindings",{billingOrganizationId:seller,billingResource:resource,billingClientId:client,billingPlanId:billingPlan,planId:chosen.id,planVersion:chosen.version,periodDays:Number(days)},"نگاشت نسخه سرویس Billing ثبت شد.");}
  return <section className="entitlement-body" aria-label="اتصال Billing">
    <h3><Layers size={18}/> اتصال Billing و اشتراک خودکار</h3>
    <p className="entitlement-note">فقط پلن بدون هزینه در محیط توسعه و Sandbox فعال می‌شود. حساب صورتحساب مستقل هر محصول:</p>
    <p dir="ltr"><bdi>buyer:{org}:{target}</bdi></p>
    <form className="form-grid" onSubmit={bind}>
      <label>شناسه سازمان فروشنده<input dir="ltr" value={seller} onChange={e=>setSeller(e.target.value)} required pattern={"[0-9a-fA-F\\-]{36}"}/></label>
      <label>شناسه منبع Billing<input dir="ltr" value={resource} onChange={e=>setResource(e.target.value)} required pattern={"[a-z][a-z0-9\\-]{2,62}"}/></label>
      <label>شناسه سرویس ماشین<input dir="ltr" value={client} onChange={e=>setClient(e.target.value)} required pattern={"[a-z][a-z0-9\\-]{2,62}"}/></label>
      <label>شناسه نسخه پلن Billing<input dir="ltr" value={billingPlan} onChange={e=>setBillingPlan(e.target.value)} required pattern={"[0-9a-fA-F\\-]{36}"}/></label>
      <label>پلن رایگان Imbria<select value={plan} onChange={e=>setPlan(e.target.value)} required><option value="">انتخاب پلن</option>{offers.map(o=><option key={o.id} value={o.id}>{o.name} · نسخه {o.version} · {o.currency}</option>)}</select></label>
      <label>دوره قرارداد (روز)<input type="number" min="1" max="366" step="1" value={days} onChange={e=>setDays(e.target.value)} required/></label>
      <button disabled={busy||!chosen}>ثبت اتصال Billing</button>
    </form>
    {!bindings.length&&<p>هنوز اتصال خودکار برای این محصول ثبت نشده است.</p>}
    <div className="entitlement-subscriptions">{bindings.map(b=><article key={b.id}>
      <div className="entitlement-status"><strong><bdi>{b.billing_resource}</bdi> · نسخه {b.plan_version}</strong><span>{b.disabled_at?"غیرفعال":"فعال"}</span></div>
      <p><bdi>{b.billing_client_id}</bdi> · {b.period_days} روز · {b.currency}</p><p><bdi>{b.billing_plan_id}</bdi></p>
      <p>قراردادهای ثبت‌شده: {b.fulfilled_count.toLocaleString("fa-IR")}</p>
      {!b.disabled_at&&(confirm===b.id?<div className="entitlement-actions"><span>ثبت قراردادهای جدید متوقف شود؟ قراردادهای فعلی باقی می‌مانند.</span><button disabled={busy} onClick={()=>{void mutate(root+"/billing-bindings/"+b.id+"/disable",{},"اتصال Billing غیرفعال شد.");setConfirm("");}}>تأیید غیرفعال‌سازی</button><button className="secondary" onClick={()=>setConfirm("")}>انصراف</button></div>:<button className="secondary small" disabled={busy} onClick={()=>setConfirm(b.id)}>غیرفعال‌سازی اتصال</button>)}
    </article>)}</div>
  </section>;
}
