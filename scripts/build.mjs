import {build} from 'esbuild'
const local = process.env.PLANE_BUILD_CHANNEL === 'local'
await build({
  define: {'process.env.PLANE_BUILD_CHANNEL': JSON.stringify(local ? 'local' : 'release')},
  entryPoints:{main:'src/main/main.ts',preload:'src/main/preload.ts','crop-preload':'src/main/crop-preload.ts','profile-preload':'src/main/profile-preload.ts'},bundle:true,format:'cjs',platform:'node',target:'node24',external:['electron'],outExtension:{'.js':'.cjs'},outdir:'out'})
