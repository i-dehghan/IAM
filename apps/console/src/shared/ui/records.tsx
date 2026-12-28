import { useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { EmptyState, ScrollableRegion } from "./primitives";

type Column<T> = { key: string; label: string; value: (row:T)=>unknown };
const pageSize = 10;
const fa = (value:number) => value.toLocaleString("fa-IR");
function searchable(value:unknown):string {
  return String(value ?? "").toLocaleLowerCase("fa").replace(/[يى]/g,"ی").replace(/ك/g,"ک").replace(/[۰-۹]/g,c=>String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))).replace(/[٠-٩]/g,c=>String("٠١٢٣٤٥٦٧٨٩".indexOf(c))).trim();
}
function Cell({value}: {value:unknown}) {
  if(typeof value === "boolean") return <span className={"badge "+(value?"good":"")}>{value?"بله":"خیر"}</span>;
  if(Array.isArray(value)) return <>{value.join("، ")}</>;
  return <bdi>{value == null ? "—" : String(value)}</bdi>;
}
// Search only the already authorized display rows. Scope changes must remount the table.
export function RecordTable<T>({rows, columns, action, rowKey, searchableColumns = true}: {
  rows: T[]; columns:Column<T>[]; action?:(row:T)=>ReactNode;
  rowKey:(row:T,index:number)=>string|number; searchableColumns?:boolean;
}) {
  const [query,setQuery] = useState(""), [page,setPage] = useState(0);
  const filtered = query.trim() && searchableColumns ? rows.filter(row=>columns.some(column=>searchable(column.value(row)).includes(searchable(query)))) : rows;
  const maxPage = Math.max(0, Math.ceil(filtered.length/pageSize)-1);
  const currentPage = Math.min(page,maxPage);
  if (!rows.length) return <EmptyState detail="هنوز رکوردی در این بخش ثبت نشده است." />;
  return <div className="ui-records">
    {searchableColumns && <div className="ui-record-toolbar">
      <label className="ui-record-search"><Search size={17} aria-hidden="true"/><input type="search" aria-label="جستجو در رکوردهای این جدول" placeholder="جستجو در این جدول" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}} /></label>
      <span role="status">{fa(filtered.length)} رکورد نمایش‌پذیر</span>
    </div>}
    {!filtered.length?<EmptyState text="نتیجه‌ای پیدا نشد." detail="عبارت جستجو را تغییر دهید." />:<ScrollableRegion label="جدول رکوردها">
      <table><thead><tr>{columns.map(column=><th key={column.key} scope="col">{column.label}</th>)}{action&&<th scope="col">عملیات</th>}</tr></thead>
      <tbody>{filtered.slice(currentPage*pageSize,(currentPage+1)*pageSize).map((row,index)=><tr key={rowKey(row,currentPage*pageSize+index)}>{columns.map(column=><td key={column.key}><Cell value={column.value(row)} /></td>)}{action&&<td>{action(row)}</td>}</tr>)}</tbody></table>
    </ScrollableRegion>}
    {maxPage>0&&<div className="ui-pagination"><button type="button" className="secondary small" disabled={currentPage===0} onClick={()=>setPage(currentPage-1)} aria-label="صفحه قبل"><ChevronRight size={18}/></button><span aria-live="polite">صفحه {fa(currentPage+1)} از {fa(maxPage+1)}</span><button type="button" className="secondary small" disabled={currentPage===maxPage} onClick={()=>setPage(currentPage+1)} aria-label="صفحه بعد"><ChevronLeft size={18}/></button></div>}
  </div>;
}
