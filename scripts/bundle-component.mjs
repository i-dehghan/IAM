import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
const [name,folder]=process.argv.slice(2);
if(!["identity","console","inbox","notification","audit"].includes(name)||!folder)
  throw new Error("Usage: npm run bundle:component -- <identity|console|inbox|notification|audit> <output-directory>");
const out=resolve(folder);mkdirSync(out,{recursive:true});
const commit=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim();
const archive=join(out,`imbria-${name}-${commit.slice(0,12)}.tar.gz`);
if(existsSync(archive))throw new Error("Bundle already exists; choose a fresh directory");
const prefix=`imbria-${name}/`;
if(name==="notification"||name==="audit"){
  execFileSync("git",["archive","--format=tar.gz","--prefix="+prefix,"-o",archive,"HEAD:services/"+name]);
}else if(name==="identity"){
  // Preserve all workspace manifests needed by npm ci, but not unrelated service or UI sources.
  execFileSync("git",["archive","--format=tar.gz","--prefix="+prefix,"-o",archive,"HEAD",
    "package.json","package-lock.json","AGENTS.md","README.md","apps/api","apps/console/package.json",
    "packages/sdk-node","examples/nest-product/package.json","docs/api","docs/architecture","docs/adr","docs/ops","docs/security","deploy/components"]);
}else{
  const staticDir=resolve("apps/console/dist");
  if(execFileSync("git",["status","--porcelain","--untracked-files=normal","--","apps/console","package.json","package-lock.json"],{encoding:"utf8"}).trim())
    throw new Error("Console source must match a committed checkout; rebuild after changes");
  execFileSync("npm",["run","build","-w","@imbria/console"],{stdio:"inherit"});
  if(!existsSync(join(staticDir,"index.html")))throw new Error("Console build missing");
  const stage=mkdtempSync(join(tmpdir(),"imbria-component-"));
  try{
    const target=join(stage,prefix);mkdirSync(target);
    if(name==="inbox") {
      const dir=join(target,"dist");mkdirSync(dir);
      cpSync(join(staticDir,"sandbox-inbox.html"),join(dir,"sandbox-inbox.html"));
      cpSync(join(staticDir,"assets"),join(dir,"assets"),{recursive:true});
      cpSync("docs/ops/SANDBOX_SMS_INBOX_FA.md",join(target,"SANDBOX_SMS_INBOX_FA.md"));
    } else cpSync(staticDir,join(target,"dist"),{recursive:true});
    cpSync("deploy/components",join(target,"deploy"),{recursive:true});
    // Reproducible source identity; operator should always build fresh before packaging.
    writeFileSync(join(target,"SOURCE_COMMIT"),commit+"\n");
    execFileSync("tar",["-czf",archive,"-C",stage,prefix]);
  }finally{rmSync(stage,{recursive:true,force:true});}
}
const sha256=createHash("sha256").update(readFileSync(archive)).digest("hex");
writeFileSync(archive+".sha256",sha256+"  "+archive.split("/").pop()+"\n",{flag:"wx"});
console.log(archive);
