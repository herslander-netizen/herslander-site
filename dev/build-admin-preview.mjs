import { mkdir, copyFile, writeFile } from "node:fs/promises";
const out = 'dist/admin-preview';
await mkdir(out + '/admin', {recursive:true});
await mkdir(out + '/assets/fonts', {recursive:true});
for (const path of ['admin/index.html','admin/styles.css','admin/ui.js','admin/api-adapter.js','assets/fonts/Geist-Regular.woff2','assets/fonts/Geist-Bold.woff2','assets/fonts/GeistMono-Regular.woff2']) {
  await copyFile(path,out+'/'+path);
}
await writeFile(out+'/_redirects','/ /admin/ 302\n');
await writeFile(out+'/_routes.json', JSON.stringify({version:1,include:['/admin','/admin/*','/api/admin','/api/admin/*'],exclude:[]}));
await writeFile(out+'/_headers','/*\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: no-referrer\n');
