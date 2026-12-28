import type { SmsProvider } from "../application/dispatch.js";
import type { Outcome } from "../domain/delivery.js";

/** Only this process holds real provider credentials when remote dispatch is selected. */
export class KavenegarProvider implements SmsProvider {
  constructor(private key: string, private template: string) {}
  async deliver(recipient: string, code: string): Promise<Outcome> {
    try {
      const r=await fetch("https://api.kavenegar.com/v1/"+encodeURIComponent(this.key)+"/verify/lookup.json",{
        method:"POST",body:new URLSearchParams({receptor:recipient,token:code,template:this.template}),
        signal:AbortSignal.timeout(8000),redirect:"error"
      });
      const response=await r.json() as {return?:{status?:number};entries?:unknown[]};
      if(r.ok && response.return?.status===200 && response.entries?.length) return "sent";
      if(r.status<500 && typeof response.return?.status==="number" && response.return.status!==200) return "failed";
      return "unknown";
    } catch { return "unknown"; }
  }
}
/** Synthetic mode exercises delivery without contacting any provider or
 * persisting the recipient/code. The real Dev inbox remains owned by IAM. */
export class SyntheticProvider implements SmsProvider {
  async deliver(): Promise<Outcome> { return "sent"; }
}
