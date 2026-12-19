// Standalone layout fixture. No network, application session or production data.
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const styles = readFileSync("app/visual-consistency.css", "utf8");
const folder = mkdtempSync(join(tmpdir(), "bos-layout-"));
const sizes = [[320,568],[375,667],[390,844],[568,320],[844,390],[768,1024],[1024,768],[1363,936]];
const frames = [];
try {
  for (const [width,height] of sizes) {
    for (const es of [true,false]) {
      for (const long of [true,false]) {
        const name = [width,height,es ? "es" : "en",long ? "long" : "short"].join("-");
        const label = es ? "Guardar los cambios y continuar editando el presupuesto" : "Save changes and continue editing";
        const content = (es ? "Revisa los cambios de este proyecto. " : "Review the changes to this project. ").repeat(long ? 70 : 1);
        writeFileSync(join(folder,name+".html"), `<!doctype html><meta charset="utf-8"><style>
          *{box-sizing:border-box}body{margin:0;overflow:hidden;font:16px/1.5 Arial}
          main{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:16px}
          section{width:100%;max-width:512px;padding:24px;border:1px solid}
          @media(max-width:639px){section{padding:16px}}
          footer{display:flex;justify-content:end;flex-wrap:wrap;gap:10px;margin-top:20px}
          button{height:40px;white-space:nowrap;padding:0 16px;font:600 14px Arial}
          ${styles}</style><main><section data-bos-dialog="true"><h2>${es ? "Confirmar cambios" : "Confirm changes"}</h2>
          <p>${content}</p><footer class="bos-dialog-actions"><button>${es ? "Cancelar" : "Cancel"}</button>
          <button>${label}</button></footer></section></main>
          <script>
            const panel=document.querySelector("section");
            const topVisible=panel.getBoundingClientRect().top>=0;
            panel.scrollTop=panel.scrollHeight;
            const passed=topVisible && panel.scrollWidth<=panel.clientWidth &&
              [...document.querySelectorAll("button")].every(button=>{
                const rect=button.getBoundingClientRect();
                return rect.top>=0 && rect.bottom<=innerHeight && button.scrollWidth<=button.clientWidth &&
                  button.scrollHeight<=button.clientHeight && (innerWidth>=640 || rect.height>=44);
              });
            parent.postMessage({name:"${name}", passed},"*");
          </script>`);
        frames.push(`<iframe width="${width}" height="${height}" src="${name}.html"></iframe>`);
      }
    }
  }
  const file = join(folder,"index.html");
  writeFileSync(file, `<!doctype html><body><script>
    addEventListener("message",({data})=>{
      const result=document.createElement("output");
      result.textContent=(data.passed?"PASS ":"FAIL ")+data.name;
      document.body.append(result);
    });
  </script>${frames.join("")}`);
  const html = execFileSync("google-chrome", ["--headless","--disable-gpu","--disable-background-networking",
    "--user-data-dir="+join(folder,"profile"),"--virtual-time-budget=5000","--dump-dom",pathToFileURL(file).href],
    {encoding:"utf8",timeout:60000});
  const results = [...html.matchAll(/<output>([^<]+)<\/output>/g)].map(match=>match[1]);
  console.log(results.join("\n"));
  assert.equal(new Set(results).size,32);
  assert.ok(results.every(value=>value.startsWith("PASS ")));
} finally {
  rmSync(folder,{recursive:true,force:true});
}
