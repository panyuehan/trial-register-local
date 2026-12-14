// Some cross-platform copy implementations can leave interrupted-copy siblings.
// Remove only known generated temporary executable siblings, never application data.
const fs=require('node:fs/promises'),path=require('node:path');
module.exports=async({appOutDir})=>{async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())await walk(p);else if(e.isFile()&&(/^\.Electron Framework\./.test(e.name)||/^\.临床试验登记工具\.exe\./.test(e.name)||/^\.icudtl\.dat\./.test(e.name)))await fs.unlink(p);}}await walk(appOutDir);};
