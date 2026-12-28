import type { SmsTransport } from "./service.js";

/** Only the existing transactionally claimed OTP delivery is sent. The remote
 * service does not receive IAM credentials, session tokens or DB access.
 * No retry/redirect: an uncertain outcome consumes the original attempt. */
export class RemoteSmsTransport implements SmsTransport {
  constructor(private readonly target: {endpoint:string;token:string;mode:"synthetic"|"kavenegar"}) {}
  async send(recipient:string,code:string,request?:{id:string;expiresAt:string}):Promise<"sent"|"failed"|"unknown"> {
    if (!request) return "failed";
    try {
      const response=await fetch(this.target.endpoint,{
        method:"POST",headers:{authorization:"Bearer "+this.target.token,"content-type":"application/json"},
        body:JSON.stringify({version:1,deliveryMode:this.target.mode,deliveryId:request.id,recipient,code,expiresAt:request.expiresAt}),
        redirect:"error",signal:AbortSignal.timeout(12000),
      });
      if(!response.ok)return "unknown";
      const r=await response.json() as {version?:number;deliveryId?:string;deliveryMode?:string;outcome?:string};
      if(r.version!==1||r.deliveryId!==request.id||r.deliveryMode!==this.target.mode)return "unknown";
      return r.outcome==="sent"||r.outcome==="failed"?r.outcome:"unknown";
    }catch{return "unknown";}
  }
}
